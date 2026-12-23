import fs from 'node:fs';
import path from 'node:path';
import {
	CODE_RECORD_JSON_SCHEMA,
	PROMPT_RECORD_JSON_SCHEMA,
	callChatCompletion,
	detectPromptLeak,
	extractJsonObject,
	loadTeacherConfig,
	parseBaseUrls,
	pickCodeGenTeacher,
	resolveOutDir,
	stripThinking,
} from './run-vo-generation';
import {
	detectSandboxTools,
	runSandboxChecksAsync,
	type SandboxAvailability,
} from './sandbox-check';

interface ReplayCategory {
	id: string;
	weight: number;
	description: string;
	examples: string[];
}

interface ReplayConfig {
	version: string;
	station: string;
	language: string;
	rngSeed: number;
	replayRatio: number;
	targetReplayCount: number;
	includeUnitTestsRate: number;
	languages: Record<'es' | 'en', number>;
	categories: ReplayCategory[];
}

interface ReplayRecord {
	id: string;
	category: string;
	language: 'es' | 'en';
	prompt: string;
	filePath: string;
	code: string;
	tests: string;
	metadata: {
		kind: 'replay_non_vo';
		category: string;
		promptLanguage: 'es' | 'en';
		teacherModel: string;
	};
}

const SCRIPT_DIR = path.dirname(new URL(import.meta.url).pathname);
const CONFIG_PATH = path.join(SCRIPT_DIR, 'replay-seed-config.json');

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

function parseArgs(): {
	limit?: number;
	skipSandbox: boolean;
	skipTests: boolean;
	baseUrl: string | null;
	outDir: string | null;
	onlyTeacher: string | null;
	modelOverride: string | null;
	samePromptModel: boolean;
	noThinking: boolean;
	concurrency: number | null;
	fresh: boolean;
} {
	const args = process.argv.slice(2);
	let limit: number | undefined;
	let skipSandbox = false;
	let skipTests = false;
	let baseUrl: string | null = null;
	let outDir: string | null = null;
	let onlyTeacher: string | null = null;
	let modelOverride: string | null = null;
	let samePromptModel = false;
	let noThinking = false;
	let concurrency: number | null = null;
	let fresh = false;

	for (let i = 0; i < args.length; i++) {
		if (args[i] === '--limit' && args[i + 1]) {
			limit = Number(args[++i]);
		} else if (args[i] === '--skip-sandbox') {
			skipSandbox = true;
		} else if (args[i] === '--skip-tests') {
			skipTests = true;
		} else if (args[i] === '--base-url' && args[i + 1]) {
			baseUrl = args[++i];
		} else if (args[i] === '--out-dir' && args[i + 1]) {
			outDir = args[++i];
		} else if (args[i] === '--teacher' && args[i + 1]) {
			onlyTeacher = args[++i];
		} else if (args[i] === '--model' && args[i + 1]) {
			modelOverride = args[++i];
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
	return { limit, skipSandbox, skipTests, baseUrl, outDir, onlyTeacher, modelOverride, samePromptModel, noThinking, concurrency, fresh };
}

function looksLikeAccidentalVo(code: string): boolean {
	// Replay tasks should NOT turn plain helpers/DTOs into DDD Value Objects with private constructor + Object.freeze
	const hasPrivateCtor = /private\s+constructor\s*\(/.test(code);
	const hasFreeze = /Object\.freeze\s*\(\s*this\s*\)/.test(code);
	const hasStaticCreate = /static\s+(create|from|of)\s*\(/.test(code);
	return hasPrivateCtor && hasFreeze && hasStaticCreate;
}

function formatAssistantReply(rec: ReplayRecord): string {
	const sections = [
		`File: \`${rec.filePath}\``,
		'',
		'```ts',
		rec.code.trim(),
		'```',
	];
	if (rec.tests.trim()) {
		sections.push('', 'Tests:', '', '```ts', rec.tests.trim(), '```');
	}
	return sections.join('\n');
}

function buildReplayPlan(cfg: ReplayConfig, count: number): {
	id: string;
	category: ReplayCategory;
	language: 'es' | 'en';
	includeUnitTests: boolean;
	seedHint: string;
}[] {
	const rng = mulberry32(cfg.rngSeed);
	const totalWeight = cfg.categories.reduce((acc, c) => acc + c.weight, 0);
	const items: {
		id: string;
		category: ReplayCategory;
		language: 'es' | 'en';
		includeUnitTests: boolean;
		seedHint: string;
	}[] = [];

	for (let i = 0; i < count; i++) {
		let r = rng() * totalWeight;
		let chosen = cfg.categories[cfg.categories.length - 1];
		for (const c of cfg.categories) {
			r -= c.weight;
			if (r <= 0) {
				chosen = c;
				break;
			}
		}
		const language: 'es' | 'en' = rng() * 100 < cfg.languages.es ? 'es' : 'en';
		const includeUnitTests = rng() < cfg.includeUnitTestsRate;
		const seedHint = chosen.examples[i % chosen.examples.length];
		items.push({
			id: `replay-ts-${String(i + 1).padStart(4, '0')}`,
			category: chosen,
			language,
			includeUnitTests,
			seedHint,
		});
	}
	return items;
}

async function main(): Promise<void> {
	const { limit, skipSandbox, skipTests, baseUrl, outDir: cliOutDir, onlyTeacher, modelOverride, samePromptModel, noThinking, concurrency, fresh } = parseArgs();
	const replayCfg = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')) as ReplayConfig;
	const teacherCfg = loadTeacherConfig();
	if (baseUrl) {
		teacherCfg.provider.baseUrl = baseUrl;
	}
	if (onlyTeacher && !teacherCfg.codeGen.teachers.some((t) => t.model === onlyTeacher)) {
		const configured = teacherCfg.codeGen.teachers.map((t) => `"${t.model}"`).join(', ');
		throw new Error(
			`Unknown --teacher "${onlyTeacher}". Configured teachers in teacher-config.json: ${configured}.\n` +
			`Either update scripts/dataset-pilot/teacher-config.json to match your server ID, ` +
			`or pass --teacher <configured-name> --model "${onlyTeacher}".`
		);
	}
	const outDir = resolveOutDir(cliOutDir);
	fs.mkdirSync(outDir, { recursive: true });

	const sandboxTools: SandboxAvailability = skipSandbox
		? { tscPath: null, vitestPath: null }
		: detectSandboxTools();

	if (!skipSandbox && !sandboxTools.tscPath && !sandboxTools.vitestPath) {
		console.warn(
			'⚠ Sandbox tools not installed. Run "npm run dataset:vo:sandbox:install" to enable tsc + vitest verification.'
		);
	}

	const outFile = path.join(outDir, 'replay-qlora.train.jsonl');
	const doneIds = new Set<string>();
	if (fresh) {
		if (fs.existsSync(outFile)) fs.rmSync(outFile, { force: true });
		console.log('Fresh start (--fresh): cleared replay-qlora.train.jsonl.');
	} else if (fs.existsSync(outFile)) {
		for (const line of fs.readFileSync(outFile, 'utf8').split('\n')) {
			if (!line.trim()) continue;
			try {
				const parsed = JSON.parse(line) as { metadata?: { id?: string } };
				if (parsed.metadata?.id) doneIds.add(parsed.metadata.id);
			} catch {
				// ignore malformed line
			}
		}
	}

	const targetCount = limit ?? replayCfg.targetReplayCount;
	const plan = buildReplayPlan(replayCfg, targetCount);

	const effectiveConcurrency = concurrency ?? Math.max(1, teacherCfg.execution.concurrency || 1);
	const endpoints = parseBaseUrls(baseUrl || teacherCfg.provider.baseUrl);
	const pendingItems: { item: (typeof plan)[number]; index: number; teacherModel: string }[] = [];
	let resumed = 0;
	let otherTeacher = 0;
	for (let i = 0; i < plan.length; i++) {
		const item = plan[i];
		const teacherModel = pickCodeGenTeacher(teacherCfg, i);
		if (doneIds.has(item.id)) {
			resumed++;
			continue;
		}
		if (onlyTeacher && teacherModel !== onlyTeacher) {
			otherTeacher++;
			continue;
		}
		pendingItems.push({ item, index: i, teacherModel });
	}

	console.log(`→ Replay Mix generation (${plan.length} target, ${doneIds.size} already done, ${pendingItems.length} running, concurrency=${effectiveConcurrency}/endpoint x ${endpoints.length} = ${endpoints.length * effectiveConcurrency} max workers)`);
	console.log(`  Endpoints: ${endpoints.join(', ')}`);
	let generated = 0;
	let rejected = 0;
	let cursor = 0;

	async function processReplay({ item, index, teacherModel }: (typeof pendingItems)[number], endpointUrl: string): Promise<void> {
		try {
			// Step A: generate a natural non-VO developer prompt
			const apiCodeModel = modelOverride || teacherModel;
			const activePromptModel = samePromptModel ? apiCodeModel : teacherCfg.promptGen.model;
			const langLabel = item.language === 'es' ? 'Spanish' : 'English';
			const promptInstruction = `Write ONE realistic, specific developer request in ${langLabel} asking for a small standalone TypeScript utility or DTO in category "${item.category.id}" (${item.category.description}).
Inspiration (do NOT copy verbatim, vary the domain and function name): ${item.seedHint}.
${item.includeUnitTests ? 'Ask for Vitest unit tests.' : 'Do not ask for unit tests.'}
IMPORTANT: This is a normal TypeScript task, NOT a DDD Value Object. Do NOT mention DDD or Value Objects.
Return ONLY a valid JSON object {"prompt": "<developer request>"}.`;

			const userPromptRaw = await callChatCompletion(
				teacherCfg,
				activePromptModel,
				[{ role: 'user', content: promptInstruction }],
				teacherCfg.promptGen.temperature,
				teacherCfg.promptGen.maxTokens,
				{
					enableThinking: noThinking ? false : teacherCfg.promptGen.enableThinking,
					responseFormat: PROMPT_RECORD_JSON_SCHEMA,
					baseUrl: endpointUrl,
					rejectTruncated: true,
				}
			);
			const userPrompt =
				teacherCfg.provider.structuredOutputs !== false
					? stripThinking(String(extractJsonObject(userPromptRaw).prompt ?? ''))
					: stripThinking(userPromptRaw);
			const leakReason = detectPromptLeak(userPrompt);
			if (leakReason) {
				rejected++;
				console.warn(`  ✗ ${item.id} rejected (prompt leak: ${leakReason})`);
				return;
			}

			// Step B: generate clean idiomatic non-VO TypeScript code
			const codeInstruction = `You are a senior TypeScript engineer. Implement the user's request cleanly using idiomatic functional or plain-type TypeScript (NO unnecessary DDD Value Object boilerplate, NO private constructors with Object.freeze unless genuinely needed).
Return ONLY a valid JSON object with keys:
- "filePath": string (e.g. "src/shared/utils/paginate.ts")
- "code": string (strict TypeScript, no external runtime dependencies)
- "tests": string (${item.includeUnitTests ? 'Vitest unit tests importing from "./<basename>"' : 'empty string ""'})

User request:
${userPrompt}`;

			const rawCode = await callChatCompletion(
				teacherCfg,
				apiCodeModel,
				[{ role: 'user', content: codeInstruction }],
				teacherCfg.codeGen.temperature,
				teacherCfg.codeGen.maxTokens,
				{
					enableThinking: noThinking ? false : teacherCfg.codeGen.enableThinking,
					responseFormat: CODE_RECORD_JSON_SCHEMA,
					baseUrl: endpointUrl,
				}
			);
			const parsed = extractJsonObject(rawCode);
			const record: ReplayRecord = {
				id: item.id,
				category: item.category.id,
				language: item.language,
				prompt: userPrompt,
				filePath: String(parsed.filePath || `src/shared/utils/${item.id}.ts`),
				code: String(parsed.code || ''),
				tests: item.includeUnitTests ? String(parsed.tests || '') : '',
				metadata: {
					kind: 'replay_non_vo',
					category: item.category.id,
					promptLanguage: item.language,
					teacherModel: apiCodeModel,
				},
			};

			if (!record.code.trim() || looksLikeAccidentalVo(record.code)) {
				rejected++;
				console.warn(`  ✗ ${item.id} rejected (empty or accidental VO pattern)`);
				return;
			}

			if (!skipSandbox) {
				const violations = await runSandboxChecksAsync({
					seedId: record.id,
					filePath: record.filePath,
					code: record.code,
					tests: record.tests,
					tools: sandboxTools,
					runTests: !skipTests,
				});
				if (violations.length > 0) {
					rejected++;
					console.warn(`  ✗ ${item.id} failed sandbox (${violations[0].rule}): ${violations[0].message.slice(0, 100)}`);
					return;
				}
			}

			const qloraRow = {
				messages: [
					{ role: 'system', content: teacherCfg.qloraExport.systemPrompt },
					{ role: 'user', content: record.prompt },
					{ role: 'assistant', content: formatAssistantReply(record) },
				],
				metadata: {
					id: record.id,
					...record.metadata,
				},
			};

			fs.appendFileSync(outFile, JSON.stringify(qloraRow) + '\n', 'utf8');
			doneIds.add(item.id);
			generated++;
			console.log(`  ✓ [${index + 1}/${plan.length}] ${item.id} (${item.category.id} / ${item.language}) → ${apiCodeModel}`);
		} catch (err) {
			rejected++;
			console.error(`  ✗ ${item.id} error: ${(err as Error).message}`);
		}
	}

	const workerCount = Math.min(endpoints.length * effectiveConcurrency, pendingItems.length);
	await Promise.all(
		Array.from({ length: workerCount }, async (_, workerIdx) => {
			const endpointUrl = endpoints[workerIdx % endpoints.length];
			while (true) {
				const idx = cursor++;
				if (idx >= pendingItems.length) break;
				await processReplay(pendingItems[idx], endpointUrl);
			}
		})
	);

	const otherTeacherPart = otherTeacher > 0 ? `, ${otherTeacher} reserved for other teacher(s)` : '';
	console.log(`✓ Replay Mix done: ${generated} generated, ${resumed} resumed${otherTeacherPart}, ${rejected} rejected → ${path.relative(process.cwd(), outFile)}`);
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
