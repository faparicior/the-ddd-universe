import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
	DEFAULT_VO_SPEC,
	generateDatasetFilterScript,
} from '../../src/utils/valueObjectSpecGenerator';
import {
	callChatCompletion,
	extractJsonObject,
	loadTeacherConfig,
	type RawGeneratedRecord,
} from './run-vo-generation';

interface Violation {
	rule: string;
	message: string;
	line?: number;
}

const SCRIPT_DIR = path.dirname(new URL(import.meta.url).pathname);
const OUT_DIR = path.join(SCRIPT_DIR, 'out');

function parseArgs(): { split: 'train' | 'eval_ood'; selfRepair: boolean } {
	const args = process.argv.slice(2);
	let split: 'train' | 'eval_ood' = 'train';
	let selfRepair = false;

	for (let i = 0; i < args.length; i++) {
		if (args[i] === '--split' && args[i + 1]) {
			const val = args[++i];
			if (val !== 'train' && val !== 'eval_ood') {
				throw new Error(`Invalid --split "${val}" (use train or eval_ood)`);
			}
			split = val;
		} else if (args[i] === '--self-repair') {
			selfRepair = true;
		}
	}
	return { split, selfRepair };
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
	fs.mkdirSync(OUT_DIR, { recursive: true });
	const validatorPath = path.join(OUT_DIR, 'vo-ast-validator.ts');
	const scriptSource = generateDatasetFilterScript(DEFAULT_VO_SPEC);
	fs.writeFileSync(validatorPath, scriptSource, 'utf8');
	const mod = (await import(pathToFileURL(validatorPath).href)) as {
		validateValueObjectSource: (code: string, filePath?: string) => Violation[];
	};
	return mod.validateValueObjectSource;
}

async function main(): Promise<void> {
	const { split, selfRepair } = parseArgs();
	const cfg = loadTeacherConfig();
	const rawFile = path.join(OUT_DIR, `vo-raw.${split}.jsonl`);

	if (!fs.existsSync(rawFile)) {
		throw new Error(`Raw file not found: ${rawFile}. Run "npm run dataset:vo:smoke" or "dataset:vo:generate" first.`);
	}

	const validate = await loadStandaloneValidator();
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

	for (const rec of records) {
		let violations = validate(rec.code, rec.filePath);

		if (violations.length > 0 && selfRepair && cfg.selfRepair.enabled) {
			try {
				const violationList = violations.map((v) => `- [${v.rule}] ${v.message}`).join('\n');
				const repairPrompt = `Fix the following TypeScript Value Object so it passes every AST architecture violation below. Keep the same domain intent and return ONLY a valid JSON object {"filePath": "...", "code": "...", "tests": "..."}.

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
					rec.metadata.teacherModel,
					[{ role: 'user', content: repairPrompt }],
					cfg.selfRepair.temperature,
					cfg.codeGen.maxTokens
				);
				const parsed = extractJsonObject(repairedRaw);
				const candidate: RawGeneratedRecord = {
					...rec,
					filePath: String(parsed.filePath || rec.filePath),
					code: String(parsed.code || ''),
					tests: String(parsed.tests || rec.tests),
				};
				const recheck = validate(candidate.code, candidate.filePath);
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

	const verifiedFile = path.join(OUT_DIR, `vo-verified.${split}.jsonl`);
	const rejectedFile = path.join(OUT_DIR, `vo-rejected.${split}.jsonl`);
	const qloraFile = path.join(OUT_DIR, `vo-qlora.${split}.jsonl`);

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
		const dpoFile = path.join(OUT_DIR, `vo-dpo-pairs.${split}.jsonl`);
		fs.writeFileSync(dpoFile, dpoPairs.map((p) => JSON.stringify(p)).join('\n') + '\n', 'utf8');
		console.log(`✓ Saved ${dpoPairs.length} DPO pairs → ${path.relative(process.cwd(), dpoFile)}`);
	}

	const passRate = records.length > 0 ? ((verified.length / records.length) * 100).toFixed(1) : '0.0';
	console.log(`✓ Verified (${split}): ${verified.length}/${records.length} (${passRate}%) | Repaired: ${repairedCount} | Rejected: ${rejected.length}`);
	console.log(`  → ${path.relative(process.cwd(), verifiedFile)}`);
	console.log(`  → ${path.relative(process.cwd(), rejectedFile)}`);
	console.log(`  → ${path.relative(process.cwd(), qloraFile)}`);
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
