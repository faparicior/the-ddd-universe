import fs from 'node:fs';
import path from 'node:path';
import {
	callChatCompletion,
	loadTeacherConfig,
	parseBaseUrls,
	resolveOutDir,
	type TeacherConfig,
} from './run-vo-generation';

interface ChatMessage {
	role: 'system' | 'user' | 'assistant';
	content: string;
}

interface SourceRow {
	messages: ChatMessage[];
}

interface Anchors {
	isVo: boolean;
	filePath: string | null;
	fileBasename: string | null;
	primarySymbol: string | null;
	errorSymbol: string | null;
}

interface CacheRecord {
	index: number;
	status: 'ok' | 'failed';
	isVo: boolean;
	think?: string;
	thinkTokens?: number;
	totalTokens?: number;
	violations?: string[];
	latencyMs: number;
	attempts: number;
}

const RETROSPECTIVE_PATTERNS: { label: string; re: RegExp }[] = [
	{ label: 'provided code/solution', re: /\bthe\s+(?:provided|given|supplied|existing|attached|reference)\s+(?:code|solution|implementation|class|function|tests?)\b/i },
	{ label: 'as shown above/below', re: /\bas\s+(?:shown|seen|implemented|written)\s+(?:above|below|here)\b/i },
	{ label: 'the solution already', re: /\bthe\s+(?:solution|code|implementation)\s+(?:already|correctly|properly|does)\b/i },
	{ label: 'here is the', re: /\bhere\s+is\s+(?:the|a|my)\b/i },
	{ label: 'in the provided', re: /\bin\s+the\s+(?:provided|given|reference)\b/i },
	{ label: 'código/solución proporcionado', re: /\bel\s+(?:código|ejemplo)\s+(?:proporcionado|dado|existente)\b|\bla\s+(?:solución|implementación)\s+(?:proporcionada|dada|existente)\b/i },
];

function estTokens(text: string): number {
	return Math.ceil(text.length / 3.5);
}

function percentile(sorted: number[], p: number): number {
	if (sorted.length === 0) return 0;
	const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
	return sorted[idx];
}

function extractAnchors(assistantContent: string): Anchors {
	const isVo = assistantContent.includes('/domain/value-objects/');
	const fileMatch = assistantContent.match(/File:\s*`([^`]+\.ts)`/i);
	const filePath = fileMatch?.[1] ?? null;
	const fileBasename = filePath ? path.posix.basename(filePath) : null;

	const classMatch = assistantContent.match(/\bexport\s+(?:abstract\s+)?class\s+([A-Za-z0-9_]+)/);
	const fnMatch = assistantContent.match(/\bexport\s+(?:async\s+)?function\s+([A-Za-z0-9_]+)/);
	const fallbackMatch = assistantContent.match(/\bexport\s+(?:const|type|interface)\s+([A-Za-z0-9_]+)/);
	const primarySymbol = classMatch?.[1] ?? fnMatch?.[1] ?? fallbackMatch?.[1] ?? null;

	const errorMatch = assistantContent.match(/\b(Invalid[A-Za-z0-9_]*Error)\b/);
	const errorSymbol = errorMatch?.[1] ?? null;

	return { isVo, filePath, fileBasename, primarySymbol, errorSymbol };
}

function stripOuterThink(raw: string): string {
	let text = raw.trim();
	const wrapped = text.match(/^<think>\s*([\s\S]*?)\s*<\/think>$/i);
	if (wrapped) text = wrapped[1].trim();
	return text;
}

function validateThinkBlock(
	think: string,
	anchors: Anchors,
	sysPrompt: string,
	userPrompt: string,
	assistantContent: string,
	maxTotalTokens: number
): { violations: string[]; thinkTokens: number; totalTokens: number } {
	const violations: string[] = [];

	// 1. No nested or stray <think> tags
	if (/<\/?think>/i.test(think)) {
		violations.push('THINK-TAG-LEAK: Output contains stray <think> or </think> tag.');
	}

	// 2. No fenced code blocks inside thinking
	if (/```/.test(think)) {
		violations.push('CODE-FENCE: Do not include fenced code blocks (```) inside the checklist.');
	}

	// 3. No retrospective phrasing (must sound like pre-coding planning)
	for (const pat of RETROSPECTIVE_PATTERNS) {
		if (pat.re.test(think)) {
			violations.push(
				`RETROSPECTIVE-LEAK: Avoid retrospective wording ("${pat.label}"). Write as a prospective plan BEFORE coding.`
			);
			break;
		}
	}

	// 4. Token & line budget
	const thinkTokens = estTokens(think);
	const lines = think
		.split('\n')
		.map((l) => l.trim())
		.filter(Boolean);

	if (anchors.isVo) {
		if (thinkTokens < 55 || thinkTokens > 600) {
			violations.push(
				`TOKEN-BUDGET: Value Object checklist must be 55–600 est. tokens (got ${thinkTokens}).`
			);
		}
		if (lines.length < 3 || lines.length > 16) {
			violations.push(
				`LINE-BUDGET: Value Object checklist must have 3–16 non-empty lines (got ${lines.length}).`
			);
		}
	} else {
		if (thinkTokens < 15 || thinkTokens > 180) {
			violations.push(
				`TOKEN-BUDGET: Non-VO helper checklist must be 15–180 est. tokens (got ${thinkTokens}).`
			);
		}
		if (lines.length < 1 || lines.length > 8) {
			violations.push(
				`LINE-BUDGET: Non-VO helper checklist must have 1–8 non-empty lines (got ${lines.length}).`
			);
		}
	}

	// 5. Anchored to the actual verified class/function/error/file
	if (anchors.primarySymbol && !think.includes(anchors.primarySymbol)) {
		violations.push(
			`ANCHOR-MATCH: Must mention primary symbol "${anchors.primarySymbol}".`
		);
	}
	if (anchors.isVo) {
		const hasError = Boolean(anchors.errorSymbol && think.includes(anchors.errorSymbol));
		const hasFile = Boolean(anchors.fileBasename && think.includes(anchors.fileBasename));
		if ((anchors.errorSymbol || anchors.fileBasename) && !hasError && !hasFile) {
			violations.push(
				`ANCHOR-MATCH: VO checklist must mention "${anchors.errorSymbol ?? anchors.fileBasename}" (error class or file basename).`
			);
		}
	}

	// 6. Total wrapped message length check
	const wrappedAssistant = `<think>\n${think}\n</think>\n\n${assistantContent}`;
	const totalTokens = estTokens(sysPrompt + '\n' + userPrompt + '\n' + wrappedAssistant);
	if (totalTokens > maxTotalTokens) {
		violations.push(
			`MAX-TOTAL-TOKENS: Total est. tokens (${totalTokens}) exceeds max (${maxTotalTokens}).`
		);
	}

	return { violations, thinkTokens, totalTokens };
}

function buildMessages(
	userPrompt: string,
	assistantContent: string,
	anchors: Anchors,
	previousThink?: string,
	violations?: string[]
): { role: 'system' | 'user'; content: string }[] {
	const system = anchors.isVo
		? [
				'You write ultra-concise, prospective engineering checklists (internal reasoning notes) that a developer plans BEFORE writing a TypeScript DDD Value Object and its Vitest tests.',
				'Rules:',
				'- Output ONLY plain bullet points (4 to 8 concise bullets, ~150–350 tokens total, max 14 lines).',
				'- NO <think> tags, NO markdown code fences (```), NO intro/outro text.',
				'- Write in the PROSPECTIVE tense as a plan BEFORE coding ("Plan:", "Normalize before validating...", "Check boundary..."). NEVER reference "the provided code", "given solution", "existing implementation", or "as shown above".',
				'- Cover: (1) Kind (DDD Value Object), exact target file path, and domain error name; (2) normalization order, exact regex/range/domain invariants, and JS/TS pitfalls to avoid (no octal literals, no Math.gcd, inject clock); (3) DDD structure (`private constructor`, `Object.freeze(this)`, `static create()`, `equals()`); (4) concrete test boundary checks (exact character/digit counts, inclusive vs exclusive limits, mutation test).',
				'- Match the exact class name, file name, error class, invariants, and boundary examples from the reference solution below without mentioning that you were shown a reference.',
			].join('\n')
		: [
				'You write ultra-concise, prospective engineering checklists (internal reasoning notes) that a developer plans BEFORE writing a plain TypeScript utility (NOT a DDD Value Object) and its tests.',
				'Rules:',
				'- Output ONLY plain bullet points (2 to 4 concise bullets, ~40–110 tokens total, max 6 lines).',
				'- NO <think> tags, NO markdown code fences (```), NO intro/outro text.',
				'- Write in the PROSPECTIVE tense BEFORE coding. NEVER say "the provided code", "given solution", or "as shown above".',
				'- Confirm this is a plain utility/helper (NOT a Value Object), name the file/function, and list 2–3 key edge cases to test.',
			].join('\n');

	const baseUser = [
		'User request:',
		userPrompt,
		'',
		'Internal target reference (use exact names, invariants, and boundary values — do NOT mention this reference in your output):',
		assistantContent,
		'',
		'Now output ONLY the prospective pre-coding checklist bullets.',
	].join('\n');

	if (previousThink && violations && violations.length > 0) {
		return [
			{ role: 'system', content: system },
			{
				role: 'user',
				content:
					baseUser +
					'\n\nYour previous draft failed these deterministic checks:\n' +
					violations.map((v) => `- ${v}`).join('\n') +
					'\n\nPrevious draft:\n' +
					previousThink +
					'\n\nFix EVERY violation and output ONLY the corrected checklist bullets.',
			},
		];
	}

	return [
		{ role: 'system', content: system },
		{ role: 'user', content: baseUser },
	];
}

function readCache(cachePath: string): Map<number, CacheRecord> {
	const map = new Map<number, CacheRecord>();
	if (!fs.existsSync(cachePath)) return map;
	const lines = fs
		.readFileSync(cachePath, 'utf8')
		.split('\n')
		.map((l) => l.trim())
		.filter(Boolean);
	for (const line of lines) {
		try {
			const rec = JSON.parse(line) as CacheRecord;
			// Latest record wins; keep 'ok' if previously succeeded
			const prev = map.get(rec.index);
			if (!prev || rec.status === 'ok' || prev.status !== 'ok') {
				map.set(rec.index, rec);
			}
		} catch {
			// Skip partial line if interrupted mid-write
		}
	}
	return map;
}

function printHelp(): void {
	console.log(`Deterministic <think> Dataset Enricher (Qwen3.5 chat_template parity)

Generates concise, prospective pre-coding checklists (<think>...</think>) for
existing verified SFT datasets WITHOUT touching a single byte of code or tests.

Uses enable_thinking: false and NO response_format: json_schema so vLLM stays
fast and never stalls. Validates every checklist deterministically (tag leaks,
code fences, retrospective phrasing, token/line budget, symbol anchoring, and
max total tokens) with optional retries.

Usage:
  npm run dataset:vo:enrich:thinking -- [options]

Options:
  --split <name>          train | valid | both (default: both)
  --out-dir <dir>         Dataset directory (default: resolved from env/config)
  --base-url <urls>       Comma-separated OpenAI-compatible endpoints
  --model <id>            Teacher model id (default: first teacher in teacher-config.json)
  --limit <N>             Process at most N rows per split (e.g. --limit 10 smoke test)
  --concurrency <C>       Parallel workers (default: 8)
  --timeout-ms <ms>       Per-request timeout in ms (default: 120000)
  --temperature <T>       Sampling temperature (default: 0.2)
  --max-retries <R>       Retries per row on validator failure (default: 2)
  --max-total-tokens <M>  Max total est. tokens after wrapping <think> (default: 8192)
  --fresh                 Delete existing vo-thinking-cache.<split>.jsonl before running
  --help                  Show this help message
`);
}

function parseArgs() {
	const args = process.argv.slice(2);
	let help = false;
	let split: 'train' | 'valid' | 'both' = 'both';
	let outDir: string | undefined;
	let baseUrl: string | undefined;
	let model: string | undefined;
	let limit: number | undefined;
	let concurrency = 8;
	let timeoutMs = 120_000;
	let temperature = 0.2;
	let maxRetries = 2;
	let maxTotalTokens = 8192;
	let fresh = false;

	for (let i = 0; i < args.length; i++) {
		const flag = args[i];
		if (flag === '--help' || flag === '-h') help = true;
		else if (flag === '--split' && args[i + 1]) {
			const val = args[++i];
			if (val !== 'train' && val !== 'valid' && val !== 'both') {
				throw new Error(`Invalid --split "${val}" (use train, valid, or both)`);
			}
			split = val;
		} else if (flag === '--out-dir' && args[i + 1]) outDir = args[++i];
		else if (flag === '--base-url' && args[i + 1]) baseUrl = args[++i];
		else if (flag === '--model' && args[i + 1]) model = args[++i];
		else if (flag === '--limit' && args[i + 1]) limit = Number(args[++i]);
		else if (flag === '--concurrency' && args[i + 1]) concurrency = Number(args[++i]);
		else if (flag === '--timeout-ms' && args[i + 1]) timeoutMs = Number(args[++i]);
		else if (flag === '--temperature' && args[i + 1]) temperature = Number(args[++i]);
		else if (flag === '--max-retries' && args[i + 1]) maxRetries = Number(args[++i]);
		else if (flag === '--max-total-tokens' && args[i + 1]) maxTotalTokens = Number(args[++i]);
		else if (flag === '--fresh') fresh = true;
	}

	if (!Number.isInteger(concurrency) || concurrency < 1) {
		throw new Error(`Invalid --concurrency "${concurrency}" (use a positive integer)`);
	}
	if (!Number.isFinite(timeoutMs) || timeoutMs < 1000) {
		throw new Error(`Invalid --timeout-ms "${timeoutMs}" (use >= 1000)`);
	}
	if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) {
		throw new Error(`Invalid --limit "${limit}" (use a positive integer)`);
	}

	return {
		help,
		split,
		outDir,
		baseUrl,
		model,
		limit,
		concurrency,
		timeoutMs,
		temperature,
		maxRetries,
		maxTotalTokens,
		fresh,
	};
}

async function processSplit(
	splitName: 'train' | 'valid',
	outDir: string,
	cfg: TeacherConfig,
	endpoints: string[],
	model: string,
	args: ReturnType<typeof parseArgs>
): Promise<void> {
	const srcPath = path.join(outDir, `vo-${splitName}-final.jsonl`);
	const cachePath = path.join(outDir, `vo-thinking-cache.${splitName}.jsonl`);
	const outPath = path.join(outDir, `vo-${splitName}-thinking-final.jsonl`);

	if (!fs.existsSync(srcPath)) {
		throw new Error(`Source file not found: ${srcPath}`);
	}
	if (args.fresh && fs.existsSync(cachePath)) {
		fs.unlinkSync(cachePath);
		console.log(`→ Deleted existing ${path.relative(process.cwd(), cachePath)} (--fresh)`);
	}

	const rawLines = fs
		.readFileSync(srcPath, 'utf8')
		.split('\n')
		.map((l) => l.trim())
		.filter(Boolean);
	const rows = rawLines.map((l) => JSON.parse(l) as SourceRow);
	const totalRows = args.limit ? Math.min(rows.length, args.limit) : rows.length;

	const cache = readCache(cachePath);
	const pendingIndices: number[] = [];
	let resumedOk = 0;
	for (let i = 0; i < totalRows; i++) {
		if (cache.get(i)?.status === 'ok') resumedOk++;
		else pendingIndices.push(i);
	}

	console.log(`\n→ Enriching split "${splitName}" (${model} @ ${endpoints.join(', ')})`);
	console.log(
		`  Source: ${path.relative(process.cwd(), srcPath)} | target=${totalRows}/${rows.length} | resumed_ok=${resumedOk} | pending=${pendingIndices.length}`
	);
	console.log(
		`  Config: concurrency=${args.concurrency}, temp=${args.temperature}, maxRetries=${args.maxRetries}, timeout=${Math.round(args.timeoutMs / 1000)}s`
	);

	let cursor = 0;
	let done = 0;

	const worker = async () => {
		while (true) {
			const k = cursor++;
			if (k >= pendingIndices.length) break;
			const idx = pendingIndices[k];
			const row = rows[idx];
			const sysMsg = row.messages.find((m) => m.role === 'system')?.content ?? '';
			const userMsg = row.messages.find((m) => m.role === 'user')?.content ?? '';
			const assistantMsg = row.messages.find((m) => m.role === 'assistant')?.content ?? '';
			const anchors = extractAnchors(assistantMsg);
			const t0 = Date.now();

			let lastThink: string | undefined;
			let lastViolations: string[] = [];
			let lastThinkTokens = 0;
			let lastTotalTokens = 0;
			let ok = false;
			let attempts = 0;

			for (let attempt = 0; attempt <= args.maxRetries; attempt++) {
				attempts = attempt + 1;
				try {
					const messages = buildMessages(
						userMsg,
						assistantMsg,
						anchors,
						attempt > 0 ? lastThink : undefined,
						attempt > 0 ? lastViolations : undefined
					);
					const rawReply = await callChatCompletion(
						cfg,
						model,
						messages,
						args.temperature,
						1024,
						{
							enableThinking: false,
							rejectTruncated: true,
							timeoutMs: args.timeoutMs,
							baseUrl: endpoints[(idx + attempt) % endpoints.length],
						}
					);
					const cleaned = stripOuterThink(rawReply);
					const check = validateThinkBlock(
						cleaned,
						anchors,
						sysMsg,
						userMsg,
						assistantMsg,
						args.maxTotalTokens
					);
					lastThink = cleaned;
					lastThinkTokens = check.thinkTokens;
					lastTotalTokens = check.totalTokens;
					lastViolations = check.violations;
					if (check.violations.length === 0) {
						ok = true;
						break;
					}
				} catch (err) {
					lastViolations = [`REQUEST-ERROR: ${(err as Error).message}`];
				}
			}

			const latencyMs = Date.now() - t0;
			const rec: CacheRecord = ok
				? {
						index: idx,
						status: 'ok',
						isVo: anchors.isVo,
						think: lastThink,
						thinkTokens: lastThinkTokens,
						totalTokens: lastTotalTokens,
						latencyMs,
						attempts,
					}
				: {
						index: idx,
						status: 'failed',
						isVo: anchors.isVo,
						violations: lastViolations,
						latencyMs,
						attempts,
					};

			fs.appendFileSync(cachePath, JSON.stringify(rec) + '\n', 'utf8');
			cache.set(idx, rec);
			done++;

			const badge = ok ? '✓' : '✗';
			const tag = anchors.isVo ? 'vo' : 'neg';
			const detail = ok
				? `think=${lastThinkTokens}tok total=${lastTotalTokens}tok tries=${attempts}`
				: `FAIL(${lastViolations[0]?.slice(0, 90) ?? 'unknown'})`;
			console.log(`  ${badge} [${done}/${pendingIndices.length}] #${idx} (${tag}) ${detail} ${latencyMs}ms`);
		}
	};

	const workerCount = Math.min(args.concurrency, Math.max(1, pendingIndices.length));
	await Promise.all(Array.from({ length: workerCount }, () => worker()));

	// Assemble output in original order (preserving verified code & tests byte-for-byte)
	const okRows: SourceRow[] = [];
	const voThinkToks: number[] = [];
	const negThinkToks: number[] = [];
	const totalToks: number[] = [];
	let failedCount = 0;

	for (let i = 0; i < totalRows; i++) {
		const rec = cache.get(i);
		if (!rec || rec.status !== 'ok' || !rec.think) {
			failedCount++;
			continue;
		}
		const orig = rows[i];
		const wrappedMessages: ChatMessage[] = orig.messages.map((m) =>
			m.role === 'assistant'
				? { ...m, content: `<think>\n${rec.think}\n</think>\n\n${m.content}` }
				: m
		);
		okRows.push({ messages: wrappedMessages });
		if (rec.thinkTokens !== undefined) {
			if (rec.isVo) voThinkToks.push(rec.thinkTokens);
			else negThinkToks.push(rec.thinkTokens);
		}
		if (rec.totalTokens !== undefined) totalToks.push(rec.totalTokens);
	}

	fs.writeFileSync(
		outPath,
		okRows.map((r) => JSON.stringify(r)).join('\n') + (okRows.length ? '\n' : ''),
		'utf8'
	);

	const stats = (arr: number[]) => {
		if (arr.length === 0) return 'n=0';
		const s = [...arr].sort((a, b) => a - b);
		const avg = Math.round(s.reduce((sum, x) => sum + x, 0) / s.length);
		return `n=${s.length}, avg=${avg}, p95=${percentile(s, 95)}, max=${s[s.length - 1]}`;
	};

	console.log(`\n=== Summary (${splitName}) ===`);
	console.log(`  OK: ${okRows.length} / ${totalRows} | Failed: ${failedCount}`);
	console.log(`  <think> tokens (VO):     ${stats(voThinkToks)}`);
	console.log(`  <think> tokens (non-VO): ${stats(negThinkToks)}`);
	console.log(`  Total est. tokens:       ${stats(totalToks)}`);
	console.log(`  Output file: ${path.relative(process.cwd(), outPath)} (${okRows.length} rows)`);

	if (args.limit && okRows.length > 0) {
		console.log('\n--- Sample generated <think> blocks (smoke inspection) ---');
		for (let i = 0; i < Math.min(2, okRows.length); i++) {
			const assistant = okRows[i].messages.find((m) => m.role === 'assistant')?.content ?? '';
			const match = assistant.match(/^<think>\n([\s\S]*?)\n<\/think>/);
			console.log(`\n[Sample ${i + 1}]\n${match?.[0] ?? assistant.slice(0, 400)}`);
		}
	}
}

async function main(): Promise<void> {
	const args = parseArgs();
	if (args.help) {
		printHelp();
		return;
	}

	const baseCfg = loadTeacherConfig();
	const endpoints = parseBaseUrls(
		args.baseUrl || process.env.DATASET_BASE_URL || baseCfg.provider.baseUrl
	);
	const model = args.model || baseCfg.codeGen.teachers[0]?.model || 'qwen-4-35b';
	const cfg: TeacherConfig = {
		...baseCfg,
		provider: {
			...baseCfg.provider,
			baseUrl: endpoints[0],
		},
	};
	const outDir = resolveOutDir(args.outDir);
	fs.mkdirSync(outDir, { recursive: true });

	const splits: ('train' | 'valid')[] =
		args.split === 'both' ? ['train', 'valid'] : [args.split];

	for (const s of splits) {
		await processSplit(s, outDir, cfg, endpoints, model, args);
	}
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
