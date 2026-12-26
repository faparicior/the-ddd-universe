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
	type RawGeneratedRecord,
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

interface EvalItem {
	id: string;
	suite: 'human' | 'ood';
	expectedKind: 'value_object' | 'non_vo';
	language: string;
	style: string;
	prompt: string;
}

interface ItemResult {
	id: string;
	suite: 'human' | 'ood';
	expectedKind: 'value_object' | 'non_vo';
	latencyMs: number;
	astPass: boolean;
	compilePass: boolean;
	testPass: boolean;
	overTriggered: boolean;
	allGreen: boolean;
	violations: Violation[];
}

interface EvalReport {
	label: string;
	model: string;
	baseUrl: string;
	suite: string;
	timestamp: string;
	sandboxActive: { tsc: boolean; vitest: boolean };
	summary: {
		total: number;
		voCount: number;
		negCount: number;
		voCompileRate: number;
		voAstRate: number;
		voTestRate: number;
		voAllGreenRate: number;
		negNoOverTriggerRate: number;
		negCompileRate: number;
		avgLatencyMs: number;
	};
	results: ItemResult[];
}

const SCRIPT_DIR = path.dirname(new URL(import.meta.url).pathname);
const VALIDATOR_CACHE_DIR = path.join(SCRIPT_DIR, 'sandbox', '.tmp');
const HUMAN_EVAL_PATH = path.join(SCRIPT_DIR, 'eval-human.vo.jsonl');

function parseArgs(): {
	mode: 'eval' | 'compare';
	model: string;
	baseUrl?: string;
	outDir?: string;
	label: string;
	suite: 'human' | 'ood' | 'all';
	limit?: number;
	skipSandbox: boolean;
	skipTests: boolean;
	noThinking: boolean;
	concurrency: number;
	timeoutMs: number;
	compareFiles?: [string, string];
} {
	const args = process.argv.slice(2);
	let mode: 'eval' | 'compare' = 'eval';
	let model = '';
	let baseUrl: string | undefined;
	let outDir: string | undefined;
	let label = 'model';
	let suite: 'human' | 'ood' | 'all' = 'human';
	let limit: number | undefined;
	let skipSandbox = false;
	let skipTests = false;
	let noThinking = false;
	let concurrency = 4;
	let timeoutMs = 420_000;
	let compareFiles: [string, string] | undefined;

	for (let i = 0; i < args.length; i++) {
		if (args[i] === '--compare' && args[i + 1] && args[i + 2]) {
			mode = 'compare';
			compareFiles = [args[++i], args[++i]];
		} else if (args[i] === '--model' && args[i + 1]) {
			model = args[++i];
		} else if (args[i] === '--base-url' && args[i + 1]) {
			baseUrl = args[++i];
		} else if (args[i] === '--out-dir' && args[i + 1]) {
			outDir = args[++i];
		} else if (args[i] === '--label' && args[i + 1]) {
			label = args[++i];
		} else if (args[i] === '--suite' && args[i + 1]) {
			const val = args[++i];
			if (val !== 'human' && val !== 'ood' && val !== 'all') {
				throw new Error(`Invalid --suite "${val}" (use human, ood, or all)`);
			}
			suite = val;
		} else if (args[i] === '--limit' && args[i + 1]) {
			limit = Number(args[++i]);
		} else if (args[i] === '--skip-sandbox') {
			skipSandbox = true;
		} else if (args[i] === '--skip-tests') {
			skipTests = true;
		} else if (args[i] === '--no-thinking') {
			noThinking = true;
		} else if (args[i] === '--concurrency' && args[i + 1]) {
			const parsed = Number(args[++i]);
			if (!Number.isInteger(parsed) || parsed < 1) {
				throw new Error(`Invalid --concurrency "${parsed}" (use a positive integer)`);
			}
			concurrency = parsed;
		} else if (args[i] === '--timeout-ms' && args[i + 1]) {
			const parsed = Number(args[++i]);
			if (!Number.isFinite(parsed) || parsed < 1000) {
				throw new Error(`Invalid --timeout-ms "${parsed}" (use >= 1000)`);
			}
			timeoutMs = Math.round(parsed);
		}
	}

	return {
		mode,
		model,
		baseUrl,
		outDir,
		label,
		suite,
		limit,
		skipSandbox,
		skipTests,
		noThinking,
		concurrency,
		timeoutMs,
		compareFiles,
	};
}

function extractCodeAndTests(rawReply: string, fallbackId: string): {
	filePath: string;
	code: string;
	tests: string;
} {
	// Strip <think> blocks if the evaluated model is a reasoning model
	const cleaned = rawReply.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();

	// Try to parse explicit File: `...` header
	const fileMatch = cleaned.match(/File:\s*`([^`]+\.ts)`/i);
	const filePath = fileMatch?.[1] || `src/domain/value-objects/${fallbackId}.ts`;

	// Extract all fenced TS/JS code blocks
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

	let code = blocks[0];
	let tests = '';
	if (blocks.length >= 2) {
		const testIdx = blocks.findIndex((b, idx) => idx > 0 && isTestBlock(b));
		if (testIdx !== -1) {
			tests = blocks[testIdx];
		} else {
			tests = blocks[1];
		}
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

function loadEvalItems(suite: 'human' | 'ood' | 'all', outDir: string): EvalItem[] {
	const items: EvalItem[] = [];

	if (suite === 'human' || suite === 'all') {
		if (!fs.existsSync(HUMAN_EVAL_PATH)) {
			throw new Error(`Human holdout not found: ${HUMAN_EVAL_PATH}`);
		}
		const lines = fs
			.readFileSync(HUMAN_EVAL_PATH, 'utf8')
			.split('\n')
			.map((l) => l.trim())
			.filter(Boolean);
		for (const line of lines) {
			const row = JSON.parse(line) as {
				id: string;
				expectedKind: 'value_object' | 'non_vo';
				language: string;
				style: string;
				prompt: string;
			};
			items.push({ ...row, suite: 'human' });
		}
	}

	if (suite === 'ood' || suite === 'all') {
		const oodEvalPath = path.join(outDir, 'vo-verified.eval_ood.jsonl');
		if (!fs.existsSync(oodEvalPath)) {
			throw new Error(
				`OOD eval file not found: ${oodEvalPath}. Run generation & verify on --split eval_ood first.`
			);
		}
		const lines = fs
			.readFileSync(oodEvalPath, 'utf8')
			.split('\n')
			.map((l) => l.trim())
			.filter(Boolean);
		for (const line of lines) {
			const row = JSON.parse(line) as RawGeneratedRecord;
			items.push({
				id: row.seedId,
				suite: 'ood',
				expectedKind: 'value_object',
				language: row.metadata.promptLanguage,
				style: row.metadata.promptStyle,
				prompt: row.prompt,
			});
		}
	}

	return items;
}

function pct(num: number, den: number): number {
	return den > 0 ? Number(((num / den) * 100).toFixed(1)) : 0;
}

function printComparison(fileA: string, fileB: string): void {
	const a = JSON.parse(fs.readFileSync(fileA, 'utf8')) as EvalReport;
	const b = JSON.parse(fs.readFileSync(fileB, 'utf8')) as EvalReport;

	const fmtDelta = (va: number, vb: number, suffix = '%') => {
		const diff = Number((vb - va).toFixed(1));
		const sign = diff > 0 ? '+' : '';
		return `${sign}${diff}${suffix}`;
	};

	console.log(`\n### Evaluation Comparison: ${a.label} (${a.model}) vs. ${b.label} (${b.model})\n`);
	console.log(`| Metric | ${a.label} | ${b.label} | Delta |`);
	console.log(`| --- | ---: | ---: | ---: |`);
	console.log(`| VO Compile (\`tsc --noEmit\`) | ${a.summary.voCompileRate}% | ${b.summary.voCompileRate}% | ${fmtDelta(a.summary.voCompileRate, b.summary.voCompileRate)} |`);
	console.log(`| VO AST Pass (\`VO-000..008\`) | ${a.summary.voAstRate}% | ${b.summary.voAstRate}% | ${fmtDelta(a.summary.voAstRate, b.summary.voAstRate)} |`);
	console.log(`| VO Unit Tests (\`vitest\`) | ${a.summary.voTestRate}% | ${b.summary.voTestRate}% | ${fmtDelta(a.summary.voTestRate, b.summary.voTestRate)} |`);
	console.log(`| **VO All-Green (Compile + AST + Tests)** | **${a.summary.voAllGreenRate}%** | **${b.summary.voAllGreenRate}%** | **${fmtDelta(a.summary.voAllGreenRate, b.summary.voAllGreenRate)}** |`);
	if (a.summary.negCount > 0 || b.summary.negCount > 0) {
		console.log(`| Negatives: No VO Over-Trigger | ${a.summary.negNoOverTriggerRate}% | ${b.summary.negNoOverTriggerRate}% | ${fmtDelta(a.summary.negNoOverTriggerRate, b.summary.negNoOverTriggerRate)} |`);
		console.log(`| Negatives: Compile (\`tsc\`) | ${a.summary.negCompileRate}% | ${b.summary.negCompileRate}% | ${fmtDelta(a.summary.negCompileRate, b.summary.negCompileRate)} |`);
	}
	console.log(`| Avg Latency | ${a.summary.avgLatencyMs} ms | ${b.summary.avgLatencyMs} ms | ${fmtDelta(a.summary.avgLatencyMs, b.summary.avgLatencyMs, ' ms')} |\n`);
}

async function main(): Promise<void> {
	const args = parseArgs();
	if (args.mode === 'compare' && args.compareFiles) {
		printComparison(args.compareFiles[0], args.compareFiles[1]);
		return;
	}

	if (!args.model) {
		throw new Error(
			'Missing --model <model-id>. Example:\n' +
			'  npm run dataset:vo:eval -- --model qwen2.5-coder-7b --label base --suite human'
		);
	}

	const baseCfg = loadTeacherConfig();
	const cfg: TeacherConfig = {
		...baseCfg,
		provider: {
			...baseCfg.provider,
			baseUrl: parseBaseUrls(args.baseUrl || process.env.DATASET_BASE_URL || baseCfg.provider.baseUrl)[0],
		},
	};

	const sandboxTools: SandboxAvailability = args.skipSandbox
		? { tscPath: null, vitestPath: null }
		: detectSandboxTools();

	const outDir = resolveOutDir(args.outDir);
	const validateAst = await loadStandaloneValidator();
	let items = loadEvalItems(args.suite, outDir);
	if (args.limit) items = items.slice(0, args.limit);

	const endpoints = parseBaseUrls(args.baseUrl || cfg.provider.baseUrl);
	console.log(
		`→ Evaluating "${args.label}" (${args.model}) on ${items.length} prompts [suite=${args.suite}, concurrency=${args.concurrency}, timeout=${Math.round(args.timeoutMs / 1000)}s]`
	);
	const results: ItemResult[] = new Array(items.length);
	let cursor = 0;
	let completed = 0;

	const worker = async () => {
		while (true) {
			const i = cursor++;
			if (i >= items.length) break;
			const item = items[i];
			const t0 = Date.now();
			try {
				const reply = await callChatCompletion(
					cfg,
					args.model,
					[
						{ role: 'system', content: cfg.qloraExport.systemPrompt },
						{ role: 'user', content: item.prompt },
					],
					0.0,
					cfg.codeGen.maxTokens,
					{
						enableThinking: args.noThinking ? false : undefined,
						timeoutMs: args.timeoutMs,
						baseUrl: endpoints[i % endpoints.length],
					}
				);
				const latencyMs = Date.now() - t0;
				const { filePath, code, tests } = extractCodeAndTests(reply, item.id);

				const astViolations = item.expectedKind === 'value_object' ? validateAst(code, filePath) : [];
				const sandboxViolations = args.skipSandbox
					? []
					: await runSandboxChecksAsync({
							seedId: item.id,
							filePath,
							code,
							tests,
							tools: sandboxTools,
							runTests: !args.skipTests,
						});

				const compilePass = !sandboxViolations.some((v) => v.rule === 'TS-COMPILE');
				const testPass = compilePass && !sandboxViolations.some((v) => v.rule === 'UNIT-TEST');
				const astPass = astViolations.length === 0;
				const overTriggered = item.expectedKind === 'non_vo' && looksLikeVoOverTrigger(code);

				const allGreen =
					item.expectedKind === 'value_object'
						? astPass && compilePass && testPass
						: !overTriggered && compilePass && testPass;

				results[i] = {
					id: item.id,
					suite: item.suite,
					expectedKind: item.expectedKind,
					latencyMs,
					astPass,
					compilePass,
					testPass,
					overTriggered,
					allGreen,
					violations: [...astViolations, ...sandboxViolations],
				};

				completed++;
				const badge = allGreen ? '✓' : '✗';
				console.log(`  ${badge} [${completed}/${items.length}] ${item.id} (${item.expectedKind}) ${latencyMs}ms`);
			} catch (err) {
				const latencyMs = Date.now() - t0;
				results[i] = {
					id: item.id,
					suite: item.suite,
					expectedKind: item.expectedKind,
					latencyMs,
					astPass: false,
					compilePass: false,
					testPass: false,
					overTriggered: false,
					allGreen: false,
					violations: [{ rule: 'EVAL-ERROR', message: (err as Error).message }],
				};
				completed++;
				console.error(`  ✗ [${completed}/${items.length}] ${item.id} error: ${(err as Error).message}`);
			}
		}
	};

	const workerCount = Math.min(args.concurrency, Math.max(1, items.length));
	await Promise.all(Array.from({ length: workerCount }, () => worker()));

	const voResults = results.filter((r) => r.expectedKind === 'value_object');
	const negResults = results.filter((r) => r.expectedKind === 'non_vo');
	const avgLatencyMs =
		results.length > 0
			? Math.round(results.reduce((sum, r) => sum + r.latencyMs, 0) / results.length)
			: 0;

	const report: EvalReport = {
		label: args.label,
		model: args.model,
		baseUrl: cfg.provider.baseUrl,
		suite: args.suite,
		timestamp: new Date().toISOString(),
		sandboxActive: {
			tsc: Boolean(sandboxTools.tscPath),
			vitest: Boolean(!args.skipTests && sandboxTools.vitestPath),
		},
		summary: {
			total: results.length,
			voCount: voResults.length,
			negCount: negResults.length,
			voCompileRate: pct(voResults.filter((r) => r.compilePass).length, voResults.length),
			voAstRate: pct(voResults.filter((r) => r.astPass).length, voResults.length),
			voTestRate: pct(voResults.filter((r) => r.testPass).length, voResults.length),
			voAllGreenRate: pct(voResults.filter((r) => r.allGreen).length, voResults.length),
			negNoOverTriggerRate: pct(negResults.filter((r) => !r.overTriggered).length, negResults.length),
			negCompileRate: pct(negResults.filter((r) => r.compilePass).length, negResults.length),
			avgLatencyMs,
		},
		results,
	};

	const safeLabel = args.label.replace(/[^a-z0-9_-]/gi, '_');
	const outFile = path.join(outDir, `eval-${safeLabel}-${args.suite}.json`);
	fs.mkdirSync(outDir, { recursive: true });
	fs.writeFileSync(outFile, JSON.stringify(report, null, 2) + '\n', 'utf8');

	console.log(`\n✓ Eval "${args.label}" (${args.suite}) saved → ${path.relative(process.cwd(), outFile)}`);
	console.log(
		`  VO All-Green: ${report.summary.voAllGreenRate}% (tsc: ${report.summary.voCompileRate}%, AST: ${report.summary.voAstRate}%, vitest: ${report.summary.voTestRate}%)`
	);
	if (negResults.length > 0) {
		console.log(
			`  Negatives:    ${report.summary.negNoOverTriggerRate}% no over-trigger | ${report.summary.negCompileRate}% compile`
		);
	}
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
