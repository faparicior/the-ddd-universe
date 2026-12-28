import fs from 'node:fs';
import path from 'node:path';
import { resolveOutDir } from './run-vo-generation';

interface ChatMessage {
	role: 'system' | 'user' | 'assistant';
	content: string;
}

interface RawRow {
	messages: ChatMessage[];
}

interface ParsedAssistant {
	filePath: string;
	code: string;
	tests: string;
	isVo: boolean;
}

interface FamilyRow {
	messages: ChatMessage[];
	_meta: {
		family: string;
		variant: string;
		sourceIndex: number;
		split: 'train' | 'valid';
		estTokens: number;
	};
}

function parseArgs(): { outDir?: string; maxTokens: number } {
	const args = process.argv.slice(2);
	let outDir: string | undefined;
	let maxTokens = 8192;
	for (let i = 0; i < args.length; i++) {
		if (args[i] === '--out-dir' && args[i + 1]) {
			outDir = args[++i];
		} else if (args[i] === '--max-tokens' && args[i + 1]) {
			const parsed = Number(args[++i]);
			if (!Number.isInteger(parsed) || parsed < 1024) {
				throw new Error(`Invalid --max-tokens "${parsed}" (use an integer >= 1024)`);
			}
			maxTokens = parsed;
		}
	}
	return { outDir, maxTokens };
}

function estimateTokens(messages: ChatMessage[]): number {
	const totalChars = messages.reduce((sum, m) => sum + m.content.length, 0);
	return Math.ceil(totalChars / 3.5) + messages.length * 8;
}

function readJsonl<T>(filePath: string): T[] {
	if (!fs.existsSync(filePath)) {
		throw new Error(`Required input file not found: ${filePath}`);
	}
	return fs
		.readFileSync(filePath, 'utf8')
		.split('\n')
		.map((l) => l.trim())
		.filter(Boolean)
		.map((l) => JSON.parse(l) as T);
}

function writeJsonl(filePath: string, rows: unknown[]): void {
	fs.mkdirSync(path.dirname(filePath), { recursive: true });
	fs.writeFileSync(
		filePath,
		rows.map((r) => JSON.stringify(r)).join('\n') + (rows.length > 0 ? '\n' : ''),
		'utf8'
	);
}

function splitAssistantResponse(content: string): ParsedAssistant | null {
	const fileRe = /File:\s*`([^`]+\.ts)`/gi;
	const fileMatches: string[] = [];
	let fm: RegExpExecArray | null;
	while ((fm = fileRe.exec(content)) !== null) {
		fileMatches.push(fm[1]);
	}
	const implFile = fileMatches.find((f) => !/\.(?:test|spec)\.ts$/i.test(f));
	const filePath = implFile || fileMatches[0] || '';

	const blockRe = /```(?:ts|typescript|tsx)?\s*\n([\s\S]*?)```/gi;
	const blocks: string[] = [];
	let m: RegExpExecArray | null;
	while ((m = blockRe.exec(content)) !== null) {
		const body = m[1].trim();
		if (body) blocks.push(body);
	}
	if (blocks.length === 0) return null;

	const isTestBlock = (src: string) =>
		/\b(describe|it|test)\s*\(/.test(src) && /\bexpect\s*\(/.test(src);

	const testIdx = blocks.findIndex((b) => isTestBlock(b));
	const codeIdx = blocks.findIndex((b, idx) => idx !== testIdx && !isTestBlock(b));
	if (codeIdx === -1) return null;

	const code = blocks[codeIdx];
	const tests = testIdx !== -1 ? blocks[testIdx] : '';
	const isVo =
		/domain\/value-objects\//.test(filePath) ||
		(/private\s+constructor\s*\(/.test(code) && /static\s+(create|from|fromData|of)\s*\(/.test(code));

	return { filePath, code, tests, isVo };
}

function extractCorePrompt(userPrompt: string): string {
	return userPrompt.replace(/\s+/g, ' ').trim();
}

function percentile(values: number[], p: number): number {
	if (values.length === 0) return 0;
	const sorted = [...values].sort((a, b) => a - b);
	const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
	return sorted[idx];
}

function formatStats(rows: { messages: ChatMessage[] }[]): string {
	if (rows.length === 0) return 'rows=0';
	const toks = rows.map((r) => estimateTokens(r.messages));
	const avg = Math.round(toks.reduce((s, t) => s + t, 0) / toks.length);
	const p95 = percentile(toks, 95);
	return `rows=${rows.length}, avg=${avg}tok, p95=${p95}tok`;
}

function main(): void {
	const args = parseArgs();
	const outDir = resolveOutDir(args.outDir);

	const splitFiles: Record<'train' | 'valid', string> = {
		train: path.join(outDir, 'vo-train-final.jsonl'),
		valid: path.join(outDir, 'vo-valid-final.jsonl'),
	};

	const basePromptsBySplit: Record<'train' | 'valid', Set<string>> = {
		train: new Set(),
		valid: new Set(),
	};

	let totalDroppedOverMax = 0;

	for (const split of ['train', 'valid'] as const) {
		const rawRows = readJsonl<RawRow>(splitFiles[split]);

		const v3aRows: RawRow[] = [];
		const familyA: FamilyRow[] = [];
		const familyB: FamilyRow[] = [];
		const familyE: FamilyRow[] = [];
		const familyH: FamilyRow[] = [];

		let bCounter = 0;

		for (let i = 0; i < rawRows.length; i++) {
			const row = rawRows[i];
			const sys = row.messages.find((m) => m.role === 'system');
			const user = row.messages.find((m) => m.role === 'user');
			const asst = row.messages.find((m) => m.role === 'assistant');
			if (!sys || !user || !asst) continue;

			basePromptsBySplit[split].add(extractCorePrompt(user.content));

			const parsed = splitAssistantResponse(asst.content);

			// Non-VO replay rows go to Family H and stay untouched in v3-A
			if (!parsed || !parsed.isVo) {
				const est = estimateTokens(row.messages);
				if (est <= args.maxTokens) {
					v3aRows.push({ messages: row.messages });
					familyH.push({
						messages: row.messages,
						_meta: {
							family: 'H_replay',
							variant: 'replay',
							sourceIndex: i,
							split,
							estTokens: est,
						},
					});
				} else {
					totalDroppedOverMax++;
				}
				continue;
			}

			// Family A: original code-first VO row
			const estA = estimateTokens(row.messages);
			if (estA <= args.maxTokens) {
				familyA.push({
					messages: row.messages,
					_meta: {
						family: 'A_generation',
						variant: 'code_first',
						sourceIndex: i,
						split,
						estTokens: estA,
					},
				});
			} else {
				totalDroppedOverMax++;
			}

			// If tests or filePath missing, preserve original in v3-A and skip B/E
			if (!parsed.tests || !parsed.filePath) {
				if (estA <= args.maxTokens) {
					v3aRows.push({ messages: row.messages });
				}
				continue;
			}

			const tdd1Messages: ChatMessage[] = [
				{ role: 'system', content: sys.content },
				{
					role: 'user',
					content:
						`${user.content.trim()}\n\n` +
						'Use TDD order in a single response: write the Vitest unit test suite FIRST (`Tests:` and a ```ts block), and THEN write the TypeScript Value Object implementation (`File: `...`` and a ```ts block).',
				},
				{
					role: 'assistant',
					content:
						`Tests:\n\n\`\`\`ts\n${parsed.tests}\n\`\`\`\n\n` +
						`File: \`${parsed.filePath}\`\n\n\`\`\`ts\n${parsed.code}\n\`\`\``,
				},
			];

			const estTdd1 = estimateTokens(tdd1Messages);
			if (estTdd1 <= args.maxTokens) {
				v3aRows.push({ messages: tdd1Messages });
			} else {
				totalDroppedOverMax++;
			}

			// Family B: alternating 50% 1-turn tests-first / 50% 2-turn TDD
			const useTwoTurn = bCounter++ % 2 === 1;
			if (!useTwoTurn) {
				if (estTdd1 <= args.maxTokens) {
					familyB.push({
						messages: tdd1Messages,
						_meta: {
							family: 'B_tdd',
							variant: 'B_tdd_1turn',
							sourceIndex: i,
							split,
							estTokens: estTdd1,
						},
					});
				}
			} else {
				const tdd2Messages: ChatMessage[] = [
					{ role: 'system', content: sys.content },
					{
						role: 'user',
						content:
							`${user.content.trim()}\n\n` +
							'Step 1 (TDD): write ONLY the Vitest unit test suite (`Tests:` and a ```ts block) against the required contract above. Do not write the implementation yet.',
					},
					{
						role: 'assistant',
						content: `Tests:\n\n\`\`\`ts\n${parsed.tests}\n\`\`\``,
					},
					{
						role: 'user',
						content:
							'Step 2 (TDD): now write ONLY the TypeScript Value Object implementation (`File: `...`` and a ```ts block) that satisfies the contract and passes your tests.',
					},
					{
						role: 'assistant',
						content: `File: \`${parsed.filePath}\`\n\n\`\`\`ts\n${parsed.code}\n\`\`\``,
					},
				];
				const estTdd2 = estimateTokens(tdd2Messages);
				if (estTdd2 <= args.maxTokens) {
					familyB.push({
						messages: tdd2Messages,
						_meta: {
							family: 'B_tdd',
							variant: 'B_tdd_2turn',
							sourceIndex: i,
							split,
							estTokens: estTdd2,
						},
					});
				} else {
					totalDroppedOverMax++;
				}
			}

			// Family E: existing tests supplied in prompt, implement VO only
			const familyEMessages: ChatMessage[] = [
				{ role: 'system', content: sys.content },
				{
					role: 'user',
					content:
						`${user.content.trim()}\n\n` +
						`Existing Vitest suite (do not modify these tests):\n\`\`\`ts\n${parsed.tests}\n\`\`\`\n\n` +
						'Implement the TypeScript Value Object (`File: `...`` and a ```ts block) so all tests pass.',
				},
				{
					role: 'assistant',
					content: `File: \`${parsed.filePath}\`\n\n\`\`\`ts\n${parsed.code}\n\`\`\``,
				},
			];
			const estE = estimateTokens(familyEMessages);
			if (estE <= args.maxTokens) {
				familyE.push({
					messages: familyEMessages,
					_meta: {
						family: 'E_existing_tests',
						variant: 'tests_given',
						sourceIndex: i,
						split,
						estTokens: estE,
					},
				});
			} else {
				totalDroppedOverMax++;
			}
		}

		const outFiles = {
			[`v3-a-${split}.jsonl`]: v3aRows,
			[`v3-family-a-gen.${split}.jsonl`]: familyA,
			[`v3-family-b-tdd.${split}.jsonl`]: familyB,
			[`v3-family-e-existing-tests.${split}.jsonl`]: familyE,
			[`v3-family-h-replay.${split}.jsonl`]: familyH,
		};

		console.log(`\n=== Split: ${split} (input=${rawRows.length}) ===`);
		for (const [name, rows] of Object.entries(outFiles)) {
			const dest = path.join(outDir, name);
			writeJsonl(dest, rows);
			console.log(`  ${name.padEnd(42)} ${formatStats(rows as { messages: ChatMessage[] }[])}`);
		}
	}

	let overlap = 0;
	for (const p of basePromptsBySplit.valid) {
		if (basePromptsBySplit.train.has(p)) overlap++;
	}
	console.log(`\nTrain/Valid exact base-prompt overlap: ${overlap}`);
	console.log(`Rows dropped (> ${args.maxTokens} est. tokens): ${totalDroppedOverMax}`);
	if (overlap > 0) {
		throw new Error(`Found ${overlap} overlapping prompts between train and valid!`);
	}
}

main();
