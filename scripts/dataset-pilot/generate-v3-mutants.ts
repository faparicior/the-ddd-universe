import fs from 'node:fs';
import path from 'node:path';
import {
	callChatCompletion,
	loadTeacherConfig,
	parseBaseUrls,
	resolveOutDir,
} from './run-vo-generation';
import {
	detectSandboxTools,
	runSandboxChecksAsync,
	type SandboxAvailability,
} from './sandbox-check';

interface ChatMessage {
	role: 'system' | 'user' | 'assistant';
	content: string;
}

interface RawRow {
	messages: ChatMessage[];
}

type MutationOperator =
	| 'boundary_lt_lte'
	| 'boundary_gt_gte'
	| 'drop_is_finite'
	| 'drop_is_integer'
	| 'drop_trim'
	| 'drop_case_norm'
	| 'drop_freeze';

interface VerifiedMutant {
	id: string;
	split: 'train' | 'valid';
	sourceIndex: number;
	operator: MutationOperator;
	filePath: string;
	userPrompt: string;
	originalCode: string;
	mutatedCode: string;
	referenceTests: string;
	failingTestMessage: string;
}

interface FamilyRow {
	messages: ChatMessage[];
	_meta: {
		family: 'C_prediction' | 'D_counterexample';
		operator: MutationOperator;
		mutantId: string;
		teacher: string;
		split: 'train' | 'valid';
		estTokens: number;
	};
}

function parseArgs(): {
	outDir?: string;
	limitTrain: number;
	limitValid: number;
	maxMutantsPerVo: number;
	concurrency: number;
	mutantsOnly: boolean;
	generateCd: boolean;
	useExistingMutants: boolean;
	append: boolean;
	start: number;
	count?: number;
	validStart: number;
	validCount?: number;
	baseUrl?: string;
	model: string;
	timeoutMs: number;
	omitEnableThinking: boolean;
} {
	const args = process.argv.slice(2);
	let outDir: string | undefined;
	let limitTrain = 200;
	let limitValid = 30;
	let maxMutantsPerVo = 2;
	let concurrency = 8;
	let generateCd = false;
	let mutantsOnly = true;
	let useExistingMutants = false;
	let append = false;
	let start = 0;
	let count: number | undefined;
	let validStart = 0;
	let validCount: number | undefined;
	let baseUrl: string | undefined;
	let model = 'qwen-4-35b';
	let timeoutMs = 120_000;
	let omitEnableThinking = false;

	for (let i = 0; i < args.length; i++) {
		if (args[i] === '--out-dir' && args[i + 1]) {
			outDir = args[++i];
		} else if (args[i] === '--limit-train' && args[i + 1]) {
			limitTrain = Number(args[++i]);
		} else if (args[i] === '--limit-valid' && args[i + 1]) {
			limitValid = Number(args[++i]);
		} else if (args[i] === '--max-mutants-per-vo' && args[i + 1]) {
			maxMutantsPerVo = Number(args[++i]);
		} else if (args[i] === '--concurrency' && args[i + 1]) {
			concurrency = Number(args[++i]);
		} else if (args[i] === '--generate-cd') {
			generateCd = true;
			mutantsOnly = false;
		} else if (args[i] === '--mutants-only') {
			mutantsOnly = true;
			generateCd = false;
		} else if (args[i] === '--use-existing-mutants') {
			useExistingMutants = true;
		} else if (args[i] === '--append') {
			append = true;
		} else if (args[i] === '--start' && args[i + 1]) {
			start = Number(args[++i]);
		} else if (args[i] === '--count' && args[i + 1]) {
			count = Number(args[++i]);
		} else if (args[i] === '--valid-start' && args[i + 1]) {
			validStart = Number(args[++i]);
		} else if (args[i] === '--valid-count' && args[i + 1]) {
			validCount = Number(args[++i]);
		} else if (args[i] === '--base-url' && args[i + 1]) {
			baseUrl = args[++i];
		} else if (args[i] === '--model' && args[i + 1]) {
			model = args[++i];
		} else if (args[i] === '--timeout-ms' && args[i + 1]) {
			timeoutMs = Number(args[++i]);
		} else if (args[i] === '--omit-enable-thinking') {
			omitEnableThinking = true;
		}
	}
	return {
		outDir,
		limitTrain,
		limitValid,
		maxMutantsPerVo,
		concurrency,
		mutantsOnly,
		generateCd,
		useExistingMutants,
		append,
		start,
		count,
		validStart,
		validCount,
		baseUrl,
		model,
		timeoutMs,
		omitEnableThinking,
	};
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

function estimateTokens(messages: ChatMessage[]): number {
	const totalChars = messages.reduce((sum, m) => sum + m.content.length, 0);
	return Math.ceil(totalChars / 3.5) + messages.length * 8;
}

function splitAssistant(content: string): {
	filePath: string;
	code: string;
	tests: string;
	isVo: boolean;
} | null {
	const fileRe = /File:\s*`([^`]+\.ts)`/gi;
	const matches: string[] = [];
	let fm: RegExpExecArray | null;
	while ((fm = fileRe.exec(content)) !== null) {
		matches.push(fm[1]);
	}
	const implFile = matches.find((f) => !/\.(?:test|spec)\.ts$/i.test(f));
	const filePath = implFile || matches[0] || '';

	const blockRe = /```(?:ts|typescript|tsx)?\s*\n([\s\S]*?)```/gi;
	const blocks: string[] = [];
	let m: RegExpExecArray | null;
	while ((m = blockRe.exec(content)) !== null) {
		const body = m[1].trim();
		if (body) blocks.push(body);
	}
	if (blocks.length === 0) return null;

	const isTestBlock = (src: string) =>
		/\b(describe|it|test)\s*\(/.test(src) && /\bexpect\s*\(/.test(src);

	const testIdx = blocks.findIndex((b) => isTestBlock(b));
	const codeIdx = blocks.findIndex((b, idx) => idx !== testIdx && !isTestBlock(b));
	if (codeIdx === -1 || testIdx === -1 || !filePath) return null;

	const code = blocks[codeIdx];
	const tests = blocks[testIdx];
	const isVo =
		/domain\/value-objects\//.test(filePath) ||
		(/private\s+constructor\s*\(/.test(code) && /static\s+(create|from|fromData|of)\s*\(/.test(code));
	if (!isVo) return null;

	return { filePath, code, tests, isVo };
}

function generateCandidates(code: string): { operator: MutationOperator; mutated: string }[] {
	const out: { operator: MutationOperator; mutated: string }[] = [];

	// 1. boundary < <-> <= inside if(...)
	const ltIf = code.match(/if\s*\([^)\n]*[^<>=!](<=|<)[^<>=][^)\n]*\)/);
	if (ltIf) {
		const next = code.replace(
			/(if\s*\([^)\n]*[^<>=!])(<=|<)([^<>=][^)\n]*\))/,
			(_, pre: string, op: string, post: string) => `${pre}${op === '<=' ? '<' : '<='}${post}`
		);
		if (next !== code) out.push({ operator: 'boundary_lt_lte', mutated: next });
	}

	// 2. boundary > <-> >= inside if(...)
	const gtIf = code.match(/if\s*\([^)\n]*[^<>=!](>=|>)[^<>=][^)\n]*\)/);
	if (gtIf) {
		const next = code.replace(
			/(if\s*\([^)\n]*[^<>=!])(>=|>)([^<>=][^)\n]*\))/,
			(_, pre: string, op: string, post: string) => `${pre}${op === '>=' ? '>' : '>='}${post}`
		);
		if (next !== code) out.push({ operator: 'boundary_gt_gte', mutated: next });
	}

	// 3. drop !Number.isFinite(x)
	if (/!\s*Number\.isFinite\s*\([^)]+\)/.test(code)) {
		const next = code.replace(/!\s*Number\.isFinite\s*\([^)]+\)/, 'false');
		if (next !== code) out.push({ operator: 'drop_is_finite', mutated: next });
	}

	// 4. drop !Number.isInteger(x)
	if (/!\s*Number\.isInteger\s*\([^)]+\)/.test(code)) {
		const next = code.replace(/!\s*Number\.isInteger\s*\([^)]+\)/, 'false');
		if (next !== code) out.push({ operator: 'drop_is_integer', mutated: next });
	}

	// 5. drop .trim()
	if (/\.trim\s*\(\s*\)/.test(code)) {
		const next = code.replace(/\.trim\s*\(\s*\)/, '');
		if (next !== code) out.push({ operator: 'drop_trim', mutated: next });
	}

	// 6. drop .toLowerCase() / .toUpperCase()
	if (/\.(?:toLowerCase|toUpperCase)\s*\(\s*\)/.test(code)) {
		const next = code.replace(/\.(?:toLowerCase|toUpperCase)\s*\(\s*\)/, '');
		if (next !== code) out.push({ operator: 'drop_case_norm', mutated: next });
	}

	// 7. drop Object.freeze(this)
	if (/Object\.freeze\s*\(\s*this\s*\)\s*;?/.test(code)) {
		const next = code.replace(/Object\.freeze\s*\(\s*this\s*\)\s*;?/, '// mutation: removed Object.freeze(this)');
		if (next !== code) out.push({ operator: 'drop_freeze', mutated: next });
	}

	return out;
}

function extractFirstTsBlock(raw: string): string {
	const m = raw.match(/```(?:ts|typescript|tsx)?\s*\n([\s\S]*?)```/i);
	return m ? m[1].trim() : raw.trim();
}

async function buildMutantsForSplit(
	split: 'train' | 'valid',
	filePath: string,
	limit: number,
	maxMutantsPerVo: number,
	sandboxTools: SandboxAvailability,
	concurrency: number
): Promise<VerifiedMutant[]> {
	const rows = readJsonl<RawRow>(filePath);
	const parsedInputs: {
		sourceIndex: number;
		userPrompt: string;
		filePath: string;
		code: string;
		tests: string;
	}[] = [];

	for (let i = 0; i < rows.length && parsedInputs.length < limit; i++) {
		const user = rows[i].messages.find((m) => m.role === 'user')?.content ?? '';
		const asst = rows[i].messages.find((m) => m.role === 'assistant')?.content ?? '';
		const parsed = splitAssistant(asst);
		if (!user || !parsed) continue;
		parsedInputs.push({
			sourceIndex: i,
			userPrompt: user,
			filePath: parsed.filePath,
			code: parsed.code,
			tests: parsed.tests,
		});
	}

	console.log(`→ Stage 1 (${split}): testing surgical mutants across ${parsedInputs.length} VOs (concurrency=${concurrency})`);

	const results: VerifiedMutant[][] = new Array(parsedInputs.length).fill([]);
	let cursor = 0;
	let verifiedCount = 0;
	let testedCount = 0;

	const worker = async () => {
		while (true) {
			const idx = cursor++;
			if (idx >= parsedInputs.length) break;
			const item = parsedInputs[idx];
			const candidates = generateCandidates(item.code);
			const kept: VerifiedMutant[] = [];

			for (const cand of candidates) {
				if (kept.length >= maxMutantsPerVo) break;
				testedCount++;
				const violations = await runSandboxChecksAsync({
					seedId: `mut-${split}-${item.sourceIndex}-${cand.operator}`,
					filePath: item.filePath,
					code: cand.mutated,
					tests: item.tests,
					tools: sandboxTools,
					runTests: true,
				});
				const hasCompileErr = violations.some((v) => v.rule === 'TS-COMPILE');
				const unitFail = violations.find((v) => v.rule === 'UNIT-TEST');
				if (!hasCompileErr && unitFail) {
					kept.push({
						id: `mut-${split}-${item.sourceIndex}-${cand.operator}`,
						split,
						sourceIndex: item.sourceIndex,
						operator: cand.operator,
						filePath: item.filePath,
						userPrompt: item.userPrompt,
						originalCode: item.code,
						mutatedCode: cand.mutated,
						referenceTests: item.tests,
						failingTestMessage: unitFail.message.slice(0, 400),
					});
					verifiedCount++;
				}
			}
			results[idx] = kept;
		}
	};

	await Promise.all(
		Array.from({ length: Math.min(concurrency, Math.max(1, parsedInputs.length)) }, () => worker())
	);

	const flat = results.flat();
	const byOp: Record<string, number> = {};
	for (const m of flat) byOp[m.operator] = (byOp[m.operator] || 0) + 1;
	console.log(`  ✓ Stage 1 (${split}): ${verifiedCount} killed mutants from ${testedCount} attempts | ops=${JSON.stringify(byOp)}`);
	return flat;
}

async function generateFamiliesCd(
	split: 'train' | 'valid',
	mutants: VerifiedMutant[],
	outDir: string,
	sandboxTools: SandboxAvailability,
	baseUrls: string[],
	model: string,
	concurrency: number,
	timeoutMs: number,
	append: boolean,
	omitEnableThinking: boolean
): Promise<void> {
	const baseCfg = loadTeacherConfig();
	const sys = baseCfg.qloraExport.systemPrompt;

	const predictRows: FamilyRow[] = [];
	const counterRows: FamilyRow[] = [];
	let cursor = 0;

	const worker = async () => {
		while (true) {
			const idx = cursor++;
			if (idx >= mutants.length) break;
			const m = mutants[idx];
			const endpoint = baseUrls[idx % baseUrls.length];

			// Family C: Behavior prediction on buggy mutant
			const predUser = [
				'Review this TypeScript Value Object against its requirement and predict the exact runtime defect:',
				'',
				m.userPrompt,
				'',
				`File: \`${m.filePath}\``,
				'```ts',
				m.mutatedCode,
				'```',
				'',
				'Explain concisely: (1) one concrete input that exposes the bug, (2) what the buggy code actually does vs. what the requirement expects, and (3) the minimal fix.',
			].join('\n');

			try {
				const predReply = await callChatCompletion(
					{ ...baseCfg, provider: { ...baseCfg.provider, baseUrl: endpoint } },
					model,
					[
						{ role: 'system', content: sys },
						{ role: 'user', content: predUser },
					],
					0.2,
					omitEnableThinking ? 4096 : 1024,
					{
						enableThinking: omitEnableThinking ? undefined : false,
						timeoutMs,
						baseUrl: endpoint,
					}
				);
				if (predReply.trim().length >= 60) {
					const messages: ChatMessage[] = [
						{ role: 'system', content: sys },
						{ role: 'user', content: predUser },
						{ role: 'assistant', content: predReply.trim() },
					];
					predictRows.push({
						messages,
						_meta: {
							family: 'C_prediction',
							operator: m.operator,
							mutantId: m.id,
							teacher: model,
							split,
							estTokens: estimateTokens(messages),
						},
					});
				}
			} catch {
				// Skip transient error
			}

			// Family D: Counterexample Vitest test (must FAIL on mutant AND PASS on reference!)
			const ctrUser = [
				'Write a concise Vitest test file that exposes the bug in this TypeScript Value Object relative to its requirement:',
				'',
				m.userPrompt,
				'',
				`File: \`${m.filePath}\``,
				'```ts',
				m.mutatedCode,
				'```',
				'',
				'Return ONLY a single ```ts Vitest code block importing the Value Object from its sibling file.',
			].join('\n');

			try {
				const ctrReply = await callChatCompletion(
					{ ...baseCfg, provider: { ...baseCfg.provider, baseUrl: endpoint } },
					model,
					[
						{ role: 'system', content: sys },
						{ role: 'user', content: ctrUser },
					],
					0.2,
					omitEnableThinking ? 4096 : 1536,
					{
						enableThinking: omitEnableThinking ? undefined : false,
						timeoutMs,
						baseUrl: endpoint,
					}
				);
				const testCode = extractFirstTsBlock(ctrReply);
				const refViol = await runSandboxChecksAsync({
					seedId: `${m.id}-ref`,
					filePath: m.filePath,
					code: m.originalCode,
					tests: testCode,
					tools: sandboxTools,
					runTests: true,
				});
				const mutViol = await runSandboxChecksAsync({
					seedId: `${m.id}-mut`,
					filePath: m.filePath,
					code: m.mutatedCode,
					tests: testCode,
					tools: sandboxTools,
					runTests: true,
				});
				const passesRef = refViol.length === 0;
				const killsMut =
					!mutViol.some((v) => v.rule === 'TS-COMPILE') &&
					mutViol.some((v) => v.rule === 'UNIT-TEST');
				if (passesRef && killsMut) {
					const asstContent = `\`\`\`ts\n${testCode}\n\`\`\``;
					const messages: ChatMessage[] = [
						{ role: 'system', content: sys },
						{ role: 'user', content: ctrUser },
						{ role: 'assistant', content: asstContent },
					];
					counterRows.push({
						messages,
						_meta: {
							family: 'D_counterexample',
							operator: m.operator,
							mutantId: m.id,
							teacher: model,
							split,
							estTokens: estimateTokens(messages),
						},
					});
				}
			} catch {
				// Skip transient error
			}
		}
	};

	await Promise.all(
		Array.from({ length: Math.min(concurrency, Math.max(1, mutants.length)) }, () => worker())
	);

	const cPath = path.join(outDir, `v3-family-c-predict.${split}.jsonl`);
	const dPath = path.join(outDir, `v3-family-d-counterexample.${split}.jsonl`);
	const finalC = append ? [...readJsonl<FamilyRow>(cPath), ...predictRows] : predictRows;
	const finalD = append ? [...readJsonl<FamilyRow>(dPath), ...counterRows] : counterRows;
	writeJsonl(cPath, finalC);
	writeJsonl(dPath, finalD);
	console.log(`  ✓ Stage 2 (${split}, teacher=${model}, append=${append}): +C=${predictRows.length} (total ${finalC.length}), +D=${counterRows.length} (total ${finalD.length})`);
}

async function main(): Promise<void> {
	const args = parseArgs();
	const outDir = resolveOutDir(args.outDir);
	const sandboxTools = detectSandboxTools();
	if (!sandboxTools.tscPath || !sandboxTools.vitestPath) {
		throw new Error('Sandbox tools (tsc / vitest) not found. Run `npm run dataset:vo:sandbox:install`.');
	}

	let trainMutants: VerifiedMutant[];
	let validMutants: VerifiedMutant[];
	if (args.useExistingMutants) {
		trainMutants = readJsonl<VerifiedMutant>(path.join(outDir, 'v3-mutants.train.jsonl'));
		validMutants = readJsonl<VerifiedMutant>(path.join(outDir, 'v3-mutants.valid.jsonl'));
		console.log(`→ Loaded existing mutant bank: train=${trainMutants.length}, valid=${validMutants.length}`);
	} else {
		trainMutants = await buildMutantsForSplit(
			'train',
			path.join(outDir, 'vo-train-final.jsonl'),
			args.limitTrain,
			args.maxMutantsPerVo,
			sandboxTools,
			args.concurrency
		);
		validMutants = await buildMutantsForSplit(
			'valid',
			path.join(outDir, 'vo-valid-final.jsonl'),
			args.limitValid,
			args.maxMutantsPerVo,
			sandboxTools,
			args.concurrency
		);
		writeJsonl(path.join(outDir, 'v3-mutants.train.jsonl'), trainMutants);
		writeJsonl(path.join(outDir, 'v3-mutants.valid.jsonl'), validMutants);
		console.log(`✓ Saved mutant bank → v3-mutants.train.jsonl (${trainMutants.length}), v3-mutants.valid.jsonl (${validMutants.length})`);
	}

	if (args.generateCd && !args.mutantsOnly) {
		const baseUrls = parseBaseUrls(args.baseUrl || loadTeacherConfig().provider.baseUrl);
		const trainSlice = trainMutants.slice(args.start, args.count !== undefined ? args.start + args.count : undefined);
		const validSlice = validMutants.slice(args.validStart, args.validCount !== undefined ? args.validStart + args.validCount : undefined);
		console.log(`→ Stage 2 slices: train[${args.start}..${args.start + trainSlice.length}] (${trainSlice.length}), valid[${args.validStart}..${args.validStart + validSlice.length}] (${validSlice.length})`);
		await generateFamiliesCd('train', trainSlice, outDir, sandboxTools, baseUrls, args.model, args.concurrency, args.timeoutMs, args.append, args.omitEnableThinking);
		await generateFamiliesCd('valid', validSlice, outDir, sandboxTools, baseUrls, args.model, args.concurrency, args.timeoutMs, args.append, args.omitEnableThinking);
	}
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
