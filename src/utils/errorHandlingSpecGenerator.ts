import {
	formatFolderName,
	type BlueprintLanguage,
	type ErrorHandlingBlueprint,
} from './architectureBlueprint';
import { getLanguageProfile } from './blueprintLanguages';

export type ErrorHandlingSpecConfig = Omit<ErrorHandlingBlueprint, 'updatedAt'>;

export const DEFAULT_ERROR_HANDLING_SPEC: ErrorHandlingSpecConfig = {
	folderGlob: 'src/**/domain/exceptions/**',
	folderCustom: false,
	domainErrorStyle: 'domain-error',
	infraTranslation: 'adapter-translates',
	transportMapping: 'central-error-mapper',
	forbidHttpStatusInDomain: true,
	requireErrorCode: true,
	fileNaming: 'kebab',
	includeUnitTests: true,
	datasetSize: '300',
	testMode: 'ts-archunit',
};

const FORBIDDEN_HTTP_OR_DRIVER_IMPORTS: Record<BlueprintLanguage, string[]> = {
	ts: ['@nestjs/common', 'http-errors', 'fastify', 'express', 'pg', 'mysql2', '@prisma/client', 'typeorm'],
	php: [
		'Symfony\\Component\\HttpKernel\\Exception',
		'Doctrine\\DBAL\\Exception',
		'PDOException',
		'GuzzleHttp\\Exception',
	],
	kotlin: [
		'org.springframework.web.server.ResponseStatusException',
		'org.springframework.http.HttpStatus',
		'java.sql.SQLException',
		'jakarta.persistence',
	],
};

export function sampleErrorFilePath(
	cfg: ErrorHandlingSpecConfig,
	codeLang: BlueprintLanguage = 'ts'
): string {
	const clean = cfg.folderGlob
		.replace(/^\*\*\//, 'src/')
		.replace(/\/\*\*$/, '')
		.replace(/\/\*$/, '')
		.replace(/\/\*\*\//g, '/ordering/');
	const baseDir = clean || `src/ordering/${formatFolderName('domain', codeLang)}/${formatFolderName('exceptions', codeLang)}`;

	if (codeLang === 'php') return `${baseDir}/OrderAlreadyConfirmedException.php`;
	if (codeLang === 'kotlin') return `${baseDir}/OrderAlreadyConfirmedException.kt`;
	return cfg.fileNaming === 'pascal'
		? `${baseDir}/OrderAlreadyConfirmedError.ts`
		: `${baseDir}/order-already-confirmed-error.ts`;
}

export function errorHandlingArchFilename(
	cfg: ErrorHandlingSpecConfig,
	codeLang: BlueprintLanguage = 'ts'
): string {
	if (cfg.testMode === 'dataset-filter') {
		return codeLang === 'php'
			? 'filter-errors-dataset.php'
			: codeLang === 'kotlin'
				? 'ErrorsDatasetFilter.kt'
				: 'filter-errors-dataset.mjs';
	}
	if (codeLang === 'php') return 'ErrorHandlingArchTest.php';
	if (codeLang === 'kotlin') return 'ErrorHandlingArchTest.kt';
	return 'error-handling.arch.spec.ts';
}

export function generateErrorHandlingPreview(
	cfg: ErrorHandlingSpecConfig,
	uiLang: 'en' | 'es',
	codeLang: BlueprintLanguage = 'ts'
): string {
	const isEs = uiLang === 'es';
	const cDomain = isEs
		? '// Error de dominio puro: expresa una regla de negocio, NUNCA códigos HTTP ni errores SQL'
		: '// Pure domain error: expresses a business invariant, NEVER HTTP status codes or SQL errors';
	const cInfra =
		cfg.infraTranslation === 'adapter-translates'
			? isEs
				? '// Secondary adapter traduce fallos del driver a InfrastructureException tipada'
				: '// Secondary adapter translates driver failures into a typed InfrastructureException'
			: isEs
				? '// Secondary adapter solo traduce conflictos recuperables; fallos técnicos críticos escalan al handler global'
				: '// Secondary adapter translates recoverable conflicts; unrecoverable technical failures bubble to global handler';
	const cTransport =
		cfg.transportMapping === 'central-error-mapper'
			? isEs
				? '// Primary adapter: un ExceptionMapper central traduce DomainError -> HTTP 409 ProblemDetails'
				: '// Primary adapter: a central ExceptionMapper translates DomainError -> HTTP 409 ProblemDetails'
			: isEs
				? '// Primary adapter: el controller captura DomainError y devuelve HTTP 409 explícitamente'
				: '// Primary adapter: controller catches DomainError and returns HTTP 409 explicitly';

	if (codeLang === 'php') {
		const domainBlock =
			cfg.domainErrorStyle === 'result'
				? `${cDomain}
final readonly class OrderAlreadyConfirmedError
{
${cfg.requireErrorCode ? `    public const string CODE = 'ORDER_ALREADY_CONFIRMED';\n\n` : ''}    public function __construct(public string $orderId) {}
}`
				: `${cDomain}
final class OrderAlreadyConfirmedException extends \\DomainException
{
${cfg.requireErrorCode ? `    public const string CODE = 'ORDER_ALREADY_CONFIRMED';\n\n` : ''}    public static function forOrder(string $orderId): self
    {
        return new self(sprintf('Order %s is already confirmed.', $orderId));
    }
}`;

		return `<?php

declare(strict_types=1);

namespace Ordering\\Domain\\Exceptions;

${domainBlock}

${cInfra}
// secondary-adapters/persistence/PersistenceUnavailableException.php

${cTransport}
`;
	}

	if (codeLang === 'kotlin') {
		const domainBlock =
			cfg.domainErrorStyle === 'result'
				? `${cDomain}
sealed interface OrderDomainError {
${cfg.requireErrorCode ? `    val code: String\n` : ''}    data class AlreadyConfirmed(val orderId: String) : OrderDomainError {
${cfg.requireErrorCode ? `        override val code: String = "ORDER_ALREADY_CONFIRMED"\n` : ''}    }
}`
				: `${cDomain}
class OrderAlreadyConfirmedException(val orderId: String) :
    RuntimeException("Order \$orderId is already confirmed.") {
${cfg.requireErrorCode ? `    val code: String = "ORDER_ALREADY_CONFIRMED"\n` : ''}}`;

		return `package ordering.domain.exceptions

${domainBlock}

${cInfra}
// secondary-adapters/persistence/PersistenceUnavailableException.kt

${cTransport}
`;
	}

	// TypeScript
	const domainBlock =
		cfg.domainErrorStyle === 'result'
			? `${cDomain}
export type OrderDomainError = {
${cfg.requireErrorCode ? `  readonly code: 'ORDER_ALREADY_CONFIRMED';\n` : ''}  readonly orderId: string;
  readonly message: string;
};`
			: `${cDomain}
export class OrderAlreadyConfirmedError extends Error {
${cfg.requireErrorCode ? `  public readonly code = 'ORDER_ALREADY_CONFIRMED' as const;\n` : ''}  constructor(public readonly orderId: string) {
    super(\`Order \${orderId} is already confirmed.\`);
    this.name = 'OrderAlreadyConfirmedError';
  }
}`;

	return `${domainBlock}

${cInfra}
// secondary-adapters/persistence/persistence-unavailable-error.ts

${cTransport}
`;
}

export function generateErrorHandlingDatasetPrompt(
	cfg: ErrorHandlingSpecConfig,
	uiLang: 'en' | 'es',
	codeLang: BlueprintLanguage = 'ts'
): string {
	const profile = getLanguageProfile(codeLang);
	const forbidden = FORBIDDEN_HTTP_OR_DRIVER_IMPORTS[codeLang].join(', ');
	const samplePath = sampleErrorFilePath(cfg, codeLang);

	if (uiLang === 'es') {
		return `Actúa como arquitecto DDD senior en ${profile.label}. Genera un dataset en formato JSONL (${cfg.datasetSize} ejemplos) para entrenar un modelo pequeño en manejo de errores y excepciones en Arquitectura Hexagonal.

## Contrato arquitectónico obligatorio
- Lenguaje: ${profile.label} (ruta de ejemplo: ${samplePath})
- Glob de errores de dominio: ${cfg.folderGlob}
- Estilo en domain/: ${cfg.domainErrorStyle === 'result' ? 'Result<T, E> tipado con errores de dominio discriminados (sin throw para reglas de negocio).' : 'Excepciones de dominio específicas (DomainException / Error) expresadas en Lenguaje Ubicuo.'}
- Traducción de Infrastructure Exceptions: ${cfg.infraTranslation === 'adapter-translates' ? 'Los secondary-adapters/ capturan fallos del driver (SQL, ORM, HTTP, timeouts) y lanzan Infrastructure Exceptions tipadas; nunca se filtran a application/.' : 'Traducir conflictos recuperables (clave duplicada, concurrencia optimista) y dejar propagar fallos técnicos irrecuperables al manejador global.'}
- Mapeo a transporte: ${cfg.transportMapping === 'central-error-mapper' ? 'Manejador central en primary-adapters/ que traduce errores de dominio a HTTP 4xx / RFC 7807 ProblemDetails o códigos gRPC.' : 'El controller captura errores de dominio explícitamente y construye la respuesta de transporte.'}
- Regla ERR-001 (no-http-status-in-domain): ${cfg.forbidHttpStatusInDomain ? 'OBLIGATORIA —' : 'Recomendada —'} ningún error en domain/ puede declarar statusCode/httpStatus ni importar librerías HTTP o drivers (${forbidden}).
- Regla ERR-002 (no-driver-exceptions-in-core): domain/ y application/ nunca importan excepciones de BD/ORM/HTTP.
${cfg.requireErrorCode ? '- Regla ERR-003 (domain-error-code): cada error de dominio expone un código de negocio estable (ej. ORDER_ALREADY_CONFIRMED) independiente del texto.' : ''}
${cfg.includeUnitTests ? `- Tests unitarios: incluye tests con ${profile.testRunner} verificando tanto el error de dominio como su traducción en el mapper de primary-adapters/.` : ''}

## Formato de cada línea JSONL
{"messages":[{"role":"system","content":"..."},{"role":"user","content":"..."},{"role":"assistant","content":"..."}]}`;
	}

	return `Act as a senior DDD architect in ${profile.label}. Generate a JSONL dataset (${cfg.datasetSize} examples) to fine-tune a small model on Hexagonal Architecture error handling and exceptions.

## Mandatory architectural contract
- Language: ${profile.label} (sample path: ${samplePath})
- Domain errors glob: ${cfg.folderGlob}
- Domain error style: ${cfg.domainErrorStyle === 'result' ? 'Typed Result<T, E> with discriminated domain errors (no throw for expected business invariant violations).' : 'Dedicated Domain Exceptions expressed in Ubiquitous Language.'}
- Infrastructure Exception translation: ${cfg.infraTranslation === 'adapter-translates' ? 'Secondary adapters catch driver errors (SQL, ORM, HTTP, timeouts) and translate them into typed Infrastructure Exceptions; never leak driver errors to application/.' : 'Translate recoverable conflicts (duplicate key, optimistic lock) and let unrecoverable technical failures bubble to the global handler.'}
- Transport mapping: ${cfg.transportMapping === 'central-error-mapper' ? 'Central exception mapper in primary-adapters/ translating Domain Errors to HTTP 4xx / RFC 7807 ProblemDetails or gRPC status codes.' : 'Controller explicitly catches Domain Errors and returns the transport response.'}
- Rule ERR-001 (no-http-status-in-domain): ${cfg.forbidHttpStatusInDomain ? 'MANDATORY —' : 'Recommended —'} no domain error may declare statusCode/httpStatus or import HTTP/driver libraries (${forbidden}).
- Rule ERR-002 (no-driver-exceptions-in-core): domain/ and application/ never import DB/ORM/HTTP exception classes.
${cfg.requireErrorCode ? '- Rule ERR-003 (domain-error-code): every domain error exposes a stable business error code (e.g. ORDER_ALREADY_CONFIRMED) decoupled from human messages.' : ''}
${cfg.includeUnitTests ? `- Unit tests: include ${profile.testRunner} tests verifying both the domain error and its transport mapping in primary-adapters/.` : ''}

## JSONL line format
{"messages":[{"role":"system","content":"..."},{"role":"user","content":"..."},{"role":"assistant","content":"..."}]}`;
}

export function generateErrorHandlingArchTest(
	cfg: ErrorHandlingSpecConfig,
	_uiLang: 'en' | 'es',
	codeLang: BlueprintLanguage = 'ts'
): string {
	const forbidden = FORBIDDEN_HTTP_OR_DRIVER_IMPORTS[codeLang];

	if (codeLang === 'php') {
		const list = forbidden.map((s) => `            Selector::inNamespace('${s.replace(/\\/g, '\\\\')}'),`).join('\n');
		return `<?php

declare(strict_types=1);

namespace Tests\\Architecture;

use PHPat\\Selector\\Selector;
use PHPat\\Test\\Builder\\Rule;
use PHPat\\Test\\PHPat;

final class ErrorHandlingArchTest
{
    // ERR-001 (no-http-status-in-domain) & ERR-002 (no-driver-exceptions-in-core)
    public function test_core_never_depends_on_http_or_driver_exceptions(): Rule
    {
        return PHPat::rule()
            ->classes(
                Selector::inNamespace('/\\\\Domain\\\\/'),
                Selector::inNamespace('/\\\\Application\\\\/'),
            )
            ->shouldNotDependOn()
            ->classes(
${list}
            )
            ->because('ERR-001/ERR-002: Domain and Application errors must never couple to HTTP or DB driver exceptions.');
    }
}
`;
	}

	if (codeLang === 'kotlin') {
		const list = forbidden.map((s) => `        "${s}"`).join(',\n');
		return `package tests.architecture

import com.lemonappdev.konsist.api.Konsist
import com.lemonappdev.konsist.api.verify.assertFalse
import org.junit.jupiter.api.Test

class ErrorHandlingArchTest {
    private val forbiddenImports = listOf(
${list}
    )

    @Test
    fun \`ERR-001 no-http-status-in-domain and ERR-002 no-driver-exceptions-in-core\`() {
        Konsist.scopeFromProject()
            .files
            .filter { it.path.contains("/domain/") || it.path.contains("/application/") }
            .assertFalse { file ->
                file.imports.any { imp -> forbiddenImports.any { f -> imp.name.startsWith(f) } }
            }
    }

    @Test
    fun \`ERR-001 domain errors never declare httpStatus or statusCode fields\`() {
        val forbiddenProps = setOf("httpStatus", "statusCode", "httpCode")
        Konsist.scopeFromProject()
            .classes()
            .filter { it.containingFile.path.contains("/domain/exceptions/") }
            .assertFalse { cls ->
                cls.properties().any { it.name in forbiddenProps }
            }
    }
}
`;
	}

	// TypeScript
	const forbiddenArray = JSON.stringify(forbidden, null, 2);

	if (cfg.testMode === 'dataset-filter') {
		return `// Standalone AST Dataset Filter for 08 · Error Handling & Exceptions
// Validates JSONL outputs against ERR-001 (no-http-status-in-domain) and ERR-002 (no-driver-exceptions-in-core).
import ts from 'typescript';

const FORBIDDEN_IMPORTS = new Set(${forbiddenArray});
const FORBIDDEN_PROPS = new Set(['httpStatus', 'statusCode', 'httpCode']);

export function validateErrorSample(code, filePath) {
  const sf = ts.createSourceFile(filePath, code, ts.ScriptTarget.Latest, true);
  const errors = [];
  const isDomain = /\\/domain\\//.test(filePath);

  function visit(node) {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const mod = node.moduleSpecifier.text;
      if (FORBIDDEN_IMPORTS.has(mod) || [...FORBIDDEN_IMPORTS].some((f) => mod.startsWith(f + '/'))) {
        errors.push(\`ERR-002 (no-driver-exceptions-in-core): Forbidden import "\${mod}" in \${filePath}\`);
      }
    }

    if (isDomain && ${cfg.forbidHttpStatusInDomain} && (ts.isPropertyDeclaration(node) || ts.isPropertySignature(node))) {
      const name = node.name && ts.isIdentifier(node.name) ? node.name.text : '';
      if (FORBIDDEN_PROPS.has(name)) {
        errors.push(\`ERR-001 (no-http-status-in-domain): Forbidden transport field "\${name}" in \${filePath}\`);
      }
    }

    ts.forEachChild(node, visit);
  }

  visit(sf);
  return { ok: errors.length === 0, errors };
}
`;
	}

	return `import { describe, it, expect } from 'vitest';
import ts from 'typescript';
import fs from 'node:fs';
import { globSync } from 'glob';

const FORBIDDEN_IMPORTS = ${forbiddenArray};
const FORBIDDEN_PROPS = new Set(['httpStatus', 'statusCode', 'httpCode']);

describe('08 · Error Handling Architecture Rules', () => {
  it('ERR-001 (no-http-status-in-domain): domain errors never declare HTTP status codes or import HTTP libs', () => {
    const files = globSync('${cfg.folderGlob}/*.ts', { ignore: ['**/*.spec.ts', '**/*.test.ts'] });
    const violations: string[] = [];

    for (const file of files) {
      const sf = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
      const visit = (node: ts.Node) => {
        if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
          const mod = node.moduleSpecifier.text;
          if (FORBIDDEN_IMPORTS.some((f) => mod === f || mod.startsWith(\`\${f}/\`))) {
            violations.push(\`\${file} imports forbidden module "\${mod}"\`);
          }
        }
        if (${cfg.forbidHttpStatusInDomain} && (ts.isPropertyDeclaration(node) || ts.isPropertySignature(node))) {
          const name = ts.isIdentifier(node.name) ? node.name.text : '';
          if (FORBIDDEN_PROPS.has(name)) {
            violations.push(\`\${file} declares transport field "\${name}"\`);
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
    }

    expect(violations).toEqual([]);
  });
});
`;
}
