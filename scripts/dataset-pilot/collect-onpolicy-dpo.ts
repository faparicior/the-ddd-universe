import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
	DEFAULT_VO_SPEC,
	generateDatasetFilterScript,
} from '../../src/utils/valueObjectSpecGenerator';
import {
	callChatCompletion,
	loadTeacherConfig,
	parseBaseUrls,
	resolveOutDir,
	type TeacherConfig,
} from './run-vo-generation';
import {
	detectSandboxTools,
	runSandboxChecksAsync,
	type SandboxAvailability,
} from './sandbox-check';

interface Violation {
	rule: string;
	message: string;
	line?: number;
}

interface ChatMessage {
	role: 'system' | 'user' | 'assistant';
	content: string;
}

interface SourceItem {
	sourceIndex: number;
	systemPrompt: string;
	userPrompt: string;
	chosen: string;
	isVo: boolean;
}

interface RawRolloutRecord {
	sourceIndex: number;
	status: 'pass' | 'rejected' | 'error';
	isVo?: boolean;
	rules?: string[];
	latencyMs: number;
	error?: string;
	model?: string;
	prompt?: { role: 'system' | 'user'; content: string }[];
	chosen?: { role: 'assistant'; content: string }[];
	rejected?: { role: 'assistant'; content: string }[];
}

interface ConversationalDpoRow {
	prompt: { role: 'system' | 'user'; content: string }[];
	chosen: { role: 'assistant'; content: string }[];
	rejected: { role: 'assistant'; content: string }[];
	metadata: {
		sourceIndex: number;
		source: 'on-policy';
		model: string;
		isVo: boolean;
		rules: string[];
	};
}

const SCRIPT_DIR = path.dirname(new URL(import.meta.url).pathname);
const VALIDATOR_CACHE_DIR = path.join(SCRIPT_DIR, 'sandbox', '.tmp');

function mulberry32(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a |= 0;
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

function shuffle<T>(arr: T[], rng: () => number): T[] {
	const copy = [...arr];
	for (let i = copy.length - 1; i > 0; i--) {
		const j = Math.floor(rng() * (i + 1));
		[copy[i], copy[j]] = [copy[j], copy[i]];
	}
	return copy;
}

function estTokens(prompt: { content: string }[], chosen: string, rejected: string): number {
	const promptLen = prompt.reduce((sum, m) => sum + m.content.length, 0);
	return Math.ceil((promptLen + Math.max(chosen.length, rejected.length)) / 3.5);
}

function percentile(sorted: number[], p: number): number {
	if (sorted.length === 0) return 0;
	const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
	return sorted[idx];
}

function extractCodeAndTests(rawReply: string, fallbackId: string): {
	filePath: string;
	code: string;
	tests: string;
} {
	const cleaned = rawReply.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
	const fileMatch = cleaned.match(/File:\s*`([^`]+\.ts)`/i);
	const filePath = fileMatch?.[1] || `src/domain/value-objects/${fallbackId}.ts`;

	const blockRe = /```(?:ts|typescript|tsx)?\s*\n([\s\S]*?)```/gi;
	const blocks: string[] = [];
	let m: RegExpExecArray | null;
	while ((m = blockRe.exec(cleaned)) !== null) {
		const content = m[1].trim();
		if (content) blocks.push(content);
	}

	if (blocks.length === 0) {
		return { filePath, code: cleaned, tests: '' };
	}

	const isTestBlock = (src: string) =>
		/\b(describe|it|test)\s*\(/.test(src) && /\bexpect\s*\(/.test(src);

	const code = blocks[0];
	let tests = '';
	if (blocks.length >= 2) {
		const testIdx = blocks.findIndex((b, idx) => idx > 0 && isTestBlock(b));
		tests = testIdx !== -1 ? blocks[testIdx] : blocks[1];
	}

	return { filePath, code, tests };
}

function looksLikeVoOverTrigger(code: string): boolean {
	return (
		/private\s+constructor\s*\(/.test(code) &&
		/Object\.freeze\s*\(\s*this\s*\)/.test(code) &&
		/static\s+(create|from|of)\s*\(/.test(code)
	);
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

function printHelp(): void {
	console.log(`On-Policy DPO Pair Collector (zero teacher cost)

Samples rollouts from your fine-tuned SFT model (e.g. vo-v1), verifies each
against AST + tsc + vitest, pairs real failures (rejected) with the existing
verified SFT answer (chosen), and packs train/valid JSONL files ready for
7-train-dpo.sh / train-dpo.py.

Usage:
  npm run dataset:vo:dpo:onpolicy -- [options]

Options:
  --base-url <url>       OpenAI-compatible endpoint (default: DATASET_BASE_URL / teacher-config)
  --model <id>           Model or LoRA adapter id to sample from (default: vo-v1)
  --out-dir <dir>        Dataset output directory (default: resolved from config/env)
  --source <file>        Source SFT JSONL (default: <outDir>/vo-train-final.jsonl)
  --limit <N>            Max prompts to sample from source (default: 350)
  --target-pairs <K>     Stop early once K rejected pairs are collected (0 = off, default: 0)
  --temperature <T>      Sampling temperature (default: 0.35)
  --concurrency <C>      Parallel workers (default: 4)
  --timeout-ms <ms>      Per-request timeout in ms (default: 420000)
  --val-ratio <R>        Validation split ratio (default: 0.08, min 10 when >= 40 pairs)
  --max-tokens <M>       Drop packed pairs exceeding est. tokens (default: 8192)
  --seed <S>             Deterministic RNG seed (default: 20261227)
  --no-thinking          Disable thinking (default: true, matches non-thinking SFT)
  --thinking             Enable thinking (only use if SFT was trained with <think>)
  --pack-only            Skip inference and only pack existing vo-dpo-onpolicy-raw.jsonl
  --fresh                Delete existing vo-dpo-onpolicy-raw.jsonl before starting
  --help                 Show this help message
`);
}

function parseArgs(): {
	help: boolean;
	baseUrl?: string;
	model: string;
	outDir?: string;
	source?: string;
	limit: number;
	targetPairs: number;
	temperature: number;
	concurrency: number;
	timeoutMs: number;
	valRatio: number;
	maxTokens: number;
	seed: number;
	thinking: boolean;
	packOnly: boolean;
	fresh: boolean;
} {
	const args = process.argv.slice(2);
	let help = false;
	let baseUrl: string | undefined;
	let model = 'vo-v1';
	let outDir: string | undefined;
	let source: string | undefined;
	let limit = 350;
	let targetPairs = 0;
	let temperature = 0.35;
	let concurrency = 4;
	let timeoutMs = 420_000;
	let valRatio = 0.08;
	let maxTokens = 8192;
	let seed = 20261227;
	let thinking = false;
	let packOnly = false;
	let fresh = false;

	for (let i = 0; i < args.length; i++) {
		const flag = args[i];
		if (flag === '--help' || flag === '-h') help = true;
		else if (flag === '--base-url' && args[i + 1]) baseUrl = args[++i];
		else if (flag === '--model' && args[i + 1]) model = args[++i];
		else if (flag === '--out-dir' && args[i + 1]) outDir = args[++i];
		else if (flag === '--source' && args[i + 1]) source = args[++i];
		else if (flag === '--limit' && args[i + 1]) limit = Number(args[++i]);
		else if (flag === '--target-pairs' && args[i + 1]) targetPairs = Number(args[++i]);
		else if (flag === '--temperature' && args[i + 1]) temperature = Number(args[++i]);
		else if (flag === '--concurrency' && args[i + 1]) concurrency = Number(args[++i]);
		else if (flag === '--timeout-ms' && args[i + 1]) timeoutMs = Number(args[++i]);
		else if (flag === '--val-ratio' && args[i + 1]) valRatio = Number(args[++i]);
		else if (flag === '--max-tokens' && args[i + 1]) maxTokens = Number(args[++i]);
		else if (flag === '--seed' && args[i + 1]) seed = Number(args[++i]);
		else if (flag === '--no-thinking') thinking = false;
		else if (flag === '--thinking') thinking = true;
		else if (flag === '--pack-only') packOnly = true;
		else if (flag === '--fresh') fresh = true;
	}

	if (!Number.isInteger(concurrency) || concurrency < 1) {
		throw new Error(`Invalid --concurrency "${concurrency}" (use a positive integer)`);
	}
	if (!Number.isFinite(timeoutMs) || timeoutMs < 1000) {
		throw new Error(`Invalid --timeout-ms "${timeoutMs}" (use >= 1000)`);
	}
	if (!Number.isInteger(limit) || limit < 1) {
		throw new Error(`Invalid --limit "${limit}" (use a positive integer)`);
	}
	if (!Number.isInteger(targetPairs) || targetPairs < 0) {
		throw new Error(`Invalid --target-pairs "${targetPairs}" (use >= 0)`);
	}

	return {
		help,
		baseUrl,
		model,
		outDir,
		source,
		limit,
		targetPairs,
		temperature,
		concurrency,
		timeoutMs,
		valRatio,
		maxTokens,
		seed,
		thinking,
		packOnly,
		fresh,
	};
}

function loadSourceItems(sourcePath: string): SourceItem[] {
	if (!fs.existsSync(sourcePath)) {
		throw new Error(`Source SFT file not found: ${sourcePath}`);
	}
	const lines = fs
		.readFileSync(sourcePath, 'utf8')
		.split('\n')
		.map((l) => l.trim())
		.filter(Boolean);

	const items: SourceItem[] = [];
	for (let i = 0; i < lines.length; i++) {
		const row = JSON.parse(lines[i]) as { messages?: ChatMessage[] };
		const msgs = row.messages ?? [];
		const sys = msgs.find((m) => m.role === 'system')?.content ?? '';
		const user = msgs.find((m) => m.role === 'user')?.content ?? '';
		const chosen = msgs.find((m) => m.role === 'assistant')?.content ?? '';
		if (!user || !chosen) continue;
		items.push({
			sourceIndex: i,
			systemPrompt: sys,
			userPrompt: user,
			chosen,
			isVo: chosen.includes('/domain/value-objects/'),
		});
	}
	return items;
}

function readRawRecords(rawPath: string): RawRolloutRecord[] {
	if (!fs.existsSync(rawPath)) return [];
	const records: RawRolloutRecord[] = [];
	const lines = fs
		.readFileSync(rawPath, 'utf8')
		.split('\n')
		.map((l) => l.trim())
		.filter(Boolean);
	for (const line of lines) {
		try {
			records.push(JSON.parse(line) as RawRolloutRecord);
		} catch {
			// Skip partially written line if a previous run was killed mid-append
		}
	}
	return records;
}

function packOnPolicyDataset(
	outDir: string,
	rawPath: string,
	args: { valRatio: number; maxTokens: number; seed: number; model: string }
): void {
	if (!fs.existsSync(rawPath)) {
		console.log(`ℹ No raw rollout file found at ${rawPath}. Nothing to pack yet.`);
		return;
	}

	const rawRecords = readRawRecords(rawPath);
	const seen = new Set<number>();
	let passedCount = 0;
	let errorCount = 0;
	let droppedDup = 0;
	let droppedEmpty = 0;
	let droppedIdentical = 0;
	let droppedTooLong = 0;
	const ruleCounts = new Map<string, number>();
	const tokenCounts: number[] = [];
	const rows: ConversationalDpoRow[] = [];

	for (const rec of rawRecords) {
		if (rec.status === 'pass') {
			passedCount++;
			continue;
		}
		if (rec.status === 'error') {
			errorCount++;
			continue;
		}
		if (seen.has(rec.sourceIndex)) {
			droppedDup++;
			continue;
		}
		seen.add(rec.sourceIndex);

		const prompt = rec.prompt ?? [];
		const chosen = rec.chosen?.[0]?.content ?? '';
		const rejected = rec.rejected?.[0]?.content ?? '';
		if (!prompt.length || !chosen.trim() || !rejected.trim()) {
			droppedEmpty++;
			continue;
		}
		if (chosen.trim() === rejected.trim()) {
			droppedIdentical++;
			continue;
		}
		const tokens = estTokens(prompt, chosen, rejected);
		if (tokens > args.maxTokens) {
			droppedTooLong++;
			continue;
		}
		tokenCounts.push(tokens);

		const rules = rec.rules ?? [];
		for (const r of rules) {
			ruleCounts.set(r, (ruleCounts.get(r) ?? 0) + 1);
		}

		rows.push({
			prompt,
			chosen: [{ role: 'assistant', content: chosen }],
			rejected: [{ role: 'assistant', content: rejected }],
			metadata: {
				sourceIndex: rec.sourceIndex,
				source: 'on-policy',
				model: rec.model ?? args.model,
				isVo: Boolean(rec.isVo),
				rules,
			},
		});
	}

	const rng = mulberry32(args.seed + 17);
	const shuffled = shuffle(rows, rng);

	let evalCount = Math.round(shuffled.length * args.valRatio);
	if (shuffled.length >= 40) {
		evalCount = Math.max(10, evalCount);
	} else if (shuffled.length >= 2) {
		evalCount = Math.max(1, evalCount);
	} else {
		evalCount = 0;
	}
	const validRows = shuffled.slice(0, evalCount);
	const trainRows = shuffled.slice(evalCount);

	const trainPath = path.join(outDir, 'vo-dpo-onpolicy-train.jsonl');
	const validPath = path.join(outDir, 'vo-dpo-onpolicy-valid.jsonl');
	fs.writeFileSync(
		trainPath,
		trainRows.map((r) => JSON.stringify(r)).join('\n') + (trainRows.length ? '\n' : ''),
		'utf8'
	);
	fs.writeFileSync(
		validPath,
		validRows.map((r) => JSON.stringify(r)).join('\n') + (validRows.length ? '\n' : ''),
		'utf8'
	);

	tokenCounts.sort((a, b) => a - b);
	const avgTok = tokenCounts.length
		? Math.round(tokenCounts.reduce((s, t) => s + t, 0) / tokenCounts.length)
		: 0;
	const checked = passedCount + rows.length + droppedDup + droppedEmpty + droppedIdentical + droppedTooLong;
	const passRate = checked > 0 ? ((passedCount / checked) * 100).toFixed(1) : '0.0';

	console.log('\n=== On-Policy DPO Pack Summary ===');
	console.log(`  Checked prompts: ${checked} (pass: ${passedCount} [${passRate}%], errors: ${errorCount})`);
	console.log(
		`  Rejected kept:   ${rows.length} (dropped: dup=${droppedDup}, empty=${droppedEmpty}, identical=${droppedIdentical}, >${args.maxTokens}tok=${droppedTooLong})`
	);
	if (tokenCounts.length > 0) {
		console.log(
			`  Est. tokens:     avg=${avgTok}, p95=${percentile(tokenCounts, 95)}, max=${tokenCounts[tokenCounts.length - 1]}`
		);
	}
	if (ruleCounts.size > 0) {
		const sortedRules = [...ruleCounts.entries()].sort((a, b) => b[1] - a[1]);
		console.log(`  Rule breakdown:  ${sortedRules.map(([k, v]) => `${k}=${v}`).join(', ')}`);
	}
	console.log(`  Train file:      ${path.relative(process.cwd(), trainPath)} (${trainRows.length} rows)`);
	console.log(`  Valid file:      ${path.relative(process.cwd(), validPath)} (${validRows.length} rows)`);
}

async function main(): Promise<void> {
	const args = parseArgs();
	if (args.help) {
		printHelp();
		return;
	}

	const outDir = resolveOutDir(args.outDir);
	fs.mkdirSync(outDir, { recursive: true });
	const rawPath = path.join(outDir, 'vo-dpo-onpolicy-raw.jsonl');

	if (args.packOnly) {
		packOnPolicyDataset(outDir, rawPath, args);
		return;
	}

	if (args.fresh && fs.existsSync(rawPath)) {
		fs.unlinkSync(rawPath);
		console.log(`→ Deleted existing ${path.relative(process.cwd(), rawPath)} (--fresh)`);
	}

	const baseCfg = loadTeacherConfig();
	const endpoints = parseBaseUrls(
		args.baseUrl || process.env.DATASET_BASE_URL || baseCfg.provider.baseUrl
	);
	const cfg: TeacherConfig = {
		...baseCfg,
		provider: {
			...baseCfg.provider,
			baseUrl: endpoints[0],
		},
	};

	const sourcePath = args.source ? path.resolve(args.source) : path.join(outDir, 'vo-train-final.jsonl');
	const allItems = loadSourceItems(sourcePath);
	const sampled = shuffle(allItems, mulberry32(args.seed)).slice(0, args.limit);

	const existing = readRawRecords(rawPath);
	const doneIndices = new Set<number>();
	let collectedPairs = 0;
	for (const rec of existing) {
		if (rec.status === 'pass' || rec.status === 'rejected') {
			doneIndices.add(rec.sourceIndex);
		}
		if (rec.status === 'rejected') {
			collectedPairs++;
		}
	}

	const pending = sampled.filter((item) => !doneIndices.has(item.sourceIndex));
	const sandboxTools: SandboxAvailability = detectSandboxTools();
	const validateAst = await loadStandaloneValidator();

	console.log(
		`→ Collecting on-policy DPO pairs from "${args.model}" (${endpoints.join(', ')})`
	);
	console.log(
		`  Source: ${path.relative(process.cwd(), sourcePath)} | sampled=${sampled.length} | resumed=${doneIndices.size} (pairs=${collectedPairs}) | pending=${pending.length}`
	);
	console.log(
		`  Config: temp=${args.temperature}, concurrency=${args.concurrency}, timeout=${Math.round(args.timeoutMs / 1000)}s, thinking=${args.thinking}, targetPairs=${args.targetPairs || 'all'}`
	);

	if (args.targetPairs > 0 && collectedPairs >= args.targetPairs) {
		console.log(`✓ Target of ${args.targetPairs} pairs already reached (${collectedPairs}). Packing...`);
		packOnPolicyDataset(outDir, rawPath, args);
		return;
	}

	let cursor = 0;
	let completed = 0;
	let stoppedEarly = false;

	const worker = async () => {
		while (true) {
			if (args.targetPairs > 0 && collectedPairs >= args.targetPairs) {
				stoppedEarly = true;
				break;
			}
			const idx = cursor++;
			if (idx >= pending.length) break;
			const item = pending[idx];
			const t0 = Date.now();
			const promptMsgs: { role: 'system' | 'user'; content: string }[] = [
				...(item.systemPrompt ? [{ role: 'system' as const, content: item.systemPrompt }] : []),
				{ role: 'user' as const, content: item.userPrompt },
			];

			try {
				const reply = await callChatCompletion(
					cfg,
					args.model,
					promptMsgs,
					args.temperature,
					cfg.codeGen.maxTokens,
					{
						enableThinking: args.thinking ? undefined : false,
						timeoutMs: args.timeoutMs,
						baseUrl: endpoints[idx % endpoints.length],
					}
				);
				const latencyMs = Date.now() - t0;
				const { filePath, code, tests } = extractCodeAndTests(reply, `onpolicy-${item.sourceIndex}`);

				const astViolations = item.isVo ? validateAst(code, filePath) : [];
				const sandboxViolations = await runSandboxChecksAsync({
					seedId: `onpolicy-${item.sourceIndex}`,
					filePath,
					code,
					tests,
					tools: sandboxTools,
					runTests: true,
				});

				const compilePass = !sandboxViolations.some((v) => v.rule === 'TS-COMPILE');
				const testPass = compilePass && !sandboxViolations.some((v) => v.rule === 'UNIT-TEST');
				const astPass = !item.isVo || astViolations.length === 0;
				const overTriggered = !item.isVo && looksLikeVoOverTrigger(code);
				const allGreen = item.isVo
					? astPass && compilePass && testPass
					: !overTriggered && compilePass && testPass;

				completed++;
				if (allGreen) {
					const rec: RawRolloutRecord = {
						sourceIndex: item.sourceIndex,
						status: 'pass',
						isVo: item.isVo,
						rules: [],
						latencyMs,
						model: args.model,
					};
					fs.appendFileSync(rawPath, JSON.stringify(rec) + '\n', 'utf8');
					console.log(
						`  ✓ [${completed}/${pending.length}] #${item.sourceIndex} PASS (${item.isVo ? 'vo' : 'neg'}) pairs=${collectedPairs} ${latencyMs}ms`
					);
				} else {
					const rules = [
						...new Set([
							...astViolations.map((v) => v.rule),
							...sandboxViolations.map((v) => v.rule),
							...(overTriggered ? ['VO-OVERTRIGGER'] : []),
						]),
					];
					const rec: RawRolloutRecord = {
						sourceIndex: item.sourceIndex,
						status: 'rejected',
						isVo: item.isVo,
						rules,
						latencyMs,
						model: args.model,
						prompt: promptMsgs,
						chosen: [{ role: 'assistant', content: item.chosen }],
						rejected: [{ role: 'assistant', content: reply }],
					};
					fs.appendFileSync(rawPath, JSON.stringify(rec) + '\n', 'utf8');
					collectedPairs++;
					console.log(
						`  ✗ [${completed}/${pending.length}] #${item.sourceIndex} REJECTED(${rules.join(',')}) pairs=${collectedPairs} ${latencyMs}ms`
					);
				}
			} catch (err) {
				const latencyMs = Date.now() - t0;
				completed++;
				const rec: RawRolloutRecord = {
					sourceIndex: item.sourceIndex,
					status: 'error',
					error: (err as Error).message,
					latencyMs,
					model: args.model,
				};
				fs.appendFileSync(rawPath, JSON.stringify(rec) + '\n', 'utf8');
				console.error(
					`  ! [${completed}/${pending.length}] #${item.sourceIndex} ERROR: ${(err as Error).message} ${latencyMs}ms`
				);
			}
		}
	};

	const workerCount = Math.min(args.concurrency, Math.max(1, pending.length));
	await Promise.all(Array.from({ length: workerCount }, () => worker()));

	if (stoppedEarly) {
		console.log(`→ Stopped early after reaching targetPairs=${args.targetPairs} (${collectedPairs} collected).`);
	}

	packOnPolicyDataset(outDir, rawPath, args);
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
