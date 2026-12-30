import { execFile, execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface SandboxViolation {
	rule: string;
	message: string;
	line?: number;
}

export interface SandboxAvailability {
	tscPath: string | null;
	vitestPath: string | null;
}

const SCRIPT_DIR = path.dirname(new URL(import.meta.url).pathname);
const SANDBOX_DIR = path.join(SCRIPT_DIR, 'sandbox');
const TMP_ROOT = path.join(SANDBOX_DIR, '.tmp');
const BASE_TSCONFIG = path.join(SANDBOX_DIR, 'tsconfig.json');
const SANDBOX_ENV = { ...process.env, TZ: 'UTC' };

function stripAnsi(s: string): string {
	return s.replace(/\x1b\[[0-9;]*m/g, '');
}

function formatVitestFailure(stdout: string, stderr: string, fallbackMsg?: string): string {
	const rawStdout = stripAnsi(stdout || '').trim();
	const rawStderr = stripAnsi(stderr || '').trim();
	const firstBrace = rawStdout.indexOf('{');
	const lastBrace = rawStdout.lastIndexOf('}');
	if (firstBrace !== -1 && lastBrace > firstBrace) {
		try {
			const report = JSON.parse(rawStdout.slice(firstBrace, lastBrace + 1)) as {
				testResults?: {
					message?: string;
					assertionResults?: {
						status?: string;
						fullName?: string;
						title?: string;
						failureMessages?: string[];
					}[];
				}[];
			};
			const lines: string[] = [];
			for (const suite of report.testResults ?? []) {
				const failedAssertions = (suite.assertionResults ?? []).filter((a) => a.status === 'failed');
				for (const a of failedAssertions) {
					const name = a.fullName || a.title || 'unnamed test';
					const msg = (a.failureMessages ?? [])
						.map((m) => stripAnsi(m).replace(/\s+/g, ' ').trim())
						.filter(Boolean)
						.join(' / ')
						.slice(0, 280);
					lines.push(msg ? `${name}: ${msg}` : name);
					if (lines.length >= 5) break;
				}
				if (lines.length >= 5) break;
				if (failedAssertions.length === 0 && suite.message) {
					const suiteMsg = stripAnsi(suite.message).replace(/\s+/g, ' ').trim().slice(0, 280);
					if (suiteMsg) lines.push(suiteMsg);
				}
			}
			if (lines.length > 0) {
				return lines.join(' | ');
			}
		} catch {
			// Fall back to plain-text log extraction below
		}
	}

	const output = `${rawStdout}\n${rawStderr}`.trim();
	const failedSummary = output
		.split('\n')
		.map((l) => l.trim())
		.filter((l) => /(FAIL|AssertionError|Expected|Received|Error:)/i.test(l))
		.slice(0, 6)
		.join(' | ');
	return failedSummary || output.slice(-300) || fallbackMsg || 'Vitest unit tests failed';
}

function validateVitestJsonReport(stdout: string, testsSource: string): string | null {
	if (!/\bexpect\s*\(/.test(testsSource)) {
		return 'Test suite contains no expect() assertions';
	}
	const rawStdout = stripAnsi(stdout || '').trim();
	const firstBrace = rawStdout.indexOf('{');
	const lastBrace = rawStdout.lastIndexOf('}');
	if (firstBrace === -1 || lastBrace <= firstBrace) {
		return null;
	}
	try {
		const report = JSON.parse(rawStdout.slice(firstBrace, lastBrace + 1)) as {
			numTotalTests?: number;
			numPassedTests?: number;
			numFailedTests?: number;
			numPendingTests?: number;
			numTodoTests?: number;
			testResults?: {
				assertionResults?: { status?: string }[];
			}[];
		};
		let total = report.numTotalTests;
		let passed = report.numPassedTests;
		let pending = report.numPendingTests ?? 0;
		let todo = report.numTodoTests ?? 0;
		if (typeof total !== 'number' || typeof passed !== 'number') {
			total = 0;
			passed = 0;
			pending = 0;
			todo = 0;
			for (const suite of report.testResults ?? []) {
				for (const a of suite.assertionResults ?? []) {
					total++;
					if (a.status === 'passed') passed++;
					else if (a.status === 'pending' || a.status === 'skipped') pending++;
					else if (a.status === 'todo') todo++;
				}
			}
		}
		if (total === 0 || passed === 0) {
			return 'Vitest ran 0 passing tests';
		}
		if (pending > 0 || todo > 0) {
			return 'Test suite contains skipped/pending/todo tests';
		}
		return null;
	} catch {
		return null;
	}
}

export function detectSandboxTools(): SandboxAvailability {
	const binDir = path.join(SANDBOX_DIR, 'node_modules', '.bin');
	const tscCandidate = path.join(binDir, process.platform === 'win32' ? 'tsc.cmd' : 'tsc');
	const vitestCandidate = path.join(binDir, process.platform === 'win32' ? 'vitest.cmd' : 'vitest');
	return {
		tscPath: fs.existsSync(tscCandidate) ? tscCandidate : null,
		vitestPath: fs.existsSync(vitestCandidate) ? vitestCandidate : null,
	};
}

/**
 * If a generated single-file Value Object imports a sibling Domain Error from `../exceptions/...`
 * that is not included as a separate file in the JSONL record, synthesize a minimal Error stub
 * so `tsc --noEmit` and `vitest` can validate the VO + tests cleanly.
 */
function materializeCollaboratorErrorStubs(voFullPath: string, code: string): void {
	const importRe = /import\s+(?:type\s+)?\{\s*([^}]+)\s*\}\s+from\s+['"](\.\.\/exceptions(?:\/[^'"]*)?)['"]/g;
	let match: RegExpExecArray | null;
	while ((match = importRe.exec(code)) !== null) {
		const importedNames = match[1]
			.split(',')
			.map((s) => s.trim().split(/\s+as\s+/)[0].trim())
			.filter(Boolean);
		const rawImport = match[2];
		const relImport =
			rawImport === '../exceptions' || rawImport === '../exceptions/'
				? '../exceptions/index.ts'
				: rawImport.endsWith('.ts')
					? rawImport
					: rawImport.endsWith('.js')
						? rawImport.replace(/\.js$/, '.ts')
						: `${rawImport}.ts`;
		const targetPath = path.resolve(path.dirname(voFullPath), relImport);
		const existing = fs.existsSync(targetPath) ? fs.readFileSync(targetPath, 'utf8') : '';
		const missingNames = importedNames.filter(
			(name) => !new RegExp(`export\\s+class\\s+${name}\\b`).test(existing)
		);
		if (missingNames.length === 0) continue;

		fs.mkdirSync(path.dirname(targetPath), { recursive: true });
		const stubBody = missingNames
			.map(
				(name) =>
					`export class ${name} extends Error {\n  constructor(...args: unknown[]) {\n    super(args.length > 0 ? String(args[0]) : undefined);\n    this.name = '${name}';\n  }\n}`
			)
			.join('\n\n');
		const nextContent = existing.trim() ? `${existing.trimEnd()}\n\n${stubBody}\n` : `${stubBody}\n`;
		fs.writeFileSync(targetPath, nextContent, 'utf8');
	}
}

function sanitizeRelativePath(filePath: string): string {
	const normalized = filePath.replace(/^\/+/, '').replace(/\.\.\//g, '');
	return normalized.endsWith('.ts') ? normalized : `${normalized || 'value-object'}.ts`;
}

function deriveTestPath(voRelPath: string): string {
	return voRelPath.replace(/\.ts$/, '.test.ts');
}

export function runSandboxChecks(params: {
	seedId: string;
	filePath: string;
	code: string;
	tests: string;
	tools: SandboxAvailability;
	runTests: boolean;
	timeoutMs?: number;
}): SandboxViolation[] {
	const { seedId, filePath, code, tests, tools, runTests, timeoutMs = 15000 } = params;
	const violations: SandboxViolation[] = [];

	if (!tools.tscPath && (!runTests || !tools.vitestPath)) {
		return violations;
	}

	const safeId = seedId.replace(/[^a-z0-9_-]/gi, '_');
	const workDir = path.join(TMP_ROOT, `${safeId}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`);
	const voRelPath = sanitizeRelativePath(filePath);
	const voFullPath = path.join(workDir, voRelPath);
	const hasTests = tests.trim().length > 0;
	const testFullPath = path.join(workDir, deriveTestPath(voRelPath));

	try {
		fs.mkdirSync(path.dirname(voFullPath), { recursive: true });
		fs.writeFileSync(voFullPath, code, 'utf8');
		materializeCollaboratorErrorStubs(voFullPath, code);

		if (hasTests) {
			fs.writeFileSync(testFullPath, tests, 'utf8');
			materializeCollaboratorErrorStubs(testFullPath, tests);
		}

		// Local tsconfig extending sandbox strict config
		const localTsconfig = path.join(workDir, 'tsconfig.json');
		const baseCfg = JSON.parse(fs.readFileSync(BASE_TSCONFIG, 'utf8')) as {
			compilerOptions: Record<string, unknown>;
		};
		fs.writeFileSync(
			localTsconfig,
			JSON.stringify(
				{
					compilerOptions: {
						...baseCfg.compilerOptions,
						types: hasTests ? ['vitest/globals'] : [],
					},
					include: ['**/*.ts'],
				},
				null,
				2
			),
			'utf8'
		);

		// 1) Real TypeScript strict compilation check
		if (tools.tscPath) {
			try {
				execFileSync(tools.tscPath, ['-p', localTsconfig, '--noEmit'], {
					cwd: SANDBOX_DIR,
					env: SANDBOX_ENV,
					stdio: 'pipe',
					timeout: timeoutMs,
				});
			} catch (err: unknown) {
				const execErr = err as { stdout?: Buffer; stderr?: Buffer; message?: string };
				const output = `${execErr.stdout?.toString() ?? ''}\n${execErr.stderr?.toString() ?? ''}`.trim();
				const errorLines = output
					.split('\n')
					.map((l) => l.trim())
					.filter((l) => /error TS\d+:/i.test(l))
					.slice(0, 6);
				if (errorLines.length > 0) {
					for (const line of errorLines) {
						violations.push({ rule: 'TS-COMPILE', message: line });
					}
				} else {
					violations.push({
						rule: 'TS-COMPILE',
						message: output.slice(0, 300) || execErr.message || 'TypeScript compilation failed',
					});
				}
				// Do not run unit tests if code does not even compile
				return violations;
			}
		}

		// 2) Real Vitest execution (only when tests exist and compilation succeeded)
		if (runTests && hasTests && tools.vitestPath) {
			try {
				const vitestStdout = execFileSync(tools.vitestPath, ['run', testFullPath, '--reporter=json', '--no-color'], {
					cwd: SANDBOX_DIR,
					env: SANDBOX_ENV,
					stdio: 'pipe',
					timeout: timeoutMs,
				}).toString();
				const jsonIssue = validateVitestJsonReport(vitestStdout, tests);
				if (jsonIssue) {
					violations.push({ rule: 'UNIT-TEST', message: jsonIssue });
				}
			} catch (err: unknown) {
				const execErr = err as { stdout?: Buffer; stderr?: Buffer; message?: string };
				violations.push({
					rule: 'UNIT-TEST',
					message: formatVitestFailure(
						execErr.stdout?.toString() ?? '',
						execErr.stderr?.toString() ?? '',
						execErr.message
					),
				});
			}
		}
	} finally {
		fs.rmSync(workDir, { recursive: true, force: true });
	}

	return violations;
}

/**
 * Non-blocking async version of `runSandboxChecks` for parallel verification workers.
 */
export async function runSandboxChecksAsync(params: {
	seedId: string;
	filePath: string;
	code: string;
	tests: string;
	tools: SandboxAvailability;
	runTests: boolean;
	timeoutMs?: number;
}): Promise<SandboxViolation[]> {
	const { seedId, filePath, code, tests, tools, runTests, timeoutMs = 15000 } = params;
	const violations: SandboxViolation[] = [];

	if (!tools.tscPath && (!runTests || !tools.vitestPath)) {
		return violations;
	}

	const safeId = seedId.replace(/[^a-z0-9_-]/gi, '_');
	const workDir = path.join(TMP_ROOT, `${safeId}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`);
	const voRelPath = sanitizeRelativePath(filePath);
	const voFullPath = path.join(workDir, voRelPath);
	const hasTests = tests.trim().length > 0;
	const testFullPath = path.join(workDir, deriveTestPath(voRelPath));

	try {
		fs.mkdirSync(path.dirname(voFullPath), { recursive: true });
		fs.writeFileSync(voFullPath, code, 'utf8');
		materializeCollaboratorErrorStubs(voFullPath, code);

		if (hasTests) {
			fs.writeFileSync(testFullPath, tests, 'utf8');
			materializeCollaboratorErrorStubs(testFullPath, tests);
		}

		const localTsconfig = path.join(workDir, 'tsconfig.json');
		const baseCfg = JSON.parse(fs.readFileSync(BASE_TSCONFIG, 'utf8')) as {
			compilerOptions: Record<string, unknown>;
		};
		fs.writeFileSync(
			localTsconfig,
			JSON.stringify(
				{
					compilerOptions: {
						...baseCfg.compilerOptions,
						types: hasTests ? ['vitest/globals'] : [],
					},
					include: ['**/*.ts'],
				},
				null,
				2
			),
			'utf8'
		);

		if (tools.tscPath) {
			try {
				await execFileAsync(tools.tscPath, ['-p', localTsconfig, '--noEmit'], {
					cwd: SANDBOX_DIR,
					env: SANDBOX_ENV,
					timeout: timeoutMs,
					maxBuffer: 4 * 1024 * 1024,
				});
			} catch (err: unknown) {
				const execErr = err as { stdout?: string | Buffer; stderr?: string | Buffer; message?: string };
				const output = `${execErr.stdout?.toString() ?? ''}\n${execErr.stderr?.toString() ?? ''}`.trim();
				const errorLines = output
					.split('\n')
					.map((l) => l.trim())
					.filter((l) => /error TS\d+:/i.test(l))
					.slice(0, 6);
				if (errorLines.length > 0) {
					for (const line of errorLines) {
						violations.push({ rule: 'TS-COMPILE', message: line });
					}
				} else {
					violations.push({
						rule: 'TS-COMPILE',
						message: output.slice(0, 300) || execErr.message || 'TypeScript compilation failed',
					});
				}
				return violations;
			}
		}

		if (runTests && hasTests && tools.vitestPath) {
			try {
				const { stdout: vitestStdout } = await execFileAsync(tools.vitestPath, ['run', testFullPath, '--reporter=json', '--no-color'], {
					cwd: SANDBOX_DIR,
					env: SANDBOX_ENV,
					timeout: timeoutMs,
					maxBuffer: 4 * 1024 * 1024,
				});
				const jsonIssue = validateVitestJsonReport(vitestStdout?.toString() ?? '', tests);
				if (jsonIssue) {
					violations.push({ rule: 'UNIT-TEST', message: jsonIssue });
				}
			} catch (err: unknown) {
				const execErr = err as { stdout?: string | Buffer; stderr?: string | Buffer; message?: string };
				violations.push({
					rule: 'UNIT-TEST',
					message: formatVitestFailure(
						execErr.stdout?.toString() ?? '',
						execErr.stderr?.toString() ?? '',
						execErr.message
					),
				});
			}
		}
	} finally {
		fs.rmSync(workDir, { recursive: true, force: true });
	}

	return violations;
}
