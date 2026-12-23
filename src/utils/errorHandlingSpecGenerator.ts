import {
	formatFolderName,
	type BlueprintLanguage,
	type ErrorHandlingBlueprint,
} from './architectureBlueprint';
import { getLanguageProfile } from './blueprintLanguages';

export type ErrorHandlingSpecConfig = Omit<ErrorHandlingBlueprint, 'updatedAt'>;
export type ErrorHandlingPromptMode = 'assistant' | 'dataset';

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

const OUTER_LAYER_GLOBS_TS = [
	'**/infrastructure/**',
	'**/interfaces/**',
	'**/ui/**',
	'**/primary-adapters/**',
	'**/secondary-adapters/**',
	'**/driving/**',
	'**/driven/**',
	'**/inbound/**',
	'**/outbound/**',
];

const OUTER_LAYER_NS_PHP =
	'Infrastructure|Interfaces|Ui|PrimaryAdapters|SecondaryAdapters|Driving|Driven|Inbound|Outbound';

const OUTER_LAYER_PKG_KT = [
	'.infrastructure.',
	'.interfaces.',
	'.ui.',
	'.primaryadapters.',
	'.secondaryadapters.',
	'.driving.',
	'.driven.',
	'.inbound.',
	'.outbound.',
];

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

export function errorHandlingPromptFilename(promptMode: ErrorHandlingPromptMode): string {
	return promptMode === 'assistant' ? 'error-handling-assistant-prompt.txt' : 'error-handling-dataset-prompt.txt';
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

function describeContractLines(
	cfg: ErrorHandlingSpecConfig,
	uiLang: 'en' | 'es',
	codeLang: BlueprintLanguage
): string[] {
	const profile = getLanguageProfile(codeLang);
	const forbidden = FORBIDDEN_HTTP_OR_DRIVER_IMPORTS[codeLang].join(', ');
	const samplePath = sampleErrorFilePath(cfg, codeLang);

	if (uiLang === 'es') {
		const lines = [
			`- Lenguaje: ${profile.label} (ruta de ejemplo: ${samplePath})`,
			`- Glob de errores de dominio: ${cfg.folderGlob}`,
			codeLang === 'ts'
				? `- Naming de archivo (ERR-000): ${cfg.fileNaming === 'pascal' ? 'PascalCase (OrderAlreadyConfirmedError.ts)' : 'kebab-case (order-already-confirmed-error.ts)'}.`
				: `- Naming de archivo: ${codeLang === 'php' ? 'PSR-4 PascalCase (OrderAlreadyConfirmedException.php)' : 'Kotlin PascalCase (OrderAlreadyConfirmedException.kt)'}.`,
			`- Estilo en domain/ (ERR-004): ${cfg.domainErrorStyle === 'result' ? 'Patrón Result<T, E> con tipos/DTOs de error inmutables (sin heredar de Error/Exception ni usar throw para reglas de negocio).' : 'Excepciones de dominio específicas (heredan de Error / \\DomainException / RuntimeException) expresadas en Lenguaje Ubicuo.'}`,
			`- Traducción de Infrastructure Exceptions: ${cfg.infraTranslation === 'adapter-translates' ? 'Los secondary-adapters/ capturan fallos del driver (SQL, ORM, HTTP, timeouts) y lanzan Infrastructure Exceptions tipadas; nunca se filtran a application/.' : 'Traducir conflictos recuperables (clave duplicada, concurrencia optimista) y dejar propagar fallos técnicos irrecuperables al manejador global.'}`,
			`- Mapeo a transporte: ${cfg.transportMapping === 'central-error-mapper' ? 'Manejador central (ExceptionMapper) en primary-adapters/ que traduce errores de dominio a HTTP 4xx / RFC 7807 ProblemDetails o códigos gRPC.' : 'El controller captura errores de dominio explícitamente y construye la respuesta de transporte.'}`,
			`- Regla ERR-001 (OBLIGATORIA): Prohibido declarar campos de transporte (httpStatus, statusCode, httpCode) o importar librerías HTTP en domain/.`,
			`- Regla ERR-002 (OBLIGATORIA): domain/ y application/ nunca importan excepciones de BD/ORM/HTTP (${forbidden}) ni capas de adaptadores.`,
			`- Regla ERR-003 (${cfg.requireErrorCode ? 'OBLIGATORIA' : 'Opcional'}): Cada error de dominio expone un código estable de negocio (${codeLang === 'php' ? 'const CODE' : 'code'}, ej. ORDER_ALREADY_CONFIRMED) independiente del texto humano.`,
			`- Regla ERR-005 (${cfg.transportMapping === 'central-error-mapper' ? 'OBLIGATORIA' : 'Desactivada'}): ${cfg.transportMapping === 'central-error-mapper' ? 'Los *Controller en primary-adapters/ no importan domain/exceptions/ ni capturan errores de dominio con try/catch; toda la traducción ocurre en el *ExceptionMapper central.' : 'Los controllers pueden capturar errores de dominio explícitamente.'}`,
		];
		if (cfg.includeUnitTests) {
			lines.push(
				`- Tests unitarios: incluye tests con ${profile.unitTestRunner} verificando tanto el error de dominio como su traducción segura en primary-adapters/ (sin filtrar detalles internos).`
			);
		}
		return lines;
	}

	const lines = [
		`- Language: ${profile.label} (sample path: ${samplePath})`,
		`- Domain errors glob: ${cfg.folderGlob}`,
		codeLang === 'ts'
			? `- File naming (ERR-000): ${cfg.fileNaming === 'pascal' ? 'PascalCase (OrderAlreadyConfirmedError.ts)' : 'kebab-case (order-already-confirmed-error.ts)'}.`
			: `- File naming: ${codeLang === 'php' ? 'PSR-4 PascalCase (OrderAlreadyConfirmedException.php)' : 'Kotlin PascalCase (OrderAlreadyConfirmedException.kt)'}.`,
		`- Domain error style (ERR-004): ${cfg.domainErrorStyle === 'result' ? 'Typed Result<T, E> with immutable error types/DTOs (must NOT extend Error/Exception or throw for expected business rules).' : 'Dedicated Domain Exceptions (extending Error / \\DomainException / RuntimeException) expressed in Ubiquitous Language.'}`,
		`- Infrastructure Exception translation: ${cfg.infraTranslation === 'adapter-translates' ? 'Secondary adapters catch driver errors (SQL, ORM, HTTP, timeouts) and translate them into typed Infrastructure Exceptions; never leak driver errors to application/.' : 'Translate recoverable conflicts (duplicate key, optimistic lock) and let unrecoverable technical failures bubble to the global handler.'}`,
		`- Transport mapping: ${cfg.transportMapping === 'central-error-mapper' ? 'Central ExceptionMapper in primary-adapters/ translating Domain Errors to HTTP 4xx / RFC 7807 ProblemDetails or gRPC status codes.' : 'Controller explicitly catches Domain Errors and returns the transport response.'}`,
		`- Rule ERR-001 (MANDATORY): Forbid transport fields (httpStatus, statusCode, httpCode) or HTTP library imports inside domain/.`,
		`- Rule ERR-002 (MANDATORY): domain/ and application/ never import DB/ORM/HTTP driver exceptions (${forbidden}) or adapter layers.`,
		`- Rule ERR-003 (${cfg.requireErrorCode ? 'MANDATORY' : 'Optional'}): Every domain error exposes a stable business error code (${codeLang === 'php' ? 'const CODE' : 'code'}, e.g. ORDER_ALREADY_CONFIRMED) decoupled from human text.`,
		`- Rule ERR-005 (${cfg.transportMapping === 'central-error-mapper' ? 'MANDATORY' : 'Disabled'}): ${cfg.transportMapping === 'central-error-mapper' ? '*Controller classes in primary-adapters/ must not import domain/exceptions/ or catch domain errors manually; translation belongs in the centralized *ExceptionMapper.' : 'Controllers may explicitly catch domain errors.'}`,
	];
	if (cfg.includeUnitTests) {
		lines.push(
			`- Unit tests: include ${profile.unitTestRunner} tests verifying both the domain error and its safe transport mapping in primary-adapters/.`
		);
	}
	return lines;
}

export function generateErrorHandlingAssistantPrompt(
	cfg: ErrorHandlingSpecConfig,
	uiLang: 'en' | 'es',
	codeLang: BlueprintLanguage = 'ts'
): string {
	const profile = getLanguageProfile(codeLang);
	const contract = describeContractLines(cfg, uiLang, codeLang).join('\n');

	if (uiLang === 'es') {
		return `Actúa como arquitecto DDD senior en ${profile.label}. Cuando te pida diseñar o implementar un error de dominio, una traducción de error de infraestructura o un mapper HTTP/gRPC en este repositorio, aplica estrictamente este contrato ejecutable:

## Contrato arquitectónico obligatorio (07 · Error Handling & Exceptions)
${contract}

## Formato de respuesta esperado
1. Ruta exacta de cada archivo nuevo o modificado respetando el glob y el naming configurado.
2. Implementación completa en ${profile.label} del error de dominio, la traducción en secondary-adapters/ y el mapeo a transporte en primary-adapters/ (${cfg.transportMapping === 'central-error-mapper' ? 'ExceptionMapper centralizado' : 'captura explícita en controller'}).
${cfg.includeUnitTests ? `3. Suite de tests en ${profile.unitTestRunner} verificando invariante de negocio y traducción a transporte sin fugas internas.\n` : ''}4. Breve checklist confirmando cumplimiento de ERR-001..ERR-004.`;
	}

	return `Act as a senior DDD architect in ${profile.label}. Whenever I ask you to design or implement a Domain Error, Infrastructure Exception translation, or HTTP/gRPC error mapper in this repository, strictly follow this executable contract:

## Mandatory architectural contract (07 · Error Handling & Exceptions)
${contract}

## Expected response format
1. Exact file path for each created or modified file following the configured glob and naming convention.
2. Complete ${profile.label} implementation of the domain error, secondary-adapter translation, and primary-adapter transport mapping (${cfg.transportMapping === 'central-error-mapper' ? 'centralized ExceptionMapper' : 'explicit controller catch'}).
${cfg.includeUnitTests ? `3. ${profile.unitTestRunner} test suite verifying the business invariant and safe transport translation.\n` : ''}4. Short checklist confirming compliance with ERR-001..ERR-004.`;
}

export function generateErrorHandlingDatasetPrompt(
	cfg: ErrorHandlingSpecConfig,
	uiLang: 'en' | 'es',
	codeLang: BlueprintLanguage = 'ts'
): string {
	const profile = getLanguageProfile(codeLang);
	const contract = describeContractLines(cfg, uiLang, codeLang).join('\n');

	if (uiLang === 'es') {
		return `Actúa como arquitecto DDD senior en ${profile.label}. Genera un dataset en formato JSONL (${cfg.datasetSize} ejemplos) para entrenar un modelo pequeño en manejo de errores y excepciones en Arquitectura Hexagonal.

## Contrato arquitectónico obligatorio
${contract}

## Diversidad requerida en el dataset
- Cubre distintos dominios (Ordering, Billing, Inventory, Identity, Shipping) y casos límite (errores de invariante vs. fallos de BD/timeout, mapeo a RFC 7807 ProblemDetails, rechazo de httpStatus en domain/).
- Cada ejemplo debe pasar el validador AST standalone (\`${errorHandlingArchFilename({ ...cfg, testMode: 'dataset-filter' }, codeLang)}\`) sin errores.

## Formato de cada línea JSONL
{"messages":[{"role":"system","content":"..."},{"role":"user","content":"..."},{"role":"assistant","content":"..."}]}`;
	}

	return `Act as a senior DDD architect in ${profile.label}. Generate a JSONL dataset (${cfg.datasetSize} examples) to fine-tune a small model on Hexagonal Architecture error handling and exceptions.

## Mandatory architectural contract
${contract}

## Required dataset diversity
- Cover multiple domains (Ordering, Billing, Inventory, Identity, Shipping) and edge cases (business invariant errors vs. DB/timeout failures, RFC 7807 ProblemDetails mapping, rejecting httpStatus in domain/).
- Every sample must pass the standalone AST validator (\`${errorHandlingArchFilename({ ...cfg, testMode: 'dataset-filter' }, codeLang)}\`) with zero errors.

## JSONL line format
{"messages":[{"role":"system","content":"..."},{"role":"user","content":"..."},{"role":"assistant","content":"..."}]}`;
}

function generatePhpArchTest(cfg: ErrorHandlingSpecConfig): string {
	const forbidden = FORBIDDEN_HTTP_OR_DRIVER_IMPORTS.php;

	if (cfg.testMode === 'dataset-filter') {
		const listPhp = forbidden.map((s) => `    '${s.replace(/\\/g, '\\\\')}',`).join('\n');
		return `<?php

declare(strict_types=1);

/**
 * Standalone AST / Source Dataset Filter for 07 · Error Handling & Exceptions (PHP 8.3+)
 * Validates JSONL assistant outputs against ERR-001, ERR-002, ERR-003, and ERR-004.
 *
 * Usage:
 *   php filter-errors-dataset.php raw-dataset.jsonl verified.jsonl rejected.jsonl
 */

const FORBIDDEN_IMPORTS = [
${listPhp}
];

const OUTER_LAYER_REGEX = '/\\\\(${OUTER_LAYER_NS_PHP})\\\\/i';
const FORBID_HTTP_IN_DOMAIN = ${cfg.forbidHttpStatusInDomain ? 'true' : 'false'};
const REQUIRE_ERROR_CODE = ${cfg.requireErrorCode ? 'true' : 'false'};
const DOMAIN_ERROR_STYLE = '${cfg.domainErrorStyle}';
const CENTRAL_ERROR_MAPPER = ${cfg.transportMapping === 'central-error-mapper' ? 'true' : 'false'};

/** @return list<string> */
function validateErrorSample(string $code, string $label): array
{
    $errors = [];

    // ERR-002: No HTTP / DB driver exceptions or outer layers in core
    foreach (FORBIDDEN_IMPORTS as $imp) {
        if (str_contains($code, $imp)) {
            $errors[] = "ERR-002: Forbidden driver/HTTP dependency '{$imp}' in {$label}";
        }
    }
    if (preg_match_all('/^use\\s+([^;]+);/m', $code, $uses)) {
        foreach ($uses[1] as $imported) {
            if (preg_match(OUTER_LAYER_REGEX, $imported)) {
                $errors[] = "ERR-002: Forbidden outer-layer import '{$imported}' in {$label}";
            }
        }
    }

    // ERR-001: No httpStatus / statusCode / httpCode fields in domain errors
    if (FORBID_HTTP_IN_DOMAIN && preg_match('/\\$(httpStatus|statusCode|httpCode)\\b/i', $code)) {
        $errors[] = "ERR-001: Transport HTTP status property forbidden in domain error ({$label})";
    }

    // ERR-003: Stable business error code required
    if (REQUIRE_ERROR_CODE && !preg_match('/\\b(const\\s+(?:string\\s+)?CODE\\b|\\$code\\b)/', $code)) {
        $errors[] = "ERR-003: Domain error must declare a stable CODE constant or code property in {$label}";
    }

    // ERR-004: Domain error style (domain-error vs result)
    if (DOMAIN_ERROR_STYLE === 'result') {
        if (preg_match('/class\\s+\\w+\\s+extends\\s+\\\\?(DomainException|RuntimeException|Exception)/', $code)) {
            $errors[] = "ERR-004: Result<T, E> style forbids extending Exception classes in domain errors ({$label})";
        }
    } else {
        if (preg_match('/class\\s+\\w+(Error|Exception)\\b/', $code) && !preg_match('/extends\\s+\\\\?(DomainException|RuntimeException|Exception|DomainError)/', $code)) {
            $errors[] = "ERR-004: Domain exception style requires extending DomainException/Exception in {$label}";
        }
    }

    // ERR-005: Centralized error mapper forbids *Controller catching or importing Domain\Exceptions
    if (CENTRAL_ERROR_MAPPER && preg_match('/class\\s+\\w+Controller\\b/', $code)) {
        if (preg_match('/^use\\s+[^;]*\\\\Domain\\\\Exceptions\\\\/m', $code) || preg_match('/catch\\s*\\([^)]*(DomainException|DomainError)/', $code)) {
            $errors[] = "ERR-005: Controller must not catch/import Domain\\\\Exceptions\\\\ when central-error-mapper is enabled ({$label})";
        }
    }

    return $errors;
}

if (PHP_SAPI === 'cli' && isset($argv[1])) {
    $inFile = $argv[1];
    $okFile = $argv[2] ?? 'verified.jsonl';
    $badFile = $argv[3] ?? 'rejected.jsonl';

    $okOut = fopen($okFile, 'wb');
    $badOut = fopen($badFile, 'wb');
    $kept = 0;
    $dropped = 0;

    foreach (file($inFile, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) as $idx => $line) {
        $row = json_decode($line, true);
        $assistant = '';
        foreach ($row['messages'] ?? [] as $msg) {
            if (($msg['role'] ?? '') === 'assistant') {
                $assistant = (string) ($msg['content'] ?? '');
            }
        }
        preg_match_all('/\`\`\`php\\s*(.*?)\`\`\`/s', $assistant, $blocks);
        $code = implode("\\n", $blocks[1] ?: [$assistant]);
        $errs = validateErrorSample($code, "line-" . ($idx + 1));

        if ($errs === []) {
            fwrite($okOut, $line . "\\n");
            $kept++;
        } else {
            fwrite($badOut, json_encode(['line' => $idx + 1, 'errors' => $errs, 'sample' => $row]) . "\\n");
            $dropped++;
        }
    }

    fclose($okOut);
    fclose($badOut);
    fwrite(STDOUT, "Errors filter complete: {$kept} verified, {$dropped} rejected.\\n");
}
`;
	}

	const list = forbidden.map((s) => `            Selector::inNamespace('${s.replace(/\\/g, '\\\\')}'),`).join('\n');
	return `<?php

declare(strict_types=1);

namespace Tests\\Architecture;

use PHPat\\Selector\\Selector;
use PHPat\\Test\\Builder\\Rule;
use PHPat\\Test\\PHPat;

final class ErrorHandlingArchTest
{
    // ERR-001 & ERR-002: Domain and Application never depend on HTTP, DB drivers, or adapter layers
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
                Selector::inNamespace('/\\\\(${OUTER_LAYER_NS_PHP})\\\\/'),
            )
            ->because('ERR-001/ERR-002: Domain and Application errors must never couple to HTTP, DB driver exceptions, or adapters.');
    }

    // ERR-004: Domain error style (${cfg.domainErrorStyle})
    public function test_domain_errors_match_configured_style(): Rule
    {
        return PHPat::rule()
            ->classes(Selector::inNamespace('/\\\\Domain\\\\Exceptions\\\\/'))
${
	cfg.domainErrorStyle === 'result'
		? `            ->shouldBeReadonly()
            ->because('ERR-004: Result<T, E> domain errors must be immutable readonly DTOs, not thrown exceptions.');`
		: `            ->shouldExtend()
            ->classes(Selector::classname(\\DomainException::class))
            ->because('ERR-004: Domain exceptions must extend \\DomainException.');`
}
    }

${
	cfg.transportMapping === 'central-error-mapper'
		? `
    // ERR-005: Centralized error mapper — Controllers never depend directly on Domain\Exceptions
    public function test_controllers_do_not_depend_on_domain_exceptions(): Rule
    {
        return PHPat::rule()
            ->classes(Selector::classname('/Controller$/', true))
            ->shouldNotDependOn()
            ->classes(Selector::inNamespace('/\\\\Domain\\\\Exceptions\\\\/'))
            ->because('ERR-005: Keep controllers thin; translate Domain Exceptions in the centralized ExceptionMapper.');
    }
`
		: ''
}
    // ERR-001 & ERR-003 (PHPUnit companion check): No httpStatus fields + stable CODE constant
    public static function assertDomainErrorContract(string $className): void
    {
        $ref = new \\ReflectionClass($className);
        foreach (['httpStatus', 'statusCode', 'httpCode'] as $forbiddenProp) {
            if ($ref->hasProperty($forbiddenProp)) {
                throw new \\RuntimeException("ERR-001: {$className} must not declare transport field \${$forbiddenProp}.");
            }
        }
${
	cfg.requireErrorCode
		? `        if (!$ref->hasConstant('CODE') && !$ref->hasProperty('code')) {
            throw new \\RuntimeException("ERR-003: {$className} must expose a stable CODE constant or code property.");
        }`
		: ''
}
    }
}
`;
}

function generateKotlinArchTest(cfg: ErrorHandlingSpecConfig): string {
	const forbidden = FORBIDDEN_HTTP_OR_DRIVER_IMPORTS.kotlin;
	const list = forbidden.map((s) => `        "${s}"`).join(',\n');
	const outerList = OUTER_LAYER_PKG_KT.map((p) => `        "${p}"`).join(',\n');

	if (cfg.testMode === 'dataset-filter') {
		return `// Standalone AST / Source Dataset Filter for 07 · Error Handling & Exceptions (Kotlin / JVM)
// Validates JSONL assistant outputs against ERR-001, ERR-002, ERR-003, and ERR-004.
// Run with: kotlinc ErrorsDatasetFilter.kt -include-runtime -d filter.jar && java -jar filter.jar raw.jsonl

import java.io.File

object ErrorsDatasetFilter {
    private val forbiddenImports = listOf(
${list}
    )

    private val forbiddenOuterLayers = listOf(
${outerList}
    )

    private const val FORBID_HTTP_IN_DOMAIN = ${cfg.forbidHttpStatusInDomain}
    private const val REQUIRE_ERROR_CODE = ${cfg.requireErrorCode}
    private const val DOMAIN_ERROR_STYLE = "${cfg.domainErrorStyle}"
    private const val CENTRAL_ERROR_MAPPER = ${cfg.transportMapping === 'central-error-mapper'}

    fun validateErrorSample(code: String, label: String): List<String> {
        val errors = mutableListOf<String>()
        val imports = Regex("^import\\s+([\\w.]+)", RegexOption.MULTILINE)
            .findAll(code)
            .map { it.groupValues[1] }
            .toList()

        // ERR-002: No HTTP / driver imports or outer layers in core
        for (imp in imports) {
            if (forbiddenImports.any { imp.startsWith(it) }) {
                errors += "ERR-002: Forbidden driver/HTTP import '$imp' in $label"
            }
            if (forbiddenOuterLayers.any { imp.contains(it, ignoreCase = true) }) {
                errors += "ERR-002: Forbidden outer-layer import '$imp' in $label"
            }
        }

        // ERR-001: No httpStatus / statusCode / httpCode fields in domain errors
        if (FORBID_HTTP_IN_DOMAIN && Regex("\\b(val|var)\\s+(httpStatus|statusCode|httpCode)\\b").containsMatchIn(code)) {
            errors += "ERR-001: Transport HTTP status field forbidden in domain error ($label)"
        }

        // ERR-003: Stable business error code required
        if (REQUIRE_ERROR_CODE && !Regex("\\bval\\s+code\\b").containsMatchIn(code)) {
            errors += "ERR-003: Domain error must declare a stable 'val code' property in $label"
        }

        // ERR-004: Domain error style (domain-error vs result)
        if (DOMAIN_ERROR_STYLE == "result") {
            if (Regex(":\\s*(RuntimeException|Exception|Throwable)\\b").containsMatchIn(code)) {
                errors += "ERR-004: Result<T, E> style forbids extending Exception/Throwable in domain errors ($label)"
            }
        } else {
            if (Regex("class\\s+\\w+(Error|Exception)\\b").containsMatchIn(code) &&
                !Regex(":\\s*(RuntimeException|Exception|DomainException)\\b").containsMatchIn(code)
            ) {
                errors += "ERR-004: Domain exception style requires extending RuntimeException/Exception in $label"
            }
        }

        // ERR-005: Centralized error mapper forbids *Controller catching or importing domain.exceptions
        if (CENTRAL_ERROR_MAPPER && Regex("class\\s+\\w+Controller\\b").containsMatchIn(code)) {
            if (imports.any { it.contains(".domain.exceptions.") } ||
                Regex("catch\\s*\\([^)]*(DomainException|DomainError)").containsMatchIn(code)
            ) {
                errors += "ERR-005: Controller must not import/catch domain exceptions when central-error-mapper is enabled ($label)"
            }
        }

        return errors
    }

    @JvmStatic
    fun main(args: Array<String>) {
        if (args.isEmpty()) {
            println("Usage: java -jar filter.jar <input.jsonl> [verified.jsonl] [rejected.jsonl]")
            return
        }
        val input = File(args[0]).readLines().filter { it.isNotBlank() }
        val verified = File(args.getOrElse(1) { "verified.jsonl" }).bufferedWriter()
        val rejected = File(args.getOrElse(2) { "rejected.jsonl" }).bufferedWriter()
        var kept = 0
        var dropped = 0

        input.forEachIndexed { idx, line ->
            val errs = validateErrorSample(line, "line-\${idx + 1}")
            if (errs.isEmpty()) {
                verified.write(line); verified.newLine(); kept++
            } else {
                rejected.write("{\\"line\\":\${idx + 1},\\"errors\\":\${errs.joinToString(prefix = "[\\"", postfix = "\\"]", separator = "\\",\\"")}}")
                rejected.newLine(); dropped++
            }
        }
        verified.close(); rejected.close()
        println("Errors filter complete: \$kept verified, \$dropped rejected.")
    }
}
`;
	}

	return `package tests.architecture

import com.lemonappdev.konsist.api.Konsist
import com.lemonappdev.konsist.api.verify.assertFalse
import com.lemonappdev.konsist.api.verify.assertTrue
import org.junit.jupiter.api.Test

class ErrorHandlingArchTest {
    private val forbiddenImports = listOf(
${list}
    )

    private val forbiddenOuterLayers = listOf(
${outerList}
    )

    @Test
    fun \`ERR-001 and ERR-002 core never imports HTTP, DB drivers, or adapter layers\`() {
        Konsist.scopeFromProject()
            .files
            .filter { it.path.contains("/domain/") || it.path.contains("/application/") }
            .assertFalse { file ->
                file.imports.any { imp ->
                    forbiddenImports.any { f -> imp.name.startsWith(f) } ||
                        forbiddenOuterLayers.any { layer -> imp.name.contains(layer, ignoreCase = true) }
                }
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
${
	cfg.requireErrorCode
		? `
    @Test
    fun \`ERR-003 domain errors declare a stable business code property\`() {
        Konsist.scopeFromProject()
            .classes()
            .filter { it.containingFile.path.contains("/domain/exceptions/") }
            .assertTrue { cls ->
                cls.properties().any { it.name == "code" }
            }
    }
`
		: ''
}
    @Test
    fun \`ERR-004 domain errors match configured style (${cfg.domainErrorStyle})\`() {
        Konsist.scopeFromProject()
            .classes()
            .filter { it.containingFile.path.contains("/domain/exceptions/") }
            .assertTrue { cls ->
                val parents = cls.parents().map { it.name }
${
	cfg.domainErrorStyle === 'result'
		? `                parents.none { it in setOf("RuntimeException", "Exception", "Throwable") }`
		: `                parents.any { it in setOf("RuntimeException", "Exception", "DomainException") }`
}
            }
    }
${
	cfg.transportMapping === 'central-error-mapper'
		? `
    @Test
    fun \`ERR-005 controllers do not import domain exceptions under central-error-mapper\`() {
        Konsist.scopeFromProject()
            .classes()
            .filter { it.name.endsWith("Controller") }
            .assertFalse { cls ->
                cls.containingFile.imports.any { it.name.contains(".domain.exceptions.") }
            }
    }
`
		: ''
}}
`;
}

export function generateErrorHandlingArchTest(
	cfg: ErrorHandlingSpecConfig,
	_uiLang: 'en' | 'es',
	codeLang: BlueprintLanguage = 'ts'
): string {
	if (codeLang === 'php') return generatePhpArchTest(cfg);
	if (codeLang === 'kotlin') return generateKotlinArchTest(cfg);

	// TypeScript
	const forbidden = FORBIDDEN_HTTP_OR_DRIVER_IMPORTS.ts;
	const forbiddenArray = JSON.stringify(forbidden, null, 2);
	const outerGlobsArray = JSON.stringify(OUTER_LAYER_GLOBS_TS, null, 2);
	const fileNamingRegex =
		cfg.fileNaming === 'pascal' ? '/^[A-Z][A-Za-z0-9]*\\.ts$/' : '/^[a-z0-9]+(?:-[a-z0-9]+)*\\.ts$/';

	if (cfg.testMode === 'dataset-filter') {
		return `// Standalone AST Dataset Filter for 07 · Error Handling & Exceptions (TypeScript)
// Validates JSONL outputs against ERR-000, ERR-001, ERR-002, ERR-003, and ERR-004.
// Usage: node filter-errors-dataset.mjs raw-dataset.jsonl verified.jsonl rejected.jsonl
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const FORBIDDEN_IMPORTS = new Set(${forbiddenArray});
const OUTER_LAYER_RE = /\\/(infrastructure|interfaces|ui|primary-adapters|secondary-adapters|driving|driven|inbound|outbound)(\\/|$)/i;
const FORBIDDEN_PROPS = new Set(['httpStatus', 'statusCode', 'httpCode']);
const FILE_NAMING_RE = ${fileNamingRegex};
const FORBID_HTTP_IN_DOMAIN = ${cfg.forbidHttpStatusInDomain};
const REQUIRE_ERROR_CODE = ${cfg.requireErrorCode};
const DOMAIN_ERROR_STYLE = '${cfg.domainErrorStyle}';
const CENTRAL_ERROR_MAPPER = ${cfg.transportMapping === 'central-error-mapper'};

export function validateErrorSample(code, filePath = '${cfg.fileNaming === 'pascal' ? 'OrderAlreadyConfirmedError.ts' : 'order-already-confirmed-error.ts'}') {
  const sf = ts.createSourceFile(filePath, code, ts.ScriptTarget.Latest, true);
  const errors = [];

  // ERR-000: File naming convention
  const baseName = path.basename(filePath);
  if (!FILE_NAMING_RE.test(baseName)) {
    errors.push(\`ERR-000: File "\${baseName}" must follow ${cfg.fileNaming === 'pascal' ? 'PascalCase' : 'kebab-case'} naming\`);
  }

  let hasCodeProp = false;

  function visit(node) {
    // ERR-002: Forbidden driver/HTTP imports or outer layers
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const mod = node.moduleSpecifier.text;
      if (FORBIDDEN_IMPORTS.has(mod) || [...FORBIDDEN_IMPORTS].some((f) => mod.startsWith(f + '/'))) {
        errors.push(\`ERR-002 (no-driver-exceptions-in-core): Forbidden import "\${mod}" in \${filePath}\`);
      }
      if (OUTER_LAYER_RE.test(mod)) {
        errors.push(\`ERR-002: Forbidden outer-layer import "\${mod}" in \${filePath}\`);
      }
    }

    // ERR-001 & ERR-003: Forbidden transport properties + required business code (fields, signatures, getters, ctor param properties)
    const isParamProp =
      ts.isParameter(node) &&
      Boolean(
        node.modifiers?.some(
          (m) =>
            m.kind === ts.SyntaxKind.PrivateKeyword ||
            m.kind === ts.SyntaxKind.PublicKeyword ||
            m.kind === ts.SyntaxKind.ProtectedKeyword ||
            m.kind === ts.SyntaxKind.ReadonlyKeyword,
        ),
      );
    if (ts.isPropertyDeclaration(node) || ts.isPropertySignature(node) || ts.isGetAccessorDeclaration(node) || isParamProp) {
      const name = node.name && ts.isIdentifier(node.name) ? node.name.text : '';
      if (FORBID_HTTP_IN_DOMAIN && FORBIDDEN_PROPS.has(name)) {
        errors.push(\`ERR-001 (no-http-status-in-domain): Forbidden transport field "\${name}" in \${filePath}\`);
      }
      if (name === 'code') hasCodeProp = true;
    }

    // ERR-004: Domain error style (domain-error vs result)
    if (ts.isClassDeclaration(node) && node.name && /(Error|Exception)$/.test(node.name.text)) {
      const extendsError = Boolean(
        node.heritageClauses?.some((h) => h.types.some((t) => /Error|Exception/.test(t.expression.getText(sf))))
      );
      if (DOMAIN_ERROR_STYLE === 'result' && extendsError) {
        errors.push(\`ERR-004: Result<T, E> style forbids "\${node.name.text}" extending Error\`);
      }
      if (DOMAIN_ERROR_STYLE === 'domain-error' && !extendsError) {
        errors.push(\`ERR-004: Domain exception "\${node.name.text}" must extend Error\`);
      }
    }

    // ERR-005: Centralized error mapper forbids *Controller importing domain/exceptions/ or catching domain errors
    if (CENTRAL_ERROR_MAPPER && /controller/i.test(filePath)) {
      if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) && /\\/domain\\/exceptions\\//i.test(node.moduleSpecifier.text)) {
        errors.push(\`ERR-005: Controller must not import domain/exceptions/ ("\${node.moduleSpecifier.text}") under central-error-mapper\`);
      }
      if (ts.isCatchClause(node)) {
        const catchText = node.getText(sf);
        const hasGenericDomainCatch = /Domain(Error|Exception)/.test(catchText);
        const customInstanceof = [...catchText.matchAll(/instanceof\\s+([A-Z][A-Za-z0-9_]*(?:Error|Exception))/g)]
          .map((m) => m[1])
          .find((cls) => !['Error', 'TypeError', 'RangeError', 'SyntaxError', 'ReferenceError', 'URIError', 'EvalError', 'AggregateError'].includes(cls));
        if (hasGenericDomainCatch || customInstanceof) {
          errors.push(\`ERR-005: Controller must not catch domain error (\${customInstanceof || 'DomainError/DomainException'}) manually under central-error-mapper\`);
        }
      }
    }

    ts.forEachChild(node, visit);
  }

  visit(sf);

  if (REQUIRE_ERROR_CODE && !hasCodeProp) {
    errors.push(\`ERR-003 (domain-error-code): Domain error in \${filePath} must expose a stable 'code' property\`);
  }

  return { ok: errors.length === 0, errors };
}

// CLI entrypoint for filtering JSONL datasets
if (process.argv[2]) {
  const inputPath = process.argv[2];
  const verifiedPath = process.argv[3] || 'verified.jsonl';
  const rejectedPath = process.argv[4] || 'rejected.jsonl';
  const lines = fs.readFileSync(inputPath, 'utf8').split(/\\r?\\n/).filter(Boolean);
  const verified = [];
  const rejected = [];

  lines.forEach((line, idx) => {
    const row = JSON.parse(line);
    let code = '';
    if (typeof row.code === 'string' && row.code.trim()) {
      code = row.code;
    } else {
      const assistant = (row.messages || []).find((m) => m.role === 'assistant')?.content || '';
      const blocks = [...assistant.matchAll(/\`\`\`(?:ts|typescript)\\s*([\\s\\S]*?)\`\`\`/g)].map((m) => m[1]);
      code = blocks.length > 0 ? blocks.join('\\n') : assistant;
    }
    const commentMatch = code.match(/^\\s*\\/\\/\\s*([^\\s]+\\.ts)\\b/);
    const filePath = (typeof row.filePath === 'string' && row.filePath.trim()) || commentMatch?.[1] || '${cfg.fileNaming === 'pascal' ? 'OrderAlreadyConfirmedError.ts' : 'order-already-confirmed-error.ts'}';
    const res = validateErrorSample(code, filePath);
    if (res.ok) verified.push(line);
    else rejected.push(JSON.stringify({ line: idx + 1, errors: res.errors, sample: row }));
  });

  fs.writeFileSync(verifiedPath, verified.join('\\n') + (verified.length ? '\\n' : ''));
  fs.writeFileSync(rejectedPath, rejected.join('\\n') + (rejected.length ? '\\n' : ''));
  console.log(\`Errors filter complete: \${verified.length} verified, \${rejected.length} rejected.\`);
}
`;
	}

	return `import { describe, it, expect } from 'vitest';
import { filesOfProject } from '@nielspeter/ts-archunit';
import ts from 'typescript';
import fs from 'node:fs';
import path from 'node:path';
import { globSync } from 'glob';

const FORBIDDEN_IMPORTS = ${forbiddenArray};
const OUTER_LAYER_GLOBS = ${outerGlobsArray};
const FORBIDDEN_PROPS = new Set(['httpStatus', 'statusCode', 'httpCode']);
const FILE_NAMING_RE = ${fileNamingRegex};

describe('07 · Error Handling Architecture Rules', () => {
  it('ERR-000: domain error files follow ${cfg.fileNaming === 'pascal' ? 'PascalCase' : 'kebab-case'} naming', () => {
    const files = globSync('${cfg.folderGlob}/*.ts', { ignore: ['**/*.spec.ts', '**/*.test.ts', '**/index.ts'] });
    const violations = files
      .map((f) => path.basename(f))
      .filter((name) => !FILE_NAMING_RE.test(name));
    expect(violations).toEqual([]);
  });

  it('ERR-001 & ERR-002: domain/ and application/ never import HTTP/driver libs or adapter layers', async () => {
    for (const outerGlob of OUTER_LAYER_GLOBS) {
      const rule = filesOfProject()
        .matchingPattern('${cfg.folderGlob}')
        .shouldNot()
        .dependOnFiles()
        .matchingPattern(outerGlob);
      await expect(rule).toPassAsync();
    }

    const files = globSync(['${cfg.folderGlob}/*.ts', 'src/**/application/**/*.ts'], { ignore: ['**/*.spec.ts', '**/*.test.ts'] });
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
        const isParamProp =
          ts.isParameter(node) &&
          Boolean(
            node.modifiers?.some(
              (m) =>
                m.kind === ts.SyntaxKind.PrivateKeyword ||
                m.kind === ts.SyntaxKind.PublicKeyword ||
                m.kind === ts.SyntaxKind.ProtectedKeyword ||
                m.kind === ts.SyntaxKind.ReadonlyKeyword,
            ),
          );
        if (${cfg.forbidHttpStatusInDomain} && /\\/domain\\//.test(file) && (ts.isPropertyDeclaration(node) || ts.isPropertySignature(node) || ts.isGetAccessorDeclaration(node) || isParamProp)) {
          const name = node.name && ts.isIdentifier(node.name) ? node.name.text : '';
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
${
	cfg.requireErrorCode
		? `
  it('ERR-003: every domain error exposes a stable business code property', () => {
    const files = globSync('${cfg.folderGlob}/*.ts', { ignore: ['**/*.spec.ts', '**/*.test.ts', '**/index.ts'] });
    const violations: string[] = [];

    for (const file of files) {
      const sf = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
      let hasCode = false;
      const visit = (node: ts.Node) => {
        const isParamProp =
          ts.isParameter(node) &&
          Boolean(
            node.modifiers?.some(
              (m) =>
                m.kind === ts.SyntaxKind.PrivateKeyword ||
                m.kind === ts.SyntaxKind.PublicKeyword ||
                m.kind === ts.SyntaxKind.ProtectedKeyword ||
                m.kind === ts.SyntaxKind.ReadonlyKeyword,
            ),
          );
        if ((ts.isPropertyDeclaration(node) || ts.isPropertySignature(node) || ts.isGetAccessorDeclaration(node) || isParamProp) && node.name && ts.isIdentifier(node.name) && node.name.text === 'code') {
          hasCode = true;
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
      if (!hasCode) violations.push(\`\${file} missing stable 'code' property\`);
    }

    expect(violations).toEqual([]);
  });
`
		: ''
}
  it('ERR-004: domain errors match configured style (${cfg.domainErrorStyle})', () => {
    const files = globSync('${cfg.folderGlob}/*.ts', { ignore: ['**/*.spec.ts', '**/*.test.ts', '**/index.ts'] });
    const violations: string[] = [];

    for (const file of files) {
      const sf = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
      const visit = (node: ts.Node) => {
        if (ts.isClassDeclaration(node) && node.name && /(Error|Exception)$/.test(node.name.text)) {
          const extendsError = Boolean(
            node.heritageClauses?.some((h) => h.types.some((t) => /Error|Exception/.test(t.expression.getText(sf))))
          );
          if ('${cfg.domainErrorStyle}' === 'result' && extendsError) {
            violations.push(\`\${file}: \${node.name.text} must not extend Error under Result<T, E>\`);
          }
          if ('${cfg.domainErrorStyle}' === 'domain-error' && !extendsError) {
            violations.push(\`\${file}: \${node.name.text} must extend Error\`);
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
    }

    expect(violations).toEqual([]);
  });
${
	cfg.transportMapping === 'central-error-mapper'
		? `
  it('ERR-005: controllers do not import domain/exceptions/ or catch domain errors under central-error-mapper', () => {
    const controllerFiles = globSync('src/**/*controller*.ts', { ignore: ['**/*.spec.ts', '**/*.test.ts'], nocase: true });
    const violations: string[] = [];

    for (const file of controllerFiles) {
      const sf = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
      const visit = (node: ts.Node) => {
        if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) && /\\/domain\\/exceptions\\//i.test(node.moduleSpecifier.text)) {
          violations.push(\`\${file} imports domain/exceptions/ ("\${node.moduleSpecifier.text}"); delegate to central ExceptionMapper\`);
        }
        if (ts.isCatchClause(node)) {
          const catchText = node.getText(sf);
          const hasGenericDomainCatch = /Domain(Error|Exception)/.test(catchText);
          const customInstanceof = [...catchText.matchAll(/instanceof\\s+([A-Z][A-Za-z0-9_]*(?:Error|Exception))/g)]
            .map((m) => m[1])
            .find((cls) => !['Error', 'TypeError', 'RangeError', 'SyntaxError', 'ReferenceError', 'URIError', 'EvalError', 'AggregateError'].includes(cls));
          if (hasGenericDomainCatch || customInstanceof) {
            violations.push(\`\${file} catches domain error (\${customInstanceof || 'DomainError/DomainException'}) manually; delegate to central ExceptionMapper\`);
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
    }

    expect(violations).toEqual([]);
  });
`
		: ''
}});
`;
}
