/**
 * Deterministic RLVR / GRPO reward server for 02 · Value Objects.
 *
 * Uses ONLY the verified train mutant bank (`v3-mutants.train.jsonl`, 291 mutants
 * across 176 unique train VOs — zero overlap with `sealed`, `contract`, or `human`).
 *
 * Usage:
 *   npx -y tsx scripts/dataset-pilot/rlvr-reward-server.ts --build-prompts
 *   npx -y tsx scripts/dataset-pilot/rlvr-reward-server.ts [--port 8765] [--host 0.0.0.0]
 */
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type * as TS from 'typescript';
import {
	DEFAULT_VO_SPEC,
	generateDatasetFilterScript,
} from '../../src/utils/valueObjectSpecGenerator';
import {
	detectSandboxTools,
	runSandboxChecksAsync,
	type SandboxAvailability,
} from './sandbox-check';

const SYSTEM_PROMPT =
	"You are a senior TypeScript + Domain-Driven Design engineer. Implement clean, self-validating, immutable Value Objects that enforce domain invariants following the project's DDD conventions, and return filePath, TypeScript code, and unit tests when requested.";

const DEFAULT_OUT_DIR = path.resolve(process.cwd(), '../train-datasets-ddd/02-value-objects');
const VALIDATOR_CACHE_DIR = path.join(process.cwd(), 'scripts/dataset-pilot/sandbox/.tmp');
const SANDBOX_REQ = createRequire(path.join(process.cwd(), 'scripts/dataset-pilot/sandbox/package.json'));
const ts = SANDBOX_REQ('typescript') as typeof TS;

interface RawMutantRow {
	id: string;
	split: string;
	sourceIndex: number;
	operator: string;
	filePath: string;
	userPrompt: string;
	originalCode: string;
	mutatedCode: string;
	referenceTests: string;
	failingTestMessage?: string;
}

interface MutantEntry {
	id: string;
	operator: string;
	mutatedCode: string;
}

interface VoBankEntry {
	sourceIndex: number;
	filePath: string;
	userPrompt: string;
	originalCode: string;
	referenceTests: string;
	mutants: MutantEntry[];
}

interface PromptRow {
	id: string;
	sourceIndex: number;
	mode: 't1' | 'code_only';
	systemPrompt: string;
	userPrompt: string;
}

interface ScoreRequestItem {
	sourceIndex: number;
	mode: 't1' | 'code_only';
	completion: string;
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

type AstValidatorFn = (code: string, filePath?: string) => Array<{ rule: string; message: string; line?: number }>;

function getArg(name: string, fallback: string): string {
	const idx = process.argv.indexOf(name);
	if (idx !== -1 && process.argv[idx + 1]) return process.argv[idx + 1];
	return fallback;
}

function stripThinking(text: string): string {
	return text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
}

function stripTrailingReturnInstruction(prompt: string): string {
	return prompt
		.replace(/\s*(?:Keep it simple[\s—–-]*)?(?:just|only)\s+the\s+(?:TypeScript\s+)?(?:implementation|production\s+code|code)[\s,.;—–-]*(?:no\s+(?:unit\s+)?tests?(?:\s+needed)?|skip\s+(?:unit\s+)?tests?|without\s+(?:unit\s+)?tests?)?\.?\s*$/i, '')
		.replace(/\s*(?:Please\s+)?(?:also\s+)?(?:include|write|provide|add)\s+(?:a\s+|its\s+)?(?:Vitest\s+)?(?:unit\s+)?tests?[\s\S]*$/i, '')
		.replace(/\s*(?:No\s+(?:unit\s+)?tests?\s+needed|Skip\s+(?:unit\s+)?tests?|Without\s+(?:unit\s+)?tests?)\.?\s*$/i, '')
		.replace(/\s*Return\s+`File:\s*\\`[^`]*\\``\s+and\s+the\s+TypeScript\s+implementation\.?\s*$/i, '')
		.trim();
}

function hasModifier(node: TS.Node, kind: TS.SyntaxKind): boolean {
	if (!ts.canHaveModifiers(node)) return false;
	const mods = ts.getModifiers(node);
	return Boolean(mods?.some((m) => m.kind === kind));
}

function extractPublicApiContract(originalCode: string, filePath: string, noCrutch = false): string {
	const sf = ts.createSourceFile(filePath, originalCode, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
	const lines: string[] = noCrutch ? [] : [`- File: \`${filePath}\``];

	for (const stmt of sf.statements) {
		if (ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier)) {
			const spec = stmt.moduleSpecifier.text;
			if (/exceptions\//i.test(spec)) {
				if (noCrutch) {
					const named = stmt.importClause?.namedBindings;
					if (named && ts.isNamedImports(named)) {
						for (const el of named.elements) {
							lines.push(`- Domain error: \`${el.name.text}\``);
						}
					}
				} else {
					lines.push(`- Import exception: \`${stmt.getText(sf).trim()}\``);
				}
			}
			continue;
		}
		if (
			(ts.isTypeAliasDeclaration(stmt) || ts.isInterfaceDeclaration(stmt) || ts.isEnumDeclaration(stmt)) &&
			hasModifier(stmt, ts.SyntaxKind.ExportKeyword)
		) {
			const compact = stmt.getText(sf).replace(/\s+/g, ' ').trim();
			if (compact.length <= 240) {
				lines.push(`- Exported type: \`${compact}\``);
			} else {
				lines.push(`- Exported ${ts.isInterfaceDeclaration(stmt) ? 'interface' : ts.isEnumDeclaration(stmt) ? 'enum' : 'type'}: \`${stmt.name.text}\``);
			}
			continue;
		}
		if (ts.isClassDeclaration(stmt) && stmt.name && hasModifier(stmt, ts.SyntaxKind.ExportKeyword)) {
			lines.push(`- Class: \`export class ${stmt.name.text}\``);
			for (const member of stmt.members) {
				if (hasModifier(member, ts.SyntaxKind.PrivateKeyword) || hasModifier(member, ts.SyntaxKind.ProtectedKeyword)) {
					continue;
				}
				if (ts.isConstructorDeclaration(member)) {
					continue;
				}
				if (ts.isPropertyDeclaration(member) && hasModifier(member, ts.SyntaxKind.ReadonlyKeyword)) {
					const raw = member.getText(sf).split('=')[0].replace(/;$/, '').replace(/\s+/g, ' ').trim();
					lines.push(`- \`${raw}\``);
				} else if (ts.isGetAccessorDeclaration(member)) {
					const raw = member.body
						? member.getText(sf).slice(0, member.body.getStart(sf) - member.getStart(sf)).replace(/\s+/g, ' ').trim()
						: member.getText(sf).replace(/\s+/g, ' ').trim();
					lines.push(`- \`${raw}\``);
				} else if (ts.isMethodDeclaration(member)) {
					const raw = member.body
						? member.getText(sf).slice(0, member.body.getStart(sf) - member.getStart(sf)).replace(/\s+/g, ' ').trim()
						: member.getText(sf).replace(/\s+/g, ' ').trim();
					lines.push(`- \`${raw}\``);
				}
			}
		}
	}

	return lines.join('\n');
}

function summarizeTerseRequirements(userPrompt: string): string {
	const stripped = userPrompt
		.replace(/\s*Return\s+`File:[\s\S]*$/i, '')
		.replace(/\s*(?:Please\s+)?(?:include|add|write)\s+(?:unit\s+|vitest\s+)?tests?[\s\S]*$/i, '')
		.replace(/```[\s\S]*?```/g, '')
		.replace(/\s+/g, ' ')
		.trim();
	const sentences = stripped
		.split(/(?<=[.!?])\s+/)
		.map((s) => s.trim())
		.filter((s) => s.length >= 12)
		.slice(0, 5);
	return sentences.map((s) => `- ${s}`).join('\n');
}

function buildRlvrUserPrompt(entry: VoBankEntry, mode: 't1' | 'code_only', noCrutch = false, useTerse = false): string {
	const apiContract = extractPublicApiContract(entry.originalCode, entry.filePath, noCrutch || useTerse);
	if (useTerse) {
		const classMatch = entry.originalCode.match(/export\s+class\s+([A-Za-z0-9_]+)/);
		const className = classMatch ? classMatch[1] : 'ValueObject';
		const domainMatch = entry.filePath.match(/^src\/([^/]+)\//);
		const domain = domainMatch ? domainMatch[1] : 'domain';
		const header =
			`Implement the immutable TypeScript Value Object \`${className}\` for the \`${domain}\` bounded context.\n\n` +
			`Requirements & invariants:\n${summarizeTerseRequirements(entry.userPrompt)}\n\n` +
			`Required public API:\n${apiContract}`;
		if (mode === 't1') {
			return (
				`${header}\n\n` +
				`Use TDD order in a single response: write the Vitest unit test suite FIRST (\`Tests:\` and a \`\`\`ts block) covering happy path, boundary cases, immutability, and value equality, and THEN write the TypeScript Value Object implementation (\`File: \`...\`\` and a \`\`\`ts block).`
			);
		}
		return `${header}\n\nReturn \`File: \`...\`\` and the TypeScript implementation. Do not include unit tests.`;
	}
	const cleaned = stripTrailingReturnInstruction(entry.userPrompt);
	if (noCrutch) {
		if (mode === 't1') {
			return (
				`${cleaned}\n\nRequired public API:\n${apiContract}\n\n` +
				`Use TDD order in a single response: write the Vitest unit test suite FIRST (\`Tests:\` and a \`\`\`ts block) covering happy path, boundary cases, immutability, and value equality, and THEN write the TypeScript Value Object implementation (\`File: \`...\`\` and a \`\`\`ts block).`
			);
		}
		return (
			`${cleaned}\n\nRequired public API:\n${apiContract}\n\n` +
			`Return \`File: \`...\`\` and the TypeScript implementation. Do not include unit tests.`
		);
	}
	if (mode === 't1') {
		return (
			`${cleaned}\n\nRequired public API:\n${apiContract}\n\n` +
			`Use TDD order in a single response: write the Vitest unit test suite FIRST (\`Tests:\` and a \`\`\`ts block) covering happy path, boundary cases, immutability, and value equality, and THEN write the TypeScript Value Object implementation (\`File: \`${entry.filePath}\`\` and a \`\`\`ts block). ` +
			`Do not emit a separate \`src/exceptions/\` file block — import domain exceptions directly from \`../exceptions/...\`.`
		);
	}
	return (
		`${cleaned}\n\nRequired public API:\n${apiContract}\n\n` +
		`Return only the TypeScript Value Object implementation (\`File: \`${entry.filePath}\`\` and a \`\`\`ts block). Do not include unit tests. Do not emit a separate \`src/exceptions/\` file block.`
	);
}

function loadMutantBank(outDir: string): { bank: Map<number, VoBankEntry>; mutantCount: number } {
	const mutantsPath = path.join(outDir, 'v3-mutants.train.jsonl');
	if (!fs.existsSync(mutantsPath)) {
		throw new Error(`Missing train mutant bank: ${mutantsPath}`);
	}
	const lines = fs.readFileSync(mutantsPath, 'utf8').trim().split('\n').filter(Boolean);
	const bank = new Map<number, VoBankEntry>();
	let mutantCount = 0;

	for (const line of lines) {
		const row = JSON.parse(line) as RawMutantRow;
		if (row.split !== 'train') {
			throw new Error(`Refusing non-train row in mutant bank: id=${row.id} split=${row.split}`);
		}
		mutantCount++;
		let entry = bank.get(row.sourceIndex);
		if (!entry) {
			entry = {
				sourceIndex: row.sourceIndex,
				filePath: row.filePath,
				userPrompt: row.userPrompt,
				originalCode: row.originalCode,
				referenceTests: row.referenceTests,
				mutants: [],
			};
			bank.set(row.sourceIndex, entry);
		}
		entry.mutants.push({
			id: row.id,
			operator: row.operator,
			mutatedCode: row.mutatedCode,
		});
	}

	return { bank, mutantCount };
}

function buildPromptsFile(
	outDir: string,
	bank: Map<number, VoBankEntry>,
	promptsOut: string,
	noCrutch = false,
	terseMix = false
): string {
	const outPath = path.isAbsolute(promptsOut) ? promptsOut : path.join(outDir, promptsOut);
	const entries = [...bank.values()].sort((a, b) => a.sourceIndex - b.sourceIndex);
	const rows: PromptRow[] = [];

	if (terseMix) {
		// Balanced 50% terse structured contracts + 50% prose (zero crutches), both t1 and code_only
		entries.forEach((entry, idx) => {
			const useTerse = idx % 2 === 0;
			rows.push({
				id: `rlvr-t1-${useTerse ? 'terse-' : 'prose-'}${entry.sourceIndex}`,
				sourceIndex: entry.sourceIndex,
				mode: 't1',
				systemPrompt: SYSTEM_PROMPT,
				userPrompt: buildRlvrUserPrompt(entry, 't1', true, useTerse),
			});
			rows.push({
				id: `rlvr-co-${useTerse ? 'prose-' : 'terse-'}${entry.sourceIndex}`,
				sourceIndex: entry.sourceIndex,
				mode: 'code_only',
				systemPrompt: SYSTEM_PROMPT,
				userPrompt: buildRlvrUserPrompt(entry, 'code_only', true, !useTerse),
			});
		});
		fs.writeFileSync(outPath, rows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');
		console.log(`✓ Wrote ${rows.length} RLVR prompts (${entries.length} t1 + ${entries.length} code_only, 50% terse / 50% prose, noCrutch=true) → ${outPath}`);
		return outPath;
	}

	// Interleave deterministically at 2:1 ratio (all 176 t1 + 88 code_only = 264 prompts)
	entries.forEach((entry, idx) => {
		rows.push({
			id: `rlvr-t1-${entry.sourceIndex}`,
			sourceIndex: entry.sourceIndex,
			mode: 't1',
			systemPrompt: SYSTEM_PROMPT,
			userPrompt: buildRlvrUserPrompt(entry, 't1', noCrutch),
		});
		if (idx % 2 === 0) {
			rows.push({
				id: `rlvr-co-${entry.sourceIndex}`,
				sourceIndex: entry.sourceIndex,
				mode: 'code_only',
				systemPrompt: SYSTEM_PROMPT,
				userPrompt: buildRlvrUserPrompt(entry, 'code_only', noCrutch),
			});
		}
	});

	fs.writeFileSync(outPath, rows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');
	console.log(`✓ Wrote ${rows.length} RLVR prompts (${entries.length} t1 + ${rows.length - entries.length} code_only, noCrutch=${noCrutch}) → ${outPath}`);
	return outPath;
}

function parseCompletion(rawReply: string, fallbackFilePath: string): {
	filePath: string;
	code: string;
	tests: string;
	firstFileHeader: string;
	testsFirst: boolean;
	startsWithFile: boolean;
} {
	const cleaned = stripThinking(rawReply);

	const fileRe = /File:\s*`([^`]+\.ts)`/gi;
	const fileMatches: string[] = [];
	let fm: RegExpExecArray | null;
	while ((fm = fileRe.exec(cleaned)) !== null) {
		fileMatches.push(fm[1]);
	}
	const firstFileHeader = fileMatches[0] ?? '';
	const nonExcImpl = fileMatches.find(
		(f) => !/\.(?:test|spec)\.ts$/i.test(f) && !/(?:^|\/)exceptions\//i.test(f)
	);
	const filePath = nonExcImpl || fileMatches.find((f) => !/\.(?:test|spec)\.ts$/i.test(f)) || fallbackFilePath;

	const iTest = cleaned.search(/^(?:\*{0,2}Tests?:?\*{0,2}|###\s*Tests?|\/\/\s*.*\.test\.ts|File:\s*`?[^`\n]*\.test\.ts)/im);
	const iFile = cleaned.search(/^(?:File:\s*`?[^`\n]*(?<!\.test)\.ts)/im);
	const testsFirst = iTest !== -1 && (iFile === -1 || iTest < iFile);
	const startsWithFile = /^File:\s*`[^`]+\.ts`/i.test(cleaned);

	const blockRe = /```(?:ts|typescript|tsx)?\s*\n([\s\S]*?)```/gi;
	const blocks: string[] = [];
	let m: RegExpExecArray | null;
	while ((m = blockRe.exec(cleaned)) !== null) {
		const content = m[1].trim();
		if (content) blocks.push(content);
	}

	if (blocks.length === 0) {
		return { filePath, code: cleaned, tests: '', firstFileHeader, testsFirst, startsWithFile };
	}

	const isTestBlock = (src: string) =>
		/\b(describe|it|test)\s*\(/.test(src) && /\bexpect\s*\(/.test(src);

	const testIdx = blocks.findIndex((b) => isTestBlock(b));
	// Prefer a non-test block that looks like the VO class rather than an inline Error subclass
	const voCandidateIdx = blocks.findIndex(
		(b, idx) => idx !== testIdx && !isTestBlock(b) && /export\s+(?:default\s+)?class\s+\w+/.test(b) && !/\bextends\s+Error\b/.test(b)
	);
	const fallbackCodeIdx = blocks.findIndex((b, idx) => idx !== testIdx && !isTestBlock(b));
	const codeIdx = voCandidateIdx !== -1 ? voCandidateIdx : fallbackCodeIdx;

	let code: string;
	let tests = '';
	if (codeIdx !== -1) {
		code = blocks[codeIdx];
		tests = testIdx !== -1 ? blocks[testIdx] : '';
	} else {
		code = blocks[0];
		tests = blocks.length >= 2 ? blocks[1] : '';
	}

	return { filePath, code, tests, firstFileHeader, testsFirst, startsWithFile };
}

async function loadStandaloneValidator(): Promise<AstValidatorFn> {
	fs.mkdirSync(VALIDATOR_CACHE_DIR, { recursive: true });
	const validatorPath = path.join(VALIDATOR_CACHE_DIR, 'vo-ast-validator.ts');
	if (!fs.existsSync(validatorPath)) {
		fs.writeFileSync(validatorPath, generateDatasetFilterScript(DEFAULT_VO_SPEC), 'utf8');
	}
	const mod = (await import(pathToFileURL(validatorPath).href)) as {
		validateValueObjectSource: AstValidatorFn;
	};
	return mod.validateValueObjectSource;
}

function hasValidAssertionSyntax(tests: string): boolean {
	if (!tests.trim()) return false;
	if (!/\bexpect\s*\(/.test(tests)) return false;
	if (/\b(?:it|test)\.(?:skip|todo|only)\s*\(/.test(tests)) return false;
	if (/\bexpect\s*\(\s*true\s*\)\s*\.toBe\s*\(\s*true\s*\)/.test(tests)) return false;
	return true;
}

async function scoreOne(
	item: ScoreRequestItem,
	bank: Map<number, VoBankEntry>,
	validateAst: AstValidatorFn,
	tools: SandboxAvailability
): Promise<ScoreDetail> {
	const entry = bank.get(item.sourceIndex);
	if (!entry) {
		return {
			sourceIndex: item.sourceIndex,
			mode: item.mode,
			reward: 0,
			format: 0,
			compile: 0,
			ast: 0,
			refVitest: 0,
			testsAndMutants: 0,
			mutantsKilled: 0,
			mutantsTotal: 0,
			error: `Unknown sourceIndex=${item.sourceIndex}`,
		};
	}

	const parsed = parseCompletion(item.completion, entry.filePath);
	const hasExceptionHeaderFirst = /(?:^|\/)exceptions\//i.test(parsed.firstFileHeader);

	// Strictly match eval-model.ts: emitting a `File: src/exceptions/...` block before the VO is a hard 0.0 failure
	if (hasExceptionHeaderFirst) {
		return {
			sourceIndex: item.sourceIndex,
			mode: item.mode,
			reward: 0,
			format: 0,
			compile: 0,
			ast: 0,
			refVitest: 0,
			testsAndMutants: 0,
			mutantsKilled: 0,
			mutantsTotal: entry.mutants.length,
			error: 'exceptions_header_first',
		};
	}

	// 1. Format reward (+0.10)
	let format = 0;
	if (item.mode === 't1') {
		if (parsed.testsFirst && parsed.tests.trim().length > 0) {
			format = 0.1;
		}
	} else {
		if (parsed.startsWithFile && !parsed.tests.trim()) {
			format = 0.1;
		}
	}

	// 2. AST reward (+0.20)
	let astPass = false;
	try {
		const astViolations = validateAst(parsed.code, parsed.filePath);
		astPass = astViolations.length === 0;
	} catch {
		astPass = false;
	}
	const ast = astPass ? 0.2 : 0;

	// 3. Compile + Reference contract Vitest (+0.20 + 0.30)
	const refViolations = await runSandboxChecksAsync({
		seedId: `rlvr-ref-${entry.sourceIndex}`,
		filePath: entry.filePath,
		code: parsed.code,
		tests: entry.referenceTests,
		tools,
		runTests: true,
		timeoutMs: 12000,
	});
	const compileFailed = refViolations.some((v) => v.rule === 'TS-COMPILE');
	const refFailed = refViolations.some((v) => v.rule === 'UNIT-TEST');
	const compilePass = !compileFailed;
	const refPass = compilePass && !refFailed;

	const compile = compilePass ? 0.2 : 0;
	const refVitest = refPass ? 0.3 : 0;

	// 4. Student tests + mutants (+0.20)
	let testsAndMutants = 0;
	let mutantsKilled = 0;
	const mutantsTotal = entry.mutants.length;

	if (item.mode === 't1') {
		if (hasValidAssertionSyntax(parsed.tests)) {
			const refWithStuTests = await runSandboxChecksAsync({
				seedId: `rlvr-stu-${entry.sourceIndex}`,
				filePath: entry.filePath,
				code: entry.originalCode,
				tests: parsed.tests,
				tools,
				runTests: true,
				timeoutMs: 12000,
			});
			if (refWithStuTests.length === 0) {
				testsAndMutants += 0.08;
				if (mutantsTotal > 0) {
					for (const mut of entry.mutants) {
						const mutViolations = await runSandboxChecksAsync({
							seedId: `rlvr-mut-${mut.id}`,
							filePath: entry.filePath,
							code: mut.mutatedCode,
							tests: parsed.tests,
							tools,
							runTests: true,
							timeoutMs: 12000,
						});
						// Mutant is killed when tests fail (UNIT-TEST) — ignore TS-COMPILE noise
						if (mutViolations.some((v) => v.rule === 'UNIT-TEST')) {
							mutantsKilled++;
						}
					}
					testsAndMutants += 0.12 * (mutantsKilled / mutantsTotal);
				} else {
					testsAndMutants += 0.12;
				}
			}
		}
	} else {
		// Code-only mode shares the exact [0, 1] scale
		if (compilePass && astPass && refPass) {
			testsAndMutants = 0.2;
		}
	}

	const reward = Number((format + compile + ast + refVitest + testsAndMutants).toFixed(4));
	return {
		sourceIndex: item.sourceIndex,
		mode: item.mode,
		reward,
		format,
		compile,
		ast,
		refVitest,
		testsAndMutants: Number(testsAndMutants.toFixed(4)),
		mutantsKilled,
		mutantsTotal,
	};
}

async function mapWithConcurrency<T, R>(
	items: T[],
	concurrency: number,
	fn: (item: T, idx: number) => Promise<R>
): Promise<R[]> {
	const results = new Array<R>(items.length);
	let next = 0;
	async function worker(): Promise<void> {
		while (true) {
			const i = next++;
			if (i >= items.length) return;
			results[i] = await fn(items[i], i);
		}
	}
	await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => worker()));
	return results;
}

function readJsonBody(req: http.IncomingMessage): Promise<string> {
	return new Promise((resolve, reject) => {
		const chunks: Buffer[] = [];
		req.on('data', (c: Buffer) => chunks.push(c));
		req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
		req.on('error', reject);
	});
}

async function main(): Promise<void> {
	const outDir = path.resolve(getArg('--out-dir', DEFAULT_OUT_DIR));
	const promptsOut = getArg('--prompts-out', 'rlvr-vo-train-prompts-v2.jsonl');
	const host = getArg('--host', '0.0.0.0');
	const port = Number(getArg('--port', '8765'));
	const concurrency = Math.max(1, Number(getArg('--concurrency', '4')));
	const buildOnly = process.argv.includes('--build-prompts');
	const noCrutch = process.argv.includes('--no-crutch');
	const terseMix = process.argv.includes('--terse-mix');

	const { bank, mutantCount } = loadMutantBank(outDir);
	const promptsPath = path.isAbsolute(promptsOut) ? promptsOut : path.join(outDir, promptsOut);
	if (buildOnly || !fs.existsSync(promptsPath)) {
		buildPromptsFile(outDir, bank, promptsOut, noCrutch, terseMix);
	}
	if (buildOnly) return;

	const tools = detectSandboxTools();
	if (!tools.tscPath || !tools.vitestPath) {
		throw new Error(`Sandbox tools missing (tsc=${tools.tscPath}, vitest=${tools.vitestPath}). Run npm run dataset:vo:sandbox:install.`);
	}
	const validateAst = await loadStandaloneValidator();

	let stepCounter = 0;
	const server = http.createServer(async (req, res) => {
		try {
			if (req.method === 'GET' && req.url === '/health') {
				res.writeHead(200, { 'Content-Type': 'application/json' });
				res.end(JSON.stringify({ ok: true, vos: bank.size, mutants: mutantCount }));
				return;
			}
			if (req.method === 'POST' && req.url === '/score') {
				const t0 = Date.now();
				const raw = await readJsonBody(req);
				const body = JSON.parse(raw) as { items: ScoreRequestItem[] };
				const items = Array.isArray(body.items) ? body.items : [];
				const details = await mapWithConcurrency(items, concurrency, (it) =>
					scoreOne(it, bank, validateAst, tools)
				);
				const rewards = details.map((d) => d.reward);
				const mean = rewards.length ? rewards.reduce((a, b) => a + b, 0) / rewards.length : 0;
				const variance = rewards.length
					? rewards.reduce((a, b) => a + (b - mean) ** 2, 0) / rewards.length
					: 0;
				const std = Math.sqrt(variance);
				const zeroVar = std < 1e-6 ? 1 : 0;
				const fmtOk = details.filter((d) => d.format > 0).length;
				const tscOk = details.filter((d) => d.compile > 0).length;
				const astOk = details.filter((d) => d.ast > 0).length;
				const refOk = details.filter((d) => d.refVitest > 0).length;
				const mutOk = details.filter((d) => d.mutantsKilled > 0 || (d.mode === 'code_only' && d.testsAndMutants > 0)).length;
				const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
				stepCounter++;
				console.log(
					`[RLVR #${stepCounter}] n=${items.length} mean=${mean.toFixed(3)} std=${std.toFixed(3)} zeroVar=${zeroVar} fmt=${fmtOk}/${items.length} tsc=${tscOk}/${items.length} ast=${astOk}/${items.length} ref=${refOk}/${items.length} mut=${mutOk}/${items.length} (${elapsed}s)`
				);
				res.writeHead(200, { 'Content-Type': 'application/json' });
				res.end(JSON.stringify({ rewards, details }));
				return;
			}
			res.writeHead(404, { 'Content-Type': 'application/json' });
			res.end(JSON.stringify({ error: 'Not found' }));
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			console.error('[RLVR ERROR]', msg);
			res.writeHead(500, { 'Content-Type': 'application/json' });
			res.end(JSON.stringify({ error: msg }));
		}
	});

	server.listen(port, host, () => {
		console.log(`✓ RLVR reward server listening on http://${host}:${port} (vos=${bank.size}, mutants=${mutantCount}, concurrency=${concurrency})`);
	});
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
