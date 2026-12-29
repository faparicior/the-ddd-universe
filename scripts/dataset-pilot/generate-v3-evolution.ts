import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
	DEFAULT_VO_SPEC,
	generateDatasetFilterScript,
} from '../../src/utils/valueObjectSpecGenerator';
import {
	callChatCompletion,
	extractJsonObject,
	loadTeacherConfig,
	parseBaseUrls,
	resolveOutDir,
} from './run-vo-generation';
import {
	detectSandboxTools,
	runSandboxChecksAsync,
	type SandboxAvailability,
} from './sandbox-check';

const SCRIPT_DIR = path.dirname(new URL(import.meta.url).pathname);
const VALIDATOR_CACHE_DIR = path.join(SCRIPT_DIR, 'sandbox', '.tmp');

interface ChatMessage {
	role: 'system' | 'user' | 'assistant';
	content: string;
}

interface RawRow {
	messages: ChatMessage[];
}

interface Violation {
	rule: string;
	message: string;
	line?: number;
}

const EVOLUTION_ARCHETYPES = [
	'add_domain_method',
	'tighten_or_widen_invariant',
	'add_normalization_rule',
	'add_comparison_or_formatting_method',
	'add_derived_factory_or_guard',
] as const;

type EvolutionArchetype = (typeof EVOLUTION_ARCHETYPES)[number];

const ARCHETYPE_GUIDANCE: Record<EvolutionArchetype, string> = {
	add_domain_method:
		'Add a cohesive, pure domain query or transformation method (e.g. `isEmpty()`, `isZero()`, `withAdded(...)`, `isWithin(...)`, `matches(...)`) returning a primitive or a new frozen Value Object instance. Preserve all existing public methods and invariants.',
	tighten_or_widen_invariant:
		'Change one numeric/length/pattern bound or add a new explicit invariant check with a clear custom domain error. Keep the public constructor/factory signatures and existing methods intact.',
	add_normalization_rule:
		'Add or refine a canonical input normalization rule in `static create(...)` (e.g. trimming whitespace, collapsing internal spaces, casing canonicalization, stripping formatting separators) before validation, and prove equal normalized inputs yield `.equals() === true`.',
	add_comparison_or_formatting_method:
		'Add a domain comparison or display/formatting helper (e.g. `isBefore`/`isAfter`/`isGreaterThan`, `masked()`, `format()`, `toDisplayString()`) without mutating internal state and while preserving `equals` and existing getters.',
	add_derived_factory_or_guard:
		'Add a second named static factory method (e.g. `static zero()`, `static default()`, `static fromFormatted(...)`, `static tryCreate(...)`) OR strengthen a type/edge-case guard (e.g. rejecting `NaN`/`Infinity`/empty strings/non-integers) while keeping `static create(...)` backwards compatible.',
};

const EVOLUTION_JSON_SCHEMA: Record<string, unknown> = {
	type: 'json_schema',
	json_schema: {
		name: 'vo_evolution_record',
		strict: true,
		schema: {
			type: 'object',
			additionalProperties: false,
			required: ['evolutionRequest', 'filePath', 'evolvedCode', 'evolvedTests'],
			properties: {
				evolutionRequest: { type: 'string' },
				filePath: { type: 'string' },
				evolvedCode: { type: 'string' },
				evolvedTests: { type: 'string' },
			},
		},
	},
};

interface EvolutionRow {
	messages: ChatMessage[];
	_meta: {
		family: 'G_evolution';
		archetype: EvolutionArchetype;
		teacher: string;
		split: 'train' | 'valid';
		sourceIndex: number;
		estTokens: number;
	};
}

interface Candidate {
	sourceIndex: number;
	systemPrompt: string;
	filePath: string;
	existingCode: string;
	existingTests: string;
}

function parseArgs(): {
	outDir?: string;
	baseUrl?: string;
	model: string;
	start: number;
	count: number;
	validStart: number;
	validCount: number;
	append: boolean;
	concurrency: number;
	timeoutMs: number;
	maxTokensEst: number;
	omitEnableThinking: boolean;
	help: boolean;
} {
	const args = process.argv.slice(2);
	let outDir: string | undefined;
	let baseUrl: string | undefined;
	let model = 'qwen-4-35b';
	let start = 0;
	let count = 220;
	let validStart = 0;
	let validCount = 24;
	let append = false;
	let concurrency = 12;
	let timeoutMs = 150_000;
	let maxTokensEst = 6500;
	let omitEnableThinking = false;
	let help = false;

	for (let i = 0; i < args.length; i++) {
		if (args[i] === '--help' || args[i] === '-h') {
			help = true;
		} else if (args[i] === '--out-dir' && args[i + 1]) {
			outDir = args[++i];
		} else if (args[i] === '--base-url' && args[i + 1]) {
			baseUrl = args[++i];
		} else if (args[i] === '--model' && args[i + 1]) {
			model = args[++i];
		} else if (args[i] === '--start' && args[i + 1]) {
			start = Number(args[++i]);
		} else if (args[i] === '--count' && args[i + 1]) {
			count = Number(args[++i]);
		} else if (args[i] === '--valid-start' && args[i + 1]) {
			validStart = Number(args[++i]);
		} else if (args[i] === '--valid-count' && args[i + 1]) {
			validCount = Number(args[++i]);
		} else if (args[i] === '--append') {
			append = true;
		} else if (args[i] === '--concurrency' && args[i + 1]) {
			concurrency = Number(args[++i]);
		} else if (args[i] === '--timeout-ms' && args[i + 1]) {
			timeoutMs = Number(args[++i]);
		} else if (args[i] === '--max-tokens-est' && args[i + 1]) {
			maxTokensEst = Number(args[++i]);
		} else if (args[i] === '--omit-enable-thinking') {
			omitEnableThinking = true;
		}
	}

	return {
		outDir,
		baseUrl,
		model,
		start,
		count,
		validStart,
		validCount,
		append,
		concurrency,
		timeoutMs,
		maxTokensEst,
		omitEnableThinking,
		help,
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

function estimateTokensFromText(text: string): number {
	return Math.ceil(text.length / 3.5);
}

function estimateTokens(messages: ChatMessage[]): number {
	const totalChars = messages.reduce((sum, m) => sum + m.content.length, 0);
	return Math.ceil(totalChars / 3.5) + messages.length * 8;
}

function normalizeCodeForDiff(code: string): string {
	return code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '').replace(/\s+/g, ' ').trim();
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
	if (blocks.length < 2) return null;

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

function loadCandidates(filePath: string, fallbackSystemPrompt: string): Candidate[] {
	const rows = readJsonl<RawRow>(filePath);
	const evoRe = /\b(evolve|refactor|extend|existing|update the existing)\b/i;
	const out: Candidate[] = [];

	for (let i = 0; i < rows.length; i++) {
		const sys = rows[i].messages.find((m) => m.role === 'system')?.content || fallbackSystemPrompt;
		const user = rows[i].messages.find((m) => m.role === 'user')?.content || '';
		const asst = rows[i].messages.find((m) => m.role === 'assistant')?.content || '';
		if (!user || evoRe.test(user)) continue;
		const parsed = splitAssistant(asst);
		if (!parsed || !parsed.isVo) continue;
		if (estimateTokensFromText(parsed.code + parsed.tests) > 4500) continue;
		out.push({
			sourceIndex: i,
			systemPrompt: sys,
			filePath: parsed.filePath,
			existingCode: parsed.code,
			existingTests: parsed.tests,
		});
	}
	return out;
}

async function loadStandaloneValidator(): Promise<(code: string, filePath?: string) => Violation[]> {
	fs.mkdirSync(VALIDATOR_CACHE_DIR, { recursive: true });
	const validatorPath = path.join(VALIDATOR_CACHE_DIR, 'vo-ast-validator.ts');
	const scriptSource = generateDatasetFilterScript(DEFAULT_VO_SPEC);
	fs.writeFileSync(validatorPath, scriptSource, 'utf8');
	const mod = (await import(pathToFileURL(validatorPath).href)) as {
		validateValueObjectSource: (code: string, filePath?: string) => Violation[];
	};
	return mod.validateValueObjectSource;
}

function buildEvolutionUserMessage(
	filePath: string,
	existingCode: string,
	evolutionRequest: string
): string {
	return [
		'You are evolving an existing DDD Value Object in TypeScript.',
		'',
		`Existing implementation (\`${filePath}\`):`,
		'```ts',
		existingCode.trim(),
		'```',
		'',
		'Evolution requirement:',
		evolutionRequest.trim(),
		'',
		'Return the updated Value Object file and updated Vitest unit test suite, preserving DDD Value Object invariants and backwards compatibility where not explicitly changed.',
	].join('\n');
}

function formatAssistantReply(filePath: string, evolvedCode: string, evolvedTests: string): string {
	return [
		`File: \`${filePath}\``,
		'',
		'```ts',
		evolvedCode.trim(),
		'```',
		'',
		'Tests:',
		'',
		'```ts',
		evolvedTests.trim(),
		'```',
	].join('\n');
}

function detectUnfrozenClock(code: string, tests: string): boolean {
	const stripped = code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
	if (!/\bnew\s+Date\s*\(\s*\)|\bDate\.now\s*\(\s*\)/.test(stripped)) return false;
	return !/\b(useFakeTimers|setSystemTime)\b/.test(tests);
}

async function generateSplit(
	split: 'train' | 'valid',
	slice: Candidate[],
	outDir: string,
	sandboxTools: SandboxAvailability,
	validateAst: (code: string, filePath?: string) => Violation[],
	baseUrls: string[],
	model: string,
	concurrency: number,
	timeoutMs: number,
	maxTokensEst: number,
	append: boolean,
	omitEnableThinking: boolean
): Promise<void> {
	const baseCfg = loadTeacherConfig();
	const outPath = path.join(outDir, `v3-family-g-evolution.${split}.jsonl`);
	const existing = append ? readJsonl<EvolutionRow>(outPath) : [];
	const seenSourceIdx = new Set<number>(existing.map((r) => r._meta.sourceIndex));

	const pending = slice.filter((c) => !seenSourceIdx.has(c.sourceIndex));
	console.log(
		`→ Family G Evolution (${split}, teacher=${model}, append=${append}): candidates=${slice.length}, existing=${existing.length}, pending=${pending.length}, concurrency=${concurrency}`
	);

	if (pending.length === 0) {
		return;
	}

	const accepted: EvolutionRow[] = [];
	const stats: Record<string, number> = {
		ok: 0,
		parse_err: 0,
		no_diff: 0,
		too_large: 0,
		ast_fail: 0,
		tsc_fail: 0,
		vitest_fail: 0,
		clock_fail: 0,
		think_leak: 0,
		req_err: 0,
	};
	const byArchetype: Record<string, number> = {};

	let cursor = 0;
	let processed = 0;

	const worker = async () => {
		while (true) {
			const idx = cursor++;
			if (idx >= pending.length) break;
			const cand = pending[idx];
			const archetype = EVOLUTION_ARCHETYPES[cand.sourceIndex % EVOLUTION_ARCHETYPES.length];
			const endpoint = baseUrls[idx % baseUrls.length];

			const teacherPrompt = [
				`Design a realistic, self-contained evolution of the following TypeScript DDD Value Object.`,
				`Archetype: \`${archetype}\` — ${ARCHETYPE_GUIDANCE[archetype]}`,
				'',
				`File: \`${cand.filePath}\``,
				'```ts',
				cand.existingCode.trim(),
				'```',
				'',
				'Requirements for your JSON response:',
				'1. `evolutionRequest`: concise English developer task (2–4 sentences) describing ONLY the new/changed behavior clearly enough that exact boundary tests are unambiguous.',
				`2. \`filePath\`: keep exactly \`${cand.filePath}\`.`,
				'3. `evolvedCode`: complete standalone TypeScript Value Object file (no external dependencies, `private constructor`, `Object.freeze(this)`, `static create(...)`, `equals(...)`). Keep domain exceptions imported via named imports from `\'../exceptions/...\'` (NEVER declare inline `*Error` classes inside the Value Object file; reuse the existing imported domain exception or import a new one from `\'../exceptions/<kebab-name>\'`). Must pass strict TypeScript.',
				'4. `evolvedTests`: complete Vitest test file (`import { describe, it, expect } from \'vitest\'`) importing the VO from its sibling filename (e.g. `./foo-bar`). Must test BOTH the existing invariants AND the new/changed behavior including exact boundary cases. Never read `new Date()` / `Date.now()` without `vi.useFakeTimers()` + `vi.setSystemTime(...)`.',
				'5. Return ONLY the JSON object matching the schema. No markdown commentary, no `<think>` tags.',
			].join('\n');

			const t0 = Date.now();
			try {
				let raw: string;
				try {
					raw = await callChatCompletion(
						{
							...baseCfg,
							provider: {
								...baseCfg.provider,
								baseUrl: endpoint,
								structuredOutputs: omitEnableThinking ? false : baseCfg.provider.structuredOutputs,
							},
						},
						model,
						[
							{
								role: 'system',
								content: omitEnableThinking
									? 'You are a senior TypeScript DDD architect. Output strictly valid JSON with keys evolutionRequest, filePath, evolvedCode, evolvedTests and zero markdown commentary. Keep reasoning brief and concise.'
									: 'You are a senior TypeScript DDD architect. Output strictly valid JSON matching the requested schema with zero markdown commentary.',
							},
							{ role: 'user', content: teacherPrompt },
						],
						0.4,
						omitEnableThinking ? 12288 : 8192,
						{
							enableThinking: omitEnableThinking ? undefined : false,
							responseFormat: omitEnableThinking ? undefined : EVOLUTION_JSON_SCHEMA,
							rejectTruncated: true,
							timeoutMs,
							baseUrl: endpoint,
						}
					);
				} catch (schemaErr) {
					const msg = schemaErr instanceof Error ? schemaErr.message : String(schemaErr);
					if (/response_format|json_schema|400|422/i.test(msg)) {
						raw = await callChatCompletion(
							{
								...baseCfg,
								provider: { ...baseCfg.provider, baseUrl: endpoint, structuredOutputs: false },
							},
							model,
							[
								{
									role: 'system',
									content:
										'You are a senior TypeScript DDD architect. Output strictly valid JSON with keys evolutionRequest, filePath, evolvedCode, evolvedTests.',
								},
								{ role: 'user', content: teacherPrompt },
							],
							0.4,
							omitEnableThinking ? 12288 : 8192,
							{
								enableThinking: omitEnableThinking ? undefined : false,
								rejectTruncated: true,
								timeoutMs,
								baseUrl: endpoint,
							}
						);
					} else {
						throw schemaErr;
					}
				}

				let parsed: Record<string, unknown>;
				try {
					parsed = extractJsonObject(raw);
				} catch {
					stats.parse_err++;
					processed++;
					console.log(`  ✗ [${processed}/${pending.length}] #${cand.sourceIndex} (${archetype}) parse_err ${Date.now() - t0}ms`);
					continue;
				}

				const evolutionRequest =
					typeof parsed.evolutionRequest === 'string' ? parsed.evolutionRequest.trim() : '';
				const evolvedCode =
					typeof parsed.evolvedCode === 'string' ? parsed.evolvedCode.trim() : '';
				const evolvedTests =
					typeof parsed.evolvedTests === 'string' ? parsed.evolvedTests.trim() : '';
				const filePath = cand.filePath;

				if (!evolutionRequest || evolutionRequest.length < 25 || !evolvedCode || !evolvedTests) {
					stats.parse_err++;
					processed++;
					console.log(`  ✗ [${processed}/${pending.length}] #${cand.sourceIndex} (${archetype}) missing_fields ${Date.now() - t0}ms`);
					continue;
				}

				if (/<\/?think>/i.test(evolutionRequest) || /<\/?think>/i.test(evolvedCode) || /<\/?think>/i.test(evolvedTests)) {
					stats.think_leak++;
					processed++;
					console.log(`  ✗ [${processed}/${pending.length}] #${cand.sourceIndex} (${archetype}) think_leak ${Date.now() - t0}ms`);
					continue;
				}

				if (normalizeCodeForDiff(evolvedCode) === normalizeCodeForDiff(cand.existingCode)) {
					stats.no_diff++;
					processed++;
					console.log(`  ✗ [${processed}/${pending.length}] #${cand.sourceIndex} (${archetype}) no_diff ${Date.now() - t0}ms`);
					continue;
				}

				if (estimateTokensFromText(evolvedCode + evolvedTests) > maxTokensEst) {
					stats.too_large++;
					processed++;
					console.log(`  ✗ [${processed}/${pending.length}] #${cand.sourceIndex} (${archetype}) too_large ${Date.now() - t0}ms`);
					continue;
				}

				if (detectUnfrozenClock(evolvedCode, evolvedTests)) {
					stats.clock_fail++;
					processed++;
					console.log(`  ✗ [${processed}/${pending.length}] #${cand.sourceIndex} (${archetype}) clock_fail ${Date.now() - t0}ms`);
					continue;
				}

				// Gate 1: AST VO-000..008
				const astViolations = validateAst(evolvedCode, filePath);
				if (astViolations.length > 0) {
					stats.ast_fail++;
					processed++;
					console.log(
						`  ✗ [${processed}/${pending.length}] #${cand.sourceIndex} (${archetype}) ast_fail(${astViolations[0].rule}) ${Date.now() - t0}ms`
					);
					continue;
				}

				// Gate 2: Sandbox tsc + vitest
				const sandboxViolations = await runSandboxChecksAsync({
					seedId: `evo-${split}-${cand.sourceIndex}`,
					filePath,
					code: evolvedCode,
					tests: evolvedTests,
					tools: sandboxTools,
					runTests: true,
				});
				if (sandboxViolations.length > 0) {
					const hasTsc = sandboxViolations.some((v) => v.rule === 'TS-COMPILE');
					if (hasTsc) stats.tsc_fail++;
					else stats.vitest_fail++;
					processed++;
					console.log(
						`  ✗ [${processed}/${pending.length}] #${cand.sourceIndex} (${archetype}) ${hasTsc ? 'tsc_fail' : 'vitest_fail'} ${Date.now() - t0}ms`
					);
					continue;
				}

				const userMsg = buildEvolutionUserMessage(filePath, cand.existingCode, evolutionRequest);
				const asstMsg = formatAssistantReply(filePath, evolvedCode, evolvedTests);
				const messages: ChatMessage[] = [
					{ role: 'system', content: cand.systemPrompt },
					{ role: 'user', content: userMsg },
					{ role: 'assistant', content: asstMsg },
				];
				const estTokens = estimateTokens(messages);

				accepted.push({
					messages,
					_meta: {
						family: 'G_evolution',
						archetype,
						teacher: model,
						split,
						sourceIndex: cand.sourceIndex,
						estTokens,
					},
				});
				stats.ok++;
				byArchetype[archetype] = (byArchetype[archetype] || 0) + 1;
				processed++;
				console.log(
					`  ✓ [${processed}/${pending.length}] #${cand.sourceIndex} (${archetype}) ${estTokens}tok ${Date.now() - t0}ms`
				);
			} catch (err) {
				stats.req_err++;
				processed++;
				const msg = err instanceof Error ? err.message : String(err);
				console.log(
					`  ✗ [${processed}/${pending.length}] #${cand.sourceIndex} (${archetype}) req_err: ${msg.slice(0, 120)} ${Date.now() - t0}ms`
				);
			}
		}
	};

	await Promise.all(
		Array.from({ length: Math.min(concurrency, Math.max(1, pending.length)) }, () => worker())
	);

	// Deduplicate by sourceIndex when appending
	const combinedMap = new Map<number, EvolutionRow>();
	for (const row of existing) combinedMap.set(row._meta.sourceIndex, row);
	for (const row of accepted) combinedMap.set(row._meta.sourceIndex, row);
	const combined = [...combinedMap.values()].sort((a, b) => a._meta.sourceIndex - b._meta.sourceIndex);

	writeJsonl(outPath, combined);
	const passRate = pending.length > 0 ? ((stats.ok * 100) / pending.length).toFixed(1) : '0.0';
	console.log(
		`  ✓ Family G (${split}, teacher=${model}, append=${append}): +${accepted.length}/${pending.length} (${passRate}% pass) → total ${combined.length}`
	);
	console.log(`    stats=${JSON.stringify(stats)} | archetypes=${JSON.stringify(byArchetype)}`);
}

async function main(): Promise<void> {
	const args = parseArgs();
	if (args.help) {
		console.log(
			[
				'Usage: generate-v3-evolution.ts [options]',
				'  --out-dir <path>         Dataset directory (default from teacher-config / DATASET_OUT_DIR)',
				'  --base-url <urls>        Comma-separated OpenAI-compatible base URLs',
				'  --model <id>             Teacher model ID (default: qwen-4-35b)',
				'  --start <n>              Train candidate slice start (default: 0)',
				'  --count <n>              Train candidate slice count (default: 220)',
				'  --valid-start <n>        Valid candidate slice start (default: 0)',
				'  --valid-count <n>        Valid candidate slice count (default: 24)',
				'  --append                 Append to existing JSONL (deduped by sourceIndex)',
				'  --concurrency <n>        Parallel workers (default: 12)',
				'  --timeout-ms <n>         Per-request timeout ms (default: 150000)',
				'  --max-tokens-est <n>     Max estimated code+tests tokens (default: 6500)',
			].join('\n')
		);
		return;
	}

	const outDir = resolveOutDir(args.outDir);
	const baseCfg = loadTeacherConfig();
	const baseUrls = parseBaseUrls(args.baseUrl || baseCfg.provider.baseUrl);
	const sandboxTools = detectSandboxTools();
	if (!sandboxTools.tscPath || !sandboxTools.vitestPath) {
		throw new Error('Sandbox tools (tsc / vitest) not found. Run `npm run dataset:vo:sandbox:install`.');
	}
	const validateAst = await loadStandaloneValidator();

	const trainCandidates = loadCandidates(
		path.join(outDir, 'v3-family-a-gen.train.jsonl'),
		baseCfg.qloraExport.systemPrompt
	);
	const validCandidates = loadCandidates(
		path.join(outDir, 'v3-family-a-gen.valid.jsonl'),
		baseCfg.qloraExport.systemPrompt
	);
	console.log(
		`→ Loaded non-evolution VO candidates: train=${trainCandidates.length}, valid=${validCandidates.length} | endpoints=${baseUrls.join(', ')}`
	);

	const trainSlice = trainCandidates.slice(args.start, args.start + args.count);
	const validSlice = validCandidates.slice(args.validStart, args.validStart + args.validCount);

	if (trainSlice.length > 0) {
		await generateSplit(
			'train',
			trainSlice,
			outDir,
			sandboxTools,
			validateAst,
			baseUrls,
			args.model,
			args.concurrency,
			args.timeoutMs,
			args.maxTokensEst,
			args.append,
			args.omitEnableThinking
		);
	}
	if (validSlice.length > 0) {
		await generateSplit(
			'valid',
			validSlice,
			outDir,
			sandboxTools,
			validateAst,
			baseUrls,
			args.model,
			args.concurrency,
			args.timeoutMs,
			args.maxTokensEst,
			args.append,
			args.omitEnableThinking
		);
	}
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
