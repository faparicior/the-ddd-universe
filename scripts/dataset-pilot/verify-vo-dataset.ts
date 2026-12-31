import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
	DEFAULT_VO_SPEC,
	generateDatasetFilterScript,
} from '../../src/utils/valueObjectSpecGenerator';
import {
	CODE_RECORD_JSON_SCHEMA,
	callChatCompletion,
	detectPromptLeak,
	extractJsonObject,
	loadTeacherConfig,
	parseBaseUrls,
	resolveOutDir,
	type RawGeneratedRecord,
} from './run-vo-generation';
import {
	detectSandboxTools,
	runSandboxChecksAsync,
	type SandboxAvailability,
} from './sandbox-check';

const SCRIPT_DIR = path.dirname(new URL(import.meta.url).pathname);
const VALIDATOR_CACHE_DIR = path.join(SCRIPT_DIR, 'sandbox', '.tmp');

interface Violation {
	rule: string;
	message: string;
	line?: number;
}

class Semaphore {
	private active = 0;
	private queue: (() => void)[] = [];

	constructor(private readonly max: number) {}

	async run<T>(fn: () => Promise<T>): Promise<T> {
		if (this.active >= this.max) {
			await new Promise<void>((resolve) => this.queue.push(resolve));
		}
		this.active++;
		try {
			return await fn();
		} finally {
			this.active--;
			const next = this.queue.shift();
			if (next) next();
		}
	}
}

function parsePositiveInt(raw: string, flagName: string): number {
	const parsed = Number(raw);
	if (!Number.isInteger(parsed) || parsed < 1) {
		throw new Error(`Invalid ${flagName} "${raw}" (use a positive integer)`);
	}
	return parsed;
}

export function detectUnfrozenClock(code: string, tests: string): Violation | null {
	const strippedCode = code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
	if (!/\bnew\s+Date\s*\(\s*\)|\bDate\.now\s*\(\s*\)/.test(strippedCode)) {
		return null;
	}
	if (!tests.trim() || /\b(useFakeTimers|setSystemTime)\b/.test(tests)) {
		return null;
	}
	return {
		rule: 'REAL-CLOCK',
		message:
			'Code reads the system clock (new Date() / Date.now()) without freezing time in tests. Either inject `now: Date` as an explicit parameter (preferred in DDD Value Objects) or freeze time in Vitest with `vi.useFakeTimers()` + `vi.setSystemTime(...)`.',
	};
}

export function detectThinkLeak(
	rec: Pick<RawGeneratedRecord, 'filePath' | 'code' | 'tests'>
): Violation | null {
	if (/<\/?think>/i.test(rec.filePath) || /<\/?think>/i.test(rec.code) || /<\/?think>/i.test(rec.tests)) {
		return {
			rule: 'THINK-LEAK',
			message: 'Generated output contains leftover <think>/</think> tags.',
		};
	}
	return null;
}

export function detectExtraExceptionFileBlock(
	rec: Pick<RawGeneratedRecord, 'filePath' | 'code' | 'tests'>
): Violation | null {
	const checkText = (src: string) =>
		/(?:^|\n)(?:File:\s*`?src\/[^\n`]*exceptions\/|\/\/[^\n]*exceptions\/[^\s'"]+|\s*\/\/\s*---\s*(?:Domain\s+)?Exception\b)/i.test(src);
	if (/exceptions\//i.test(rec.filePath) || checkText(rec.code) || checkText(rec.tests)) {
		return {
			rule: 'EXC-FILE-BLOCK',
			message:
				'Output must contain ONLY the Value Object file (and optional tests), never a separate or commented-out src/.../exceptions/... file block.',
		};
	}
	const extraFileHeaders = (rec.code.match(/(?:^|\n)File:\s*`?[^\n`]+\.ts`?/gi) ?? []).length;
	if (extraFileHeaders > 0) {
		return {
			rule: 'VO-EXTRA-FILE',
			message: `Code field contains ${extraFileHeaders} embedded File: header(s); keep exactly one Value Object file per record.`,
		};
	}
	return null;
}

function parseArgs(): {
	split: 'train' | 'eval_ood';
	selfRepair: boolean;
	skipSandbox: boolean;
	skipTests: boolean;
	baseUrl: string | null;
	outDir: string | null;
	repairModel: string | null;
	noThinking: boolean;
	repairThinking: boolean;
	concurrency: number;
	repairConcurrency: number;
	fresh: boolean;
	retryRejected: boolean;
	reverifyVerified: boolean;
} {
	const args = process.argv.slice(2);
	let split: 'train' | 'eval_ood' = 'train';
	let selfRepair = false;
	let skipSandbox = false;
	let skipTests = false;
	let baseUrl: string | null = null;
	let outDir: string | null = null;
	let repairModel: string | null = null;
	let noThinking = false;
	let repairThinking = false;
	let concurrency = 4;
	let repairConcurrency = 2;
	let fresh = false;
	let retryRejected = false;
	let reverifyVerified = false;

	for (let i = 0; i < args.length; i++) {
		if (args[i] === '--split' && args[i + 1]) {
			const val = args[++i];
			if (val !== 'train' && val !== 'eval_ood') {
				throw new Error(`Invalid --split "${val}" (use train or eval_ood)`);
			}
			split = val;
		} else if (args[i] === '--self-repair') {
			selfRepair = true;
		} else if (args[i] === '--skip-sandbox') {
			skipSandbox = true;
		} else if (args[i] === '--skip-tests') {
			skipTests = true;
		} else if (args[i] === '--base-url' && args[i + 1]) {
			baseUrl = args[++i];
		} else if (args[i] === '--out-dir' && args[i + 1]) {
			outDir = args[++i];
		} else if (args[i] === '--repair-model' && args[i + 1]) {
			repairModel = args[++i];
		} else if (args[i] === '--no-thinking') {
			noThinking = true;
		} else if (args[i] === '--repair-thinking') {
			repairThinking = true;
		} else if (args[i] === '--concurrency' && args[i + 1]) {
			concurrency = parsePositiveInt(args[++i], '--concurrency');
		} else if (args[i] === '--repair-concurrency' && args[i + 1]) {
			repairConcurrency = parsePositiveInt(args[++i], '--repair-concurrency');
		} else if (args[i] === '--fresh' || args[i] === '--reset') {
			fresh = true;
		} else if (args[i] === '--retry-rejected') {
			retryRejected = true;
		} else if (args[i] === '--reverify-verified') {
			reverifyVerified = true;
		}
	}
	return {
		split,
		selfRepair,
		skipSandbox,
		skipTests,
		baseUrl,
		outDir,
		repairModel,
		noThinking,
		repairThinking,
		concurrency,
		repairConcurrency,
		fresh,
		retryRejected,
		reverifyVerified,
	};
}

function extractCodeAndTestsFromReply(reply: string): { code: string; tests: string } {
	const blocks = [...reply.matchAll(/```(?:ts|typescript)?\r?\n([\s\S]*?)```/gi)].map((m) => m[1]);
	return {
		code: blocks[0] ?? '',
		tests: blocks[1] ?? '',
	};
}

function formatAssistantReply(rec: RawGeneratedRecord): string {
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

async function loadStandaloneValidator(): Promise<(code: string, filePath?: string) => Violation[]> {
	fs.mkdirSync(VALIDATOR_CACHE_DIR, { recursive: true });
	const validatorPath = path.join(VALIDATOR_CACHE_DIR, 'vo-ast-validator.ts');
	const scriptSource = generateDatasetFilterScript(DEFAULT_VO_SPEC);
	fs.writeFileSync(validatorPath, scriptSource, 'utf8');
	const mod = (await import(pathToFileURL(validatorPath).href)) as {
		validateValueObjectSource: (code: string, filePath?: string) => Violation[];
	};
	return mod.validateValueObjectSource;
}

async function main(): Promise<void> {
	const {
		split,
		selfRepair,
		skipSandbox,
		skipTests,
		baseUrl,
		outDir: cliOutDir,
		repairModel,
		noThinking,
		repairThinking,
		concurrency,
		repairConcurrency,
		fresh,
		retryRejected,
		reverifyVerified,
	} = parseArgs();
	const cfg = loadTeacherConfig();
	const effectiveRepairThinking = noThinking
		? false
		: repairThinking || Boolean(cfg.selfRepair.enableThinking);
	const repairMaxTokens = effectiveRepairThinking
		? Math.max(cfg.selfRepair.maxTokens ?? 12288, 12288)
		: cfg.codeGen.maxTokens;
	if (baseUrl) {
		cfg.provider.baseUrl = baseUrl;
	}
	const outDir = resolveOutDir(cliOutDir);
	const rawFile = path.join(outDir, `vo-raw.${split}.jsonl`);

	if (!fs.existsSync(rawFile)) {
		throw new Error(`Raw file not found: ${rawFile}. Run "npm run dataset:vo:smoke" or "dataset:vo:generate" first.`);
	}

	const verifiedFile = path.join(outDir, `vo-verified.${split}.jsonl`);
	const rejectedFile = path.join(outDir, `vo-rejected.${split}.jsonl`);
	const qloraFile = path.join(outDir, `vo-qlora.${split}.jsonl`);
	const dpoFile = path.join(outDir, `vo-dpo-pairs.${split}.jsonl`);

	const doneIds = new Set<string>();
	let resumedVerified = 0;
	let resumedRejected = 0;
	let resumedCompileFailures = 0;
	let resumedTestFailures = 0;
	let resumedAstFailures = 0;
	let resumedPromptLeaks = 0;
	let resumedClockFailures = 0;

	const validate = await loadStandaloneValidator();
	const failingVerified: RawGeneratedRecord[] = [];
	const failingVerifiedIds = new Set<string>();

	if (fresh) {
		for (const file of [verifiedFile, rejectedFile, qloraFile, dpoFile]) {
			if (fs.existsSync(file)) fs.rmSync(file, { force: true });
		}
		console.log(`Fresh start (--fresh): cleared existing ${split} verification outputs.`);
	} else {
		if (fs.existsSync(verifiedFile)) {
			if (reverifyVerified) {
				const rawVerifiedRows: RawGeneratedRecord[] = [];
				for (const line of fs.readFileSync(verifiedFile, 'utf8').split('\n')) {
					if (!line.trim()) continue;
					try {
						const rec = JSON.parse(line) as RawGeneratedRecord;
						if (rec.seedId) rawVerifiedRows.push(rec);
					} catch {
						// Ignore partial line
					}
				}
				const bySeed = new Map<string, RawGeneratedRecord>();
				for (const rec of rawVerifiedRows) {
					bySeed.set(rec.seedId, rec);
				}
				const dupCount = rawVerifiedRows.length - bySeed.size;
				const cleanVerified: RawGeneratedRecord[] = [];
				for (const rec of bySeed.values()) {
					const promptLeak = detectPromptLeak(rec.prompt || '');
					const extraFileViolation = detectExtraExceptionFileBlock(rec);
					const astViolations = validate(rec.code, rec.filePath);
					const clockViolation = detectUnfrozenClock(rec.code, rec.tests);
					if (!promptLeak && !extraFileViolation && astViolations.length === 0 && !clockViolation) {
						cleanVerified.push(rec);
						doneIds.add(rec.seedId);
						resumedVerified++;
					} else {
						failingVerified.push(rec);
						failingVerifiedIds.add(rec.seedId);
					}
				}

				const formatQloraLine = (rec: RawGeneratedRecord) =>
					JSON.stringify({
						messages: [
							{ role: 'system', content: cfg.qloraExport.systemPrompt },
							{ role: 'user', content: rec.prompt },
							{ role: 'assistant', content: formatAssistantReply(rec) },
						],
						metadata: { seedId: rec.seedId, ...rec.metadata },
					});

				fs.writeFileSync(
					verifiedFile,
					cleanVerified.length ? cleanVerified.map((r) => JSON.stringify(r)).join('\n') + '\n' : '',
					'utf8'
				);
				fs.writeFileSync(
					qloraFile,
					cleanVerified.length ? cleanVerified.map(formatQloraLine).join('\n') + '\n' : '',
					'utf8'
				);

				let droppedDpo = 0;
				let dedupedDpo = 0;
				if (fs.existsSync(dpoFile)) {
					const dpoBySeed = new Map<string, { seedId: string; chosen?: string }>();
					let rawDpoCount = 0;
					for (const line of fs.readFileSync(dpoFile, 'utf8').split('\n')) {
						if (!line.trim()) continue;
						try {
							const row = JSON.parse(line) as { seedId: string; chosen?: string };
							if (!row.seedId) continue;
							rawDpoCount++;
							const { code, tests } = extractCodeAndTestsFromReply(row.chosen || '');
							if (detectUnfrozenClock(code, tests)) {
								droppedDpo++;
								continue;
							}
							dpoBySeed.set(row.seedId, row);
						} catch {
							// Ignore partial line
						}
					}
					dedupedDpo = rawDpoCount - droppedDpo - dpoBySeed.size;
					fs.writeFileSync(
						dpoFile,
						dpoBySeed.size
							? [...dpoBySeed.values()].map((r) => JSON.stringify(r)).join('\n') + '\n'
							: '',
						'utf8'
					);
				}

				console.log(
					`Reverify verified (--reverify-verified): kept ${cleanVerified.length} clean (deduped ${dupCount}), queued ${failingVerified.length} for re-verification/repair; cleaned ${droppedDpo} DPO pair(s) with REAL-CLOCK in chosen${dedupedDpo > 0 ? ` (deduped ${dedupedDpo})` : ''}.`
				);
			} else {
				for (const line of fs.readFileSync(verifiedFile, 'utf8').split('\n')) {
					if (!line.trim()) continue;
					try {
						const rec = JSON.parse(line) as RawGeneratedRecord;
						if (rec.seedId) {
							doneIds.add(rec.seedId);
							resumedVerified++;
						}
					} catch {
						// Ignore partial line
					}
				}
			}
		}
		if (retryRejected) {
			if (fs.existsSync(rejectedFile)) {
				const priorRejected = fs
					.readFileSync(rejectedFile, 'utf8')
					.split('\n')
					.filter((l) => l.trim()).length;
				fs.rmSync(rejectedFile, { force: true });
				console.log(
					`Retry rejected (--retry-rejected): cleared ${priorRejected} previous rejection(s) in ${path.basename(rejectedFile)} while keeping ${resumedVerified} verified.`
				);
			}
		} else if (fs.existsSync(rejectedFile)) {
			for (const line of fs.readFileSync(rejectedFile, 'utf8').split('\n')) {
				if (!line.trim()) continue;
				try {
					const rec = JSON.parse(line) as RawGeneratedRecord & { violations?: Violation[] };
					if (rec.seedId) {
						doneIds.add(rec.seedId);
						resumedRejected++;
						const viols = rec.violations ?? [];
						if (viols.some((v) => v.rule === 'TS-COMPILE')) resumedCompileFailures++;
						if (viols.some((v) => v.rule === 'UNIT-TEST')) resumedTestFailures++;
						if (viols.some((v) => v.rule.startsWith('VO-'))) resumedAstFailures++;
						if (viols.some((v) => v.rule === 'PROMPT-LEAK')) resumedPromptLeaks++;
						if (viols.some((v) => v.rule === 'REAL-CLOCK')) resumedClockFailures++;
					}
				} catch {
					// Ignore partial line
				}
			}
		}
	}

	const sandboxTools: SandboxAvailability = skipSandbox
		? { tscPath: null, vitestPath: null }
		: detectSandboxTools();

	if (skipSandbox) {
		console.log('ℹ Sandbox checks skipped (--skip-sandbox). Running AST validator only.');
	} else if (!sandboxTools.tscPath && !sandboxTools.vitestPath) {
		console.warn(
			'⚠ Sandbox tools (tsc / vitest) are not installed yet. Running AST validator only.\n' +
			'  Run once to enable strict compilation + unit tests: npm run dataset:vo:sandbox:install'
		);
	} else {
		const active = [
			sandboxTools.tscPath ? 'tsc --noEmit' : null,
			!skipTests && sandboxTools.vitestPath ? 'vitest run' : null,
		].filter(Boolean);
		console.log(`ℹ Sandbox checks active: ${active.join(' + ')}`);
	}

	const evaluateRecord = async (rec: RawGeneratedRecord): Promise<Violation[]> => {
		const promptLeak = detectPromptLeak(rec.prompt || '');
		const promptViolations: Violation[] = promptLeak
			? [{ rule: 'PROMPT-LEAK', message: promptLeak }]
			: [];
		const thinkLeak = detectThinkLeak(rec);
		const thinkLeakViolations: Violation[] = thinkLeak ? [thinkLeak] : [];
		const extraFileViolation = detectExtraExceptionFileBlock(rec);
		const extraFileViolations: Violation[] = extraFileViolation ? [extraFileViolation] : [];
		const astViolations = validate(rec.code, rec.filePath);
		const clockViolation = detectUnfrozenClock(rec.code, rec.tests);
		const clockViolations: Violation[] = clockViolation ? [clockViolation] : [];
		const sandboxViolations = skipSandbox
			? []
			: await runSandboxChecksAsync({
					seedId: rec.seedId,
					filePath: rec.filePath,
					code: rec.code,
					tests: rec.tests,
					tools: sandboxTools,
					runTests: !skipTests,
				});
		return [
			...promptViolations,
			...thinkLeakViolations,
			...extraFileViolations,
			...astViolations,
			...clockViolations,
			...sandboxViolations,
		];
	};

	const records: RawGeneratedRecord[] = fs
		.readFileSync(rawFile, 'utf8')
		.trim()
		.split('\n')
		.filter(Boolean)
		.map((line) => JSON.parse(line) as RawGeneratedRecord);

	const pending = [
		...failingVerified,
		...records.filter((rec) => !doneIds.has(rec.seedId) && !failingVerifiedIds.has(rec.seedId)),
	];
	console.log(
		`→ Verify (${split}): total=${records.length} | resumed=${doneIds.size} (ok=${resumedVerified}, rej=${resumedRejected}) | pending=${pending.length} | concurrency=${concurrency} | repair-concurrency=${selfRepair ? repairConcurrency : 0}${selfRepair ? ` | repair-thinking=${effectiveRepairThinking ? 'on' : 'off'}` : ''}`
	);

	let newVerified = 0;
	let newRejected = 0;
	let repairedCount = 0;
	let newDpoPairs = 0;
	let newCompileFailures = 0;
	let newTestFailures = 0;
	let newAstFailures = 0;
	let newPromptLeaks = 0;
	let newClockFailures = 0;
	let processed = 0;
	let cursor = 0;
	let repairAttemptIdx = 0;
	const endpoints = parseBaseUrls(baseUrl || cfg.provider.baseUrl);
	const repairSemaphore = new Semaphore(repairConcurrency);

	const persistVerified = (rec: RawGeneratedRecord) => {
		if (doneIds.has(rec.seedId)) return;
		fs.appendFileSync(verifiedFile, JSON.stringify(rec) + '\n', 'utf8');
		const qloraRow = {
			messages: [
				{ role: 'system', content: cfg.qloraExport.systemPrompt },
				{ role: 'user', content: rec.prompt },
				{ role: 'assistant', content: formatAssistantReply(rec) },
			],
			metadata: { seedId: rec.seedId, ...rec.metadata },
		};
		fs.appendFileSync(qloraFile, JSON.stringify(qloraRow) + '\n', 'utf8');
		doneIds.add(rec.seedId);
		newVerified++;
	};

	const persistRejected = (
		rec: RawGeneratedRecord,
		violations: Violation[],
		repairViolations?: Violation[],
		repairError?: string
	) => {
		const row = {
			...rec,
			violations,
			...(repairViolations && repairViolations.length > 0 ? { repairViolations } : {}),
			...(repairError ? { repairError } : {}),
		};
		fs.appendFileSync(rejectedFile, JSON.stringify(row) + '\n', 'utf8');
		const summaryViolations = repairViolations && repairViolations.length > 0 ? repairViolations : violations;
		if (summaryViolations.some((v) => v.rule === 'TS-COMPILE')) newCompileFailures++;
		if (summaryViolations.some((v) => v.rule === 'UNIT-TEST')) newTestFailures++;
		if (summaryViolations.some((v) => v.rule.startsWith('VO-'))) newAstFailures++;
		if (summaryViolations.some((v) => v.rule === 'PROMPT-LEAK')) newPromptLeaks++;
		if (summaryViolations.some((v) => v.rule === 'REAL-CLOCK')) newClockFailures++;
		doneIds.add(rec.seedId);
		newRejected++;
	};

	const processRecord = async (rec: RawGeneratedRecord): Promise<void> => {
		const initialViolations = await evaluateRecord(rec);
		let repaired = false;
		let repairViolations: Violation[] | undefined;
		let repairError: string | undefined;
		const hasPromptLeak = initialViolations.some((v) => v.rule === 'PROMPT-LEAK');

		if (initialViolations.length > 0 && !hasPromptLeak && selfRepair && cfg.selfRepair.enabled) {
			await repairSemaphore.run(async () => {
				try {
					const violationList = initialViolations.map((v) => `- [${v.rule}] ${v.message}`).join('\n');
					const repairPrompt = `Fix the following TypeScript Value Object (and its unit tests if present) so it passes every architecture, TypeScript compilation, and unit-test check below. Keep the same domain intent and return ONLY a valid JSON object {"filePath": "...", "code": "...", "tests": "..."}.

Violations:
${violationList}

Original filePath: ${rec.filePath}
Original code:
\`\`\`ts
${rec.code}
\`\`\`
Original tests:
\`\`\`ts
${rec.tests}
\`\`\``;

					const repairedRaw = await callChatCompletion(
						cfg,
						repairModel || rec.metadata.teacherModel,
						[{ role: 'user', content: repairPrompt }],
						cfg.selfRepair.temperature,
						repairMaxTokens,
						{
							enableThinking: effectiveRepairThinking,
							responseFormat: effectiveRepairThinking ? undefined : CODE_RECORD_JSON_SCHEMA,
							rejectTruncated: true,
							timeoutMs: effectiveRepairThinking ? Math.max(cfg.provider.timeoutMs, 420000) : undefined,
							baseUrl: endpoints[repairAttemptIdx++ % endpoints.length],
						}
					);
					const parsed = extractJsonObject(repairedRaw);
					const candidate: RawGeneratedRecord = {
						...rec,
						filePath: String(parsed.filePath || rec.filePath),
						code: String(parsed.code || ''),
						tests: String(parsed.tests || rec.tests),
					};
					const recheck = await evaluateRecord(candidate);
					if (recheck.length === 0) {
						const dpoRow = {
							seedId: rec.seedId,
							prompt: rec.prompt,
							chosen: formatAssistantReply(candidate),
							rejected: formatAssistantReply(rec),
							violations: initialViolations,
						};
						fs.appendFileSync(dpoFile, JSON.stringify(dpoRow) + '\n', 'utf8');
						newDpoPairs++;
						repairedCount++;
						persistVerified(candidate);
						repaired = true;
						return;
					}
					repairViolations = recheck;
				} catch (err) {
					repairError = err instanceof Error ? err.message : String(err);
					console.warn(`  [repair-err] ${rec.seedId}: ${repairError.slice(0, 180)}`);
				}
			});
		}

		if (!repaired) {
			if (initialViolations.length > 0) {
				persistRejected(rec, initialViolations, repairViolations, repairError);
			} else if (!doneIds.has(rec.seedId)) {
				persistVerified(rec);
			}
		}

		processed++;
		if (processed % 25 === 0 || processed === pending.length) {
			console.log(
				`  [${processed}/${pending.length}] ok=+${newVerified} (repaired=${repairedCount}) | rej=+${newRejected} (leak=+${newPromptLeaks})`
			);
		}
	};

	const workerCount = Math.min(concurrency, pending.length);
	if (workerCount > 0) {
		await Promise.all(
			Array.from({ length: workerCount }, async () => {
				while (true) {
					const idx = cursor++;
					if (idx >= pending.length) break;
					await processRecord(pending[idx]);
				}
			})
		);
	}

	const totalVerified = resumedVerified + newVerified;
	const totalRejected = resumedRejected + newRejected;
	const totalProcessed = totalVerified + totalRejected;
	const passRate = totalProcessed > 0 ? ((totalVerified / totalProcessed) * 100).toFixed(1) : '0.0';
	const compileFailures = resumedCompileFailures + newCompileFailures;
	const testFailures = resumedTestFailures + newTestFailures;
	const astFailures = resumedAstFailures + newAstFailures;
	const promptLeaks = resumedPromptLeaks + newPromptLeaks;
	const clockFailures = resumedClockFailures + newClockFailures;

	if (newDpoPairs > 0) {
		console.log(`✓ Saved ${newDpoPairs} new DPO pairs → ${path.relative(process.cwd(), dpoFile)}`);
	}
	console.log(
		`✓ Verified (${split}): ${totalVerified}/${totalProcessed} (${passRate}%) | Resumed: ${resumedVerified + resumedRejected} | New ok: ${newVerified} (repaired: ${repairedCount}) | Rejected: ${totalRejected} (AST: ${astFailures}, clock: ${clockFailures}, tsc: ${compileFailures}, vitest: ${testFailures}, promptLeak: ${promptLeaks})`
	);
	console.log(`  → ${path.relative(process.cwd(), verifiedFile)}`);
	console.log(`  → ${path.relative(process.cwd(), rejectedFile)}`);
	console.log(`  → ${path.relative(process.cwd(), qloraFile)}`);
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
