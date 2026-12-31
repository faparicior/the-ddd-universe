/**
 * Fast Iterative RLVR rollout generator + verifier scorer (multi-endpoint vLLM).
 *
 * Distributes prompts round-robin across one or more vLLM OpenAI-compatible
 * endpoints (e.g. chappie + tars), generates `G` rollouts per prompt using
 * built-in `node:http` (no undici 300s headers timeout), scores every rollout
 * via `rlvr-reward-server.ts`, and builds a verified preference-pair JSONL for
 * on-policy DPO / iterative RLVR training.
 *
 * Usage:
 *   npx -y tsx scripts/dataset-pilot/run-rlvr-round.ts \
 *     --prompts ../train-datasets-ddd/02-value-objects/rlvr-vo-train-prompts.jsonl \
 *     --limit 100 --n 4 --temperature 0.8 \
 *     --endpoints http://chappie:8000/v1,http://tars:8000/v1 \
 *     --model vo-v4a-final \
 *     --reward-url http://127.0.0.1:8765/score \
 *     --out-dir ../train-datasets-ddd/02-value-objects \
 *     --round 1 --concurrency 8
 */
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';

interface PromptRow {
	id: string;
	sourceIndex: number;
	mode: 't1' | 'code_only';
	systemPrompt: string;
	userPrompt: string;
}

interface RawMutantRow {
	split: string;
	sourceIndex: number;
	filePath: string;
	originalCode: string;
	referenceTests: string;
}

interface ScoreDetail {
	sourceIndex: number;
	mode: 't1' | 'code_only';
	reward: number;
	format: number;
	compile: number;
	ast: number;
	refVitest: number;
	testsAndMutants: number;
	mutantsKilled: number;
	mutantsTotal: number;
	error?: string;
}

interface RolloutRecord {
	round: number;
	id: string;
	sourceIndex: number;
	mode: 't1' | 'code_only';
	rolloutIdx: number;
	endpoint: string;
	completion: string;
	detail: ScoreDetail;
}

interface DpoPair {
	prompt: Array<{ role: string; content: string }>;
	chosen: Array<{ role: string; content: string }>;
	rejected: Array<{ role: string; content: string }>;
	sourceIndex: number;
	mode: 't1' | 'code_only';
	rChosen: number;
	rRejected: number;
	offPolicy: boolean;
	rejectedError?: string;
}

function getArg(name: string, fallback: string): string {
	const idx = process.argv.indexOf(name);
	if (idx !== -1 && process.argv[idx + 1]) return process.argv[idx + 1];
	return fallback;
}

function httpPostJson<T>(
	urlStr: string,
	payload: unknown,
	timeoutMs = 600_000
): Promise<T> {
	return new Promise((resolve, reject) => {
		const url = new URL(urlStr);
		const body = JSON.stringify(payload);
		const mod = url.protocol === 'https:' ? https : http;
		const req = mod.request(
			{
				hostname: url.hostname,
				port: url.port || (url.protocol === 'https:' ? 443 : 80),
				path: url.pathname + url.search,
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					'Content-Length': Buffer.byteLength(body),
				},
				timeout: timeoutMs,
			},
			(res) => {
				const chunks: Buffer[] = [];
				res.on('data', (c: Buffer) => chunks.push(c));
				res.on('end', () => {
					const raw = Buffer.concat(chunks).toString('utf8');
					if ((res.statusCode ?? 500) >= 400) {
						reject(new Error(`HTTP ${res.statusCode} from ${urlStr}: ${raw.slice(0, 400)}`));
						return;
					}
					try {
						resolve(JSON.parse(raw) as T);
					} catch (e) {
						reject(new Error(`Invalid JSON from ${urlStr}: ${(e as Error).message}`));
					}
				});
			}
		);
		req.on('timeout', () => {
			req.destroy(new Error(`Timeout after ${timeoutMs}ms calling ${urlStr}`));
		});
		req.on('error', reject);
		req.write(body);
		req.end();
	});
}

function selectStratifiedPrompts(
	all: PromptRow[],
	limit: number,
	t1CountOverride?: number,
	coCountOverride?: number
): PromptRow[] {
	const t1 = all.filter((r) => r.mode === 't1');
	const co = all.filter((r) => r.mode === 'code_only');
	if (t1CountOverride !== undefined || coCountOverride !== undefined) {
		const targetT1 = Math.min(t1.length, t1CountOverride ?? 0);
		const targetCo = Math.min(co.length, coCountOverride ?? 0);
		const out: PromptRow[] = [];
		const maxLen = Math.max(targetT1, targetCo);
		for (let i = 0; i < maxLen; i++) {
			if (i < targetT1) out.push(t1[i]);
			if (i < targetCo) out.push(co[i]);
		}
		return out;
	}
	if (limit <= 0 || limit >= all.length) return all;
	// Preserve 2:1 t1:code_only ratio
	const targetT1 = Math.min(t1.length, Math.round((limit * 2) / 3));
	const targetCo = Math.min(co.length, limit - targetT1);
	const out: PromptRow[] = [];
	const maxLen = Math.max(targetT1, targetCo);
	for (let i = 0; i < maxLen; i++) {
		if (i < targetT1) out.push(t1[i]);
		if (i < targetCo) out.push(co[i]);
	}
	return out.slice(0, limit);
}

function loadRefMap(outDir: string): Map<number, { filePath: string; originalCode: string; referenceTests: string }> {
	const p = path.join(outDir, 'v3-mutants.train.jsonl');
	const map = new Map<number, { filePath: string; originalCode: string; referenceTests: string }>();
	for (const line of fs.readFileSync(p, 'utf8').trim().split('\n')) {
		if (!line) continue;
		const r = JSON.parse(line) as RawMutantRow;
		if (r.split === 'train' && !map.has(r.sourceIndex)) {
			map.set(r.sourceIndex, {
				filePath: r.filePath,
				originalCode: r.originalCode,
				referenceTests: r.referenceTests,
			});
		}
	}
	return map;
}

async function generateGroup(
	endpoint: string,
	model: string,
	prompt: PromptRow,
	n: number,
	temperature: number,
	maxTokens: number
): Promise<string[]> {
	const res = await httpPostJson<{
		choices?: Array<{ message?: { content?: string | null } }>;
	}>(
		`${endpoint.replace(/\/$/, '')}/chat/completions`,
		{
			model,
			messages: [
				{ role: 'system', content: prompt.systemPrompt },
				{ role: 'user', content: prompt.userPrompt },
			],
			n,
			temperature,
			max_tokens: maxTokens,
			chat_template_kwargs: { enable_thinking: false },
		},
		600_000
	);
	const choices = res.choices ?? [];
	return choices.map((c) => (c.message?.content ?? '').trim());
}

async function main(): Promise<void> {
	const outDir = path.resolve(getArg('--out-dir', '../train-datasets-ddd/02-value-objects'));
	const promptsPath = path.resolve(getArg('--prompts', path.join(outDir, 'rlvr-vo-train-prompts.jsonl')));
	const limit = Number(getArg('--limit', '100'));
	const t1Arg = getArg('--t1-count', '');
	const coArg = getArg('--co-count', '');
	const t1CountOverride = t1Arg ? Number(t1Arg) : undefined;
	const coCountOverride = coArg ? Number(coArg) : undefined;
	const n = Math.max(2, Number(getArg('--n', '4')));
	const temperature = Number(getArg('--temperature', '0.8'));
	const maxTokens = Number(getArg('--max-tokens', '4096'));
	const minT1Chosen = Number(getArg('--min-t1-chosen', '0.80'));
	const minCoChosen = Number(getArg('--min-co-chosen', '0.90'));
	const endpoints = getArg('--endpoints', 'http://chappie:8000/v1,http://tars:8000/v1')
		.split(',')
		.map((s) => s.trim())
		.filter(Boolean);
	const model = getArg('--model', 'vo-v4a-final');
	const rewardUrl = getArg('--reward-url', 'http://127.0.0.1:8765/score');
	const roundTag = getArg('--round-tag', `r${getArg('--round', '1')}`);
	const round = Number(getArg('--round', '1'));
	const concurrencyPerEndpoint = Math.max(1, Number(getArg('--concurrency', '8')));

	const allPrompts = fs
		.readFileSync(promptsPath, 'utf8')
		.trim()
		.split('\n')
		.filter(Boolean)
		.map((l) => JSON.parse(l) as PromptRow);
	const prompts = selectStratifiedPrompts(allPrompts, limit, t1CountOverride, coCountOverride);
	const refMap = loadRefMap(outDir);

	const t1Count = prompts.filter((p) => p.mode === 't1').length;
	const coCount = prompts.length - t1Count;
	console.log(
		`→ RLVR Round ${roundTag}: ${prompts.length} prompts (${t1Count} t1 + ${coCount} code_only) x G=${n} = ${prompts.length * n} rollouts`
	);
	console.log(
		`  Endpoints (${endpoints.length}): ${endpoints.join(', ')} | concurrency=${concurrencyPerEndpoint}/node | temp=${temperature} | max_tokens=${maxTokens} | minT1=${minT1Chosen} | minCO=${minCoChosen}`
	);

	const tStart = Date.now();
	const rollouts: RolloutRecord[] = [];
	const onPolicyPairs: DpoPair[] = [];
	const rescueCandidates: DpoPair[] = [];

	// Dedicated worker pool per endpoint so fast nodes keep draining work
	let nextIdx = 0;
	let completed = 0;
	let zeroVarGroups = 0;
	let totalGroupsScored = 0;
	let errGroups = 0;

	async function endpointWorker(endpoint: string): Promise<void> {
		while (true) {
			const idx = nextIdx++;
			if (idx >= prompts.length) return;
			const p = prompts[idx];
			const gStart = Date.now();
			try {
				const completions = await generateGroup(endpoint, model, p, n, temperature, maxTokens);
				if (completions.length === 0) {
					throw new Error('Empty choices array');
				}
				const scoreRes = await httpPostJson<{ rewards: number[]; details: ScoreDetail[] }>(
					rewardUrl,
					{
						items: completions.map((completion) => ({
							sourceIndex: p.sourceIndex,
							mode: p.mode,
							completion,
						})),
					},
					300_000
				);
				const rewards = scoreRes.rewards;
				const details = scoreRes.details;
				for (let k = 0; k < completions.length; k++) {
					rollouts.push({
						round,
						id: p.id,
						sourceIndex: p.sourceIndex,
						mode: p.mode,
						rolloutIdx: k,
						endpoint,
						completion: completions[k],
						detail: details[k],
					});
				}
				const mean = rewards.reduce((a, b) => a + b, 0) / rewards.length;
				const variance = rewards.reduce((a, b) => a + (b - mean) ** 2, 0) / rewards.length;
				const std = Math.sqrt(variance);
				totalGroupsScored++;
				if (std < 1e-6) zeroVarGroups++;

				// Pick best & worst rollout for preference pair
				let bestIdx = 0;
				let worstIdx = 0;
				for (let k = 1; k < rewards.length; k++) {
					if (rewards[k] > rewards[bestIdx]) bestIdx = k;
					if (rewards[k] < rewards[worstIdx]) worstIdx = k;
				}
				const rMax = rewards[bestIdx];
				const rMin = rewards[worstIdx];
				const msgsPrompt = [
					{ role: 'system', content: p.systemPrompt },
					{ role: 'user', content: p.userPrompt },
				];

				let pairTag = 'skip';
				const isTrunc = (txt: string) => !txt.trim().endsWith('```');
				// Prefer non-truncated chosen rollouts when ranking bestIdx
				let cleanBestIdx = -1;
				for (let k = 0; k < rewards.length; k++) {
					if (isTrunc(completions[k])) continue;
					if (cleanBestIdx === -1 || rewards[k] > rewards[cleanBestIdx]) cleanBestIdx = k;
				}
				const cIdx = cleanBestIdx !== -1 ? cleanBestIdx : bestIdx;
				const rBest = rewards[cIdx];
				const chosenOk = !isTrunc(completions[cIdx]);
				const minChosen = p.mode === 't1' ? minT1Chosen : minCoChosen;
				const minMargin = p.mode === 't1' ? 0.15 : 0.2;

				if (chosenOk && rBest >= minChosen && rBest - rMin >= minMargin && completions[cIdx] !== completions[worstIdx]) {
					onPolicyPairs.push({
						prompt: msgsPrompt,
						chosen: [{ role: 'assistant', content: completions[cIdx] }],
						rejected: [{ role: 'assistant', content: completions[worstIdx] }],
						sourceIndex: p.sourceIndex,
						mode: p.mode,
						rChosen: rBest,
						rRejected: rMin,
						offPolicy: false,
						rejectedError: details[worstIdx]?.error,
					});
					pairTag = `PAIR(${rBest.toFixed(2)}>${rMin.toFixed(2)}${details[worstIdx]?.error === 'exceptions_header_first' ? ':EXC' : ''})`;
				} else if (p.mode === 't1' && (!chosenOk || rBest < minT1Chosen)) {
					const ref = refMap.get(p.sourceIndex);
					if (ref && completions[worstIdx]) {
						const refReply = `Tests:\n\n\`\`\`ts\n${ref.referenceTests}\n\`\`\`\n\nFile: \`${ref.filePath}\`\n\n\`\`\`ts\n${ref.originalCode}\n\`\`\``;
						rescueCandidates.push({
							prompt: msgsPrompt,
							chosen: [{ role: 'assistant', content: refReply }],
							rejected: [{ role: 'assistant', content: completions[worstIdx] }],
							sourceIndex: p.sourceIndex,
							mode: p.mode,
							rChosen: 1.0,
							rRejected: rMin,
							offPolicy: true,
							rejectedError: details[worstIdx]?.error,
						});
						pairTag = `RESCUE-CAND(max=${rBest.toFixed(2)}${details[worstIdx]?.error === 'exceptions_header_first' ? ':EXC' : ''})`;
					}
				}

				completed++;
				const dt = ((Date.now() - gStart) / 1000).toFixed(1);
				console.log(
					`  [${completed}/${prompts.length}] ${p.id} (${p.mode}) @${new URL(endpoint).hostname} ` +
						`rewards=[${rewards.map((x) => x.toFixed(2)).join(',')}] mean=${mean.toFixed(2)} std=${std.toFixed(2)} ${pairTag} ${dt}s`
				);
			} catch (err) {
				errGroups++;
				completed++;
				const msg = err instanceof Error ? err.message : String(err);
				console.error(`  ✗ [${completed}/${prompts.length}] ${p.id} (${p.mode}) @${endpoint}: ${msg}`);
			}
		}
	}

	const workers: Promise<void>[] = [];
	for (const ep of endpoints) {
		for (let w = 0; w < concurrencyPerEndpoint; w++) {
			workers.push(endpointWorker(ep));
		}
	}
	await Promise.all(workers);

	// Prioritize rescue candidates targeting `exceptions_header_first` first; allow up to <= 35% rescue if excFirst candidates exist
	const sortedRescue = [...rescueCandidates].sort((a, b) => {
		const ae = a.rejectedError === 'exceptions_header_first' ? 0 : 1;
		const be = b.rejectedError === 'exceptions_header_first' ? 0 : 1;
		return ae - be;
	});
	const hasExcRescue = sortedRescue.some((p) => p.rejectedError === 'exceptions_header_first');
	const maxRescue = hasExcRescue
		? Math.floor((onPolicyPairs.length * 35) / 65)
		: Math.floor(onPolicyPairs.length / 3);
	const rescuePairs = sortedRescue.slice(0, maxRescue);
	const allPairs = [...onPolicyPairs, ...rescuePairs];

	const rolloutsPath = path.join(outDir, `rlvr-${roundTag}-rollouts.jsonl`);
	const dpoPath = path.join(outDir, `rlvr-${roundTag}-dpo-train.jsonl`);
	fs.writeFileSync(rolloutsPath, rollouts.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');
	fs.writeFileSync(dpoPath, allPairs.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');

	const totalR = rollouts.length;
	const meanAll = totalR ? rollouts.reduce((a, r) => a + r.detail.reward, 0) / totalR : 0;
	const fmtRate = totalR ? (100 * rollouts.filter((r) => r.detail.format > 0).length) / totalR : 0;
	const tscRate = totalR ? (100 * rollouts.filter((r) => r.detail.compile > 0).length) / totalR : 0;
	const astRate = totalR ? (100 * rollouts.filter((r) => r.detail.ast > 0).length) / totalR : 0;
	const refRate = totalR ? (100 * rollouts.filter((r) => r.detail.refVitest > 0).length) / totalR : 0;
	const truncRate = totalR ? (100 * rollouts.filter((r) => !r.completion.trim().endsWith('```')).length) / totalR : 0;
	const t1Rolls = rollouts.filter((r) => r.mode === 't1');
	const t1TruncRate = t1Rolls.length
		? (100 * t1Rolls.filter((r) => !r.completion.trim().endsWith('```')).length) / t1Rolls.length
		: 0;
	const t1MutRate = t1Rolls.length
		? (100 * t1Rolls.filter((r) => r.detail.mutantsKilled > 0).length) / t1Rolls.length
		: 0;
	const t1ExcFirstRollouts = t1Rolls.filter((r) => r.detail.error === 'exceptions_header_first').length;
	const pairsWithExcFirstRejected = allPairs.filter((p) => p.rejectedError === 'exceptions_header_first').length;
	const elapsed = (Date.now() - tStart) / 1000;

	const summary = {
		roundTag,
		round,
		prompts: prompts.length,
		groupsScored: totalGroupsScored,
		errGroups,
		zeroVarGroups,
		rollouts: totalR,
		meanReward: Number(meanAll.toFixed(4)),
		fmtRate: Number(fmtRate.toFixed(1)),
		tscRate: Number(tscRate.toFixed(1)),
		astRate: Number(astRate.toFixed(1)),
		refRate: Number(refRate.toFixed(1)),
		truncRate: Number(truncRate.toFixed(1)),
		t1TruncRate: Number(t1TruncRate.toFixed(1)),
		t1MutKillAnyRate: Number(t1MutRate.toFixed(1)),
		t1ExcFirstRollouts,
		pairsWithExcFirstRejected,
		onPolicyPairs: onPolicyPairs.length,
		rescuePairs: rescuePairs.length,
		totalPairs: allPairs.length,
		elapsedSec: Number(elapsed.toFixed(1)),
	};
	const summaryPath = path.join(outDir, `rlvr-${roundTag}-summary.json`);
	fs.writeFileSync(summaryPath, JSON.stringify(summary, null, 2) + '\n', 'utf8');

	console.log('\n=== RLVR ROUND SUMMARY ===');
	console.log(JSON.stringify(summary, null, 2));
	console.log(`✓ Saved rollouts → ${rolloutsPath}`);
	console.log(`✓ Saved DPO pairs → ${dpoPath}`);
	console.log(`✓ Saved summary → ${summaryPath}`);
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
