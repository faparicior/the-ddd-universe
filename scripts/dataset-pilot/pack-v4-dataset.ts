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

interface TokenWeightedStats {
	family: string;
	uniqueRows: number;
	sampledRows: number;
	repeatsAvg: number;
	targetTokens: number;
	actualTokens: number;
	sharePct: number;
}

function parseArgs(): {
	outDir?: string;
	seed: number;
	maxTokens: number;
	budgetTokens?: number;
	charsPerToken: number;
	tokenCountsJson?: string;
	cleanShuffled: boolean;
} {
	const args = process.argv.slice(2);
	let outDir: string | undefined;
	let seed = 42;
	let maxTokens = 8192;
	let budgetTokens: number | undefined;
	let charsPerToken = 3.5;
	let tokenCountsJson: string | undefined;
	let cleanShuffled = false;

	for (let i = 0; i < args.length; i++) {
		if (args[i] === '--out-dir' && args[i + 1]) outDir = args[++i];
		else if (args[i] === '--seed' && args[i + 1]) seed = Number(args[++i]);
		else if (args[i] === '--max-tokens' && args[i + 1]) maxTokens = Number(args[++i]);
		else if (args[i] === '--budget-tokens' && args[i + 1]) budgetTokens = Number(args[++i]);
		else if (args[i] === '--chars-per-token' && args[i + 1]) charsPerToken = Number(args[++i]);
		else if (args[i] === '--token-counts' && args[i + 1]) tokenCountsJson = args[++i];
		else if (args[i] === '--clean-shuffled') cleanShuffled = true;
	}
	return { outDir, seed, maxTokens, budgetTokens, charsPerToken, tokenCountsJson, cleanShuffled };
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

function estimateTotalTokens(messages: ChatMessage[], charsPerToken: number): number {
	const chars = messages.reduce((sum, m) => sum + m.content.length, 0);
	return Math.ceil(chars / charsPerToken) + messages.length * 8;
}

function estimateSupervisedTokens(
	messages: ChatMessage[],
	family: string,
	charsPerToken: number,
	exactAvgByFamily?: Record<string, number>
): number {
	// With supervise_last_assistant_only=true, only the LAST assistant turn contributes loss.
	let lastAssistant = '';
	for (let i = messages.length - 1; i >= 0; i--) {
		if (messages[i].role === 'assistant') {
			lastAssistant = messages[i].content;
			break;
		}
	}
	const est = Math.ceil(lastAssistant.length / charsPerToken) + 4;
	if (exactAvgByFamily && exactAvgByFamily[family]) {
		// Calibrate ratio if per-family real Qwen tokenizer factor was provided
		return Math.max(1, Math.round(est * exactAvgByFamily[family]));
	}
	return Math.max(1, est);
}

function sampleBySupervisedTokens(
	pool: AnyRow[],
	family: string,
	targetTokens: number,
	seed: number,
	charsPerToken: number,
	scaleByFamily?: Record<string, number>
): { rows: AnyRow[]; actualTokens: number } {
	if (pool.length === 0 || targetTokens <= 0) return { rows: [], actualTokens: 0 };
	const selected: AnyRow[] = [];
	let acc = 0;
	let cycle = 0;
	while (acc < targetTokens) {
		const order = shuffle(pool, seed + cycle * 997);
		cycle++;
		for (const row of order) {
			const tok = estimateSupervisedTokens(row.messages, family, charsPerToken, scaleByFamily);
			// Avoid massive overshoot on last item unless nothing selected yet
			if (selected.length > 0 && acc + tok > targetTokens && targetTokens - acc < tok * 0.5) {
				return { rows: selected, actualTokens: acc };
			}
			selected.push(row);
			acc += tok;
			if (acc >= targetTokens) break;
		}
	}
	return { rows: selected, actualTokens: acc };
}

function checkOverlap(trainRows: AnyRow[], validRows: AnyRow[]): number {
	const trainSet = new Set(
		trainRows.map((r) => norm(r.messages.find((m) => m.role === 'user')?.content ?? ''))
	);
	let overlap = 0;
	for (const r of validRows) {
		const u = norm(r.messages.find((m) => m.role === 'user')?.content ?? '');
		if (u && trainSet.has(u)) overlap++;
	}
	return overlap;
}

const STAGE1_SHARES: Record<string, number> = {
	A_gen: 0.55,
	B_tdd: 0.25,
	C_pred: 0.08,
	D_ctr: 0.08,
	E_tests: 0.0,
	F_repair: 0.0,
	G_evol: 0.0,
	H_replay: 0.04,
};

const STAGE2_SHARES: Record<string, number> = {
	A_gen: 0.45,
	B_tdd: 0.05,
	C_pred: 0.02,
	D_ctr: 0.02,
	E_tests: 0.1,
	F_repair: 0.2,
	G_evol: 0.1,
	H_replay: 0.06,
};

const CLEAN_SHUFFLED_SHARES: Record<string, number> = {
	A_gen: 0.4,
	B_tdd: 0.25,
	C_pred: 0.05,
	D_ctr: 0.05,
	E_tests: 0.05,
	F_repair: 0.1,
	G_evol: 0.05,
	H_replay: 0.05,
};

function main(): void {
	const args = parseArgs();
	const outDir = resolveOutDir(args.outDir);

	let scaleByFamily: Record<string, number> | undefined;
	let exactV3cBudget: number | undefined;
	if (args.tokenCountsJson && fs.existsSync(path.resolve(args.tokenCountsJson))) {
		const parsed = JSON.parse(fs.readFileSync(path.resolve(args.tokenCountsJson), 'utf8')) as {
			v3cTotalSupervisedTokens?: number;
			scaleFactorByFamily?: Record<string, number>;
		};
		exactV3cBudget = parsed.v3cTotalSupervisedTokens;
		scaleByFamily = parsed.scaleFactorByFamily;
	}

	const shardDir = args.cleanShuffled ? path.join(outDir, 'clean-shards') : outDir;
	const load = (name: string) =>
		readJsonl(path.join(shardDir, name)).filter(
			(r) => Array.isArray(r.messages) && estimateTotalTokens(r.messages, args.charsPerToken) <= args.maxTokens
		);

	if (args.cleanShuffled) {
		const terseCodeOnly = load('v3-family-i-terse-code-only.train.jsonl');
		const terseT1 = load('v3-family-i-terse-t1.train.jsonl');
		const trainPools: Record<string, AnyRow[]> = {
			A_gen: load('v3-family-a-gen.train.jsonl'),
			B_tdd: load('v3-family-b-tdd.train.jsonl'),
			C_pred: load('v3-family-c-predict.train.jsonl'),
			D_ctr: load('v3-family-d-counterexample.train.jsonl'),
			E_tests: load('v3-family-e-existing-tests.train.jsonl'),
			F_repair: load('v3-family-f-repair.train.jsonl'),
			G_evol: load('v3-family-g-evolution.train.jsonl'),
			H_replay: load('v3-family-h-replay.train.jsonl'),
		};
		const validPools: Record<string, AnyRow[]> = {
			A_gen: load('v3-family-a-gen.valid.jsonl').slice(0, 25),
			B_tdd: load('v3-family-b-tdd.valid.jsonl').slice(0, 25),
			C_pred: load('v3-family-c-predict.valid.jsonl'),
			D_ctr: load('v3-family-d-counterexample.valid.jsonl'),
			E_tests: load('v3-family-e-existing-tests.valid.jsonl').slice(0, 15),
			F_repair: load('v3-family-f-repair.valid.jsonl'),
			G_evol: load('v3-family-g-evolution.valid.jsonl').slice(0, 25),
			H_replay: load('v3-family-h-replay.valid.jsonl'),
		};
		const v3cRef = readJsonl(path.join(outDir, 'v3-c-train.jsonl'));
		const estV3cBudget = v3cRef.reduce(
			(s, r) => s + estimateSupervisedTokens(r.messages, 'A_gen', args.charsPerToken),
			0
		);
		const totalBudget = args.budgetTokens ?? exactV3cBudget ?? estV3cBudget;
		const fams = Object.keys(CLEAN_SHUFFLED_SHARES);
		const allRows: AnyRow[] = [];
		const stats: TokenWeightedStats[] = [];
		let actualTotal = 0;

		// Force-include ALL clean terse contract rows inside A_gen (code_only) and B_tdd (T1)
		const forceByFam: Record<string, AnyRow[]> = {
			A_gen: terseCodeOnly,
			B_tdd: terseT1,
		};

		fams.forEach((fam, idx) => {
			const target = Math.round(totalBudget * CLEAN_SHUFFLED_SHARES[fam]);
			const forced = forceByFam[fam] ?? [];
			const forcedTok = forced.reduce(
				(s, r) => s + estimateSupervisedTokens(r.messages, fam, args.charsPerToken, scaleByFamily),
				0
			);
			const remaining = Math.max(0, target - forcedTok);
			const sampled = sampleBySupervisedTokens(
				trainPools[fam] ?? [],
				fam,
				remaining,
				args.seed + 700 + idx * 31,
				args.charsPerToken,
				scaleByFamily
			);
			const rows = [...forced, ...sampled.rows];
			const famTok = forcedTok + sampled.actualTokens;
			allRows.push(...rows);
			actualTotal += famTok;
			stats.push({
				family: fam,
				uniqueRows: (trainPools[fam]?.length ?? 0) + forced.length,
				sampledRows: rows.length,
				repeatsAvg: trainPools[fam]?.length ? Number((rows.length / (trainPools[fam].length + forced.length)).toFixed(2)) : 0,
				targetTokens: target,
				actualTokens: famTok,
				sharePct: 0,
			});
		});
		for (const s of stats) s.sharePct = actualTotal ? Number(((s.actualTokens * 100) / actualTotal).toFixed(1)) : 0;

		const cleanTrain = shuffle(allRows, args.seed + 9001).map((r) => ({ messages: r.messages }));
		const trainPromptSet = new Set(
			[...trainPools.A_gen, ...trainPools.H_replay, ...cleanTrain].map((r) =>
				norm(r.messages.find((m) => m.role === 'user')?.content ?? '')
			)
		);
		validPools.F_repair = validPools.F_repair.filter(
			(r) => !trainPromptSet.has(norm(r.messages.find((m) => m.role === 'user')?.content ?? ''))
		);
		const cleanValid = shuffle(Object.values(validPools).flat(), args.seed + 9002).map((r) => ({
			messages: r.messages,
		}));
		const overlap = checkOverlap(cleanTrain, cleanValid);

		writeJsonl(path.join(outDir, 'v4-clean-train.jsonl'), cleanTrain);
		writeJsonl(path.join(outDir, 'v4-clean-valid.jsonl'), cleanValid);
		const manifest = {
			mode: 'clean-shuffled',
			seed: args.seed,
			maxTokens: args.maxTokens,
			calibratedWithRealTokenizer: Boolean(exactV3cBudget || scaleByFamily),
			targetTotalSupervisedTokens: totalBudget,
			actualTotalSupervisedTokens: actualTotal,
			totalRows: cleanTrain.length,
			validRows: cleanValid.length,
			terseCodeOnlyIncluded: terseCodeOnly.length,
			terseT1Included: terseT1.length,
			overlap,
			families: stats,
		};
		fs.writeFileSync(path.join(outDir, 'v4-clean-manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');

		console.log(`\n=== v4-clean Shuffled Dataset Packed (budget T=${totalBudget.toLocaleString()} supervised tok) ===`);
		console.log(`  Train: ${cleanTrain.length} rows (${actualTotal.toLocaleString()} tok) | Valid: ${cleanValid.length} rows | Overlap: ${overlap}`);
		console.log(`  Forced terse contracts: ${terseCodeOnly.length} code_only + ${terseT1.length} T1`);
		console.log('\n  Family     Unique  Target%  Actual%  Sampled');
		for (const s of stats) {
			console.log(
				`  ${s.family.padEnd(10)} ${String(s.uniqueRows).padStart(6)}  ${String((CLEAN_SHUFFLED_SHARES[s.family] * 100).toFixed(0) + '%').padStart(7)}  ${String(s.sharePct + '%').padStart(7)}  ${String(s.sampledRows).padStart(7)}`
			);
		}
		if (overlap > 0) throw new Error(`Prompt overlap detected in v4-clean pack: ${overlap}`);
		return;
	}

	const trainPools: Record<string, AnyRow[]> = {
		A_gen: load('v3-family-a-gen.train.jsonl'),
		B_tdd: load('v3-family-b-tdd.train.jsonl'),
		C_pred: load('v3-family-c-predict.train.jsonl'),
		D_ctr: load('v3-family-d-counterexample.train.jsonl'),
		E_tests: load('v3-family-e-existing-tests.train.jsonl'),
		F_repair: load('v3-family-f-repair.train.jsonl'),
		G_evol: load('v3-family-g-evolution.train.jsonl'),
		H_replay: load('v3-family-h-replay.train.jsonl'),
	};
	const validPools: Record<string, AnyRow[]> = {
		A_gen: load('v3-family-a-gen.valid.jsonl').slice(0, 25),
		B_tdd: load('v3-family-b-tdd.valid.jsonl').slice(0, 25),
		C_pred: load('v3-family-c-predict.valid.jsonl'),
		D_ctr: load('v3-family-d-counterexample.valid.jsonl'),
		E_tests: load('v3-family-e-existing-tests.valid.jsonl').slice(0, 15),
		F_repair: load('v3-family-f-repair.valid.jsonl'),
		G_evol: load('v3-family-g-evolution.valid.jsonl').slice(0, 25),
		H_replay: load('v3-family-h-replay.valid.jsonl'),
	};

	// Estimate T = 1 pass of v3-C supervised tokens (if exact tokenizer budget not passed)
	const v3cRef = readJsonl(path.join(outDir, 'v3-c-train.jsonl'));
	const estV3cBudget = v3cRef.reduce(
		(s, r) => s + estimateSupervisedTokens(r.messages, 'A_gen', args.charsPerToken),
		0
	);
	const totalBudget = args.budgetTokens ?? exactV3cBudget ?? estV3cBudget;
	const halfBudget = Math.round(totalBudget / 2);

	const stage1Rows: AnyRow[] = [];
	const stage2Rows: AnyRow[] = [];
	const stage1Stats: TokenWeightedStats[] = [];
	const stage2Stats: TokenWeightedStats[] = [];

	const fams = Object.keys(STAGE1_SHARES);
	let s1ActualTotal = 0;
	let s2ActualTotal = 0;

	fams.forEach((fam, idx) => {
		const t1 = Math.round(halfBudget * STAGE1_SHARES[fam]);
		const t2 = Math.round(halfBudget * STAGE2_SHARES[fam]);
		const pool = trainPools[fam] ?? [];
		const r1 = sampleBySupervisedTokens(pool, fam, t1, args.seed + idx * 31, args.charsPerToken, scaleByFamily);
		const r2 = sampleBySupervisedTokens(pool, fam, t2, args.seed + 500 + idx * 31, args.charsPerToken, scaleByFamily);
		stage1Rows.push(...r1.rows);
		stage2Rows.push(...r2.rows);
		s1ActualTotal += r1.actualTokens;
		s2ActualTotal += r2.actualTokens;
		stage1Stats.push({
			family: fam,
			uniqueRows: pool.length,
			sampledRows: r1.rows.length,
			repeatsAvg: pool.length ? Number((r1.rows.length / pool.length).toFixed(2)) : 0,
			targetTokens: t1,
			actualTokens: r1.actualTokens,
			sharePct: 0,
		});
		stage2Stats.push({
			family: fam,
			uniqueRows: pool.length,
			sampledRows: r2.rows.length,
			repeatsAvg: pool.length ? Number((r2.rows.length / pool.length).toFixed(2)) : 0,
			targetTokens: t2,
			actualTokens: r2.actualTokens,
			sharePct: 0,
		});
	});

	for (const s of stage1Stats) s.sharePct = s1ActualTotal ? Number(((s.actualTokens * 100) / s1ActualTotal).toFixed(1)) : 0;
	for (const s of stage2Stats) s.sharePct = s2ActualTotal ? Number(((s.actualTokens * 100) / s2ActualTotal).toFixed(1)) : 0;

	const s1Shuffled = shuffle(stage1Rows, args.seed + 1001).map((r) => ({ messages: r.messages }));
	const s2Shuffled = shuffle(stage2Rows, args.seed + 1002).map((r) => ({ messages: r.messages }));
	const v4aTrain = [...s1Shuffled, ...s2Shuffled];
	const v4bTrain = shuffle([...s1Shuffled, ...s2Shuffled], args.seed + 2001);

	// Strictly leak-free validation split (exclude any F_repair row whose Turn-1 user prompt appears in train)
	const trainPromptSet = new Set(
		[...trainPools.A_gen, ...trainPools.H_replay, ...v4aTrain].map((r) =>
			norm(r.messages.find((m) => m.role === 'user')?.content ?? '')
		)
	);
	validPools.F_repair = validPools.F_repair.filter(
		(r) => !trainPromptSet.has(norm(r.messages.find((m) => m.role === 'user')?.content ?? ''))
	);
	const v4Valid = shuffle(Object.values(validPools).flat(), args.seed + 3001).map((r) => ({
		messages: r.messages,
	}));

	const overlap = checkOverlap(v4aTrain, v4Valid);

	writeJsonl(path.join(outDir, 'v4-a-stage1-train.jsonl'), s1Shuffled);
	writeJsonl(path.join(outDir, 'v4-a-stage2-train.jsonl'), s2Shuffled);
	writeJsonl(path.join(outDir, 'v4-a-train.jsonl'), v4aTrain);
	writeJsonl(path.join(outDir, 'v4-b-train.jsonl'), v4bTrain);
	writeJsonl(path.join(outDir, 'v4-valid.jsonl'), v4Valid);

	const combinedTotal = s1ActualTotal + s2ActualTotal;
	const combinedStats = fams.map((fam, idx) => {
		const tok = stage1Stats[idx].actualTokens + stage2Stats[idx].actualTokens;
		const rows = stage1Stats[idx].sampledRows + stage2Stats[idx].sampledRows;
		return {
			family: fam,
			uniqueRows: stage1Stats[idx].uniqueRows,
			sampledRows: rows,
			actualTokens: tok,
			sharePct: combinedTotal ? Number(((tok * 100) / combinedTotal).toFixed(1)) : 0,
		};
	});

	const manifest = {
		seed: args.seed,
		maxTokens: args.maxTokens,
		charsPerToken: args.charsPerToken,
		calibratedWithRealTokenizer: Boolean(exactV3cBudget || scaleByFamily),
		targetTotalSupervisedTokens: totalBudget,
		actualTotalSupervisedTokens: combinedTotal,
		stage1Rows: s1Shuffled.length,
		stage2Rows: s2Shuffled.length,
		totalRows: v4aTrain.length,
		validRows: v4Valid.length,
		overlap,
		stage1: stage1Stats,
		stage2: stage2Stats,
		combined: combinedStats,
	};
	fs.writeFileSync(path.join(outDir, 'v4-manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');

	console.log(`\n=== v4 Token-Weighted Dataset Packed (budget T=${totalBudget.toLocaleString()} supervised tok) ===`);
	console.log(`  Stage 1: ${s1Shuffled.length} rows (${s1ActualTotal.toLocaleString()} tok) | Stage 2: ${s2Shuffled.length} rows (${s2ActualTotal.toLocaleString()} tok)`);
	console.log(`  Combined: ${v4aTrain.length} train rows (${combinedTotal.toLocaleString()} tok) | Valid: ${v4Valid.length} rows | Overlap: ${overlap}`);
	console.log('\n  Family     Unique  S1(tok%)  S2(tok%)  Total(tok%)  Sampled');
	for (let i = 0; i < fams.length; i++) {
		const c = combinedStats[i];
		console.log(
			`  ${c.family.padEnd(10)} ${String(c.uniqueRows).padStart(6)}  ${String(stage1Stats[i].sharePct + '%').padStart(8)}  ${String(stage2Stats[i].sharePct + '%').padStart(8)}  ${String(c.sharePct + '%').padStart(11)}  ${String(c.sampledRows).padStart(7)}`
		);
	}

	if (overlap > 0) {
		throw new Error(`Prompt overlap detected in v4 pack: ${overlap}`);
	}
}

main();
