/**
 * Cleans secondary/commented-out `src/.../exceptions/...` blocks (and companion
 * `// --- Refactored ... ---` / `// --- Updated ... ---` reference trailers)
 * from 02-value-objects SFT shards WITHOUT touching the original historical files.
 *
 * Writes clean shards into `<out-dir>/clean-shards/<filename>` and re-verifies
 * every modified row against AST (`VO-000..008`) + `tsc --noEmit` + `vitest`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
	DEFAULT_VO_SPEC,
	generateDatasetFilterScript,
} from '../../src/utils/valueObjectSpecGenerator';
import { resolveOutDir } from './run-vo-generation';
import { detectSandboxTools, runSandboxChecksAsync } from './sandbox-check';

interface ChatMessage {
	role: 'system' | 'user' | 'assistant';
	content: string;
}

interface AnyRow {
	messages: ChatMessage[];
	[k: string]: unknown;
}

const SCRIPT_DIR = path.dirname(new URL(import.meta.url).pathname);
const VALIDATOR_CACHE_DIR = path.join(SCRIPT_DIR, 'sandbox', '.tmp');

const SHARDS = [
	'vo-train-final.jsonl',
	'v3-family-a-gen.train.jsonl',
	'v3-family-b-tdd.train.jsonl',
	'v3-family-c-predict.train.jsonl',
	'v3-family-d-counterexample.train.jsonl',
	'v3-family-e-existing-tests.train.jsonl',
	'v3-family-f-repair.train.jsonl',
	'v3-family-g-evolution.train.jsonl',
	'v3-family-h-replay.train.jsonl',
	'v3-family-a-gen.valid.jsonl',
	'v3-family-b-tdd.valid.jsonl',
	'v3-family-c-predict.valid.jsonl',
	'v3-family-d-counterexample.valid.jsonl',
	'v3-family-e-existing-tests.valid.jsonl',
	'v3-family-f-repair.valid.jsonl',
	'v3-family-g-evolution.valid.jsonl',
	'v3-family-h-replay.valid.jsonl',
];

const EXC_MARKER_RE =
	/(?:^|\n)(?:File:\s*`?src\/[^\n`]*exceptions\/|\/\/[^\n]*exceptions\/[^\s'"]+|\s*\/\/\s*---\s*(?:Domain\s+)?Exception\b)/i;

function isCommentSectionStart(line: string): boolean {
	return (
		/^\s*\/\/\s*---\s*(?:Domain\s+)?Exceptions?\b/i.test(line) ||
		/^\s*\/\/\s*---\s*Exception\s+file\b/i.test(line) ||
		/^\s*\/\/\s*(?:---\s*)?(?:Companion|Supporting)\s+(?:domain\s+)?exception\s+file\b/i.test(line) ||
		/^\s*\/\/\s*File:\s*src\/[^\n]*exceptions\//i.test(line) ||
		/^\s*\/\/\s*src\/[^\n]*exceptions\/[^\s'"]+\.ts\b/i.test(line) ||
		/^\s*\/\/\s*(?:In a real project these would live in|The actual class lives in)\s+\.\.\/exceptions\//i.test(line)
	);
}

function isContinuationComment(line: string): boolean {
	return /^\s*\/\//.test(line) || line.trim() === '';
}

function isCompanionSectionStart(line: string): boolean {
	return /^\s*\/\/\s*---\s*(?:Refactored|Updated|Example|Usage|Collaborator|Note)\b/i.test(line);
}

/**
 * Removes any standalone `File: src/.../exceptions/...` markdown block AND any
 * commented-out exception/reference file blocks inside ```ts code fences.
 */
function stripExceptionArtifacts(content: string): { cleaned: string; modified: boolean } {
	let modified = false;

	// 1. Remove any separate markdown File: `src/.../exceptions/...` + following fenced block
	let text = content.replace(
		/\n*File:\s*`?src\/[^\n`]*exceptions\/[^\n`]*`?\s*\n```(?:ts|typescript|tsx)?\s*\n[\s\S]*?```\s*/gi,
		() => {
			modified = true;
			return '\n';
		}
	);

	// 2. Clean inside ```ts fenced code blocks line-by-line
	text = text.replace(/(```(?:ts|typescript|tsx)?\s*\n)([\s\S]*?)(\n?```)/gi, (full, open, body, close) => {
		if (!EXC_MARKER_RE.test(body)) return full;
		const lines = String(body).split('\n');
		const kept: string[] = [];
		let i = 0;
		while (i < lines.length) {
			if (isCommentSectionStart(lines[i])) {
				modified = true;
				i++;
				// Skip contiguous comment lines + blank lines belonging to that commented exception block
				while (i < lines.length && isContinuationComment(lines[i])) {
					i++;
				}
				// Trim redundant blank lines left right before the removed block
				while (kept.length > 0 && kept[kept.length - 1].trim() === '') {
					kept.pop();
				}
				continue;
			}
			if (isCompanionSectionStart(lines[i])) {
				modified = true;
				i++;
				while (i < lines.length && isContinuationComment(lines[i])) {
					i++;
				}
				while (kept.length > 0 && kept[kept.length - 1].trim() === '') {
					kept.pop();
				}
				continue;
			}
			kept.push(lines[i]);
			i++;
		}
		const newBody = kept.join('\n').replace(/^\n+/, '').replace(/\n+$/, '');
		return `${open}${newBody}${close}`;
	});

	return { cleaned: text, modified };
}

function extractVoFileAndBlocks(content: string): { filePath: string; code: string; tests: string } {
	const fileMatches = [...content.matchAll(/File:\s*`([^`]+\.ts)`/gi)].map((m) => m[1]);
	const implFile =
		fileMatches.find((f) => !/\.(?:test|spec)\.ts$/i.test(f) && !/exceptions\//i.test(f)) ||
		'src/domain/value-objects/value-object.ts';
	const blocks = [...content.matchAll(/```(?:ts|typescript|tsx)?\s*\n([\s\S]*?)```/gi)].map((m) =>
		m[1].trim()
	);
	const isTest = (s: string) => /\b(describe|it|test)\s*\(/.test(s) && /\bexpect\s*\(/.test(s);
	const testIdx = blocks.findIndex(isTest);
	const codeIdx = blocks.findIndex((b, idx) => idx !== testIdx && !isTest(b));
	return {
		filePath: implFile,
		code: codeIdx !== -1 ? blocks[codeIdx] : blocks[0] ?? '',
		tests: testIdx !== -1 ? blocks[testIdx] : '',
	};
}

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
	const outDir = resolveOutDir(outDirArg);
	const cleanDir = path.join(outDir, 'clean-shards');
	fs.mkdirSync(cleanDir, { recursive: true });

	const validateAst = await loadValidator();
	const sandboxTools = detectSandboxTools();

	const summary: Array<{ shard: string; total: number; modified: number; residual: number }> = [];
	const modifiedToVerify: Array<{ id: string; filePath: string; code: string; tests: string }> = [];
	const seenVerify = new Set<string>();

	for (const shard of SHARDS) {
		const srcPath = path.join(outDir, shard);
		if (!fs.existsSync(srcPath)) continue;
		const rows = fs
			.readFileSync(srcPath, 'utf8')
			.split('\n')
			.map((l) => l.trim())
			.filter(Boolean)
			.map((l) => JSON.parse(l) as AnyRow);

		let modCount = 0;
		let residualCount = 0;
		const outRows: AnyRow[] = [];

		for (let i = 0; i < rows.length; i++) {
			const row = rows[i];
			let rowModified = false;
			const newMessages = row.messages.map((m) => {
				if (m.role !== 'assistant') return m;
				const { cleaned, modified } = stripExceptionArtifacts(m.content);
				if (modified) rowModified = true;
				return modified ? { ...m, content: cleaned } : m;
			});
			if (rowModified) modCount++;

			// Check for any residual exception-file artifact in assistant messages
			const hasResidual = newMessages.some(
				(m) => m.role === 'assistant' && EXC_MARKER_RE.test(m.content)
			);
			if (hasResidual) {
				residualCount++;
				console.warn(`  ! Residual marker in ${shard}[${i}]`);
			}

			outRows.push({ ...row, messages: newMessages });

			if (rowModified && shard === 'vo-train-final.jsonl') {
				const lastAsst = [...newMessages].reverse().find((m) => m.role === 'assistant')?.content ?? '';
				const ex = extractVoFileAndBlocks(lastAsst);
				if (!seenVerify.has(ex.filePath)) {
					seenVerify.add(ex.filePath);
					modifiedToVerify.push({ id: `clean-${i}`, ...ex });
				}
			}
		}

		fs.writeFileSync(
			path.join(cleanDir, shard),
			outRows.map((r) => JSON.stringify(r)).join('\n') + (outRows.length ? '\n' : ''),
			'utf8'
		);
		summary.push({ shard, total: rows.length, modified: modCount, residual: residualCount });
		console.log(`  ${shard.padEnd(40)} total=${rows.length} modified=${modCount} residual=${residualCount}`);
	}

	// Re-verify every cleaned row from vo-train-final.jsonl through AST + tsc + vitest
	console.log(`\n→ Re-verifying ${modifiedToVerify.length} cleaned unique VOs (AST + tsc + vitest)...`);
	let passed = 0;
	let failed = 0;
	for (const rec of modifiedToVerify) {
		const astV = validateAst(rec.code, rec.filePath);
		const sbV = await runSandboxChecksAsync({
			seedId: rec.id,
			filePath: rec.filePath,
			code: rec.code,
			tests: rec.tests,
			tools: sandboxTools,
			runTests: Boolean(rec.tests.trim()),
		});
		const allV = [...astV, ...sbV];
		if (allV.length === 0) {
			passed++;
		} else {
			failed++;
			console.error(`  ✗ ${rec.id} (${rec.filePath}): ${allV.map((v) => `${v.rule}: ${v.message}`).join(' | ').slice(0, 200)}`);
		}
	}
	console.log(`✓ Cleaned VO verification: ${passed}/${modifiedToVerify.length} passed (${failed} failed)`);

	const manifestPath = path.join(cleanDir, 'clean-manifest.json');
	fs.writeFileSync(
		manifestPath,
		JSON.stringify({ summary, verifiedCleaned: { total: modifiedToVerify.length, passed, failed } }, null, 2) + '\n',
		'utf8'
	);

	const totalResidual = summary.reduce((s, r) => s + r.residual, 0);
	if (totalResidual > 0 || failed > 0) {
		throw new Error(`Clean verification incomplete: residual=${totalResidual}, failed=${failed}`);
	}
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
