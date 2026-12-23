import fs from 'node:fs';
import path from 'node:path';
import type {
	ComplexityTier,
	DomainEntry,
	PrimitiveType,
	PromptLanguage,
	PromptStyle,
	SeedSpec,
	VerbosityTier,
	VoSeedConfig,
} from './prompt-gen-template.ts';

const SCRIPT_DIR = path.dirname(new URL(import.meta.url).pathname);
const CONFIG_PATH = path.join(SCRIPT_DIR, 'vo-seed-config.json');

function resolveOutDir(): string {
	const args = process.argv.slice(2);
	for (let i = 0; i < args.length; i++) {
		if (args[i] === '--out-dir' && args[i + 1]) {
			return path.resolve(args[i + 1]);
		}
	}
	return process.env.DATASET_OUT_DIR
		? path.resolve(process.env.DATASET_OUT_DIR)
		: path.join(SCRIPT_DIR, 'out');
}

/** Mulberry32 deterministic PRNG so seed sets are 100% reproducible from rngSeed. */
function createRng(seed: number): () => number {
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

function assertWeightSum(name: string, weights: Record<string, number>): void {
	const sum = Object.values(weights).reduce((acc, n) => acc + n, 0);
	if (Math.abs(sum - 100) > 0.001) {
		throw new Error(`Config error: "${name}" weights must sum to 100 (got ${sum}).`);
	}
}

/**
 * Exact stratified quota allocation (largest-remainder method) so generated counts
 * match configured weights tightly rather than drifting with pure random sampling.
 */
function buildStratifiedPool<K extends string>(
	weights: Record<K, number>,
	total: number,
	rng: () => number
): K[] {
	const entries = Object.entries(weights) as [K, number][];
	const raw = entries.map(([key, w]) => {
		const exact = (w / 100) * total;
		const floor = Math.floor(exact);
		return { key, floor, rem: exact - floor };
	});
	let remaining = total - raw.reduce((acc, r) => acc + r.floor, 0);
	raw.sort((a, b) => b.rem - a.rem);
	for (let i = 0; i < remaining; i++) {
		raw[i % raw.length].floor += 1;
	}
	const pool: K[] = [];
	for (const r of raw) {
		for (let i = 0; i < r.floor; i++) pool.push(r.key);
	}
	return shuffle(pool, rng);
}

function buildUniformPool<T>(items: T[], total: number, rng: () => number): T[] {
	const pool: T[] = [];
	for (let i = 0; i < total; i++) {
		pool.push(items[i % items.length]);
	}
	return shuffle(pool, rng);
}

function validateConfig(cfg: VoSeedConfig): void {
	assertWeightSum('primitiveWeights', cfg.primitiveWeights);
	assertWeightSum('promptStyleWeights', cfg.promptStyleWeights);
	assertWeightSum('complexityWeights', cfg.complexityWeights);
	assertWeightSum('promptLanguageWeights', cfg.promptLanguageWeights);
	assertWeightSum('verbosityWeights', cfg.verbosityWeights);

	const trainDomains = new Set(cfg.domains.train.map((d) => d.domain));
	const overlap = cfg.domains.evalOod.filter((d) => trainDomains.has(d.domain));
	if (overlap.length > 0) {
		throw new Error(
			`Config error: evalOod domains must not overlap with train domains: ${overlap.map((d) => d.domain).join(', ')}`
		);
	}

	for (const prim of Object.keys(cfg.primitiveWeights) as PrimitiveType[]) {
		const archs = cfg.archetypesByPrimitive[prim];
		if (!archs || archs.length === 0) {
			throw new Error(`Config error: missing archetypesByPrimitive entry for "${prim}".`);
		}
	}
}

function generateSplit(
	cfg: VoSeedConfig,
	split: 'train' | 'eval_ood',
	count: number,
	domains: DomainEntry[],
	rng: () => number
): SeedSpec[] {
	const domainPool = buildUniformPool(domains, count, rng);
	const primitivePool = buildStratifiedPool<PrimitiveType>(cfg.primitiveWeights, count, rng);
	const stylePool = buildStratifiedPool<PromptStyle>(cfg.promptStyleWeights, count, rng);
	const complexityPool = buildStratifiedPool<ComplexityTier>(cfg.complexityWeights, count, rng);
	const langPool = buildStratifiedPool<PromptLanguage>(cfg.promptLanguageWeights, count, rng);
	const verbosityPool = buildStratifiedPool<VerbosityTier>(cfg.verbosityWeights, count, rng);

	const unitTestCount = Math.round(count * cfg.includeUnitTestsRatio);
	const unitTestPool = shuffle(
		Array.from({ length: count }, (_, i) => i < unitTestCount),
		rng
	);

	// Track per-primitive counters to cycle evenly through archetypes
	const archetypeCursor: Record<string, number> = {};
	const contextCursor: Record<string, number> = {};

	const prefix = split === 'train' ? 'vo-ts-train' : 'vo-ts-ood';
	const seeds: SeedSpec[] = [];

	for (let i = 0; i < count; i++) {
		const domEntry = domainPool[i];
		const cIdx = contextCursor[domEntry.domain] ?? 0;
		const boundedContext = domEntry.contexts[cIdx % domEntry.contexts.length];
		contextCursor[domEntry.domain] = cIdx + 1;

		const primitiveType = primitivePool[i];
		const archetypes = cfg.archetypesByPrimitive[primitiveType];
		const aIdx = archetypeCursor[primitiveType] ?? 0;
		const archetype = archetypes[aIdx % archetypes.length];
		archetypeCursor[primitiveType] = aIdx + 1;

		const complexity: ComplexityTier =
			primitiveType === 'boolean' ? 'single-invariant' : complexityPool[i];

		seeds.push({
			seedId: `${prefix}-${String(i + 1).padStart(4, '0')}`,
			split,
			domain: domEntry.domain,
			boundedContext,
			primitiveType,
			archetype,
			promptStyle: stylePool[i],
			complexity,
			promptLanguage: langPool[i],
			verbosity: verbosityPool[i],
			includeUnitTests: unitTestPool[i],
		});
	}

	return seeds;
}

function summarize(seeds: SeedSpec[], field: keyof SeedSpec): string {
	const counts = new Map<string, number>();
	for (const s of seeds) {
		const key = String(s[field]);
		counts.set(key, (counts.get(key) ?? 0) + 1);
	}
	return Array.from(counts.entries())
		.sort((a, b) => b[1] - a[1])
		.map(([k, v]) => `${k}=${v} (${((v / seeds.length) * 100).toFixed(1)}%)`)
		.join(', ');
}

function main(): void {
	const raw = fs.readFileSync(CONFIG_PATH, 'utf8');
	const cfg = JSON.parse(raw) as VoSeedConfig;
	validateConfig(cfg);

	const rng = createRng(cfg.rngSeed);
	const trainSeeds = generateSplit(cfg, 'train', cfg.counts.train, cfg.domains.train, rng);
	const evalSeeds = generateSplit(cfg, 'eval_ood', cfg.counts.evalOod, cfg.domains.evalOod, rng);

	const outDir = resolveOutDir();
	fs.mkdirSync(outDir, { recursive: true });
	const trainOut = path.join(outDir, 'vo-seeds.train.jsonl');
	const evalOut = path.join(outDir, 'vo-seeds.eval-ood.jsonl');

	fs.writeFileSync(trainOut, trainSeeds.map((s) => JSON.stringify(s)).join('\n') + '\n', 'utf8');
	fs.writeFileSync(evalOut, evalSeeds.map((s) => JSON.stringify(s)).join('\n') + '\n', 'utf8');

	const expectedVerified = Math.round(trainSeeds.length * cfg.counts.expectedPassRate);
	const recommendedReplay = Math.round(expectedVerified * cfg.counts.recommendedReplayRatio);

	console.log(`✓ Generated ${trainSeeds.length} train seeds → ${path.relative(process.cwd(), trainOut)}`);
	console.log(`✓ Generated ${evalSeeds.length} eval_ood seeds → ${path.relative(process.cwd(), evalOut)}`);
	console.log(
		`  Expected verified train (~${Math.round(cfg.counts.expectedPassRate * 100)}%): ~${expectedVerified} | Recommended replay/negatives (${Math.round(cfg.counts.recommendedReplayRatio * 100)}%): ~${recommendedReplay}`
	);
	console.log('');
	console.log('Train distribution:');
	console.log(`  primitiveType:  ${summarize(trainSeeds, 'primitiveType')}`);
	console.log(`  promptStyle:    ${summarize(trainSeeds, 'promptStyle')}`);
	console.log(`  complexity:     ${summarize(trainSeeds, 'complexity')}`);
	console.log(`  promptLanguage: ${summarize(trainSeeds, 'promptLanguage')}`);
	console.log(`  verbosity:      ${summarize(trainSeeds, 'verbosity')}`);
	console.log(`  unitTests:      ${summarize(trainSeeds, 'includeUnitTests')}`);
	console.log('');
	console.log(`Eval OOD domains (${cfg.domains.evalOod.length}): ${summarize(evalSeeds, 'domain')}`);
}

main();
