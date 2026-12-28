import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
	DEFAULT_VO_SPEC,
	generateDatasetFilterScript,
	generateVoAssistantPrompt,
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
	suite: 'human' | 'ood' | 'contract';
	expectedKind: 'value_object' | 'non_vo';
	language: string;
	style: string;
	prompt: string;
	externalTests?: string;
}

interface SavedEvalOutput {
	id: string;
	suite: 'human' | 'ood' | 'contract';
	expectedKind: 'value_object' | 'non_vo';
	filePath: string;
	code: string;
	tests: string;
	rawReply: string;
}

interface ItemResult {
	id: string;
	suite: 'human' | 'ood' | 'contract';
	expectedKind: 'value_object' | 'non_vo';
	latencyMs: number;
	astPass: boolean;
	compilePass: boolean;
	testPass: boolean;
	overTriggered: boolean;
	allGreen: boolean;
	turn1AllGreen?: boolean;
	turn1CompilePass?: boolean;
	repairsAttempted?: number;
	repaired?: boolean;
	violations: Violation[];
}

interface EvalReport {
	label: string;
	model: string;
	baseUrl: string;
	suite: string;
	timestamp: string;
	maxRepairs?: number;
	systemPromptMode?: 'default' | 'spec' | 'file';
	systemPromptChars?: number;
	systemPromptEstTokens?: number;
	specObjectFreeze?: boolean;
	sandboxActive: { tsc: boolean; vitest: boolean };
	summary: {
		total: number;
		voCount: number;
		negCount: number;
		voCompileRate: number;
		voAstRate: number;
		voTestRate: number;
		voAllGreenRate: number;
		voTurn1AllGreenRate?: number;
		voRepairedCount?: number;
		negNoOverTriggerRate: number;
		negCompileRate: number;
		negTurn1CompileRate?: number;
		avgLatencyMs: number;
	};
	results: ItemResult[];
}

const SCRIPT_DIR = path.dirname(new URL(import.meta.url).pathname);
const VALIDATOR_CACHE_DIR = path.join(SCRIPT_DIR, 'sandbox', '.tmp');
const HUMAN_EVAL_PATH = path.join(SCRIPT_DIR, 'eval-human.vo.jsonl');
const CONTRACT_EVAL_PATH = path.join(SCRIPT_DIR, 'eval-contract.vo.jsonl');

function parseArgs(): {
	mode: 'eval' | 'compare';
	model: string;
	baseUrl?: string;
	outDir?: string;
	label: string;
	suite: 'human' | 'ood' | 'contract' | 'all';
	limit?: number;
	skipSandbox: boolean;
	skipTests: boolean;
	noThinking: boolean;
	saveOutputs: boolean;
	rescorePath?: string;
	withSpecPrompt: boolean;
	specObjectFreeze: boolean;
	systemPromptFile?: string;
	concurrency: number;
	timeoutMs: number;
	maxRepairs: number;
	contextLimit: number;
	compareFiles?: [string, string];
} {
	const args = process.argv.slice(2);
	let mode: 'eval' | 'compare' = 'eval';
	let model = '';
	let baseUrl: string | undefined;
	let outDir: string | undefined;
	let label = 'model';
	let suite: 'human' | 'ood' | 'contract' | 'all' = 'human';
	let limit: number | undefined;
	let skipSandbox = false;
	let skipTests = false;
	let noThinking = false;
	let saveOutputs = false;
	let rescorePath: string | undefined;
	let withSpecPrompt = false;
	let specObjectFreeze = false;
	let systemPromptFile: string | undefined;
	let concurrency = 4;
	let timeoutMs = 420_000;
	let maxRepairs = 0;
	let contextLimit = 8192;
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
			if (val !== 'human' && val !== 'ood' && val !== 'contract' && val !== 'all') {
				throw new Error(`Invalid --suite "${val}" (use human, ood, contract, or all)`);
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
		} else if (args[i] === '--save-outputs') {
			saveOutputs = true;
		} else if (args[i] === '--rescore' && args[i + 1]) {
			rescorePath = args[++i];
		} else if (args[i] === '--with-spec-prompt') {
			withSpecPrompt = true;
		} else if (args[i] === '--spec-object-freeze') {
			specObjectFreeze = true;
		} else if (args[i] === '--system-prompt-file' && args[i + 1]) {
			systemPromptFile = args[++i];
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
		} else if (args[i] === '--max-repairs' && args[i + 1]) {
			const parsed = Number(args[++i]);
			if (!Number.isInteger(parsed) || parsed < 0) {
				throw new Error(`Invalid --max-repairs "${parsed}" (use an integer >= 0)`);
			}
			maxRepairs = parsed;
		} else if (args[i] === '--context-limit' && args[i + 1]) {
			const parsed = Number(args[++i]);
			if (!Number.isInteger(parsed) || parsed < 2048) {
				throw new Error(`Invalid --context-limit "${parsed}" (use an integer >= 2048)`);
			}
			contextLimit = parsed;
		}
	}

	if (withSpecPrompt && systemPromptFile) {
		throw new Error('Cannot combine --with-spec-prompt and --system-prompt-file.');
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
		saveOutputs,
		rescorePath,
		withSpecPrompt,
		specObjectFreeze,
		systemPromptFile,
		concurrency,
		timeoutMs,
		maxRepairs,
		contextLimit,
		compareFiles,
	};
}

function buildSpecSystemPrompt(includeObjectFreeze = false): string {
	const spec = includeObjectFreeze
		? { ...DEFAULT_VO_SPEC, objectFreeze: true }
		: DEFAULT_VO_SPEC;
	const base = generateVoAssistantPrompt(spec, 'en', 'ts').replace(/\n\n## Task\n[\s\S]*$/, '');
	return `${base}

## Output format
- Start with \`File: \\\`src/<context>/domain/value-objects/<kebab-case>.ts\\\`\`.
- Immediately follow with a single \`\`\`ts fenced code block containing ONLY the Value Object class (do NOT print a directory tree or separate exception files before it; import domain exceptions from \`../exceptions/<error-name>-error.ts\` and do NOT declare \`*Error\` classes inline).
- Only include a second \`\`\`ts block under \`Tests:\` when unit tests are requested.`;
}

function stripThinking(rawReply: string): string {
	// Strip complete <think>...</think> blocks AND any leading fragment before </think>
	// (when Qwen3.5's generation prompt pre-fills "<think>\n" without a reasoning parser).
	return rawReply
		.replace(/<think>[\s\S]*?<\/think>/gi, '')
		.replace(/^[\s\S]*?<\/think>/i, '')
		.trim();
}

function sanitizeViolationMessage(msg: string): string {
	return msg
		.replace(/file:\/\/\/[^\s]*\/sandbox\/\.tmp\/[^/\s]+\//g, '')
		.replace(/\/[^\s]*\/sandbox\/\.tmp\/[^/\s]+\//g, '')
		.trim();
}

function formatRepairFeedback(violations: Violation[]): string {
	const MAX_ITEMS = 6;
	const MAX_ITEM_CHARS = 450;
	const MAX_TOTAL_CHARS = 1600;
	const lines: string[] = [];
	let totalChars = 0;

	for (let idx = 0; idx < Math.min(violations.length, MAX_ITEMS); idx++) {
		const v = violations[idx];
		const cleaned = sanitizeViolationMessage(v.message);
		const clipped =
			cleaned.length > MAX_ITEM_CHARS
				? `${cleaned.slice(0, MAX_ITEM_CHARS)}...`
				: cleaned;
		const entry = `${idx + 1}. [${v.rule}] ${clipped}`;
		if (totalChars + entry.length > MAX_TOTAL_CHARS && lines.length > 0) break;
		lines.push(entry);
		totalChars += entry.length;
	}

	return [
		'The automated checks (TypeScript / Vitest / architecture validator) failed on your previous response:',
		'',
		...lines,
		'',
		'Fix the root cause (in the implementation and/or unit tests as appropriate) and return the complete corrected response in the exact same format (`File: `...``, implementation TypeScript code block, and `Tests:` Vitest code block).',
	].join('\n');
}

function computeSafeMaxTokens(
	messages: { role: string; content: string }[],
	desiredMaxTokens: number,
	contextLimit: number
): number {
	const totalChars = messages.reduce((sum, m) => sum + m.content.length, 0);
	const estPromptTokens = Math.ceil(totalChars / 3) + messages.length * 16 + 128;
	return Math.min(desiredMaxTokens, Math.max(512, contextLimit - estPromptTokens - 256));
}

function extractCodeAndTests(rawReply: string, fallbackId: string): {
	filePath: string;
	code: string;
	tests: string;
} {
	// Strip <think> blocks if the evaluated model is a reasoning model
	const cleaned = stripThinking(rawReply);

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

function loadEvalItems(suite: 'human' | 'ood' | 'contract' | 'all', outDir: string): EvalItem[] {
	const items: EvalItem[] = [];

	if (suite === 'contract') {
		if (!fs.existsSync(CONTRACT_EVAL_PATH)) {
			throw new Error(`Contract holdout not found: ${CONTRACT_EVAL_PATH}`);
		}
		const lines = fs
			.readFileSync(CONTRACT_EVAL_PATH, 'utf8')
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
				externalTests?: string;
			};
			items.push({ ...row, suite: 'contract' });
		}
		return items;
	}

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
	if (
		(a.maxRepairs && a.maxRepairs > 0) ||
		(b.maxRepairs && b.maxRepairs > 0) ||
		a.summary.voTurn1AllGreenRate !== undefined ||
		b.summary.voTurn1AllGreenRate !== undefined
	) {
		const aT1 = a.summary.voTurn1AllGreenRate ?? a.summary.voAllGreenRate;
		const bT1 = b.summary.voTurn1AllGreenRate ?? b.summary.voAllGreenRate;
		console.log(`| VO Turn-1 All-Green (\`pass@1\`) | ${aT1}% | ${bT1}% | ${fmtDelta(aT1, bT1)} |`);
	}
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

	if (!args.rescorePath && !args.model) {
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

	let systemPromptMode: 'default' | 'spec' | 'file' = 'default';
	let systemPrompt = cfg.qloraExport.systemPrompt;
	if (args.systemPromptFile) {
		const absPromptPath = path.resolve(args.systemPromptFile);
		if (!fs.existsSync(absPromptPath)) {
			throw new Error(`--system-prompt-file not found: ${absPromptPath}`);
		}
		systemPrompt = fs.readFileSync(absPromptPath, 'utf8').trim();
		systemPromptMode = 'file';
	} else if (args.withSpecPrompt) {
		systemPrompt = buildSpecSystemPrompt(args.specObjectFreeze);
		systemPromptMode = 'spec';
	}
	const systemPromptChars = systemPrompt.length;
	const systemPromptEstTokens = Math.ceil(systemPromptChars / 4);

	const sandboxTools: SandboxAvailability = args.skipSandbox
		? { tscPath: null, vitestPath: null }
		: detectSandboxTools();

	const outDir = resolveOutDir(args.outDir);
	const validateAst = await loadStandaloneValidator();
	let items = loadEvalItems(args.suite, outDir);
	if (args.limit) items = items.slice(0, args.limit);

	const resolveEffectiveTests = (item: EvalItem, filePath: string, generatedTests: string): string => {
		if (!item.externalTests) return generatedTests;
		const normalized = filePath.replace(/^\/+/, '').replace(/\.\.\//g, '');
		const subjectBase = path.basename(normalized.endsWith('.ts') ? normalized.slice(0, -3) : normalized || 'value-object');
		return item.externalTests.replace(/\.\/__SUBJECT__/g, `./${subjectBase}`);
	};

	const evaluateExtracted = async (
		item: EvalItem,
		filePath: string,
		code: string,
		generatedTests: string
	) => {
		const effectiveTests = resolveEffectiveTests(item, filePath, generatedTests);
		const astViolations = item.expectedKind === 'value_object' ? validateAst(code, filePath) : [];
		const sandboxViolations = args.skipSandbox
			? []
			: await runSandboxChecksAsync({
					seedId: item.id,
					filePath,
					code,
					tests: effectiveTests,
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

		return {
			astPass,
			compilePass,
			testPass,
			overTriggered,
			allGreen,
			violations: [...astViolations, ...sandboxViolations],
		};
	};

	const evaluateReply = async (item: EvalItem, reply: string) => {
		const extracted = extractCodeAndTests(reply, item.id);
		const evalResult = await evaluateExtracted(item, extracted.filePath, extracted.code, extracted.tests);
		return { ...evalResult, ...extracted };
	};

	const safeLabel = args.label.replace(/[^a-z0-9_-]/gi, '_');
	const savedOutputs: SavedEvalOutput[] = [];
	const results: ItemResult[] = new Array(items.length);

	if (args.rescorePath) {
		const absRescore = path.resolve(args.rescorePath);
		if (!fs.existsSync(absRescore)) {
			throw new Error(`--rescore file not found: ${absRescore}`);
		}
		const savedLines = fs
			.readFileSync(absRescore, 'utf8')
			.split('\n')
			.map((l) => l.trim())
			.filter(Boolean);
		const savedById = new Map<string, SavedEvalOutput>();
		for (const line of savedLines) {
			const rec = JSON.parse(line) as SavedEvalOutput;
			savedById.set(rec.id, rec);
		}
		console.log(`→ Rescoring ${items.length} items from ${path.relative(process.cwd(), absRescore)} [suite=${args.suite}]`);
		let completed = 0;
		for (let i = 0; i < items.length; i++) {
			const item = items[i];
			const rec = savedById.get(item.id);
			if (!rec) {
				results[i] = {
					id: item.id,
					suite: item.suite,
					expectedKind: item.expectedKind,
					latencyMs: 0,
					astPass: false,
					compilePass: false,
					testPass: false,
					overTriggered: false,
					allGreen: false,
					violations: [{ rule: 'MISSING-OUTPUT', message: `No saved output found for ${item.id}` }],
				};
			} else {
				const evaluated = await evaluateExtracted(item, rec.filePath, rec.code, rec.tests);
				results[i] = {
					id: item.id,
					suite: item.suite,
					expectedKind: item.expectedKind,
					latencyMs: 0,
					...evaluated,
				};
			}
			completed++;
			const badge = results[i].allGreen ? '✓' : '✗';
			console.log(`  ${badge} [${completed}/${items.length}] ${item.id} (${item.expectedKind})`);
		}
	} else {
		const endpoints = parseBaseUrls(args.baseUrl || cfg.provider.baseUrl);
		const repairTag = args.maxRepairs > 0 ? `, maxRepairs=${args.maxRepairs}, contextLimit=${args.contextLimit}` : '';
		const promptTag =
			systemPromptMode !== 'default'
				? `, promptMode=${systemPromptMode} (~${systemPromptEstTokens}tok${args.specObjectFreeze ? ', objectFreeze=true' : ''})`
				: '';
		console.log(
			`→ Evaluating "${args.label}" (${args.model}) on ${items.length} prompts [suite=${args.suite}, concurrency=${args.concurrency}, timeout=${Math.round(args.timeoutMs / 1000)}s${repairTag}${promptTag}${args.saveOutputs ? ', saveOutputs=true' : ''}]`
		);
		let cursor = 0;
		let completed = 0;

		const worker = async () => {
			while (true) {
				const i = cursor++;
				if (i >= items.length) break;
				const item = items[i];
				const endpoint = endpoints[i % endpoints.length];
				const t0 = Date.now();
				try {
					let lastReply = await callChatCompletion(
						cfg,
						args.model,
						[
							{ role: 'system', content: systemPrompt },
							{ role: 'user', content: item.prompt },
						],
						0.0,
						cfg.codeGen.maxTokens,
						{
							enableThinking: args.noThinking ? false : undefined,
							timeoutMs: args.timeoutMs,
							baseUrl: endpoint,
						}
					);

					let current = await evaluateReply(item, lastReply);
					const turn1AllGreen = current.allGreen;
					const turn1CompilePass = current.compilePass;
					let repairsAttempted = 0;

					if (!current.allGreen && args.maxRepairs > 0) {
						for (let attempt = 1; attempt <= args.maxRepairs; attempt++) {
							const feedbackViolations: Violation[] =
								current.violations.length > 0
									? current.violations
									: current.overTriggered
										? [{ rule: 'OVER-TRIGGER', message: 'A plain helper/utility was requested, not a DDD Value Object.' }]
										: [];
							if (feedbackViolations.length === 0) break;

							const repairMessages: { role: 'system' | 'user' | 'assistant'; content: string }[] = [
								{ role: 'system', content: systemPrompt },
								{ role: 'user', content: item.prompt },
								{ role: 'assistant', content: stripThinking(lastReply) },
								{ role: 'user', content: formatRepairFeedback(feedbackViolations) },
							];
							const repairMaxTokens = computeSafeMaxTokens(
								repairMessages,
								cfg.codeGen.maxTokens,
								args.contextLimit
							);

							try {
								const repairedReply = await callChatCompletion(
									cfg,
									args.model,
									repairMessages,
									0.0,
									repairMaxTokens,
									{
										enableThinking: args.noThinking ? false : undefined,
										timeoutMs: args.timeoutMs,
										baseUrl: endpoint,
									}
								);
								repairsAttempted = attempt;
								lastReply = repairedReply;
								current = await evaluateReply(item, repairedReply);
								if (current.allGreen) break;
							} catch (repairErr) {
								console.warn(
									`  ! ${item.id} repair #${attempt} failed: ${(repairErr as Error).message}`
								);
								break;
							}
						}
					}

					const latencyMs = Date.now() - t0;
					const repaired = !turn1AllGreen && current.allGreen;

					if (args.saveOutputs) {
						savedOutputs.push({
							id: item.id,
							suite: item.suite,
							expectedKind: item.expectedKind,
							filePath: current.filePath,
							code: current.code,
							tests: current.tests,
							rawReply: lastReply,
						});
					}

					results[i] = {
						id: item.id,
						suite: item.suite,
						expectedKind: item.expectedKind,
						latencyMs,
						astPass: current.astPass,
						compilePass: current.compilePass,
						testPass: current.testPass,
						overTriggered: current.overTriggered,
						allGreen: current.allGreen,
						...(args.maxRepairs > 0
							? { turn1AllGreen, turn1CompilePass, repairsAttempted, repaired }
							: {}),
						violations: current.violations,
					};

					completed++;
					const badge = current.allGreen ? '✓' : '✗';
					const repairNote =
						repairsAttempted > 0
							? repaired
								? ` [repaired in ${repairsAttempted}]`
								: ` [after ${repairsAttempted} repair${repairsAttempted > 1 ? 's' : ''}]`
							: '';
					console.log(`  ${badge} [${completed}/${items.length}] ${item.id} (${item.expectedKind})${repairNote} ${latencyMs}ms`);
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
						...(args.maxRepairs > 0
							? { turn1AllGreen: false, turn1CompilePass: false, repairsAttempted: 0, repaired: false }
							: {}),
						violations: [{ rule: 'EVAL-ERROR', message: (err as Error).message }],
					};
					completed++;
					console.error(`  ✗ [${completed}/${items.length}] ${item.id} error: ${(err as Error).message}`);
				}
			}
		};

		const workerCount = Math.min(args.concurrency, Math.max(1, items.length));
		await Promise.all(Array.from({ length: workerCount }, () => worker()));
	}

	const voResults = results.filter((r) => r.expectedKind === 'value_object');
	const negResults = results.filter((r) => r.expectedKind === 'non_vo');
	const avgLatencyMs =
		results.length > 0
			? Math.round(results.reduce((sum, r) => sum + r.latencyMs, 0) / results.length)
			: 0;
	const voRepairedCount = voResults.filter((r) => r.repaired).length;
	const voTurn1AllGreenRate = pct(voResults.filter((r) => r.turn1AllGreen).length, voResults.length);
	const negTurn1CompileRate = pct(negResults.filter((r) => r.turn1CompilePass).length, negResults.length);

	const report: EvalReport = {
		label: args.label,
		model: args.model || (args.rescorePath ? `rescore:${path.basename(args.rescorePath)}` : 'unknown'),
		baseUrl: args.rescorePath ? 'local-rescore' : cfg.provider.baseUrl,
		suite: args.suite,
		timestamp: new Date().toISOString(),
		...(args.maxRepairs > 0 ? { maxRepairs: args.maxRepairs } : {}),
		systemPromptMode,
		systemPromptChars,
		systemPromptEstTokens,
		...(args.specObjectFreeze ? { specObjectFreeze: true } : {}),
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
			...(args.maxRepairs > 0
				? { voTurn1AllGreenRate, voRepairedCount, negTurn1CompileRate }
				: {}),
			negNoOverTriggerRate: pct(negResults.filter((r) => !r.overTriggered).length, negResults.length),
			negCompileRate: pct(negResults.filter((r) => r.compilePass).length, negResults.length),
			avgLatencyMs,
		},
		results,
	};

	const outFile = path.join(outDir, `eval-${safeLabel}-${args.suite}.json`);
	fs.mkdirSync(outDir, { recursive: true });
	fs.writeFileSync(outFile, JSON.stringify(report, null, 2) + '\n', 'utf8');

	if (args.saveOutputs && savedOutputs.length > 0) {
		const outputsFile = path.join(outDir, `eval-${safeLabel}-${args.suite}.outputs.jsonl`);
		fs.writeFileSync(
			outputsFile,
			savedOutputs.map((o) => JSON.stringify(o)).join('\n') + '\n',
			'utf8'
		);
		console.log(`✓ Saved raw outputs → ${path.relative(process.cwd(), outputsFile)} (${savedOutputs.length} rows)`);
	}

	console.log(`\n✓ Eval "${args.label}" (${args.suite}) saved → ${path.relative(process.cwd(), outFile)}`);
	console.log(
		`  VO All-Green: ${report.summary.voAllGreenRate}% (tsc: ${report.summary.voCompileRate}%, AST: ${report.summary.voAstRate}%, vitest: ${report.summary.voTestRate}%)`
	);
	if (args.maxRepairs > 0) {
		console.log(
			`  Turn-1 → Final (VO): ${voTurn1AllGreenRate}% → ${report.summary.voAllGreenRate}% (+${voRepairedCount} repaired)`
		);
	}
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
