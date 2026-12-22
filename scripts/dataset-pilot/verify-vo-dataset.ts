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
	extractJsonObject,
	loadTeacherConfig,
	parseBaseUrls,
	resolveOutDir,
	type RawGeneratedRecord,
} from './run-vo-generation';
import {
	detectSandboxTools,
	runSandboxChecks,
	type SandboxAvailability,
} from './sandbox-check';

const SCRIPT_DIR = path.dirname(new URL(import.meta.url).pathname);
const VALIDATOR_CACHE_DIR = path.join(SCRIPT_DIR, 'sandbox', '.tmp');

interface Violation {
	rule: string;
	message: string;
	line?: number;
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
		}
	}
	return { split, selfRepair, skipSandbox, skipTests, baseUrl, outDir, repairModel, noThinking };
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
	const { split, selfRepair, skipSandbox, skipTests, baseUrl, outDir: cliOutDir, repairModel, noThinking } = parseArgs();
	const cfg = loadTeacherConfig();
	if (baseUrl) {
		cfg.provider.baseUrl = baseUrl;
	}
	const outDir = resolveOutDir(cliOutDir);
	const rawFile = path.join(outDir, `vo-raw.${split}.jsonl`);

	if (!fs.existsSync(rawFile)) {
		throw new Error(`Raw file not found: ${rawFile}. Run "npm run dataset:vo:smoke" or "dataset:vo:generate" first.`);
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

	const validate = await loadStandaloneValidator();
	const evaluateRecord = (rec: RawGeneratedRecord): Violation[] => {
		const astViolations = validate(rec.code, rec.filePath);
		const sandboxViolations = skipSandbox
			? []
			: runSandboxChecks({
					seedId: rec.seedId,
					filePath: rec.filePath,
					code: rec.code,
					tests: rec.tests,
					tools: sandboxTools,
					runTests: !skipTests,
				});
		return [...astViolations, ...sandboxViolations];
	};

	const records: RawGeneratedRecord[] = fs
		.readFileSync(rawFile, 'utf8')
		.trim()
		.split('\n')
		.filter(Boolean)
		.map((line) => JSON.parse(line) as RawGeneratedRecord);

	const verified: RawGeneratedRecord[] = [];
	const rejected: (RawGeneratedRecord & { violations: Violation[] })[] = [];
	const dpoPairs: {
		seedId: string;
		prompt: string;
		chosen: string;
		rejected: string;
		violations: Violation[];
	}[] = [];

	let repairedCount = 0;
	let repairAttemptIdx = 0;
	const endpoints = parseBaseUrls(baseUrl || cfg.provider.baseUrl);

	for (const rec of records) {
		let violations = evaluateRecord(rec);

		if (violations.length > 0 && selfRepair && cfg.selfRepair.enabled) {
			try {
				const violationList = violations.map((v) => `- [${v.rule}] ${v.message}`).join('\n');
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
					cfg.codeGen.maxTokens,
					{
						enableThinking: noThinking ? false : cfg.selfRepair.enableThinking,
						responseFormat: CODE_RECORD_JSON_SCHEMA,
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
				const recheck = evaluateRecord(candidate);
				if (recheck.length === 0) {
					dpoPairs.push({
						seedId: rec.seedId,
						prompt: rec.prompt,
						chosen: formatAssistantReply(candidate),
						rejected: formatAssistantReply(rec),
						violations,
					});
					verified.push(candidate);
					repairedCount++;
					continue;
				}
				violations = recheck;
			} catch {
				// Keep original rejection if repair call fails
			}
		}

		if (violations.length === 0) {
			verified.push(rec);
		} else {
			rejected.push({ ...rec, violations });
		}
	}

	const verifiedFile = path.join(outDir, `vo-verified.${split}.jsonl`);
	const rejectedFile = path.join(outDir, `vo-rejected.${split}.jsonl`);
	const qloraFile = path.join(outDir, `vo-qlora.${split}.jsonl`);

	fs.writeFileSync(verifiedFile, verified.map((r) => JSON.stringify(r)).join('\n') + (verified.length ? '\n' : ''), 'utf8');
	fs.writeFileSync(rejectedFile, rejected.map((r) => JSON.stringify(r)).join('\n') + (rejected.length ? '\n' : ''), 'utf8');

	const qloraLines = verified.map((r) =>
		JSON.stringify({
			messages: [
				{ role: 'system', content: cfg.qloraExport.systemPrompt },
				{ role: 'user', content: r.prompt },
				{ role: 'assistant', content: formatAssistantReply(r) },
			],
			metadata: r.metadata,
		})
	);
	fs.writeFileSync(qloraFile, qloraLines.join('\n') + (qloraLines.length ? '\n' : ''), 'utf8');

	if (dpoPairs.length > 0) {
		const dpoFile = path.join(outDir, `vo-dpo-pairs.${split}.jsonl`);
		fs.writeFileSync(dpoFile, dpoPairs.map((p) => JSON.stringify(p)).join('\n') + '\n', 'utf8');
		console.log(`✓ Saved ${dpoPairs.length} DPO pairs → ${path.relative(process.cwd(), dpoFile)}`);
	}

	const passRate = records.length > 0 ? ((verified.length / records.length) * 100).toFixed(1) : '0.0';
	const compileFailures = rejected.filter((r) => r.violations.some((v) => v.rule === 'TS-COMPILE')).length;
	const testFailures = rejected.filter((r) => r.violations.some((v) => v.rule === 'UNIT-TEST')).length;
	const astFailures = rejected.filter((r) => r.violations.some((v) => v.rule.startsWith('VO-'))).length;
	console.log(
		`✓ Verified (${split}): ${verified.length}/${records.length} (${passRate}%) | Repaired: ${repairedCount} | Rejected: ${rejected.length} (AST: ${astFailures}, tsc: ${compileFailures}, vitest: ${testFailures})`
	);
	console.log(`  → ${path.relative(process.cwd(), verifiedFile)}`);
	console.log(`  → ${path.relative(process.cwd(), rejectedFile)}`);
	console.log(`  → ${path.relative(process.cwd(), qloraFile)}`);
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
