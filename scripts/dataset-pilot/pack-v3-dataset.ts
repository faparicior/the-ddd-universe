import fs from 'node:fs';
import path from 'node:path';
import { resolveOutDir } from './run-vo-generation';

interface ChatMessage {
	role: 'system' | 'user' | 'assistant';
	content: string;
}

interface AnyRow {
	messages: ChatMessage[];
	_meta?: Record<string, unknown>;
}

function parseArgs(): { outDir?: string; seed: number; maxTokens: number } {
	const args = process.argv.slice(2);
	let outDir: string | undefined;
	let seed = 3407;
	let maxTokens = 8192;
	for (let i = 0; i < args.length; i++) {
		if (args[i] === '--out-dir' && args[i + 1]) outDir = args[++i];
		else if (args[i] === '--seed' && args[i + 1]) seed = Number(args[++i]);
		else if (args[i] === '--max-tokens' && args[i + 1]) maxTokens = Number(args[++i]);
	}
	return { outDir, seed, maxTokens };
}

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

function shuffle<T>(arr: T[], seed: number): T[] {
	const out = [...arr];
	const rand = mulberry32(seed);
	for (let i = out.length - 1; i > 0; i--) {
		const j = Math.floor(rand() * (i + 1));
		[out[i], out[j]] = [out[j], out[i]];
	}
	return out;
}

function estimateTokens(messages: ChatMessage[]): number {
	const chars = messages.reduce((sum, m) => sum + m.content.length, 0);
	return Math.ceil(chars / 3.5) + messages.length * 8;
}

function readJsonl(filePath: string): AnyRow[] {
	if (!fs.existsSync(filePath)) return [];
	return fs
		.readFileSync(filePath, 'utf8')
		.split('\n')
		.map((l) => l.trim())
		.filter(Boolean)
		.map((l) => JSON.parse(l) as AnyRow);
}

function writeJsonl(filePath: string, rows: { messages: ChatMessage[] }[]): void {
	fs.mkdirSync(path.dirname(filePath), { recursive: true });
	fs.writeFileSync(
		filePath,
		rows.map((r) => JSON.stringify(r)).join('\n') + (rows.length > 0 ? '\n' : ''),
		'utf8'
	);
}

function norm(s: string): string {
	return s.replace(/\s+/g, ' ').trim();
}

function takeUpTo(rows: AnyRow[], maxCount: number, seed: number, maxTokens: number): AnyRow[] {
	const filtered = rows.filter((r) => Array.isArray(r.messages) && estimateTokens(r.messages) <= maxTokens);
	return shuffle(filtered, seed).slice(0, maxCount);
}

function checkOverlap(trainRows: AnyRow[], validRows: AnyRow[]): number {
	const trainSet = new Set(trainRows.map((r) => norm(r.messages.find((m) => m.role === 'user')?.content ?? '')));
	let overlap = 0;
	for (const r of validRows) {
		const u = norm(r.messages.find((m) => m.role === 'user')?.content ?? '');
		if (u && trainSet.has(u)) overlap++;
	}
	return overlap;
}

function main(): void {
	const args = parseArgs();
	const outDir = resolveOutDir(args.outDir);

	const load = (name: string) => readJsonl(path.join(outDir, name));

	const v3aTrain = load('v3-a-train.jsonl');
	const v3aValid = load('v3-a-valid.jsonl');
	const famATrain = load('v3-family-a-gen.train.jsonl');
	const famAValid = load('v3-family-a-gen.valid.jsonl');
	const famBTrain = load('v3-family-b-tdd.train.jsonl');
	const famBValid = load('v3-family-b-tdd.valid.jsonl');
	const famCTrain = load('v3-family-c-predict.train.jsonl');
	const famCValid = load('v3-family-c-predict.valid.jsonl');
	const famDTrain = load('v3-family-d-counterexample.train.jsonl');
	const famDValid = load('v3-family-d-counterexample.valid.jsonl');
	const famETrain = load('v3-family-e-existing-tests.train.jsonl');
	const famEValid = load('v3-family-e-existing-tests.valid.jsonl');
	const famFTrain = load('v3-family-f-repair.train.jsonl');
	const famFValid = load('v3-family-f-repair.valid.jsonl');
	const famGTrain = load('v3-family-g-evolution.train.jsonl');
	const famGValid = load('v3-family-g-evolution.valid.jsonl');
	const famHTrain = load('v3-family-h-replay.train.jsonl');
	const famHValid = load('v3-family-h-replay.valid.jsonl');

	// v3-B: v3-A + C + D (1-turn only)
	const v3bTrainRaw = [
		...takeUpTo(v3aTrain, 99999, args.seed + 1, args.maxTokens),
		...takeUpTo(famCTrain, 99999, args.seed + 2, args.maxTokens),
		...takeUpTo(famDTrain, 99999, args.seed + 3, args.maxTokens),
	];
	const v3bValidRaw = [
		...takeUpTo(v3aValid, 99999, args.seed + 11, args.maxTokens),
		...takeUpTo(famCValid, 99999, args.seed + 12, args.maxTokens),
		...takeUpTo(famDValid, 99999, args.seed + 13, args.maxTokens),
	];
	const v3bTrain = shuffle(v3bTrainRaw, args.seed).map((r) => ({ messages: r.messages }));
	const v3bValid = shuffle(v3bValidRaw, args.seed + 100).map((r) => ({ messages: r.messages }));

	// v3-C: Balanced multi-family mix (A, B, C, D, E, F, G, H)
	const cPartsTrain: Record<string, AnyRow[]> = {
		A_gen: takeUpTo(famATrain, 600, args.seed + 21, args.maxTokens),
		B_tdd: takeUpTo(famBTrain, 500, args.seed + 22, args.maxTokens),
		C_pred: takeUpTo(famCTrain, 99999, args.seed + 23, args.maxTokens),
		D_ctr: takeUpTo(famDTrain, 99999, args.seed + 24, args.maxTokens),
		E_tests: takeUpTo(famETrain, 250, args.seed + 25, args.maxTokens),
		F_repair: takeUpTo(famFTrain, 99999, args.seed + 26, args.maxTokens),
		G_evol: takeUpTo(famGTrain, 220, args.seed + 28, args.maxTokens),
		H_replay: takeUpTo(famHTrain, 99999, args.seed + 27, args.maxTokens),
	};
	const cPartsValid: Record<string, AnyRow[]> = {
		A_gen: takeUpTo(famAValid, 25, args.seed + 31, args.maxTokens),
		B_tdd: takeUpTo(famBValid, 25, args.seed + 32, args.maxTokens),
		C_pred: takeUpTo(famCValid, 99999, args.seed + 33, args.maxTokens),
		D_ctr: takeUpTo(famDValid, 99999, args.seed + 34, args.maxTokens),
		E_tests: takeUpTo(famEValid, 15, args.seed + 35, args.maxTokens),
		F_repair: takeUpTo(famFValid, 99999, args.seed + 36, args.maxTokens),
		G_evol: takeUpTo(famGValid, 25, args.seed + 38, args.maxTokens),
		H_replay: takeUpTo(famHValid, 99999, args.seed + 37, args.maxTokens),
	};

	const v3cTrainFlat = Object.values(cPartsTrain).flat();
	// Exclude any F_repair valid row whose Turn-1 prompt originates in train (A/H/F) so valid is strictly leak-free.
	const trainPromptSet = new Set([
		...famATrain.map((r) => norm(r.messages.find((m) => m.role === 'user')?.content ?? '')),
		...famHTrain.map((r) => norm(r.messages.find((m) => m.role === 'user')?.content ?? '')),
		...v3cTrainFlat.map((r) => norm(r.messages.find((m) => m.role === 'user')?.content ?? '')),
	]);
	cPartsValid.F_repair = cPartsValid.F_repair.filter(
		(r) => !trainPromptSet.has(norm(r.messages.find((m) => m.role === 'user')?.content ?? ''))
	);
	const v3cValidFlat = Object.values(cPartsValid).flat();
	const v3cTrain = shuffle(v3cTrainFlat, args.seed + 200).map((r) => ({ messages: r.messages }));
	const v3cValid = shuffle(v3cValidFlat, args.seed + 300).map((r) => ({ messages: r.messages }));

	const ovB = checkOverlap(v3bTrain, v3bValid);
	const ovC = checkOverlap(v3cTrain, v3cValid);

	writeJsonl(path.join(outDir, 'v3-b-train.jsonl'), v3bTrain);
	writeJsonl(path.join(outDir, 'v3-b-valid.jsonl'), v3bValid);
	writeJsonl(path.join(outDir, 'v3-c-train.jsonl'), v3cTrain);
	writeJsonl(path.join(outDir, 'v3-c-valid.jsonl'), v3cValid);

	const avgTok = (rows: { messages: ChatMessage[] }[]) =>
		rows.length ? Math.round(rows.reduce((s, r) => s + estimateTokens(r.messages), 0) / rows.length) : 0;

	console.log('\n=== v3-B Dataset Packed ===');
	console.log(`  train: ${v3bTrain.length} rows (avg=${avgTok(v3bTrain)}tok) | v3-A=${v3aTrain.length}, C=${famCTrain.length}, D=${famDTrain.length}`);
	console.log(`  valid: ${v3bValid.length} rows (avg=${avgTok(v3bValid)}tok) | overlap=${ovB}`);

	console.log('\n=== v3-C Dataset Packed ===');
	const pctStr = (n: number, tot: number) => (tot ? `${((n * 100) / tot).toFixed(1)}%` : '0%');
	for (const [k, rows] of Object.entries(cPartsTrain)) {
		console.log(`  ${k.padEnd(10)} train=${String(rows.length).padStart(4)} (${pctStr(rows.length, v3cTrain.length)}) | valid=${cPartsValid[k].length}`);
	}
	console.log(`  TOTAL      train=${v3cTrain.length} (avg=${avgTok(v3cTrain)}tok) | valid=${v3cValid.length} (avg=${avgTok(v3cValid)}tok) | overlap=${ovC}`);

	if (ovB > 0 || ovC > 0) {
		throw new Error(`Prompt overlap detected! v3-B=${ovB}, v3-C=${ovC}`);
	}
}

main();
