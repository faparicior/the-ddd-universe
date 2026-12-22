import fs from 'node:fs';
import path from 'node:path';
import {
	callChatCompletion,
	extractJsonObject,
	loadTeacherConfig,
	pickCodeGenTeacher,
	resolveOutDir,
} from './run-vo-generation';
import {
	detectSandboxTools,
	runSandboxChecks,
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
	samePromptModel: boolean;
} {
	const args = process.argv.slice(2);
	let limit: number | undefined;
	let skipSandbox = false;
	let skipTests = false;
	let baseUrl: string | null = null;
	let outDir: string | null = null;
	let onlyTeacher: string | null = null;
	let samePromptModel = false;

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
		} else if (args[i] === '--same-prompt-model') {
			samePromptModel = true;
		}
	}
	return { limit, skipSandbox, skipTests, baseUrl, outDir, onlyTeacher, samePromptModel };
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
	const { limit, skipSandbox, skipTests, baseUrl, outDir: cliOutDir, onlyTeacher, samePromptModel } = parseArgs();
	const replayCfg = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')) as ReplayConfig;
	const teacherCfg = loadTeacherConfig();
	if (baseUrl) {
		teacherCfg.provider.baseUrl = baseUrl;
	}
	const outDir = resolveOutDir(cliOutDir);
	fs.mkdirSync(outDir, { recursive: true });
	fs.mkdirSync(OUT_DIR, { recursive: true });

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
	if (fs.existsSync(outFile)) {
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

	console.log(`→ Replay Mix generation (${plan.length} target, ${doneIds.size} already done)`);
	let generated = 0;
	let skipped = 0;
	let rejected = 0;

	for (let i = 0; i < plan.length; i++) {
		const item = plan[i];
		const teacherModel = pickCodeGenTeacher(teacherCfg, i);
		if (doneIds.has(item.id) || (onlyTeacher && teacherModel !== onlyTeacher)) {
			skipped++;
			continue;
		}

		try {
			// Step A: generate a natural non-VO developer prompt
			const activePromptModel = samePromptModel ? teacherModel : teacherCfg.promptGen.model;
			const langLabel = item.language === 'es' ? 'Spanish' : 'English';
			const promptInstruction = `Write ONE realistic, specific developer request in ${langLabel} asking for a small standalone TypeScript utility or DTO in category "${item.category.id}" (${item.category.description}).
Inspiration (do NOT copy verbatim, vary the domain and function name): ${item.seedHint}.
${item.includeUnitTests ? 'Ask for Vitest unit tests.' : 'Do not ask for unit tests.'}
IMPORTANT: This is a normal TypeScript task, NOT a DDD Value Object. Do NOT mention DDD or Value Objects.
Return ONLY the raw user prompt text.`;

			const userPrompt = (
				await callChatCompletion(
					teacherCfg,
					activePromptModel,
					[{ role: 'user', content: promptInstruction }],
					teacherCfg.promptGen.temperature,
					teacherCfg.promptGen.maxTokens
				)
			).trim();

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
				teacherModel,
				[{ role: 'user', content: codeInstruction }],
				teacherCfg.codeGen.temperature,
				teacherCfg.codeGen.maxTokens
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
					teacherModel,
				},
			};

			if (!record.code.trim() || looksLikeAccidentalVo(record.code)) {
				rejected++;
				console.warn(`  ✗ ${item.id} rejected (empty or accidental VO pattern)`);
				continue;
			}

			if (!skipSandbox) {
				const violations = runSandboxChecks({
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
					continue;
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
			console.log(`  ✓ [${i + 1}/${plan.length}] ${item.id} (${item.category.id} / ${item.language}) → ${teacherModel}`);
		} catch (err) {
			rejected++;
			console.error(`  ✗ ${item.id} error: ${(err as Error).message}`);
		}
	}

	console.log(`✓ Replay Mix done: ${generated} generated, ${skipped} resumed, ${rejected} rejected → ${path.relative(process.cwd(), outFile)}`);
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
