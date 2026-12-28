import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
	DEFAULT_VO_SPEC,
	generateDatasetFilterScript,
} from '../../src/utils/valueObjectSpecGenerator';
import { resolveOutDir } from './run-vo-generation';
import {
	detectSandboxTools,
	runSandboxChecksAsync,
	type SandboxAvailability,
} from './sandbox-check';

interface ChatMessage {
	role: 'system' | 'user' | 'assistant';
	content: string;
}

interface Violation {
	rule: string;
	message: string;
	line?: number;
}

interface OnPolicyRawRow {
	sourceIndex: number;
	status: 'pass' | 'rejected' | 'error';
	isVo?: boolean;
	rules?: string[];
	latencyMs?: number;
	model?: string;
	prompt?: ChatMessage[];
	chosen?: ChatMessage[];
	rejected?: ChatMessage[];
}

interface OnPolicyPackedRow {
	prompt: ChatMessage[];
	chosen: ChatMessage[];
	rejected: ChatMessage[];
}

interface TeacherDpoPair {
	seedId?: string;
	prompt: string;
	chosen: string;
	rejected: string;
	violations?: Violation[];
}

interface RepairRow {
	messages: ChatMessage[];
	_meta: {
		family: 'F_repair';
		source: 'onpolicy_vo_v1' | 'teacher_self_repair';
		repairKind: 'architecture' | 'compile' | 'test_fix' | 'impl_fix' | 'both_fix' | 'unknown';
		superviseLastAssistantOnly: true;
		split: 'train' | 'valid';
		sourceId: string;
		rules: string[];
		estTokens: number;
	};
}

const SCRIPT_DIR = path.dirname(new URL(import.meta.url).pathname);
const VALIDATOR_CACHE_DIR = path.join(SCRIPT_DIR, 'sandbox', '.tmp');
const DEFAULT_SYSTEM_PROMPT =
	'You are a senior TypeScript + Domain-Driven Design engineer. Implement clean, self-validating, immutable Value Objects that enforce domain invariants following the project\'s DDD conventions, and return filePath, TypeScript code, and unit tests when requested.';

function parseArgs(): {
	outDir?: string;
	maxTokens: number;
	concurrency: number;
	skipReplay: boolean;
	includeTeacherPairs: boolean;
} {
	const args = process.argv.slice(2);
	let outDir: string | undefined;
	let maxTokens = 8192;
	let concurrency = 8;
	let skipReplay = false;
	let includeTeacherPairs = true;

	for (let i = 0; i < args.length; i++) {
		if (args[i] === '--out-dir' && args[i + 1]) {
			outDir = args[++i];
		} else if (args[i] === '--max-tokens' && args[i + 1]) {
			const parsed = Number(args[++i]);
			if (!Number.isInteger(parsed) || parsed < 1024) {
				throw new Error(`Invalid --max-tokens "${parsed}"`);
			}
			maxTokens = parsed;
		} else if (args[i] === '--concurrency' && args[i + 1]) {
			const parsed = Number(args[++i]);
			if (!Number.isInteger(parsed) || parsed < 1) {
				throw new Error(`Invalid --concurrency "${parsed}"`);
			}
			concurrency = parsed;
		} else if (args[i] === '--skip-replay') {
			skipReplay = true;
		} else if (args[i] === '--no-teacher-pairs') {
			includeTeacherPairs = false;
		} else if (args[i] === '--include-teacher-pairs') {
			includeTeacherPairs = true;
		}
	}
	return { outDir, maxTokens, concurrency, skipReplay, includeTeacherPairs };
}

function readJsonl<T>(filePath: string): T[] {
	if (!fs.existsSync(filePath)) return [];
	return fs
		.readFileSync(filePath, 'utf8')
		.split('\n')
		.map((l) => l.trim())
		.filter(Boolean)
		.map((l) => JSON.parse(l) as T);
}

function writeJsonl(filePath: string, rows: unknown[]): void {
	fs.mkdirSync(path.dirname(filePath), { recursive: true });
	fs.writeFileSync(
		filePath,
		rows.map((r) => JSON.stringify(r)).join('\n') + (rows.length > 0 ? '\n' : ''),
		'utf8'
	);
}

function normPrompt(text: string): string {
	return text.replace(/\s+/g, ' ').trim();
}

function estimateTokens(messages: ChatMessage[]): number {
	const totalChars = messages.reduce((sum, m) => sum + m.content.length, 0);
	return Math.ceil(totalChars / 3.5) + messages.length * 8;
}

function sanitizeViolationMessage(msg: string): string {
	return msg
		.replace(/file:\/\/\/[^\s]*\/sandbox\/\.tmp\/[^/\s]+\//g, '')
		.replace(/\/[^\s]*\/sandbox\/\.tmp\/[^/\s]+\//g, '')
		.trim();
}

function formatDiagnosticsMessage(violations: Violation[]): string {
	const MAX_ITEMS = 6;
	const MAX_ITEM_CHARS = 420;
	const MAX_TOTAL_CHARS = 1600;
	const lines: string[] = [];
	let totalChars = 0;

	for (let i = 0; i < Math.min(violations.length, MAX_ITEMS); i++) {
		const v = violations[i];
		const cleaned = sanitizeViolationMessage(v.message);
		const clipped =
			cleaned.length > MAX_ITEM_CHARS ? `${cleaned.slice(0, MAX_ITEM_CHARS)}...` : cleaned;
		const entry = `${i + 1}. [${v.rule}] ${clipped}`;
		if (totalChars + entry.length > MAX_TOTAL_CHARS && lines.length > 0) break;
		lines.push(entry);
		totalChars += entry.length;
	}

	return [
		'The automated checks (AST architecture validator / TypeScript / Vitest) failed on your previous response:',
		'',
		...lines,
		'',
		'Fix the root cause (in the implementation and/or unit tests as appropriate) and return the complete corrected response in the exact same format (`File: `...``, implementation TypeScript code block, and `Tests:` Vitest code block).',
	].join('\n');
}

function extractCodeAndTests(content: string, fallbackId: string): {
	filePath: string;
	code: string;
	tests: string;
} {
	const fileRe = /File:\s*`([^`]+\.ts)`/gi;
	const matches: string[] = [];
	let fm: RegExpExecArray | null;
	while ((fm = fileRe.exec(content)) !== null) {
		matches.push(fm[1]);
	}
	const implFile = matches.find((f) => !/\.(?:test|spec)\.ts$/i.test(f));
	const filePath = implFile || matches[0] || `src/domain/value-objects/${fallbackId}.ts`;

	const blockRe = /```(?:ts|typescript|tsx)?\s*\n([\s\S]*?)```/gi;
	const blocks: string[] = [];
	let m: RegExpExecArray | null;
	while ((m = blockRe.exec(content)) !== null) {
		const body = m[1].trim();
		if (body) blocks.push(body);
	}
	if (blocks.length === 0) return { filePath, code: content.trim(), tests: '' };

	const isTestBlock = (src: string) =>
		/\b(describe|it|test)\s*\(/.test(src) && /\bexpect\s*\(/.test(src);

	const testIdx = blocks.findIndex((b) => isTestBlock(b));
	const codeIdx = blocks.findIndex((b, idx) => idx !== testIdx && !isTestBlock(b));
	if (codeIdx !== -1) {
		return {
			filePath,
			code: blocks[codeIdx],
			tests: testIdx !== -1 ? blocks[testIdx] : '',
		};
	}
	return { filePath, code: blocks[0], tests: blocks[1] ?? '' };
}

function classifyRepairKind(
	violations: Violation[],
	rejectedContent: string,
	chosenContent: string,
	fallbackId: string
): RepairRow['_meta']['repairKind'] {
	const rules = violations.map((v) => v.rule);
	if (rules.some((r) => r.startsWith('VO-'))) return 'architecture';
	if (rules.some((r) => r === 'TS-COMPILE' || r === 'TS-SYNTAX')) return 'compile';
	if (rules.some((r) => r === 'UNIT-TEST')) {
		const rej = extractCodeAndTests(rejectedContent, fallbackId);
		const ch = extractCodeAndTests(chosenContent, fallbackId);
		const codeChanged = rej.code.trim() !== ch.code.trim();
		const testChanged = rej.tests.trim() !== ch.tests.trim();
		if (codeChanged && testChanged) return 'both_fix';
		if (testChanged && !codeChanged) return 'test_fix';
		if (codeChanged && !testChanged) return 'impl_fix';
	}
	return 'unknown';
}

async function loadStandaloneValidator(): Promise<(code: string, filePath?: string) => Violation[]> {
	fs.mkdirSync(VALIDATOR_CACHE_DIR, { recursive: true });
	const validatorPath = path.join(VALIDATOR_CACHE_DIR, 'vo-ast-validator.ts');
	if (!fs.existsSync(validatorPath)) {
		fs.writeFileSync(validatorPath, generateDatasetFilterScript(DEFAULT_VO_SPEC), 'utf8');
	}
	const mod = (await import(pathToFileURL(validatorPath).href)) as {
		validateValueObjectSource: (code: string, filePath?: string) => Violation[];
	};
	return mod.validateValueObjectSource;
}

async function main(): Promise<void> {
	const args = parseArgs();
	const outDir = resolveOutDir(args.outDir);

	const sandboxTools: SandboxAvailability = args.skipReplay
		? { tscPath: null, vitestPath: null }
		: detectSandboxTools();

	if (!args.skipReplay && (!sandboxTools.tscPath || !sandboxTools.vitestPath)) {
		throw new Error(
			'Sandbox tools (tsc / vitest) not found. Run `npm run dataset:vo:sandbox:install` or pass --skip-replay.'
		);
	}

	const validateAst = args.skipReplay ? null : await loadStandaloneValidator();

	// Load valid prompts so we keep train/valid strictly separated
	const voValidRows = readJsonl<{ messages: ChatMessage[] }>(path.join(outDir, 'vo-valid-final.jsonl'));
	const onValidPacked = readJsonl<OnPolicyPackedRow>(path.join(outDir, 'vo-dpo-onpolicy-valid.jsonl'));
	const validVoPrompts = new Set(
		voValidRows
			.map((r) => r.messages.find((m) => m.role === 'user')?.content ?? '')
			.filter(Boolean)
			.map(normPrompt)
	);
	const onPolicyValidPrompts = new Set(
		onValidPacked
			.map((r) => r.prompt.find((m) => m.role === 'user')?.content ?? '')
			.filter(Boolean)
			.map(normPrompt)
	);

	// 1. Load on-policy rejected rows
	const rawOnPolicy = readJsonl<OnPolicyRawRow>(path.join(outDir, 'vo-dpo-onpolicy-raw.jsonl'));
	const rejectedOnPolicy = rawOnPolicy.filter(
		(r) =>
			r.status === 'rejected' &&
			Array.isArray(r.prompt) &&
			Array.isArray(r.chosen) &&
			Array.isArray(r.rejected) &&
			r.chosen.length > 0 &&
			r.rejected.length > 0
	);

	console.log(
		`→ Building Family F (multi-turn repair) from ${rejectedOnPolicy.length} on-policy rejected rows (skipReplay=${args.skipReplay}, concurrency=${args.concurrency})`
	);

	const trainRows: RepairRow[] = [];
	const validRows: RepairRow[] = [];
	let droppedUnexpectedPass = 0;
	let droppedOverMax = 0;
	let droppedOverlap = 0;

	let cursor = 0;
	const onPolicyOut: (RepairRow | null)[] = new Array(rejectedOnPolicy.length).fill(null);

	const worker = async () => {
		while (true) {
			const idx = cursor++;
			if (idx >= rejectedOnPolicy.length) break;
			const row = rejectedOnPolicy[idx];
			const sysMsg = row.prompt!.find((m) => m.role === 'system')?.content || DEFAULT_SYSTEM_PROMPT;
			const userMsg = row.prompt!.find((m) => m.role === 'user')?.content || '';
			const chosenContent = row.chosen![row.chosen!.length - 1].content;
			const rejectedContent = row.rejected![row.rejected!.length - 1].content;
			if (!userMsg || !chosenContent || !rejectedContent) continue;

			const split: 'train' | 'valid' = onPolicyValidPrompts.has(normPrompt(userMsg))
				? 'valid'
				: 'train';

			let violations: Violation[] = [];
			if (!args.skipReplay && validateAst) {
				const parsed = extractCodeAndTests(rejectedContent, `onpolicy-${row.sourceIndex}`);
				const astV = row.isVo ? validateAst(parsed.code, parsed.filePath) : [];
				const sbV = await runSandboxChecksAsync({
					seedId: `v3-repair-${row.sourceIndex}`,
					filePath: parsed.filePath,
					code: parsed.code,
					tests: parsed.tests,
					tools: sandboxTools,
					runTests: true,
				});
				violations = [...astV, ...sbV];
				if (violations.length === 0) {
					droppedUnexpectedPass++;
					continue;
				}
			} else {
				const fallbackRules = row.rules && row.rules.length > 0 ? row.rules : ['UNIT-TEST'];
				violations = fallbackRules.map((rule) => ({
					rule,
					message: `Automated check ${rule} failed on the previous attempt.`,
				}));
			}

			const repairKind = classifyRepairKind(
				violations,
				rejectedContent,
				chosenContent,
				`onpolicy-${row.sourceIndex}`
			);

			const messages: ChatMessage[] = [
				{ role: 'system', content: sysMsg },
				{ role: 'user', content: userMsg },
				{ role: 'assistant', content: rejectedContent },
				{ role: 'user', content: formatDiagnosticsMessage(violations) },
				{ role: 'assistant', content: chosenContent },
			];

			const estTokens = estimateTokens(messages);
			if (estTokens > args.maxTokens) {
				droppedOverMax++;
				continue;
			}

			onPolicyOut[idx] = {
				messages,
				_meta: {
					family: 'F_repair',
					source: 'onpolicy_vo_v1',
					repairKind,
					superviseLastAssistantOnly: true,
					split,
					sourceId: `onpolicy-${row.sourceIndex}`,
					rules: [...new Set(violations.map((v) => v.rule))],
					estTokens,
				},
			};
		}
	};

	const workerCount = Math.min(args.concurrency, Math.max(1, rejectedOnPolicy.length));
	await Promise.all(Array.from({ length: workerCount }, () => worker()));

	for (const rec of onPolicyOut) {
		if (!rec) continue;
		if (rec._meta.split === 'valid') validRows.push(rec);
		else trainRows.push(rec);
	}

	// 2. Load teacher self-repair pairs (train only; skip any overlap with valid sets)
	if (args.includeTeacherPairs) {
		const teacherPairs = readJsonl<TeacherDpoPair>(path.join(outDir, 'vo-dpo-pairs.train.jsonl'));
		for (let i = 0; i < teacherPairs.length; i++) {
			const p = teacherPairs[i];
			if (!p.prompt || !p.chosen || !p.rejected) continue;
			const np = normPrompt(p.prompt);
			if (validVoPrompts.has(np) || onPolicyValidPrompts.has(np)) {
				droppedOverlap++;
				continue;
			}
			const violations: Violation[] =
				p.violations && p.violations.length > 0
					? p.violations
					: [{ rule: 'VO-UNKNOWN', message: 'Automated verification failed on the previous attempt.' }];

			const repairKind = classifyRepairKind(
				violations,
				p.rejected,
				p.chosen,
				p.seedId || `teacher-${i}`
			);

			const messages: ChatMessage[] = [
				{ role: 'system', content: DEFAULT_SYSTEM_PROMPT },
				{ role: 'user', content: p.prompt },
				{ role: 'assistant', content: p.rejected },
				{ role: 'user', content: formatDiagnosticsMessage(violations) },
				{ role: 'assistant', content: p.chosen },
			];

			const estTokens = estimateTokens(messages);
			if (estTokens > args.maxTokens) {
				droppedOverMax++;
				continue;
			}

			trainRows.push({
				messages,
				_meta: {
					family: 'F_repair',
					source: 'teacher_self_repair',
					repairKind,
					superviseLastAssistantOnly: true,
					split: 'train',
					sourceId: p.seedId || `teacher-${i}`,
					rules: [...new Set(violations.map((v) => v.rule))],
					estTokens,
				},
			});
		}
	}

	// Verify 0 overlap between train and valid user_1 prompts
	const trainPromptSet = new Set(trainRows.map((r) => normPrompt(r.messages[1].content)));
	let overlap = 0;
	for (const r of validRows) {
		if (trainPromptSet.has(normPrompt(r.messages[1].content))) overlap++;
	}

	const trainOut = path.join(outDir, 'v3-family-f-repair.train.jsonl');
	const validOut = path.join(outDir, 'v3-family-f-repair.valid.jsonl');
	writeJsonl(trainOut, trainRows);
	writeJsonl(validOut, validRows);

	const summarize = (rows: RepairRow[]) => {
		const bySource: Record<string, number> = {};
		const byKind: Record<string, number> = {};
		for (const r of rows) {
			bySource[r._meta.source] = (bySource[r._meta.source] || 0) + 1;
			byKind[r._meta.repairKind] = (byKind[r._meta.repairKind] || 0) + 1;
		}
		const avg =
			rows.length > 0
				? Math.round(rows.reduce((s, r) => s + r._meta.estTokens, 0) / rows.length)
				: 0;
		return { count: rows.length, avgTokens: avg, bySource, byKind };
	};

	console.log('\n=== Family F (Multi-Turn Repair) Summary ===');
	console.log('  train:', JSON.stringify(summarize(trainRows)));
	console.log('  valid:', JSON.stringify(summarize(validRows)));
	console.log(`  dropped unexpected pass on replay: ${droppedUnexpectedPass}`);
	console.log(`  dropped over --max-tokens (${args.maxTokens}): ${droppedOverMax}`);
	console.log(`  dropped overlapping valid prompt: ${droppedOverlap}`);
	console.log(`  train/valid prompt overlap: ${overlap}`);
	console.log(`  wrote → ${path.relative(process.cwd(), trainOut)} & ${path.relative(process.cwd(), validOut)}`);

	if (overlap > 0) {
		throw new Error(`Found ${overlap} overlapping prompts between repair train and valid!`);
	}
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
