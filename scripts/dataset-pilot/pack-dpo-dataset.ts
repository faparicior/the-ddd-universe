import fs from 'node:fs';
import path from 'node:path';

interface RawDpoPair {
	seedId: string;
	prompt: string;
	chosen: string;
	rejected: string;
	violations?: { rule: string; message: string }[];
}

interface ConversationalDpoRow {
	prompt: { role: 'system' | 'user'; content: string }[];
	chosen: { role: 'assistant'; content: string }[];
	rejected: { role: 'assistant'; content: string }[];
	metadata: {
		seedId: string;
		overlap: number;
		rules: string[];
	};
}

const SCRIPT_DIR = path.dirname(new URL(import.meta.url).pathname);
const TEACHER_CONFIG_PATH = path.join(SCRIPT_DIR, 'teacher-config.json');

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

function lineOverlap(a: string, b: string): number {
	const setA = new Set(a.split('\n').map((l) => l.trim()).filter(Boolean));
	const setB = new Set(b.split('\n').map((l) => l.trim()).filter(Boolean));
	if (setA.size === 0 && setB.size === 0) return 1;
	let inter = 0;
	for (const line of setA) {
		if (setB.has(line)) inter++;
	}
	return inter / Math.max(1, setA.size + setB.size - inter);
}

function estTokens(prompt: string, chosen: string, rejected: string): number {
	return Math.ceil((prompt.length + Math.max(chosen.length, rejected.length)) / 3.5);
}

function percentile(sorted: number[], p: number): number {
	if (sorted.length === 0) return 0;
	const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
	return sorted[idx];
}

function parseArgs(): {
	valRatio: number;
	maxTokens: number;
	minOverlap: number;
	seed: number;
	outDir?: string;
} {
	const args = process.argv.slice(2);
	let valRatio = 0.05;
	let maxTokens = 8192;
	let minOverlap = 0.35;
	let seed = 20261226;
	let outDir: string | undefined;

	for (let i = 0; i < args.length; i++) {
		if (args[i] === '--val-ratio' && args[i + 1]) valRatio = Number(args[++i]);
		else if (args[i] === '--max-tokens' && args[i + 1]) maxTokens = Number(args[++i]);
		else if (args[i] === '--min-overlap' && args[i + 1]) minOverlap = Number(args[++i]);
		else if (args[i] === '--seed' && args[i + 1]) seed = Number(args[++i]);
		else if (args[i] === '--out-dir' && args[i + 1]) outDir = args[++i];
	}
	return { valRatio, maxTokens, minOverlap, seed, outDir };
}

function main(): void {
	const args = parseArgs();
	const outDir = path.resolve(
		args.outDir || process.env.DATASET_OUT_DIR || path.join(SCRIPT_DIR, 'out')
	);
	const inFile = path.join(outDir, 'vo-dpo-pairs.train.jsonl');
	if (!fs.existsSync(inFile)) {
		throw new Error(`DPO source file not found: ${inFile}`);
	}

	const teacherCfg = JSON.parse(fs.readFileSync(TEACHER_CONFIG_PATH, 'utf8')) as {
		qloraExport: { systemPrompt: string };
	};
	const systemPrompt = teacherCfg.qloraExport.systemPrompt;

	const rawLines = fs
		.readFileSync(inFile, 'utf8')
		.split('\n')
		.map((l) => l.trim())
		.filter(Boolean);

	const seenSeeds = new Set<string>();
	let droppedDup = 0;
	let droppedIdentical = 0;
	let droppedLowOverlap = 0;
	let droppedTooLong = 0;
	const tokenCounts: number[] = [];
	const rows: ConversationalDpoRow[] = [];

	for (const line of rawLines) {
		const raw = JSON.parse(line) as RawDpoPair;
		if (!raw.seedId || !raw.prompt || !raw.chosen || !raw.rejected) continue;
		if (seenSeeds.has(raw.seedId)) {
			droppedDup++;
			continue;
		}
		seenSeeds.add(raw.seedId);

		if (raw.chosen.trim() === raw.rejected.trim()) {
			droppedIdentical++;
			continue;
		}

		const overlap = lineOverlap(raw.rejected, raw.chosen);
		if (overlap < args.minOverlap) {
			droppedLowOverlap++;
			continue;
		}

		const tokens = estTokens(systemPrompt + raw.prompt, raw.chosen, raw.rejected);
		if (tokens > args.maxTokens) {
			droppedTooLong++;
			continue;
		}

		tokenCounts.push(tokens);
		rows.push({
			prompt: [
				{ role: 'system', content: systemPrompt },
				{ role: 'user', content: raw.prompt },
			],
			chosen: [{ role: 'assistant', content: raw.chosen }],
			rejected: [{ role: 'assistant', content: raw.rejected }],
			metadata: {
				seedId: raw.seedId,
				overlap: Number(overlap.toFixed(3)),
				rules: [...new Set((raw.violations ?? []).map((v) => v.rule))],
			},
		});
	}

	const rng = mulberry32(args.seed);
	const shuffled = shuffle(rows, rng);
	const validCount = Math.max(1, Math.round(shuffled.length * args.valRatio));
	const validRows = shuffled.slice(0, validCount);
	const trainRows = shuffled.slice(validCount);

	const trainOut = path.join(outDir, 'vo-dpo-train-final.jsonl');
	const validOut = path.join(outDir, 'vo-dpo-valid-final.jsonl');
	fs.writeFileSync(trainOut, trainRows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');
	fs.writeFileSync(validOut, validRows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');

	const sorted = [...tokenCounts].sort((a, b) => a - b);
	const avg =
		sorted.length > 0 ? Math.round(sorted.reduce((sum, n) => sum + n, 0) / sorted.length) : 0;

	console.log('✓ Packed DPO preference dataset:');
	console.log(`  • Input pairs:     ${rawLines.length}`);
	console.log(
		`  • Dropped:         dup=${droppedDup}, identical=${droppedIdentical}, lowOverlap(<${args.minOverlap})=${droppedLowOverlap}, tooLong(>${args.maxTokens})=${droppedTooLong}`
	);
	console.log(`  • Kept total:      ${rows.length} (train: ${trainRows.length}, valid: ${validRows.length})`);
	console.log(
		`  • Est. tokens:     avg=~${avg} | p50=~${percentile(sorted, 50)} | p95=~${percentile(sorted, 95)} | max=~${sorted[sorted.length - 1] ?? 0}`
	);
	console.log(`  → ${path.relative(process.cwd(), trainOut)}`);
	console.log(`  → ${path.relative(process.cwd(), validOut)}`);
}

main();
