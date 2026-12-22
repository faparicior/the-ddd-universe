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

function parseArgs(): { replayRatio?: number; valRatio: number; outDir?: string } {
	const args = process.argv.slice(2);
	let replayRatio: number | undefined;
	let valRatio = 0.05;
	let outDir: string | undefined;

	for (let i = 0; i < args.length; i++) {
		if (args[i] === '--replay-ratio' && args[i + 1]) {
			replayRatio = Number(args[++i]);
		} else if (args[i] === '--val-ratio' && args[i + 1]) {
			valRatio = Number(args[++i]);
		} else if (args[i] === '--out-dir' && args[i + 1]) {
			outDir = args[++i];
		}
	}
	return { replayRatio, valRatio, outDir };
}

function main(): void {
	const { replayRatio: cliRatio, valRatio, outDir: cliOutDir } = parseArgs();
	const outDir = cliOutDir
		? path.resolve(cliOutDir)
		: process.env.DATASET_OUT_DIR
			? path.resolve(process.env.DATASET_OUT_DIR)
			: path.join(SCRIPT_DIR, 'out');
	const cfg = JSON.parse(fs.readFileSync(REPLAY_CONFIG_PATH, 'utf8')) as ReplayConfig;
	const targetRatio = cliRatio ?? cfg.replayRatio;

	const voFile = path.join(outDir, 'vo-qlora.train.jsonl');
	const replayFile = path.join(outDir, 'replay-qlora.train.jsonl');

	const voExamples = readJsonl(voFile);
	if (voExamples.length === 0) {
		throw new Error(
			`No verified VO examples found at ${voFile}. Run "npm run dataset:vo:verify" first.`
		);
	}

	const replayPool = readJsonl(replayFile);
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
	const avgChars = Math.round(
		combined.reduce(
			(sum, ex) => sum + ex.messages.reduce((mSum, m) => mSum + m.content.length, 0),
			0
		) / combined.length
	);

	console.log(`✓ Packed QLoRA dataset:`);
	console.log(`  • VO examples:     ${voExamples.length}`);
	console.log(`  • Replay examples: ${selectedReplay.length} (${actualReplayPct}% actual ratio)`);
	console.log(`  • Total:           ${combined.length} (train: ${trainSlice.length}, valid: ${validSlice.length})`);
	console.log(`  • Avg length:      ~${avgChars} chars (~${Math.round(avgChars / 4)} tokens)`);
	console.log(`  → ${path.relative(process.cwd(), trainOut)}`);
	if (validSlice.length > 0) {
		console.log(`  → ${path.relative(process.cwd(), validOut)}`);
	}
}

main();
