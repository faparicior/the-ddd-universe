import fs from 'node:fs';
import path from 'node:path';

interface ReplayConfig {
	rngSeed: number;
	replayRatio: number;
}

interface QloraExample {
	messages: { role: 'system' | 'user' | 'assistant'; content: string }[];
	metadata?: Record<string, unknown>;
}

const SCRIPT_DIR = path.dirname(new URL(import.meta.url).pathname);
const REPLAY_CONFIG_PATH = path.join(SCRIPT_DIR, 'replay-seed-config.json');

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

function shuffle<T>(arr: T[], rng: () => number): T[] {
	const copy = [...arr];
	for (let i = copy.length - 1; i > 0; i--) {
		const j = Math.floor(rng() * (i + 1));
		[copy[i], copy[j]] = [copy[j], copy[i]];
	}
	return copy;
}

function readJsonl(filePath: string): QloraExample[] {
	if (!fs.existsSync(filePath)) return [];
	return fs
		.readFileSync(filePath, 'utf8')
		.split('\n')
		.map((l) => l.trim())
		.filter(Boolean)
		.map((l) => JSON.parse(l) as QloraExample);
}

function estTokens(ex: QloraExample): number {
	const totalChars = ex.messages.reduce((sum, m) => sum + m.content.length, 0);
	// Conservative code-oriented estimate (~3.5 chars/token)
	return Math.ceil(totalChars / 3.5);
}

function percentile(sorted: number[], p: number): number {
	if (sorted.length === 0) return 0;
	const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
	return sorted[idx];
}

function parseArgs(): { replayRatio?: number; valRatio: number; maxTokens: number; outDir?: string } {
	const args = process.argv.slice(2);
	let replayRatio: number | undefined;
	let valRatio = 0.05;
	let maxTokens = 8192;
	let outDir: string | undefined;

	for (let i = 0; i < args.length; i++) {
		if (args[i] === '--replay-ratio' && args[i + 1]) {
			replayRatio = Number(args[++i]);
		} else if (args[i] === '--val-ratio' && args[i + 1]) {
			valRatio = Number(args[++i]);
		} else if (args[i] === '--max-tokens' && args[i + 1]) {
			const val = Number(args[++i]);
			if (!Number.isFinite(val) || val < 0) {
				throw new Error(`Invalid --max-tokens "${args[i]}" (use a non-negative integer; 0 disables filtering)`);
			}
			maxTokens = Math.floor(val);
		} else if (args[i] === '--out-dir' && args[i + 1]) {
			outDir = args[++i];
		}
	}
	return { replayRatio, valRatio, maxTokens, outDir };
}

function dedupeExamples(examples: QloraExample[]): { unique: QloraExample[]; dropped: number } {
	const seen = new Set<string>();
	const unique: QloraExample[] = [];
	for (const ex of examples) {
		const seedId = ex.metadata?.seedId;
		const userContent = ex.messages.find((m) => m.role === 'user')?.content ?? '';
		const key = typeof seedId === 'string' && seedId ? `seed:${seedId}` : `user:${userContent}`;
		if (seen.has(key)) continue;
		seen.add(key);
		unique.push(ex);
	}
	return { unique, dropped: examples.length - unique.length };
}

function main(): void {
	const { replayRatio: cliRatio, valRatio, maxTokens, outDir: cliOutDir } = parseArgs();
	const outDir = cliOutDir
		? path.resolve(cliOutDir)
		: process.env.DATASET_OUT_DIR
			? path.resolve(process.env.DATASET_OUT_DIR)
			: path.join(SCRIPT_DIR, 'out');
	const cfg = JSON.parse(fs.readFileSync(REPLAY_CONFIG_PATH, 'utf8')) as ReplayConfig;
	const targetRatio = cliRatio ?? cfg.replayRatio;

	const voFile = path.join(outDir, 'vo-qlora.train.jsonl');
	const replayFile = path.join(outDir, 'replay-qlora.train.jsonl');

	const rawVoExamples = readJsonl(voFile);
	if (rawVoExamples.length === 0) {
		throw new Error(
			`No verified VO examples found at ${voFile}. Run "npm run dataset:vo:verify" first.`
		);
	}

	const rawReplayPool = readJsonl(replayFile);
	const { unique: dedupedVo, dropped: dupVo } = dedupeExamples(rawVoExamples);
	const { unique: dedupedReplay, dropped: dupReplay } = dedupeExamples(rawReplayPool);
	const voExamples = maxTokens > 0 ? dedupedVo.filter((ex) => estTokens(ex) <= maxTokens) : dedupedVo;
	const replayPool = maxTokens > 0 ? dedupedReplay.filter((ex) => estTokens(ex) <= maxTokens) : dedupedReplay;
	const droppedVo = dedupedVo.length - voExamples.length;
	const droppedReplay = dedupedReplay.length - replayPool.length;
	if (voExamples.length === 0) {
		throw new Error(
			`All ${rawVoExamples.length} VO examples exceed --max-tokens ${maxTokens}. Increase --max-tokens or pass --max-tokens 0.`
		);
	}
	const rng = mulberry32(cfg.rngSeed);

	// Target replay count so replay / (vo + replay) ≈ targetRatio
	const desiredReplay =
		targetRatio > 0 && targetRatio < 1
			? Math.round((voExamples.length * targetRatio) / (1 - targetRatio))
			: 0;

	const selectedReplay = shuffle(replayPool, rng).slice(0, desiredReplay);
	if (replayPool.length === 0 && desiredReplay > 0) {
		console.warn(
			`⚠ Replay file not found or empty (${path.relative(process.cwd(), replayFile)}). Packing VO-only dataset.\n` +
			'  Run "npm run dataset:vo:replay" first to include the 20% anti-forgetting replay mix.'
		);
	} else if (selectedReplay.length < desiredReplay) {
		console.warn(
			`⚠ Requested ${desiredReplay} replay examples (${(targetRatio * 100).toFixed(0)}%), but only ${selectedReplay.length} available.`
		);
	}

	const combined = shuffle(
		[
			...voExamples.map((e) => ({ ...e, metadata: { ...e.metadata, mixBucket: 'vo' } })),
			...selectedReplay.map((e) => ({ ...e, metadata: { ...e.metadata, mixBucket: 'replay' } })),
		],
		rng
	);

	// Split out a small deterministic validation slice for MLX / Unsloth loss tracking
	const valCount = combined.length >= 20 ? Math.max(1, Math.round(combined.length * valRatio)) : 0;
	const validSlice = combined.slice(0, valCount);
	const trainSlice = combined.slice(valCount);

	const trainOut = path.join(outDir, 'vo-train-final.jsonl');
	const validOut = path.join(outDir, 'vo-valid-final.jsonl');

	// Strip metadata in final MLX/Unsloth files so every trainer accepts clean { "messages": [...] }
	const toTrainerLine = (ex: QloraExample) => JSON.stringify({ messages: ex.messages });
	fs.writeFileSync(trainOut, trainSlice.map(toTrainerLine).join('\n') + '\n', 'utf8');
	if (validSlice.length > 0) {
		fs.writeFileSync(validOut, validSlice.map(toTrainerLine).join('\n') + '\n', 'utf8');
	}

	const actualReplayPct =
		combined.length > 0 ? ((selectedReplay.length / combined.length) * 100).toFixed(1) : '0.0';
	const tokenCounts = combined.map(estTokens).sort((a, b) => a - b);
	const avgTokens = Math.round(tokenCounts.reduce((sum, n) => sum + n, 0) / tokenCounts.length);
	const p50Tokens = percentile(tokenCounts, 50);
	const p95Tokens = percentile(tokenCounts, 95);
	const maxObservedTokens = tokenCounts[tokenCounts.length - 1] ?? 0;
	const over4kCount = tokenCounts.filter((t) => t > 4096).length;
	const totalDropped = droppedVo + droppedReplay;

	console.log(`✓ Packed QLoRA dataset:`);
	if (dupVo > 0 || dupReplay > 0) {
		console.log(`  • Deduplicated:    VO=${dupVo}, replay=${dupReplay}`);
	}
	console.log(`  • VO examples:     ${voExamples.length}${droppedVo > 0 ? ` (dropped ${droppedVo} >${maxTokens} tok)` : ''}`);
	console.log(`  • Replay examples: ${selectedReplay.length} (${actualReplayPct}% actual ratio)${droppedReplay > 0 ? ` (dropped ${droppedReplay} >${maxTokens} tok)` : ''}`);
	console.log(`  • Total:           ${combined.length} (train: ${trainSlice.length}, valid: ${validSlice.length})`);
	console.log(`  • Token filter:    ${maxTokens > 0 ? `<= ${maxTokens} est. tokens (dropped ${totalDropped})` : 'disabled'}`);
	console.log(`  • Est. tokens:     avg=~${avgTokens} | p50=~${p50Tokens} | p95=~${p95Tokens} | max=~${maxObservedTokens}`);
	if (over4kCount > 0) {
		console.log(`  ⚠ ${over4kCount} examples exceed 4096 est. tokens — use max_seq_length=8192 in Unsloth Desktop (recommended on GB10) or repack with --max-tokens 4096.`);
	}
	console.log(`  → ${path.relative(process.cwd(), trainOut)}`);
	if (validSlice.length > 0) {
		console.log(`  → ${path.relative(process.cwd(), validOut)}`);
	}
}

main();
