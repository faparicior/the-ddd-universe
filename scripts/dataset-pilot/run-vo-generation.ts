import fs from 'node:fs';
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
	};
	promptGen: {
		model: string;
		temperature: number;
		maxTokens: number;
		dedupJaccardThreshold: number;
	};
	codeGen: {
		temperature: number;
		maxTokens: number;
		teachers: { model: string; weight: number }[];
	};
	selfRepair: {
		enabled: boolean;
		maxRetries: number;
		temperature: number;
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

export function loadTeacherConfig(): TeacherConfig {
	const raw = fs.readFileSync(TEACHER_CONFIG_PATH, 'utf8');
	const cfg = JSON.parse(raw) as TeacherConfig;
	if (process.env.DATASET_BASE_URL) {
		cfg.provider.baseUrl = process.env.DATASET_BASE_URL;
	}
	return cfg;
}

export async function callChatCompletion(
	cfg: TeacherConfig,
	model: string,
	messages: { role: 'system' | 'user' | 'assistant'; content: string }[],
	temperature: number,
	maxTokens: number
): Promise<string> {
	const baseUrl = (cfg.provider.baseUrl || process.env.DATASET_BASE_URL || 'http://localhost:11434/v1').replace(/\/+$/, '');
	const apiKey = process.env[cfg.provider.apiKeyEnv] || cfg.provider.defaultApiKey;
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), cfg.provider.timeoutMs);

	try {
		const res = await fetch(`${baseUrl}/chat/completions`, {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				Authorization: `Bearer ${apiKey}`,
			},
			body: JSON.stringify({
				model,
				messages,
				temperature,
				max_tokens: maxTokens,
			}),
			signal: controller.signal,
		});

		if (!res.ok) {
			const body = await res.text().catch(() => '');
			throw new Error(`HTTP ${res.status} from ${baseUrl} (${model}): ${body.slice(0, 300)}`);
		}

		const data = (await res.json()) as {
			choices?: { message?: { content?: string } }[];
		};
		const content = data.choices?.[0]?.message?.content;
		if (!content) throw new Error(`Empty response from model ${model}`);
		return content.trim();
	} finally {
		clearTimeout(timer);
	}
}

/** Strip <think>...</think> blocks and markdown code fences before parsing JSON. */
export function extractJsonObject(raw: string): Record<string, unknown> {
	let cleaned = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
	const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
	if (fenceMatch) cleaned = fenceMatch[1].trim();
	const firstBrace = cleaned.indexOf('{');
	const lastBrace = cleaned.lastIndexOf('}');
	if (firstBrace === -1 || lastBrace === -1) {
		throw new Error(`No JSON object found in response: ${cleaned.slice(0, 160)}`);
	}
	return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1)) as Record<string, unknown>;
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
	/** Override Prompt-Gen model (e.g. reuse the currently loaded single model). */
	promptModel: string | null;
	/** Reuse the active Code-Gen teacher for Step 2A Prompt-Gen (avoids loading 2 models at once). */
	samePromptModel: boolean;
}

function parseArgs(): CliArgs {
	const args = process.argv.slice(2);
	let split: 'train' | 'eval_ood' = 'train';
	let limit: number | null = null;
	let dryRun = false;
	let baseUrl: string | null = null;
	let outDir: string | null = null;
	let onlyTeacher: string | null = null;
	let promptModel: string | null = null;
	let samePromptModel = false;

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
		} else if (args[i] === '--prompt-model' && args[i + 1]) {
			promptModel = args[++i];
		} else if (args[i] === '--same-prompt-model') {
			samePromptModel = true;
		}
	}
	return { split, limit, dryRun, baseUrl, outDir, onlyTeacher, promptModel, samePromptModel };
}

async function main(): Promise<void> {
	const { split, limit, dryRun, baseUrl, outDir: cliOutDir, onlyTeacher, promptModel, samePromptModel } = parseArgs();
	const cfg = loadTeacherConfig();
	if (baseUrl) {
		cfg.provider.baseUrl = baseUrl;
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

	if (fs.existsSync(outFile)) {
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

	console.log(
		`Split: ${split} | Total seeds: ${allSeeds.length} | Already done: ${doneIds.size} | Running now: ${batch.length}` +
			(onlyTeacher ? ` (teacher filter: ${onlyTeacher})` : '')
	);
	console.log(`Endpoint: ${baseUrl || process.env.DATASET_BASE_URL || cfg.provider.baseUrl}`);
	console.log(`Output dir: ${outDir}`);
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

	for (let i = 0; i < batch.length; i++) {
		const { seed, teacherModel } = batch[i];
		const activePromptModel = samePromptModel ? teacherModel : promptModel || cfg.promptGen.model;
		const specForSeed = {
			...DEFAULT_VO_SPEC,
			datasetSize: '1',
			includeUnitTests: seed.includeUnitTests,
			primitives: [seed.primitiveType],
		};
		const systemPrompt = generateDatasetPrompt(specForSeed, seed.promptLanguage);

		try {
			// Step 2A: Generate realistic developer prompt (without leaking AST rubric)
			const devPromptRaw = await callChatCompletion(
				cfg,
				activePromptModel,
				[{ role: 'user', content: buildPromptGenInstruction(seed) }],
				cfg.promptGen.temperature,
				cfg.promptGen.maxTokens
			);
			const devPrompt = devPromptRaw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();

			// Prompt deduplication check
			const tokens = tokenize(devPrompt);
			const isDup = seenPromptTokens.some(
				(prev) => jaccardSimilarity(tokens, prev) >= cfg.promptGen.dedupJaccardThreshold
			);
			if (isDup) {
				skippedDup++;
				console.log(`  [skip-dup] ${seed.seedId} (${seed.domain}/${seed.archetype})`);
				continue;
			}
			seenPromptTokens.push(tokens);

			// Step 2B: Generate Value Object code + tests using the station's Dataset Prompt
			const userMsg =
				seed.promptLanguage === 'es'
					? `Genera EXACTAMENTE 1 objeto JSON válido (sin markdown) para esta petición de desarrollador en el dominio "${seed.domain}" (bounded context "${seed.boundedContext}"):\n\n${devPrompt}`
					: `Generate EXACTLY 1 valid JSON object (no markdown) for this developer request in domain "${seed.domain}" (bounded context "${seed.boundedContext}"):\n\n${devPrompt}`;

			const rawCodeResponse = await callChatCompletion(
				cfg,
				teacherModel,
				[
					{ role: 'system', content: systemPrompt },
					{ role: 'user', content: userMsg },
				],
				cfg.codeGen.temperature,
				cfg.codeGen.maxTokens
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
					teacherModel,
					promptGenModel: activePromptModel,
				},
			};

			fs.appendFileSync(outFile, JSON.stringify(record) + '\n', 'utf8');
			generated++;
			console.log(
				`  [${generated}/${batch.length}] ${seed.seedId} (${teacherModel}) → ${record.filePath || '(missing path)'}`
			);
		} catch (err) {
			failed++;
			console.error(`  [error] ${seed.seedId}:`, err instanceof Error ? err.message : String(err));
		}
	}

	console.log(`\nDone. Generated: ${generated} | Skipped duplicates: ${skippedDup} | Failed: ${failed}`);
	console.log(`Output: ${path.relative(process.cwd(), outFile)}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
	main().catch((err) => {
		console.error(err);
		process.exit(1);
	});
}
