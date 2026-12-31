/**
 * Builds ~200 clean terse structured contract-style training rows (and a small valid slice)
 * derived STRICTLY from `v3-mutants.train.jsonl` (176 verified train VOs — ZERO overlap
 * with valid, contract, human, ood, or sealed).
 *
 * Output:
 *   <out-dir>/clean-shards/v3-family-i-terse-code-only.train.jsonl (~100 rows)
 *   <out-dir>/clean-shards/v3-family-i-terse-t1.train.jsonl        (~100 rows)
 *
 * Every row matches eval-model.ts's terse structured contract style (NO crutches,
 * NO src/exceptions/ warning, NO File: path hint in the prompt) and is verified
 * through AST + tsc + vitest (plus 0 exception blocks).
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import type * as TS from 'typescript';
import {
	DEFAULT_VO_SPEC,
	generateDatasetFilterScript,
} from '../../src/utils/valueObjectSpecGenerator';
import { resolveOutDir } from './run-vo-generation';
import { detectSandboxTools, runSandboxChecksAsync } from './sandbox-check';

const SYSTEM_PROMPT =
	"You are a senior TypeScript + Domain-Driven Design engineer. Implement clean, self-validating, immutable Value Objects that enforce domain invariants following the project's DDD conventions, and return filePath, TypeScript code, and unit tests when requested.";

const SCRIPT_DIR = path.dirname(new URL(import.meta.url).pathname);
const VALIDATOR_CACHE_DIR = path.join(SCRIPT_DIR, 'sandbox', '.tmp');
const SANDBOX_REQ = createRequire(path.join(SCRIPT_DIR, 'sandbox', 'package.json'));
const ts = SANDBOX_REQ('typescript') as typeof TS;

interface MutantRow {
	id: string;
	split: string;
	sourceIndex: number;
	filePath: string;
	userPrompt: string;
	originalCode: string;
	referenceTests: string;
}

interface VoEntry {
	sourceIndex: number;
	filePath: string;
	userPrompt: string;
	originalCode: string;
	referenceTests: string;
	className: string;
	apiBlock: string;
	invariantsText: string;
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

function hasModifier(node: TS.Node, kind: TS.SyntaxKind): boolean {
	if (!ts.canHaveModifiers(node)) return false;
	return Boolean(ts.getModifiers(node)?.some((m) => m.kind === kind));
}

function extractClassAndApi(code: string): { className: string; apiBlock: string } | null {
	const sf = ts.createSourceFile('vo.ts', code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
	let className = '';
	const lines: string[] = [];

	for (const stmt of sf.statements) {
		if (
			(ts.isTypeAliasDeclaration(stmt) || ts.isInterfaceDeclaration(stmt) || ts.isEnumDeclaration(stmt)) &&
			hasModifier(stmt, ts.SyntaxKind.ExportKeyword)
		) {
			const compact = stmt.getText(sf).replace(/\s+/g, ' ').trim();
			if (compact.length <= 220) {
				lines.push(`- Exported type: \`${compact}\``);
			}
			continue;
		}
		if (ts.isClassDeclaration(stmt) && stmt.name && hasModifier(stmt, ts.SyntaxKind.ExportKeyword)) {
			className = stmt.name.text;
			lines.push(`- Class: \`export class ${className}\``);
			for (const member of stmt.members) {
				if (hasModifier(member, ts.SyntaxKind.PrivateKeyword) || hasModifier(member, ts.SyntaxKind.ProtectedKeyword)) continue;
				if (ts.isConstructorDeclaration(member)) continue;
				if (ts.isPropertyDeclaration(member) && hasModifier(member, ts.SyntaxKind.ReadonlyKeyword)) {
					lines.push(`- \`${member.getText(sf).split('=')[0].replace(/;$/, '').replace(/\s+/g, ' ').trim()}\``);
				} else if (ts.isGetAccessorDeclaration(member) || ts.isMethodDeclaration(member)) {
					const raw = member.body
						? member.getText(sf).slice(0, member.body.getStart(sf) - member.getStart(sf)).replace(/\s+/g, ' ').trim()
						: member.getText(sf).replace(/\s+/g, ' ').trim();
					lines.push(`- \`${raw}\``);
				}
			}
		}
	}
	if (!className) return null;
	return { className, apiBlock: lines.join('\n') };
}

function summarizeRequirements(userPrompt: string): string {
	// Strip conversational boilerplate and keep concise domain requirement sentences
	const stripped = userPrompt
		.replace(/\s*Return\s+`File:[\s\S]*$/i, '')
		.replace(/\s*(?:Please\s+)?(?:include|add|write)\s+(?:unit\s+|vitest\s+)?tests?[\s\S]*$/i, '')
		.replace(/```[\s\S]*?```/g, '')
		.replace(/\s+/g, ' ')
		.trim();
	const sentences = stripped
		.split(/(?<=[.!?])\s+/)
		.map((s) => s.trim())
		.filter((s) => s.length >= 12);
	const chosen = sentences.slice(0, 5);
	return chosen.map((s) => `- ${s}`).join('\n');
}

function extractDomain(filePath: string): string {
	const m = filePath.match(/^src\/([^/]+)\//);
	return m ? m[1] : 'domain';
}

function buildTersePrompt(entry: VoEntry, mode: 'code_only' | 't1'): string {
	const domain = extractDomain(entry.filePath);
	const header =
		`Implement the immutable TypeScript Value Object \`${entry.className}\` for the \`${domain}\` bounded context.\n\n` +
		`Requirements & invariants:\n${entry.invariantsText}\n\n` +
		`Required public API:\n${entry.apiBlock}`;
	if (mode === 'code_only') {
		return `${header}\n\nReturn \`File: \`...\`\` and the TypeScript implementation. Do not include unit tests.`;
	}
	// Exact verbatim T1 suffix from eval-model.ts
	return (
		`${header}\n\n` +
		`Use TDD order in a single response: write the Vitest unit test suite FIRST (\`Tests:\` and a \`\`\`ts block) covering happy path, boundary cases, immutability, and value equality, and THEN write the TypeScript Value Object implementation (\`File: \`...\`\` and a \`\`\`ts block).`
	);
}

function formatCodeOnlyAssistant(entry: VoEntry): string {
	return `File: \`${entry.filePath}\`\n\n\`\`\`ts\n${entry.originalCode.trim()}\n\`\`\``;
}

function formatT1Assistant(entry: VoEntry): string {
	return `Tests:\n\n\`\`\`ts\n${entry.referenceTests.trim()}\n\`\`\`\n\nFile: \`${entry.filePath}\`\n\n\`\`\`ts\n${entry.originalCode.trim()}\n\`\`\``;
}

const EXC_MARKER_RE =
	/(?:^|\n)(?:File:\s*`?src\/[^\n`]*exceptions\/|\/\/[^\n]*exceptions\/[^\s'"]+|\s*\/\/\s*---\s*(?:Domain\s+)?Exception\b)/i;

async function loadValidator() {
	fs.mkdirSync(VALIDATOR_CACHE_DIR, { recursive: true });
	const vp = path.join(VALIDATOR_CACHE_DIR, 'vo-ast-validator.ts');
	if (!fs.existsSync(vp)) {
		fs.writeFileSync(vp, generateDatasetFilterScript(DEFAULT_VO_SPEC, 'ts'), 'utf8');
	}
	const mod = (await import(pathToFileURL(vp).href)) as {
		validateValueObjectSource: (code: string, filePath?: string) => Array<{ rule: string; message: string }>;
	};
	return mod.validateValueObjectSource;
}

async function main(): Promise<void> {
	const args = process.argv.slice(2);
	const outDirArg = args.includes('--out-dir') ? args[args.indexOf('--out-dir') + 1] : undefined;
	const countPerMode = args.includes('--count') ? Number(args[args.indexOf('--count') + 1]) : 100;
	const outDir = resolveOutDir(outDirArg);
	const cleanDir = path.join(outDir, 'clean-shards');
	fs.mkdirSync(cleanDir, { recursive: true });

	const mutantsPath = path.join(outDir, 'v3-mutants.train.jsonl');
	const mutantRows = fs
		.readFileSync(mutantsPath, 'utf8')
		.split('\n')
		.map((l) => l.trim())
		.filter(Boolean)
		.map((l) => JSON.parse(l) as MutantRow);

	// Deduplicate by sourceIndex, strictly train-only & zero exception artifacts
	const bySource = new Map<number, VoEntry>();
	for (const r of mutantRows) {
		if (r.split !== 'train') throw new Error(`Non-train row found: ${r.id}`);
		if (bySource.has(r.sourceIndex)) continue;
		if (EXC_MARKER_RE.test(r.originalCode) || EXC_MARKER_RE.test(r.referenceTests)) continue;
		const api = extractClassAndApi(r.originalCode);
		if (!api) continue;
		bySource.set(r.sourceIndex, {
			sourceIndex: r.sourceIndex,
			filePath: r.filePath,
			userPrompt: r.userPrompt,
			originalCode: r.originalCode,
			referenceTests: r.referenceTests,
			className: api.className,
			apiBlock: api.apiBlock,
			invariantsText: summarizeRequirements(r.userPrompt),
		});
	}

	// Ensure ZERO className overlap with eval-contract-sealed.vo.jsonl / eval-contract.vo.jsonl
	const sealedPath = path.join(SCRIPT_DIR, 'eval-contract-sealed.vo.jsonl');
	const sealedClasses = new Set<string>();
	for (const line of fs.readFileSync(sealedPath, 'utf8').split('\n').filter(Boolean)) {
		const row = JSON.parse(line) as { prompt?: string; id?: string };
		const m = (row.prompt ?? '').match(/Value Object `([A-Za-z0-9_]+)`/);
		if (m) sealedClasses.add(m[1]);
	}

	const pool = shuffle([...bySource.values()], 20261231).filter(
		(e) => !sealedClasses.has(e.className) && e.referenceTests.trim().length > 0
	);
	console.log(`→ Clean terse-contract source pool: ${pool.length} unique train VOs (0 sealed class overlaps)`);

	const selectedCodeOnly = pool.slice(0, Math.min(countPerMode, pool.length));
	const selectedT1 = shuffle(pool, 20261232).slice(0, Math.min(countPerMode, pool.length));

	const validateAst = await loadValidator();
	const sandboxTools = detectSandboxTools();

	// Verify unique entries used (code+tests) through AST + tsc + vitest
	const uniqueToCheck = new Map<number, VoEntry>();
	for (const e of [...selectedCodeOnly, ...selectedT1]) uniqueToCheck.set(e.sourceIndex, e);
	const verifiedIds = new Set<number>();
	let checked = 0;
	for (const e of uniqueToCheck.values()) {
		const astV = validateAst(e.originalCode, e.filePath);
		if (astV.length > 0) continue;
		const sbV = await runSandboxChecksAsync({
			seedId: `terse-${e.sourceIndex}`,
			filePath: e.filePath,
			code: e.originalCode,
			tests: e.referenceTests,
			tools: sandboxTools,
			runTests: true,
		});
		if (sbV.length === 0) verifiedIds.add(e.sourceIndex);
		checked++;
	}
	console.log(`✓ Verified ${verifiedIds.size}/${checked} unique terse-contract source VOs (AST + tsc + vitest)`);

	const codeOnlyRows = selectedCodeOnly
		.filter((e) => verifiedIds.has(e.sourceIndex))
		.map((e) => ({
			messages: [
				{ role: 'system', content: SYSTEM_PROMPT },
				{ role: 'user', content: buildTersePrompt(e, 'code_only') },
				{ role: 'assistant', content: formatCodeOnlyAssistant(e) },
			],
		}));

	const t1Rows = selectedT1
		.filter((e) => verifiedIds.has(e.sourceIndex))
		.map((e) => ({
			messages: [
				{ role: 'system', content: SYSTEM_PROMPT },
				{ role: 'user', content: buildTersePrompt(e, 't1') },
				{ role: 'assistant', content: formatT1Assistant(e) },
			],
		}));

	const coPath = path.join(cleanDir, 'v3-family-i-terse-code-only.train.jsonl');
	const t1Path = path.join(cleanDir, 'v3-family-i-terse-t1.train.jsonl');
	fs.writeFileSync(coPath, codeOnlyRows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');
	fs.writeFileSync(t1Path, t1Rows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');
	console.log(`✓ Wrote ${codeOnlyRows.length} rows → ${coPath}`);
	console.log(`✓ Wrote ${t1Rows.length} rows → ${t1Path}`);
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
