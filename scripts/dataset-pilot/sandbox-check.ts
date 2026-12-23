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
	const importRe = /import\s+\{\s*([^}]+)\s*\}\s+from\s+['"](\.\.\/exceptions\/[^'"]+)['"]/g;
	let match: RegExpExecArray | null;
	while ((match = importRe.exec(code)) !== null) {
		const importedNames = match[1]
			.split(',')
			.map((s) => s.trim().split(/\s+as\s+/)[0].trim())
			.filter(Boolean);
		const relImport = match[2].endsWith('.ts')
			? match[2]
			: match[2].endsWith('.js')
				? match[2].replace(/\.js$/, '.ts')
				: `${match[2]}.ts`;
		const targetPath = path.resolve(path.dirname(voFullPath), relImport);
		if (fs.existsSync(targetPath)) continue;

		fs.mkdirSync(path.dirname(targetPath), { recursive: true });
		const stubBody = importedNames
			.map(
				(name) =>
					`export class ${name} extends Error {\n  constructor(message?: string) {\n    super(message);\n    this.name = '${name}';\n  }\n}`
			)
			.join('\n\n');
		fs.writeFileSync(targetPath, stubBody + '\n', 'utf8');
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
				execFileSync(tools.vitestPath, ['run', testFullPath, '--no-color'], {
					cwd: SANDBOX_DIR,
					stdio: 'pipe',
					timeout: timeoutMs,
				});
			} catch (err: unknown) {
				const execErr = err as { stdout?: Buffer; stderr?: Buffer; message?: string };
				const output = `${execErr.stdout?.toString() ?? ''}\n${execErr.stderr?.toString() ?? ''}`.trim();
				const failedSummary = output
					.split('\n')
					.map((l) => l.trim())
					.filter((l) => /(FAIL|AssertionError|Expected|Received|Error:)/i.test(l))
					.slice(0, 6)
					.join(' | ');
				violations.push({
					rule: 'UNIT-TEST',
					message: failedSummary || output.slice(-300) || execErr.message || 'Vitest unit tests failed',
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
				await execFileAsync(tools.vitestPath, ['run', testFullPath, '--no-color'], {
					cwd: SANDBOX_DIR,
					timeout: timeoutMs,
					maxBuffer: 4 * 1024 * 1024,
				});
			} catch (err: unknown) {
				const execErr = err as { stdout?: string | Buffer; stderr?: string | Buffer; message?: string };
				const output = `${execErr.stdout?.toString() ?? ''}\n${execErr.stderr?.toString() ?? ''}`.trim();
				const failedSummary = output
					.split('\n')
					.map((l) => l.trim())
					.filter((l) => /(FAIL|AssertionError|Expected|Received|Error:)/i.test(l))
					.slice(0, 6)
					.join(' | ');
				violations.push({
					rule: 'UNIT-TEST',
					message: failedSummary || output.slice(-300) || execErr.message || 'Vitest unit tests failed',
				});
			}
		}
	} finally {
		fs.rmSync(workDir, { recursive: true, force: true });
	}

	return violations;
}
