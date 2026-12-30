import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import {
	DEFAULT_VO_SPEC,
	generateDatasetPrompt,
} from '../../src/utils/valueObjectSpecGenerator';
import {
	buildPromptGenInstruction,
	type SeedSpec,
} from './prompt-gen-template';

export interface TeacherConfig {
	version: number;
	provider: {
		baseUrl: string;
		apiKeyEnv: string;
		defaultApiKey: string;
		timeoutMs: number;
		structuredOutputs?: boolean;
	};
	promptGen: {
		model: string;
		temperature: number;
		maxTokens: number;
		enableThinking?: boolean;
		dedupJaccardThreshold: number;
	};
	codeGen: {
		temperature: number;
		maxTokens: number;
		enableThinking?: boolean;
		teachers: { model: string; weight: number }[];
	};
	selfRepair: {
		enabled: boolean;
		maxRetries: number;
		temperature: number;
		maxTokens?: number;
		enableThinking?: boolean;
	};
	execution: {
		concurrency: number;
		smokeLimit: number;
	};
	qloraExport: {
		systemPrompt: string;
	};
}

export interface RawGeneratedRecord {
	seedId: string;
	split: 'train' | 'eval_ood';
	prompt: string;
	filePath: string;
	code: string;
	tests: string;
	metadata: {
		primitiveType: string;
		archetype: string;
		promptStyle: string;
		complexity: string;
		promptLanguage: string;
		domain: string;
		boundedContext: string;
		teacherModel: string;
		promptGenModel: string;
	};
}

const SCRIPT_DIR = path.dirname(new URL(import.meta.url).pathname);
const TEACHER_CONFIG_PATH = path.join(SCRIPT_DIR, 'teacher-config.json');
const DEFAULT_OUT_DIR = path.join(SCRIPT_DIR, 'out');

export function resolveOutDir(cliOutDir?: string | null): string {
	if (cliOutDir) return path.resolve(cliOutDir);
	if (process.env.DATASET_OUT_DIR) return path.resolve(process.env.DATASET_OUT_DIR);
	return DEFAULT_OUT_DIR;
}

/** Parse one or more comma-separated OpenAI-compatible base URLs (e.g. "http://tars:8000/v1,http://chappie:8000/v1"). */
export function parseBaseUrls(raw: string): string[] {
	const urls = raw
		.split(',')
		.map((s) => s.trim().replace(/\/+$/, ''))
		.filter(Boolean);
	return urls.length > 0 ? urls : ['http://localhost:11434/v1'];
}

export function loadTeacherConfig(): TeacherConfig {
	const raw = fs.readFileSync(TEACHER_CONFIG_PATH, 'utf8');
	const cfg = JSON.parse(raw) as TeacherConfig;
	if (process.env.DATASET_BASE_URL) {
		cfg.provider.baseUrl = process.env.DATASET_BASE_URL;
	}
	return cfg;
}

/** JSON Schema used for guided decoding of Step 2A developer prompts (prevents thinking leaks). */
export const PROMPT_RECORD_JSON_SCHEMA: Record<string, unknown> = {
	type: 'json_schema',
	json_schema: {
		name: 'developer_prompt',
		strict: true,
		schema: {
			type: 'object',
			properties: {
				prompt: { type: 'string' },
			},
			required: ['prompt'],
			additionalProperties: false,
		},
	},
};

/** JSON Schema used for guided decoding on OpenAI-compatible servers (vLLM, LM Studio, OpenAI, etc.). */
export const CODE_RECORD_JSON_SCHEMA: Record<string, unknown> = {
	type: 'json_schema',
	json_schema: {
		name: 'code_record',
		strict: true,
		schema: {
			type: 'object',
			properties: {
				filePath: { type: 'string' },
				code: { type: 'string' },
				tests: { type: 'string' },
			},
			required: ['filePath', 'code', 'tests'],
			additionalProperties: false,
		},
	},
};

/**
 * Strip `<think>...</think>` blocks and any text before a stray closing `</think>`
 * (some chat templates inject the opening `<think>` into the prompt itself).
 */
export function stripThinking(raw: string): string {
	let cleaned = raw.replace(/<think>[\s\S]*?<\/think>/gi, '');
	const closingIdx = cleaned.toLowerCase().lastIndexOf('</think>');
	if (closingIdx !== -1) {
		cleaned = cleaned.slice(closingIdx + '</think>'.length);
	}
	return cleaned.trim();
}

const PROMPT_LEAK_PREFIX_RE =
	/^(the user wants|the task:|let me think|let's think|we need to generate|i need to generate|generate one realistic|here is a realistic|seed details:|okay,\s*let(?:'s| me)|alright,\s*let(?:'s| me))/i;

const PROMPT_LEAK_METADATA_PATTERNS: RegExp[] = [
	/bounded context:[\s\S]{0,120}internal type:/i,
	/internal type:[\s\S]{0,120}archetype:[\s\S]{0,120}complexity:/i,
	/mandatory style\s*\(/i,
	/ask for unit tests\?:/i,
	/\b(this\s+archetype|primitiveType|arquetipo\s+es)\b/i,
];

/** Return a reason string if a generated user prompt looks empty, unstripped, or leaked CoT/metadata; otherwise null. */
export function detectPromptLeak(prompt: string): string | null {
	const trimmed = prompt.trim();
	if (trimmed.length < 20) {
		return `Prompt is empty or too short (${trimmed.length} chars).`;
	}
	if (/<\/?think>/i.test(trimmed)) {
		return 'Prompt contains leftover <think>/</think> tags.';
	}
	if (PROMPT_LEAK_PREFIX_RE.test(trimmed)) {
		return `Prompt starts with leaked reasoning prefix: "${trimmed.slice(0, 60)}"`;
	}
	for (const pattern of PROMPT_LEAK_METADATA_PATTERNS) {
		if (pattern.test(trimmed)) {
			return `Prompt contains leaked seed metadata matching ${pattern}`;
		}
	}
	return null;
}

function postJson(
	urlStr: string,
	headers: Record<string, string>,
	bodyStr: string,
	timeoutMs: number
): Promise<{ ok: boolean; status: number; text: string }> {
	return new Promise((resolve, reject) => {
		const url = new URL(urlStr);
		const client = url.protocol === 'https:' ? https : http;
		const req = client.request(
			url,
			{
				method: 'POST',
				headers: {
					...headers,
					'Content-Length': Buffer.byteLength(bodyStr, 'utf8'),
				},
			},
			(res) => {
				const chunks: Buffer[] = [];
				res.on('data', (chunk: Buffer) => chunks.push(chunk));
				res.on('end', () => {
					const status = res.statusCode ?? 0;
					const text = Buffer.concat(chunks).toString('utf8');
					resolve({ ok: status >= 200 && status < 300, status, text });
				});
			}
		);
		req.setTimeout(timeoutMs, () => {
			req.destroy(new Error(`Request timed out after ${timeoutMs}ms`));
		});
		req.on('error', reject);
		req.write(bodyStr);
		req.end();
	});
}

export async function callChatCompletion(
	cfg: TeacherConfig,
	model: string,
	messages: { role: 'system' | 'user' | 'assistant'; content: string }[],
	temperature: number,
	maxTokens: number,
	options?: {
		enableThinking?: boolean;
		reasoningEffort?: string;
		responseFormat?: Record<string, unknown>;
		baseUrl?: string;
		rejectTruncated?: boolean;
		timeoutMs?: number;
	}
): Promise<string> {
	const baseUrl = (
		options?.baseUrl || parseBaseUrls(cfg.provider.baseUrl || process.env.DATASET_BASE_URL || '')[0]
	).replace(/\/+$/, '');
	const apiKey = process.env[cfg.provider.apiKeyEnv] || cfg.provider.defaultApiKey;
	const timeoutMs = options?.timeoutMs ?? cfg.provider.timeoutMs;

	const payload: Record<string, unknown> = {
		model,
		messages,
		temperature,
		max_tokens: maxTokens,
	};
	if (options?.enableThinking !== undefined) {
		payload.chat_template_kwargs = { enable_thinking: options.enableThinking };
	}
	if (options?.reasoningEffort) {
		payload.reasoning_effort = options.reasoningEffort;
	}
	if (options?.responseFormat && cfg.provider.structuredOutputs !== false) {
		payload.response_format = options.responseFormat;
	}

	const res = await postJson(
		`${baseUrl}/chat/completions`,
		{
			'Content-Type': 'application/json',
			Authorization: `Bearer ${apiKey}`,
		},
		JSON.stringify(payload),
		timeoutMs
	);

	if (!res.ok) {
		throw new Error(`HTTP ${res.status} from ${baseUrl} (${model}): ${res.text.slice(0, 300)}`);
	}

	const data = JSON.parse(res.text) as {
		choices?: {
			finish_reason?: string | null;
			message?: {
				content?: string | null;
				reasoning?: string | null;
				reasoning_content?: string | null;
			};
		}[];
		usage?: {
			completion_tokens_details?: {
				reasoning_tokens?: number;
			};
		};
	};
	const choice = data.choices?.[0];
	const finishReason = choice?.finish_reason ?? 'unknown';
	if (options?.rejectTruncated && finishReason === 'length') {
		throw new Error(
			`Response truncated from model ${model} (finish_reason=length, max_tokens=${maxTokens}).`
		);
	}
	const content = choice?.message?.content;
	if (!content || !content.trim()) {
		const reasoningTokens = data.usage?.completion_tokens_details?.reasoning_tokens;
		const reasoningChars = (choice?.message?.reasoning ?? choice?.message?.reasoning_content ?? '').length;
		const reasoningInfo =
			reasoningTokens !== undefined
				? `reasoning_tokens=${reasoningTokens}`
				: reasoningChars > 0
					? `reasoning_chars=${reasoningChars}`
					: 'reasoning=none';
		throw new Error(
			`Empty response from model ${model} (finish_reason=${finishReason}, ${reasoningInfo}, max_tokens=${maxTokens}). ` +
			`Try increasing maxTokens in teacher-config.json or pass --no-thinking.`
		);
	}
	return content.trim();
}

/** Strip <think>...</think> blocks and outer markdown code fences before parsing JSON. */
export function extractJsonObject(raw: string): Record<string, unknown> {
	let cleaned = stripThinking(raw);
	// Only strip an outer fence — embedded ```ts blocks inside JSON string values must be preserved.
	const fenceMatch = cleaned.match(/^```(?:json)?\s*([\s\S]*?)```\s*$/i);
	if (fenceMatch) cleaned = fenceMatch[1].trim();
	const firstBrace = cleaned.indexOf('{');
	const lastBrace = cleaned.lastIndexOf('}');
	if (firstBrace === -1 || lastBrace === -1) {
		throw new Error(`No JSON object found in response: ${cleaned.slice(0, 160)}`);
	}
	try {
		return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1)) as Record<string, unknown>;
	} catch (primaryErr) {
		// Fallback: scan balanced top-level { ... } objects respecting string literals and escapes
		let depth = 0;
		let start = -1;
		let inString = false;
		let escape = false;
		for (let i = 0; i < cleaned.length; i++) {
			const ch = cleaned[i];
			if (escape) {
				escape = false;
				continue;
			}
			if (inString) {
				if (ch === '\\') escape = true;
				else if (ch === '"') inString = false;
				continue;
			}
			if (ch === '"') {
				inString = true;
			} else if (ch === '{') {
				if (depth === 0) start = i;
				depth++;
			} else if (ch === '}') {
				depth--;
				if (depth === 0 && start !== -1) {
					const slice = cleaned.slice(start, i + 1);
					try {
						const candidate = JSON.parse(slice) as Record<string, unknown>;
						if (candidate && typeof candidate === 'object' && ('code' in candidate || 'filePath' in candidate)) {
							return candidate;
						}
					} catch {
						// Keep scanning next top-level object
					}
					start = -1;
				}
			}
		}
		throw primaryErr;
	}
}

/** Lightweight token-trigram Jaccard similarity for prompt deduplication. */
function tokenize(text: string): Set<string> {
	const words = text
		.toLowerCase()
		.replace(/[^a-z0-9áéíóúñü\s]/gi, ' ')
		.split(/\s+/)
		.filter((w) => w.length > 2);
	const set = new Set<string>(words);
	for (let i = 0; i < words.length - 1; i++) {
		set.add(`${words[i]}_${words[i + 1]}`);
	}
	return set;
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
	if (a.size === 0 || b.size === 0) return 0;
	let intersection = 0;
	for (const token of a) {
		if (b.has(token)) intersection++;
	}
	return intersection / (a.size + b.size - intersection);
}

function gcd(a: number, b: number): number {
	return b === 0 ? a : gcd(b, a % b);
}

/** Deterministic teacher assignment by original seed index (GCD-reduced so small batches stay balanced). */
export function pickCodeGenTeacher(cfg: TeacherConfig, seedIndex: number): string {
	const divisor = cfg.codeGen.teachers.reduce((acc, t) => gcd(acc, t.weight), cfg.codeGen.teachers[0]?.weight ?? 1) || 1;
	const reduced = cfg.codeGen.teachers.map((t) => ({ model: t.model, weight: Math.max(1, Math.round(t.weight / divisor)) }));
	const totalWeight = reduced.reduce((sum, t) => sum + t.weight, 0);
	const bucket = seedIndex % totalWeight;
	let acc = 0;
	for (const t of reduced) {
		acc += t.weight;
		if (bucket < acc) return t.model;
	}
	return reduced[0].model;
}

interface CliArgs {
	split: 'train' | 'eval_ood';
	limit: number | null;
	dryRun: boolean;
	/** Override OpenAI-compatible endpoint URL (e.g. http://citadel:8000/v1). */
	baseUrl: string | null;
	/** Override output directory (defaults to DATASET_OUT_DIR or scripts/dataset-pilot/out). */
	outDir: string | null;
	/** Filter to only seeds assigned to this Code-Gen teacher (for single-model local servers). */
	onlyTeacher: string | null;
	/** Override the API model ID sent to /chat/completions while keeping --teacher for 50/50 slicing. */
	modelOverride: string | null;
	/** Override Prompt-Gen model (e.g. reuse the currently loaded single model). */
	promptModel: string | null;
	/** Reuse the active Code-Gen teacher for Step 2A Prompt-Gen (avoids loading 2 models at once). */
	samePromptModel: boolean;
	/** Disable model thinking/reasoning tokens via chat_template_kwargs.enable_thinking=false. */
	noThinking: boolean;
	/** Max concurrent in-flight requests (defaults to teacher-config.json execution.concurrency). */
	concurrency: number | null;
	/** Delete existing generated/verified outputs for this split and start from scratch (keeps seeds). */
	fresh: boolean;
}

function parseArgs(): CliArgs {
	const args = process.argv.slice(2);
	let split: 'train' | 'eval_ood' = 'train';
	let limit: number | null = null;
	let dryRun = false;
	let baseUrl: string | null = null;
	let outDir: string | null = null;
	let onlyTeacher: string | null = null;
	let modelOverride: string | null = null;
	let promptModel: string | null = null;
	let samePromptModel = false;
	let noThinking = false;
	let concurrency: number | null = null;
	let fresh = false;

	for (let i = 0; i < args.length; i++) {
		if (args[i] === '--split' && args[i + 1]) {
			const val = args[++i];
			if (val !== 'train' && val !== 'eval_ood') {
				throw new Error(`Invalid --split "${val}" (use train or eval_ood)`);
			}
			split = val;
		} else if (args[i] === '--limit' && args[i + 1]) {
			limit = Number(args[++i]);
		} else if (args[i] === '--dry-run') {
			dryRun = true;
		} else if (args[i] === '--base-url' && args[i + 1]) {
			baseUrl = args[++i];
		} else if (args[i] === '--out-dir' && args[i + 1]) {
			outDir = args[++i];
		} else if (args[i] === '--teacher' && args[i + 1]) {
			onlyTeacher = args[++i];
		} else if (args[i] === '--model' && args[i + 1]) {
			modelOverride = args[++i];
		} else if (args[i] === '--prompt-model' && args[i + 1]) {
			promptModel = args[++i];
		} else if (args[i] === '--same-prompt-model') {
			samePromptModel = true;
		} else if (args[i] === '--no-thinking') {
			noThinking = true;
		} else if (args[i] === '--concurrency' && args[i + 1]) {
			const parsed = Number(args[++i]);
			if (!Number.isInteger(parsed) || parsed < 1) {
				throw new Error(`Invalid --concurrency "${args[i]}" (use a positive integer)`);
			}
			concurrency = parsed;
		} else if (args[i] === '--fresh' || args[i] === '--reset') {
			fresh = true;
		}
	}
	return { split, limit, dryRun, baseUrl, outDir, onlyTeacher, modelOverride, promptModel, samePromptModel, noThinking, concurrency, fresh };
}

async function main(): Promise<void> {
	const { split, limit, dryRun, baseUrl, outDir: cliOutDir, onlyTeacher, modelOverride, promptModel, samePromptModel, noThinking, concurrency, fresh } = parseArgs();
	const cfg = loadTeacherConfig();
	if (baseUrl) {
		cfg.provider.baseUrl = baseUrl;
	}
	if (onlyTeacher && !cfg.codeGen.teachers.some((t) => t.model === onlyTeacher)) {
		const configured = cfg.codeGen.teachers.map((t) => `"${t.model}"`).join(', ');
		throw new Error(
			`Unknown --teacher "${onlyTeacher}". Configured teachers in teacher-config.json: ${configured}.\n` +
			`Either update scripts/dataset-pilot/teacher-config.json to match your server ID, ` +
			`or pass --teacher <configured-name> --model "${onlyTeacher}".`
		);
	}
	const outDir = resolveOutDir(cliOutDir);
	fs.mkdirSync(outDir, { recursive: true });

	const seedsFile = path.join(outDir, split === 'train' ? 'vo-seeds.train.jsonl' : 'vo-seeds.eval-ood.jsonl');
	if (!fs.existsSync(seedsFile)) {
		throw new Error(`Seeds file not found: ${seedsFile}. Run "npm run dataset:vo:seeds" first.`);
	}

	const allSeeds: SeedSpec[] = fs
		.readFileSync(seedsFile, 'utf8')
		.trim()
		.split('\n')
		.filter(Boolean)
		.map((line) => JSON.parse(line) as SeedSpec);

	const outFile = path.join(outDir, `vo-raw.${split}.jsonl`);
	const doneIds = new Set<string>();
	const seenPromptTokens: Set<string>[] = [];

	if (fresh) {
		const staleFiles = [
			outFile,
			path.join(outDir, `vo-verified.${split}.jsonl`),
			path.join(outDir, `vo-rejected.${split}.jsonl`),
			path.join(outDir, `vo-qlora.${split}.jsonl`),
			path.join(outDir, `vo-dpo-pairs.${split}.jsonl`),
		];
		if (dryRun) {
			console.log(`[DRY RUN] --fresh would clear existing ${split} output files (keeping seeds)`);
		} else {
			for (const file of staleFiles) {
				if (fs.existsSync(file)) fs.rmSync(file, { force: true });
			}
			console.log(`Fresh start (--fresh): cleared existing ${split} output files.`);
		}
	} else if (fs.existsSync(outFile)) {
		for (const line of fs.readFileSync(outFile, 'utf8').trim().split('\n').filter(Boolean)) {
			try {
				const rec = JSON.parse(line) as RawGeneratedRecord;
				doneIds.add(rec.seedId);
				seenPromptTokens.push(tokenize(rec.prompt));
			} catch {
				// Ignore partial line
			}
		}
	}

	const assigned = allSeeds.map((seed, seedIndex) => ({
		seed,
		teacherModel: pickCodeGenTeacher(cfg, seedIndex),
	}));

	const pending = assigned.filter(({ seed, teacherModel }) => {
		if (doneIds.has(seed.seedId)) return false;
		if (onlyTeacher && teacherModel !== onlyTeacher) return false;
		return true;
	});
	const batch = limit !== null ? pending.slice(0, limit) : pending;
	const effectiveConcurrency = concurrency ?? Math.max(1, cfg.execution.concurrency || 1);
	const endpoints = parseBaseUrls(baseUrl || cfg.provider.baseUrl);
	// Group seeds sharing the same system prompt to maximize vLLM prefix-cache hits
	batch.sort((a, b) => {
		const keyA = `${a.seed.promptLanguage}|${a.seed.primitiveType}|${a.seed.includeUnitTests}`;
		const keyB = `${b.seed.promptLanguage}|${b.seed.primitiveType}|${b.seed.includeUnitTests}`;
		return keyA.localeCompare(keyB);
	});

	console.log(
		`Split: ${split} | Total seeds: ${allSeeds.length} | Already done: ${doneIds.size} | Running now: ${batch.length}` +
			(onlyTeacher ? ` (teacher filter: ${onlyTeacher})` : '')
	);
	console.log(`Endpoints (${endpoints.length}): ${endpoints.join(', ')}`);
	console.log(`Output dir: ${outDir}`);
	console.log(`Concurrency: ${effectiveConcurrency}/endpoint (${endpoints.length * effectiveConcurrency} max workers)`);
	if (modelOverride) {
		console.log(`API model override: ${modelOverride}`);
	}
	console.log(
		`Prompt-Gen model: ${samePromptModel ? '(same as active teacher)' : promptModel || cfg.promptGen.model}`
	);
	console.log(`Code-Gen teachers: ${cfg.codeGen.teachers.map((t) => `${t.model} (${t.weight}%)`).join(', ')}`);

	if (dryRun) {
		console.log('\n[DRY RUN] Sample Step 2A Prompt-Gen instruction for first pending seed:\n');
		if (batch[0]) console.log(buildPromptGenInstruction(batch[0].seed));
		return;
	}

	let generated = 0;
	let skippedDup = 0;
	let failed = 0;
	let cursor = 0;

	async function processItem({ seed, teacherModel }: { seed: SeedSpec; teacherModel: string }, endpointUrl: string): Promise<void> {
		const apiCodeModel = modelOverride || teacherModel;
		const activePromptModel = samePromptModel ? apiCodeModel : promptModel || cfg.promptGen.model;
		const specForSeed = {
			...DEFAULT_VO_SPEC,
			datasetSize: '1',
			includeUnitTests: seed.includeUnitTests,
			primitives: [seed.primitiveType],
		};
		const systemPrompt = generateDatasetPrompt(specForSeed, seed.promptLanguage);

		try {
			// Step 2A: Generate realistic developer prompt (without leaking AST rubric or thinking trace)
			const devPromptRaw = await callChatCompletion(
				cfg,
				activePromptModel,
				[{ role: 'user', content: buildPromptGenInstruction(seed) }],
				cfg.promptGen.temperature,
				cfg.promptGen.maxTokens,
				{
					enableThinking: noThinking ? false : cfg.promptGen.enableThinking,
					responseFormat: PROMPT_RECORD_JSON_SCHEMA,
					baseUrl: endpointUrl,
					rejectTruncated: true,
				}
			);
			const devPrompt =
				cfg.provider.structuredOutputs !== false
					? stripThinking(String(extractJsonObject(devPromptRaw).prompt ?? ''))
					: stripThinking(devPromptRaw);
			const leakReason = detectPromptLeak(devPrompt);
			if (leakReason) {
				throw new Error(`Prompt leak detected (${leakReason})`);
			}

			// Prompt deduplication check
			const tokens = tokenize(devPrompt);
			const isDup = seenPromptTokens.some(
				(prev) => jaccardSimilarity(tokens, prev) >= cfg.promptGen.dedupJaccardThreshold
			);
			if (isDup) {
				skippedDup++;
				console.log(`  [skip-dup] ${seed.seedId} (${seed.domain}/${seed.archetype})`);
				return;
			}
			seenPromptTokens.push(tokens);

			// Step 2B: Generate Value Object code + tests using the station's Dataset Prompt
			const userMsg =
				seed.promptLanguage === 'es'
					? `Genera EXACTAMENTE 1 objeto JSON válido (sin markdown) con las claves {"filePath","code","tests"} para esta petición de desarrollador en el dominio "${seed.domain}" (bounded context "${seed.boundedContext}"):

${devPrompt}

Checklist obligatorio de compilación, AST y tests:
- Usa \`src/${seed.boundedContext}/domain/value-objects/<kebab-case>.ts\` como \`filePath\`.
- Escribe SIEMPRE todo el código, identificadores, mensajes de error, comentarios y descripciones \`describe\`/\`it\` de Vitest en inglés idiomático.
- Nunca pongas anotación de tipo de retorno (como \`: void\`) en ninguna declaración \`constructor(...)\`.
- Nunca pongas el mismo nombre a un campo \`private readonly\` y a un \`get\` (prefija los campos con \`_\`, p. ej. \`private readonly _amount\` + \`get amount()\`, para evitar \`TS2300\`).
- Expón SIEMPRE \`public static create(...)\` (y en Value Objects compuestos, también \`public static fromData(...)\` delegando en \`create(...)\` para validar siempre todas las invariantes).
- Importa excepciones de dominio \`*Error\` desde \`../exceptions/<kebab-case-error>\`: nunca lances \`Error\`/\`RangeError\`/\`TypeError\` genéricos, nunca declares clases \`*Error\` inline dentro del archivo del Value Object y NUNCA importes y declares la misma clase \`*Error\` en el mismo archivo (evita \`TS2395\`/\`TS2440\`).
- Determinismo de reloj: para lógica dependiente de la fecha/hora actual, recibe \`now: Date\` como parámetro explícito en vez de llamar a \`new Date()\`/\`Date.now()\` dentro del VO; si un método necesita obligatoriamente el reloj del sistema, congela el tiempo en los tests con \`vi.useFakeTimers()\` + \`vi.setSystemTime(...)\` y restáuralo con \`vi.useRealTimers()\`.
- NO definas, importes ni devuelvas wrappers \`Result<T, E>\` (usa siempre excepciones de dominio tipadas según el contrato); mantén el Value Object enfocado y conciso (sin tablas gigantes ni helpers ajenos).
- Mantén el archivo autocontenido: importa únicamente excepciones desde \`../exceptions/<kebab-case-error>\` y NUNCA importes archivos hermanos locales inexistentes (como \`./otro-vo\`); define cualquier tipo o interfaz auxiliar en el mismo archivo.
- En Value Objects escalares de una sola propiedad, expón SIEMPRE \`public get value(): <Tipo>\` (aunque también añadas un alias semántico); en Value Objects compuestos y de colección (\`readonly T[]\`, \`ReadonlyArray<T>\`, \`ReadonlySet\`, \`ReadonlyMap\`), expón getters públicos semánticos (p. ej. \`get items()\`, \`get stops()\`).
- Llama SIEMPRE a \`Object.freeze(this);\` al final del constructor para que los tests de inmutabilidad en runtime pasen.
- Asegúrate de que \`tests\` importe desde \`'./<basename>'\` acorde a \`filePath\` y que cada aserción coincida exactamente con el comportamiento de \`code\`.`
					: `Generate EXACTLY 1 valid JSON object (no markdown) with keys {"filePath","code","tests"} for this developer request in domain "${seed.domain}" (bounded context "${seed.boundedContext}"):

${devPrompt}

Mandatory compile, AST, and test checklist:
- Use \`src/${seed.boundedContext}/domain/value-objects/<kebab-case>.ts\` as \`filePath\`.
- ALWAYS write all code, identifiers, error messages, comments, and Vitest \`describe\`/\`it\` descriptions strictly in idiomatic English.
- Never put a return type annotation (such as \`: void\`) on any \`constructor(...)\` declaration.
- Never give a \`private readonly\` field the same name as a \`get\` accessor (prefix backing fields with \`_\`, e.g. \`private readonly _amount\` + \`get amount()\`, to avoid \`TS2300\`).
- Always expose \`public static create(...)\` (and for composite Value Objects, also expose \`public static fromData(...)\` delegating to \`create(...)\` so invariants are always validated).
- Import typed \`*Error\` domain exceptions from \`../exceptions/<kebab-case-error>\` — never throw generic \`Error\`/\`RangeError\`/\`TypeError\`, never declare \`*Error\` classes inline in the Value Object file, and NEVER both import and declare the same \`*Error\` class in the same file (prevents \`TS2395\`/\`TS2440\`).
- Clock determinism: for date/time-dependent logic, accept \`now: Date\` as an explicit parameter instead of calling \`new Date()\`/\`Date.now()\` inside the VO; if a method strictly requires the system clock, freeze time in tests with \`vi.useFakeTimers()\` + \`vi.setSystemTime(...)\` and restore with \`vi.useRealTimers()\`.
- Do NOT define, import, or return \`Result<T, E>\` wrappers (always use typed domain exceptions per the contract); keep the Value Object focused and concise (avoid giant lookup tables or unrelated helpers).
- Keep the file self-contained: only import domain exceptions from \`../exceptions/<kebab-case-error>\` and NEVER import non-existent sibling local files (like \`./other-vo\`); define any small internal helper type/interface in the same file.
- For single-scalar Value Objects, ALWAYS expose \`public get value(): <Type>\` (even if you also provide a semantic alias); for composite and collection Value Objects (\`readonly T[]\`, \`ReadonlyArray<T>\`, \`ReadonlySet\`, \`ReadonlyMap\`), expose semantic public getters (e.g. \`get items()\`, \`get stops()\`).
- Always call \`Object.freeze(this);\` at the end of the constructor so runtime immutability tests pass cleanly.
- Ensure \`tests\` imports from \`'./<basename>'\` matching \`filePath\` and every assertion matches the exact behavior of \`code\`.`;

			const rawCodeResponse = await callChatCompletion(
				cfg,
				apiCodeModel,
				[
					{ role: 'system', content: systemPrompt },
					{ role: 'user', content: userMsg },
				],
				cfg.codeGen.temperature,
				cfg.codeGen.maxTokens,
				{
					enableThinking: noThinking ? false : cfg.codeGen.enableThinking,
					responseFormat: CODE_RECORD_JSON_SCHEMA,
					baseUrl: endpointUrl,
				}
			);

			const parsed = extractJsonObject(rawCodeResponse);
			const record: RawGeneratedRecord = {
				seedId: seed.seedId,
				split: seed.split,
				prompt: devPrompt,
				filePath: String(parsed.filePath || ''),
				code: String(parsed.code || ''),
				tests: String(parsed.tests || ''),
				metadata: {
					primitiveType: seed.primitiveType,
					archetype: seed.archetype,
					promptStyle: seed.promptStyle,
					complexity: seed.complexity,
					promptLanguage: seed.promptLanguage,
					domain: seed.domain,
					boundedContext: seed.boundedContext,
					teacherModel: apiCodeModel,
					promptGenModel: activePromptModel,
				},
			};

			fs.appendFileSync(outFile, JSON.stringify(record) + '\n', 'utf8');
			generated++;
			console.log(
				`  [${generated}/${batch.length}] ${seed.seedId} (${apiCodeModel}) → ${record.filePath || '(missing path)'}`
			);
		} catch (err) {
			failed++;
			console.error(`  [error] ${seed.seedId}:`, err instanceof Error ? err.message : String(err));
		}
	}

	const workerCount = Math.min(endpoints.length * effectiveConcurrency, batch.length);
	await Promise.all(
		Array.from({ length: workerCount }, async (_, workerIdx) => {
			const endpointUrl = endpoints[workerIdx % endpoints.length];
			while (true) {
				const idx = cursor++;
				if (idx >= batch.length) break;
				await processItem(batch[idx], endpointUrl);
			}
		})
	);

	console.log(`\nDone. Generated: ${generated} | Skipped duplicates: ${skippedDup} | Failed: ${failed}`);
	console.log(`Output: ${path.relative(process.cwd(), outFile)}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
	main().catch((err) => {
		console.error(err);
		process.exit(1);
	});
}
