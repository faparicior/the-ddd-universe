import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
	DEFAULT_VO_SPEC,
	generateDatasetFilterScript,
} from '../../src/utils/valueObjectSpecGenerator';
import { resolveOutDir } from './run-vo-generation';
import {
	detectSandboxTools,
	runSandboxChecksAsync,
} from './sandbox-check';

interface Violation {
	rule: string;
	message: string;
	line?: number;
}

interface MutantSpec {
	id: string;
	kind: string;
	code: string;
}

interface SealedEvalItem {
	id: string;
	expectedKind: 'value_object' | 'non_vo';
	language: string;
	domainGroup?: 'familiar' | 'ood' | 'negative';
	domain?: string;
	category?: string;
	prompt: string;
	referenceCode?: string;
	externalTests?: string;
	mutants?: MutantSpec[];
}

interface SavedEvalOutput {
	id: string;
	suite: string;
	expectedKind: 'value_object' | 'non_vo';
	filePath: string;
	code: string;
	tests: string;
	rawReply: string;
}

interface MutationItemResult {
	id: string;
	expectedKind: 'value_object' | 'non_vo';
	domainGroup: string;
	domain: string;
	present: boolean;
	astPass: boolean;
	compilePass: boolean;
	externalTestPass: boolean;
	contractPass: boolean;
	studentTestsPresent: boolean;
	studentTestsValidOnRef: boolean;
	mutantsTotal: number;
	mutantsKilled: number;
	mutationScore: number;
	completeDelivery: boolean;
	overTriggered: boolean;
	killedMutantIds: string[];
	survivedMutantIds: string[];
	notes: string[];
}

interface MutationReport {
	label: string;
	suiteFile: string;
	outputsFile: string;
	timestamp: string;
	summary: {
		total: number;
		voCount: number;
		negCount: number;
		familiarCount: number;
		oodCount: number;
		contractPassCount: number;
		contractPassRate: number;
		familiarPassCount: number;
		familiarPassRate: number;
		oodPassCount: number;
		oodPassRate: number;
		astPassRate: number;
		compilePassRate: number;
		studentTestsPresentCount: number;
		studentTestsValidCount: number;
		studentTestsValidRate: number;
		effectiveMutationScore: number;
		conditionalMutationScore: number;
		completeDeliveryCount: number;
		completeDeliveryRate: number;
		negNoOverTriggerCount: number;
		negNoOverTriggerRate: number;
		negCompileCount: number;
		negCompileRate: number;
	};
	results: MutationItemResult[];
}

const SCRIPT_DIR = path.dirname(new URL(import.meta.url).pathname);
const VALIDATOR_CACHE_DIR = path.join(SCRIPT_DIR, 'sandbox', '.tmp');

function parseArgs(): {
	mode: 'score' | 'compare';
	suiteFile?: string;
	outputsFile?: string;
	outDir?: string;
	label: string;
	concurrency: number;
	compareFiles?: [string, string];
} {
	const args = process.argv.slice(2);
	let mode: 'score' | 'compare' = 'score';
	let suiteFile: string | undefined;
	let outputsFile: string | undefined;
	let outDir: string | undefined;
	let label = 'mutation';
	let concurrency = 4;
	let compareFiles: [string, string] | undefined;

	for (let i = 0; i < args.length; i++) {
		if (args[i] === '--compare' && args[i + 1] && args[i + 2]) {
			mode = 'compare';
			compareFiles = [args[++i], args[++i]];
		} else if (args[i] === '--suite-file' && args[i + 1]) {
			suiteFile = args[++i];
		} else if (args[i] === '--outputs' && args[i + 1]) {
			outputsFile = args[++i];
		} else if (args[i] === '--out-dir' && args[i + 1]) {
			outDir = args[++i];
		} else if (args[i] === '--label' && args[i + 1]) {
			label = args[++i];
		} else if (args[i] === '--concurrency' && args[i + 1]) {
			concurrency = Math.max(1, Number(args[++i]) || 4);
		}
	}

	return { mode, suiteFile, outputsFile, outDir, label, concurrency, compareFiles };
}

function pct(num: number, den: number): number {
	return den > 0 ? Number(((num / den) * 100).toFixed(1)) : 0;
}

function looksLikeVoOverTrigger(code: string): boolean {
	return (
		/private\s+constructor\s*\(/.test(code) &&
		/Object\.freeze\s*\(\s*this\s*\)/.test(code) &&
		/static\s+(create|from|of)\s*\(/.test(code)
	);
}

function sanitizeBaseName(filePath: string): string {
	const normalized = filePath.replace(/^\/+/, '').replace(/\.\.\//g, '');
	return path.basename(
		normalized.endsWith('.ts') ? normalized.slice(0, -3) : normalized || 'value-object'
	);
}

function rewriteStudentTestImport(studentTests: string, targetSubjectBase: string): string {
	// Keep relative imports pointing at the actual VO subject file if student imported a sibling ./foo
	const trimmed = studentTests.trim();
	if (!trimmed) return '';
	return trimmed.replace(
		/(from\s+['"])\.\/(?!\.\.\/)([^'"]+)(['"])/g,
		(full, p1, rel, p3) => {
			if (rel.startsWith('exceptions')) return full;
			if (/\.test$|\.spec$/i.test(rel)) return full;
			return `${p1}./${targetSubjectBase}${p3}`;
		}
	);
}

async function loadStandaloneValidator(): Promise<(code: string, filePath?: string) => Violation[]> {
	fs.mkdirSync(VALIDATOR_CACHE_DIR, { recursive: true });
	const validatorPath = path.join(VALIDATOR_CACHE_DIR, 'vo-ast-validator.ts');
	if (!fs.existsSync(validatorPath)) {
		fs.writeFileSync(validatorPath, generateDatasetFilterScript(DEFAULT_VO_SPEC), 'utf8');
	}
	const mod = (await import(pathToFileURL(validatorPath).href)) as {
		validateValueObjectSource: (code: string, filePath?: string) => Violation[];
	};
	return mod.validateValueObjectSource;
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

function pairedBootstrapCi(
	diffsByStratum: Map<string, number[]>,
	iterations = 10000,
	seed = 20261230
): { meanDiff: number; ciLow: number; ciHigh: number } {
	const all: number[] = [];
	const strata: number[][] = [];
	for (const arr of diffsByStratum.values()) {
		if (arr.length > 0) {
			strata.push(arr);
			all.push(...arr);
		}
	}
	if (all.length === 0) return { meanDiff: 0, ciLow: 0, ciHigh: 0 };
	const meanDiff = all.reduce((s, x) => s + x, 0) / all.length;
	const rand = mulberry32(seed);
	const samples: number[] = new Array(iterations);
	for (let b = 0; b < iterations; b++) {
		let sum = 0;
		let n = 0;
		for (const arr of strata) {
			const len = arr.length;
			for (let j = 0; j < len; j++) {
				sum += arr[Math.floor(rand() * len)];
			}
			n += len;
		}
		samples[b] = sum / n;
	}
	samples.sort((x, y) => x - y);
	const ciLow = samples[Math.floor(iterations * 0.025)];
	const ciHigh = samples[Math.min(iterations - 1, Math.floor(iterations * 0.975))];
	return {
		meanDiff: Number((meanDiff * 100).toFixed(1)),
		ciLow: Number((ciLow * 100).toFixed(1)),
		ciHigh: Number((ciHigh * 100).toFixed(1)),
	};
}

function printComparison(fileA: string, fileB: string): void {
	const a = JSON.parse(fs.readFileSync(fileA, 'utf8')) as MutationReport;
	const b = JSON.parse(fs.readFileSync(fileB, 'utf8')) as MutationReport;
	const mapA = new Map(a.results.map((r) => [r.id, r]));
	const mapB = new Map(b.results.map((r) => [r.id, r]));
	const voIds = [...mapA.keys()].filter(
		(id) => mapB.has(id) && mapA.get(id)!.expectedKind === 'value_object'
	);

	const pairLine = (
		name: string,
		fn: (r: MutationItemResult) => boolean
	): void => {
		let both = 0;
		let onlyA = 0;
		let onlyB = 0;
		let neither = 0;
		const byStratum = new Map<string, number[]>();
		for (const id of voIds) {
			const ra = mapA.get(id)!;
			const rb = mapB.get(id)!;
			const va = fn(ra) ? 1 : 0;
			const vb = fn(rb) ? 1 : 0;
			if (va && vb) both++;
			else if (va && !vb) onlyA++;
			else if (!va && vb) onlyB++;
			else neither++;
			const key = ra.domainGroup || 'unknown';
			if (!byStratum.has(key)) byStratum.set(key, []);
			byStratum.get(key)!.push(vb - va);
		}
		const boot = pairedBootstrapCi(byStratum);
		const sign = boot.meanDiff > 0 ? '+' : '';
		console.log(
			`| ${name} | ${both} | ${onlyA} | ${onlyB} | ${neither} | ${sign}${boot.meanDiff} pp [${boot.ciLow}, ${boot.ciHigh}] |`
		);
	};

	const mutDiffsByStratum = new Map<string, number[]>();
	for (const id of voIds) {
		const ra = mapA.get(id)!;
		const rb = mapB.get(id)!;
		const key = ra.domainGroup || 'unknown';
		if (!mutDiffsByStratum.has(key)) mutDiffsByStratum.set(key, []);
		mutDiffsByStratum.get(key)!.push(rb.mutationScore - ra.mutationScore);
	}
	const mutBoot = pairedBootstrapCi(mutDiffsByStratum);
	const mSign = mutBoot.meanDiff > 0 ? '+' : '';

	console.log(`\n### Paired Mutation Comparison: ${a.label} vs. ${b.label} (n=${voIds.length} VOs, 10,000 stratified bootstrap)\n`);
	console.log('| Metric | Both | Only A | Only B | Neither | B - A (95% CI) |');
	console.log('| --- | ---: | ---: | ---: | ---: | ---: |');
	pairLine('Contract@1', (r) => r.contractPass);
	pairLine('Student tests valid on ref', (r) => r.studentTestsValidOnRef);
	pairLine('Complete delivery', (r) => r.completeDelivery);
	console.log(
		`\nEffective mutation score: ${a.summary.effectiveMutationScore}% → ${b.summary.effectiveMutationScore}% (${mSign}${mutBoot.meanDiff} pp, 95% CI [${mutBoot.ciLow}, ${mutBoot.ciHigh}])\n`
	);
}

async function main(): Promise<void> {
	const args = parseArgs();
	if (args.mode === 'compare' && args.compareFiles) {
		printComparison(args.compareFiles[0], args.compareFiles[1]);
		return;
	}

	if (!args.suiteFile || !args.outputsFile) {
		throw new Error(
			'Usage:\n  eval-mutation.ts --suite-file <sealed.jsonl> --outputs <eval.outputs.jsonl> --label <name> [--out-dir <dir>]\n  eval-mutation.ts --compare <mutA.json> <mutB.json>'
		);
	}

	const absSuite = path.resolve(args.suiteFile);
	const absOutputs = path.resolve(args.outputsFile);
	const items: SealedEvalItem[] = fs
		.readFileSync(absSuite, 'utf8')
		.split('\n')
		.map((l) => l.trim())
		.filter(Boolean)
		.map((l) => JSON.parse(l) as SealedEvalItem);

	const outputsById = new Map<string, SavedEvalOutput>();
	for (const line of fs.readFileSync(absOutputs, 'utf8').split('\n')) {
		const trimmed = line.trim();
		if (!trimmed) continue;
		const row = JSON.parse(trimmed) as SavedEvalOutput;
		outputsById.set(row.id, row);
	}

	const tools = detectSandboxTools();
	const validateAst = await loadStandaloneValidator();
	const results: MutationItemResult[] = new Array(items.length);
	let cursor = 0;
	let completed = 0;

	console.log(`→ Scoring mutation & contract suite "${args.label}" (${items.length} items, concurrency=${args.concurrency})`);

	const worker = async () => {
		while (true) {
			const i = cursor++;
			if (i >= items.length) break;
			const item = items[i];
			const out = outputsById.get(item.id);
			const domainGroup = item.domainGroup ?? (item.expectedKind === 'non_vo' ? 'negative' : 'familiar');
			const domain = item.domain ?? 'unknown';
			const notes: string[] = [];

			if (!out) {
				results[i] = {
					id: item.id,
					expectedKind: item.expectedKind,
					domainGroup,
					domain,
					present: false,
					astPass: false,
					compilePass: false,
					externalTestPass: false,
					contractPass: false,
					studentTestsPresent: false,
					studentTestsValidOnRef: false,
					mutantsTotal: item.mutants?.length ?? 0,
					mutantsKilled: 0,
					mutationScore: 0,
					completeDelivery: false,
					overTriggered: false,
					killedMutantIds: [],
					survivedMutantIds: (item.mutants ?? []).map((m) => m.id),
					notes: ['MISSING-OUTPUT'],
				};
				completed++;
				continue;
			}

			if (item.expectedKind === 'non_vo') {
				const overTriggered = looksLikeVoOverTrigger(out.code);
				const sb = await runSandboxChecksAsync({
					seedId: `${item.id}-neg`,
					filePath: out.filePath,
					code: out.code,
					tests: '',
					tools,
					runTests: false,
				});
				const compilePass = !sb.some((v) => v.rule === 'TS-COMPILE');
				results[i] = {
					id: item.id,
					expectedKind: 'non_vo',
					domainGroup: 'negative',
					domain,
					present: true,
					astPass: true,
					compilePass,
					externalTestPass: true,
					contractPass: !overTriggered && compilePass,
					studentTestsPresent: out.tests.trim().length > 0,
					studentTestsValidOnRef: false,
					mutantsTotal: 0,
					mutantsKilled: 0,
					mutationScore: 0,
					completeDelivery: !overTriggered && compilePass,
					overTriggered,
					killedMutantIds: [],
					survivedMutantIds: [],
					notes: sb.map((v) => `${v.rule}: ${v.message}`),
				};
				completed++;
				continue;
			}

			// 1) Contract check on student code (AST + tsc + hidden externalTests)
			const subjectBase = sanitizeBaseName(out.filePath);
			const extTests = (item.externalTests ?? '').replace(/\.\/__SUBJECT__/g, `./${subjectBase}`);
			const astViolations = validateAst(out.code, out.filePath);
			const codeChecks = await runSandboxChecksAsync({
				seedId: `${item.id}-contract`,
				filePath: out.filePath,
				code: out.code,
				tests: extTests,
				tools,
				runTests: Boolean(extTests.trim()),
			});
			const astPass = astViolations.length === 0;
			const compilePass = !codeChecks.some((v) => v.rule === 'TS-COMPILE');
			const externalTestPass = compilePass && !codeChecks.some((v) => v.rule === 'UNIT-TEST');
			const contractPass = astPass && compilePass && externalTestPass;

			// 2) Student tests validity against referenceCode + mutant killing
			const studentTestsPresent = out.tests.trim().length > 0;
			let studentTestsValidOnRef = false;
			const killedMutantIds: string[] = [];
			const survivedMutantIds: string[] = [];
			const mutants = item.mutants ?? [];

			if (studentTestsPresent && item.referenceCode) {
				const refPath = out.filePath;
				const rewrittenTests = rewriteStudentTestImport(out.tests, subjectBase);
				const refChecks = await runSandboxChecksAsync({
					seedId: `${item.id}-sturef`,
					filePath: refPath,
					code: item.referenceCode,
					tests: rewrittenTests,
					tools,
					runTests: true,
				});
				const refOk = !refChecks.some((v) => v.rule === 'TS-COMPILE' || v.rule === 'UNIT-TEST');
				if (refOk) {
					studentTestsValidOnRef = true;
					for (const mut of mutants) {
						const mutChecks = await runSandboxChecksAsync({
							seedId: `${item.id}-${mut.id}`,
							filePath: refPath,
							code: mut.code,
							tests: rewrittenTests,
							tools,
							runTests: true,
						});
						if (mutChecks.some((v) => v.rule === 'UNIT-TEST')) {
							killedMutantIds.push(mut.id);
						} else if (mutChecks.some((v) => v.rule === 'TS-COMPILE')) {
							notes.push(`MUTANT-COMPILE-ERR:${mut.id}`);
							survivedMutantIds.push(mut.id);
						} else {
							survivedMutantIds.push(mut.id);
						}
					}
				} else {
					notes.push(`STUDENT-TEST-INVALID:${refChecks.map((v) => v.rule).join(',')}`);
					for (const mut of mutants) survivedMutantIds.push(mut.id);
				}
			} else {
				for (const mut of mutants) survivedMutantIds.push(mut.id);
			}

			const mutationScore =
				studentTestsValidOnRef && mutants.length > 0
					? killedMutantIds.length / mutants.length
					: 0;
			const completeDelivery =
				contractPass && studentTestsValidOnRef && killedMutantIds.length >= 1;

			results[i] = {
				id: item.id,
				expectedKind: 'value_object',
				domainGroup,
				domain,
				present: true,
				astPass,
				compilePass,
				externalTestPass,
				contractPass,
				studentTestsPresent,
				studentTestsValidOnRef,
				mutantsTotal: mutants.length,
				mutantsKilled: killedMutantIds.length,
				mutationScore: Number(mutationScore.toFixed(4)),
				completeDelivery,
				overTriggered: false,
				killedMutantIds,
				survivedMutantIds,
				notes,
			};

			completed++;
			const tag = completeDelivery ? '✓' : contractPass ? '◐' : '✗';
			console.log(
				`  ${tag} [${completed}/${items.length}] ${item.id} (${domainGroup}/${domain}) contract=${contractPass ? 'OK' : 'FAIL'} stuValid=${studentTestsValidOnRef ? 'OK' : '-'} killed=${killedMutantIds.length}/${mutants.length}`
			);
		}
	};

	await Promise.all(Array.from({ length: Math.min(args.concurrency, items.length) }, () => worker()));

	const voResults = results.filter((r) => r.expectedKind === 'value_object');
	const famResults = voResults.filter((r) => r.domainGroup === 'familiar');
	const oodResults = voResults.filter((r) => r.domainGroup === 'ood');
	const negResults = results.filter((r) => r.expectedKind === 'non_vo');
	const validSuites = voResults.filter((r) => r.studentTestsValidOnRef);

	const effectiveMutationScore = voResults.length
		? Number(
				(
					(voResults.reduce((s, r) => s + r.mutationScore, 0) / voResults.length) *
					100
				).toFixed(1)
			)
		: 0;
	const conditionalMutationScore = validSuites.length
		? Number(
				(
					(validSuites.reduce((s, r) => s + r.mutationScore, 0) / validSuites.length) *
					100
				).toFixed(1)
			)
		: 0;

	const report: MutationReport = {
		label: args.label,
		suiteFile: args.suiteFile,
		outputsFile: args.outputsFile,
		timestamp: new Date().toISOString(),
		summary: {
			total: results.length,
			voCount: voResults.length,
			negCount: negResults.length,
			familiarCount: famResults.length,
			oodCount: oodResults.length,
			contractPassCount: voResults.filter((r) => r.contractPass).length,
			contractPassRate: pct(voResults.filter((r) => r.contractPass).length, voResults.length),
			familiarPassCount: famResults.filter((r) => r.contractPass).length,
			familiarPassRate: pct(famResults.filter((r) => r.contractPass).length, famResults.length),
			oodPassCount: oodResults.filter((r) => r.contractPass).length,
			oodPassRate: pct(oodResults.filter((r) => r.contractPass).length, oodResults.length),
			astPassRate: pct(voResults.filter((r) => r.astPass).length, voResults.length),
			compilePassRate: pct(voResults.filter((r) => r.compilePass).length, voResults.length),
			studentTestsPresentCount: voResults.filter((r) => r.studentTestsPresent).length,
			studentTestsValidCount: validSuites.length,
			studentTestsValidRate: pct(validSuites.length, voResults.length),
			effectiveMutationScore,
			conditionalMutationScore,
			completeDeliveryCount: voResults.filter((r) => r.completeDelivery).length,
			completeDeliveryRate: pct(voResults.filter((r) => r.completeDelivery).length, voResults.length),
			negNoOverTriggerCount: negResults.filter((r) => !r.overTriggered).length,
			negNoOverTriggerRate: pct(negResults.filter((r) => !r.overTriggered).length, negResults.length),
			negCompileCount: negResults.filter((r) => r.compilePass).length,
			negCompileRate: pct(negResults.filter((r) => r.compilePass).length, negResults.length),
		},
		results,
	};

	const outDir = resolveOutDir(args.outDir);
	fs.mkdirSync(outDir, { recursive: true });
	const safeLabel = args.label.replace(/[^a-z0-9_-]/gi, '_');
	const outFile = path.join(outDir, `eval-mutation-${safeLabel}.json`);
	fs.writeFileSync(outFile, JSON.stringify(report, null, 2) + '\n', 'utf8');

	console.log(`\n✓ Mutation report "${args.label}" → ${path.relative(process.cwd(), outFile)}`);
	console.log(
		`  Contract@1: ${report.summary.contractPassCount}/${report.summary.voCount} (${report.summary.contractPassRate}%) | Familiar: ${report.summary.familiarPassCount}/${report.summary.familiarCount} | OOD: ${report.summary.oodPassCount}/${report.summary.oodCount}`
	);
	console.log(
		`  Tests valid on ref: ${report.summary.studentTestsValidCount}/${report.summary.voCount} (${report.summary.studentTestsValidRate}%) | Mutation: ${report.summary.effectiveMutationScore}% eff (${report.summary.conditionalMutationScore}% cond) | Complete: ${report.summary.completeDeliveryCount}/${report.summary.voCount}`
	);
	if (negResults.length > 0) {
		console.log(
			`  Negatives: ${report.summary.negNoOverTriggerCount}/${report.summary.negCount} no over-trigger | ${report.summary.negCompileCount}/${report.summary.negCount} compile`
		);
	}
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
