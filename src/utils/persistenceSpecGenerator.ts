import {
	formatFolderName,
	type BlueprintLanguage,
	type PersistenceBlueprint,
} from './architectureBlueprint';
import { getLanguageProfile } from './blueprintLanguages';

export type PersistenceSpecConfig = Omit<PersistenceBlueprint, 'updatedAt'>;
export type PersistencePromptMode = 'assistant' | 'dataset';

export const DEFAULT_PERSISTENCE_SPEC: PersistenceSpecConfig = {
	folderGlob: 'src/**/secondary-adapters/persistence/**',
	folderCustom: false,
	repositoryPortLocation: 'domain-root',
	persistenceStrategy: 'sql-query-builder',
	hydrationStyle: 'primitives-snapshot',
	collectionContract: 'find-or-null',
	forbidOrmInDomain: true,
	enforceOneRepoPerAggregate: true,
	fileNaming: 'kebab',
	includeUnitTests: true,
	datasetSize: '300',
	testMode: 'ts-archunit',
};

const FORBIDDEN_ORM_IMPORTS: Record<BlueprintLanguage, string[]> = {
	ts: ['@prisma/client', 'typeorm', 'mikro-orm', '@mikro-orm/core', 'drizzle-orm', 'mongoose', 'sequelize', 'knex', 'kysely'],
	php: ['Doctrine\\ORM', 'Doctrine\\DBAL', 'Illuminate\\Database\\Eloquent', 'MongoDB\\Client'],
	kotlin: [
		'jakarta.persistence',
		'javax.persistence',
		'org.hibernate',
		'org.springframework.data.jpa',
		'org.jetbrains.exposed',
		'org.jooq',
	],
};

export function samplePersistenceFilePath(
	cfg: PersistenceSpecConfig,
	codeLang: BlueprintLanguage = 'ts'
): string {
	const clean = cfg.folderGlob
		.replace(/^\*\*\//, 'src/')
		.replace(/\/\*\*$/, '')
		.replace(/\/\*$/, '')
		.replace(/\/\*\*\//g, '/ordering/');
	const baseDir = clean || `src/ordering/${formatFolderName('secondary-adapters', codeLang)}/persistence`;

	const suffix =
		cfg.persistenceStrategy === 'nosql-document'
			? 'Mongo'
			: cfg.persistenceStrategy === 'key-value-cache'
				? 'Redis'
				: cfg.persistenceStrategy === 'orm-mapped-model'
					? 'Orm'
					: 'Sql';

	if (codeLang === 'php') return `${baseDir}/${suffix}OrderRepository.php`;
	if (codeLang === 'kotlin') return `${baseDir}/${suffix}OrderRepository.kt`;
	return cfg.fileNaming === 'pascal'
		? `${baseDir}/${suffix}OrderRepository.ts`
		: `${baseDir}/${suffix.toLowerCase()}-order-repository.ts`;
}

export function persistencePromptFilename(promptMode: PersistencePromptMode): string {
	return promptMode === 'assistant' ? 'persistence-assistant-prompt.txt' : 'persistence-dataset-prompt.txt';
}

export function persistenceArchFilename(
	cfg: PersistenceSpecConfig,
	codeLang: BlueprintLanguage = 'ts'
): string {
	if (cfg.testMode === 'dataset-filter') {
		return codeLang === 'php'
			? 'filter-persistence-dataset.php'
			: codeLang === 'kotlin'
				? 'PersistenceDatasetFilter.kt'
				: 'filter-persistence-dataset.mjs';
	}
	if (codeLang === 'php') return 'PersistenceArchTest.php';
	if (codeLang === 'kotlin') return 'PersistenceArchTest.kt';
	return 'persistence.arch.spec.ts';
}

export function generatePersistencePreview(
	cfg: PersistenceSpecConfig,
	uiLang: 'en' | 'es',
	codeLang: BlueprintLanguage = 'ts'
): string {
	const isEs = uiLang === 'es';
	const portPath = cfg.repositoryPortLocation === 'domain-ports' ? 'domain/ports/' : 'domain/';
	const cPort = isEs
		? `// Puerto Repository en ${portPath} — 1 por Aggregate Root, cero tipos de ORM/SQL`
		: `// Repository port in ${portPath} — 1 per Aggregate Root, zero ORM/SQL types`;
	const cHydrate =
		cfg.hydrationStyle === 'primitives-snapshot'
			? isEs
				? '// Hidratación vía Order.fromPrimitives(row) / order.toPrimitives() en el adaptador'
				: '// Hydration via Order.fromPrimitives(row) / order.toPrimitives() in the adapter'
			: isEs
				? '// Hidratación vía OrderPersistenceMapper dedicado en secondary-adapters/persistence/'
				: '// Hydration via dedicated OrderPersistenceMapper in secondary-adapters/persistence/';

	if (codeLang === 'php') {
		const findMethod =
			cfg.collectionContract === 'find-or-throw'
				? `    public function getById(OrderId $id): Order;\n    public function findById(OrderId $id): ?Order;`
				: `    public function findById(OrderId $id): ?Order;`;
		return `<?php

declare(strict_types=1);

namespace Ordering\\Domain${cfg.repositoryPortLocation === 'domain-ports' ? '\\Ports' : ''};

${cPort}
interface OrderRepository
{
${findMethod}
    public function save(Order $order): void;
}

${cHydrate}
// Strategy: ${cfg.persistenceStrategy}
`;
	}

	if (codeLang === 'kotlin') {
		const findMethod =
			cfg.collectionContract === 'find-or-throw'
				? `    fun getById(id: OrderId): Order\n    fun findById(id: OrderId): Order?`
				: `    fun findById(id: OrderId): Order?`;
		return `package ordering.domain${cfg.repositoryPortLocation === 'domain-ports' ? '.ports' : ''}

${cPort}
interface OrderRepository {
${findMethod}
    fun save(order: Order)
}

${cHydrate}
// Strategy: ${cfg.persistenceStrategy}
`;
	}

	// TypeScript
	const findMethod =
		cfg.collectionContract === 'find-or-throw'
			? `  getById(id: OrderId): Promise<Order>;\n  findById(id: OrderId): Promise<Order | null>;`
			: `  findById(id: OrderId): Promise<Order | null>;`;

	return `${cPort}
export interface OrderRepository {
${findMethod}
  save(order: Order): Promise<void>;
}

${cHydrate}
// Strategy: ${cfg.persistenceStrategy}
`;
}

function describeContractLines(
	cfg: PersistenceSpecConfig,
	uiLang: 'en' | 'es',
	codeLang: BlueprintLanguage
): string[] {
	const profile = getLanguageProfile(codeLang);
	const orms = FORBIDDEN_ORM_IMPORTS[codeLang].join(', ');
	const samplePath = samplePersistenceFilePath(cfg, codeLang);

	if (uiLang === 'es') {
		const lines = [
			`- Lenguaje: ${profile.label} (ruta de adaptador de ejemplo: ${samplePath})`,
			`- Glob de adaptadores de persistencia: ${cfg.folderGlob}`,
			codeLang === 'ts'
				? `- Naming de archivo (PER-000): ${cfg.fileNaming === 'pascal' ? 'PascalCase (SqlOrderRepository.ts)' : 'kebab-case (sql-order-repository.ts)'}.`
				: `- Naming de archivo: ${codeLang === 'php' ? 'PSR-4 PascalCase (SqlOrderRepository.php)' : 'Kotlin PascalCase (SqlOrderRepository.kt)'}.`,
			`- Estrategia de persistencia: ${cfg.persistenceStrategy}`,
			`- Regla PER-001 (OBLIGATORIA): domain/ nunca importa ORMs ni drivers (${orms}) ni declara anotaciones/decoradores @Entity/@Table/@Column/@Document.`,
			`- Regla PER-002 (OBLIGATORIA): Un Repository (interfaz) por Aggregate Root (nunca para Entities hijas), sin devolver QueryBuilder, Page, Model ni tipos de BD en el puerto.`,
			`- Regla PER-003 (OBLIGATORIA): Ubicación del puerto Repository: ${cfg.repositoryPortLocation === 'domain-ports' ? 'domain/ports/' : 'raíz de domain/'} (nunca en secondary-adapters/ ni application/).`,
			`- Regla PER-004 (OBLIGATORIA): Contrato de lectura por ID: ${cfg.collectionContract === 'find-or-throw' ? 'getById() lanza OrderNotFoundError + findById() devuelve null/opcional.' : 'findById() devuelve null/opcional; el Use Case decide cómo responder.'}`,
			`- Regla PER-005 (OBLIGATORIA): Hidratación: ${cfg.hydrationStyle === 'primitives-snapshot' ? 'Order.fromPrimitives(row) / order.toPrimitives() sin reflexión ni emitir eventos al reconstruir.' : 'OrderPersistenceMapper dedicado en secondary-adapters/persistence/ traduciendo registro de BD <-> Aggregate (sin reflexión).'}`,
		];
		if (cfg.includeUnitTests) {
			lines.push(
				`- Tests: incluye un test de contrato con ${profile.unitTestRunner} (InMemoryOrderRepository + test de integración del adaptador) verificando round-trip save -> findById sin re-emitir eventos.`
			);
		}
		return lines;
	}

	const lines = [
		`- Language: ${profile.label} (sample adapter path: ${samplePath})`,
		`- Persistence adapters glob: ${cfg.folderGlob}`,
		codeLang === 'ts'
			? `- File naming (PER-000): ${cfg.fileNaming === 'pascal' ? 'PascalCase (SqlOrderRepository.ts)' : 'kebab-case (sql-order-repository.ts)'}.`
			: `- File naming: ${codeLang === 'php' ? 'PSR-4 PascalCase (SqlOrderRepository.php)' : 'Kotlin PascalCase (SqlOrderRepository.kt)'}.`,
		`- Persistence strategy: ${cfg.persistenceStrategy}`,
		`- Rule PER-001 (MANDATORY): domain/ never imports ORMs or DB drivers (${orms}) and never carries @Entity/@Table/@Column/@Document annotations.`,
		`- Rule PER-002 (MANDATORY): One Repository interface per Aggregate Root (never child Entities), never returning QueryBuilder, Page, Model, or DB row types.`,
		`- Rule PER-003 (MANDATORY): Repository port placement: ${cfg.repositoryPortLocation === 'domain-ports' ? 'domain/ports/' : 'domain/ root'} (never in secondary-adapters/ or application/).`,
		`- Rule PER-004 (MANDATORY): Lookup contract: ${cfg.collectionContract === 'find-or-throw' ? 'getById() throws OrderNotFoundError + findById() returns nullable/optional.' : 'findById() returns nullable/optional; the Use Case decides how to handle absence.'}`,
		`- Rule PER-005 (MANDATORY): Hydration: ${cfg.hydrationStyle === 'primitives-snapshot' ? 'Order.fromPrimitives(row) / order.toPrimitives() without reflection or re-emitting domain events.' : 'Dedicated OrderPersistenceMapper in secondary-adapters/persistence/ translating DB record <-> Aggregate (no reflection hacks).'}`,
	];
	if (cfg.includeUnitTests) {
		lines.push(
			`- Tests: include a ${profile.unitTestRunner} contract test (InMemoryOrderRepository + adapter integration test) verifying save -> findById round-trip without re-emitting domain events.`
		);
	}
	return lines;
}

export function generatePersistenceAssistantPrompt(
	cfg: PersistenceSpecConfig,
	uiLang: 'en' | 'es',
	codeLang: BlueprintLanguage = 'ts'
): string {
	const profile = getLanguageProfile(codeLang);
	const contract = describeContractLines(cfg, uiLang, codeLang).join('\n');

	if (uiLang === 'es') {
		return `Actúa como arquitecto DDD senior en ${profile.label}. Cuando te pida diseñar o implementar un puerto Repository, un adaptador de persistencia (${cfg.persistenceStrategy}) o un mapper de hidratación en este repositorio, aplica estrictamente este contrato ejecutable:

## Contrato arquitectónico obligatorio (08 · Persistence & Repositories)
${contract}

## Formato de respuesta esperado
1. Ruta exacta de cada archivo nuevo o modificado (puerto en ${cfg.repositoryPortLocation === 'domain-ports' ? 'domain/ports/' : 'domain/'} y adaptador en ${cfg.folderGlob}).
2. Implementación completa en ${profile.label} del puerto Repository, el adaptador (${cfg.persistenceStrategy}) y la hidratación (${cfg.hydrationStyle === 'primitives-snapshot' ? 'fromPrimitives/toPrimitives' : 'PersistenceMapper dedicado'}).
${cfg.includeUnitTests ? `3. Test de contrato en ${profile.unitTestRunner} (InMemory + round-trip del adaptador) verificando que reconstituir no re-emite eventos de dominio.\n` : ''}4. Breve checklist confirmando cumplimiento de PER-001..PER-005.`;
	}

	return `Act as a senior DDD architect in ${profile.label}. Whenever I ask you to design or implement a Repository port, persistence adapter (${cfg.persistenceStrategy}), or hydration mapper in this repository, strictly follow this executable contract:

## Mandatory architectural contract (08 · Persistence & Repositories)
${contract}

## Expected response format
1. Exact file path for each created or modified file (port in ${cfg.repositoryPortLocation === 'domain-ports' ? 'domain/ports/' : 'domain/'} and adapter in ${cfg.folderGlob}).
2. Complete ${profile.label} implementation of the Repository port, adapter (${cfg.persistenceStrategy}), and hydration (${cfg.hydrationStyle === 'primitives-snapshot' ? 'fromPrimitives/toPrimitives' : 'dedicated PersistenceMapper'}).
${cfg.includeUnitTests ? `3. ${profile.unitTestRunner} contract test (InMemory + adapter round-trip) verifying reconstitution never re-emits domain events.\n` : ''}4. Short checklist confirming compliance with PER-001..PER-005.`;
}

export function generatePersistenceDatasetPrompt(
	cfg: PersistenceSpecConfig,
	uiLang: 'en' | 'es',
	codeLang: BlueprintLanguage = 'ts'
): string {
	const profile = getLanguageProfile(codeLang);
	const contract = describeContractLines(cfg, uiLang, codeLang).join('\n');

	if (uiLang === 'es') {
		return `Actúa como arquitecto DDD senior en ${profile.label}. Genera un dataset en formato JSONL (${cfg.datasetSize} ejemplos) para entrenar un modelo pequeño en Persistence y Repositories en Arquitectura Hexagonal.

## Contrato arquitectónico obligatorio
${contract}

## Diversidad requerida en el dataset
- Cubre distintos dominios (Ordering, Billing, Inventory, Catalog, Identity) y casos límite (optimistic locking, Aggregates con entidades hijas sin repo propio, round-trip sin re-emitir eventos).
- Cada ejemplo debe pasar el validador AST standalone (\`${persistenceArchFilename({ ...cfg, testMode: 'dataset-filter' }, codeLang)}\`) sin errores.

## Formato de cada línea JSONL
{"messages":[{"role":"system","content":"..."},{"role":"user","content":"..."},{"role":"assistant","content":"..."}]}`;
	}

	return `Act as a senior DDD architect in ${profile.label}. Generate a JSONL dataset (${cfg.datasetSize} examples) to fine-tune a small model on Persistence and Repositories in Hexagonal Architecture.

## Mandatory architectural contract
${contract}

## Required dataset diversity
- Cover multiple domains (Ordering, Billing, Inventory, Catalog, Identity) and edge cases (optimistic locking, Aggregates with child entities that have no repository of their own, round-trip without re-emitting events).
- Every sample must pass the standalone AST validator (\`${persistenceArchFilename({ ...cfg, testMode: 'dataset-filter' }, codeLang)}\`) with zero errors.

## JSONL line format
{"messages":[{"role":"system","content":"..."},{"role":"user","content":"..."},{"role":"assistant","content":"..."}]}`;
}

function generatePhpArchTest(cfg: PersistenceSpecConfig): string {
	const orms = FORBIDDEN_ORM_IMPORTS.php;
	const requirePortsDir = cfg.repositoryPortLocation === 'domain-ports';
	const requireGetById = cfg.collectionContract === 'find-or-throw';
	const usePrimitives = cfg.hydrationStyle === 'primitives-snapshot';

	if (cfg.testMode === 'dataset-filter') {
		const listPhp = orms.map((s) => `    '${s.replace(/\\/g, '\\\\')}',`).join('\n');
		return `<?php

declare(strict_types=1);

/**
 * Standalone AST / Source Dataset Filter for 08 · Persistence & Repositories (PHP 8.3+)
 * Validates JSONL outputs against PER-001, PER-002, PER-003, PER-004, and PER-005.
 *
 * Usage:
 *   php filter-persistence-dataset.php raw-dataset.jsonl verified.jsonl rejected.jsonl
 */

const FORBIDDEN_ORMS = [
${listPhp}
];

const REQUIRE_DOMAIN_PORTS = ${requirePortsDir ? 'true' : 'false'};
const REQUIRE_GET_BY_ID = ${requireGetById ? 'true' : 'false'};
const HYDRATION_STYLE = '${cfg.hydrationStyle}';

/** @return list<string> */
function validatePersistenceSample(string $code, string $label): array
{
    $errors = [];
    $isDomainFile = (bool) preg_match('/^namespace\\s+[^;]*\\\\Domain(\\\\|;)/m', $code);

    // PER-001: No ORM imports or #[ORM\\Entity] attributes in Domain\\
    if ($isDomainFile) {
        foreach (FORBIDDEN_ORMS as $orm) {
            if (str_contains($code, $orm)) {
                $errors[] = "PER-001: Forbidden ORM/driver dependency '{$orm}' in Domain ({$label})";
            }
        }
        if (preg_match('/#\\[\\s*(ORM\\\\)?(Entity|Table|Column|Document)\\b/', $code)) {
            $errors[] = "PER-001: ORM attribute forbidden in Domain ({$label})";
        }
    }

    // PER-002, PER-003, PER-004: Repository interface contract & placement
    if (preg_match('/interface\\s+\\w+Repository\\b/', $code)) {
        if (preg_match('/\\b(QueryBuilder|EntityManager|Collection|LengthAwarePaginator)\\b/', $code)) {
            $errors[] = "PER-002: Repository port leaks ORM/framework type in {$label}";
        }
        if (REQUIRE_DOMAIN_PORTS && !preg_match('/^namespace\\s+[^;]*\\\\Domain\\\\Ports(\\\\|;)/m', $code)) {
            $errors[] = "PER-003: Repository port must live in Domain\\\\Ports\\\\ in {$label}";
        }
        if (!REQUIRE_DOMAIN_PORTS && preg_match('/^namespace\\s+[^;]*\\\\Domain\\\\Ports(\\\\|;)/m', $code)) {
            $errors[] = "PER-003: Repository port must live in Domain\\\\ root (not Domain\\\\Ports\\\\) in {$label}";
        }
        if (REQUIRE_GET_BY_ID && !preg_match('/function\\s+getById\\s*\\(/', $code)) {
            $errors[] = "PER-004: Repository port must declare getById() under find-or-throw contract ({$label})";
        }
        if (!REQUIRE_GET_BY_ID && !preg_match('/function\\s+findById\\s*\\(/', $code)) {
            $errors[] = "PER-004: Repository port must declare findById() under find-or-null contract ({$label})";
        }
    }

    // PER-005: Hydration style (no reflection hacks)
    if (str_contains($code, 'newInstanceWithoutConstructor')) {
        $errors[] = "PER-005: Reflection hydration (newInstanceWithoutConstructor) forbidden in {$label}";
    }
    if (preg_match('/class\\s+\\w+Repository\\b/', $code) && !preg_match('/interface\\s+\\w+Repository\\b/', $code)) {
        if (HYDRATION_STYLE === 'primitives-snapshot' && !str_contains($code, 'fromPrimitives')) {
            $errors[] = "PER-005: Adapter should reconstitute Aggregates via fromPrimitives() in {$label}";
        }
        if (HYDRATION_STYLE === 'dedicated-mapper' && !preg_match('/Mapper\\b/', $code)) {
            $errors[] = "PER-005: Adapter should delegate hydration to a dedicated *Mapper in {$label}";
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
        $errs = validatePersistenceSample($code, "line-" . ($idx + 1));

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
    fwrite(STDOUT, "Persistence filter complete: {$kept} verified, {$dropped} rejected.\\n");
}
`;
	}

	const list = orms.map((s) => `            Selector::inNamespace('${s.replace(/\\/g, '\\\\')}'),`).join('\n');
	return `<?php

declare(strict_types=1);

namespace Tests\\Architecture;

use PHPat\\Selector\\Selector;
use PHPat\\Test\\Builder\\Rule;
use PHPat\\Test\\PHPat;

final class PersistenceArchTest
{
    // PER-001 (no-orm-in-domain): Domain never depends on Doctrine ORM/DBAL, Eloquent, or DB drivers
    public function test_domain_never_imports_orm_or_database_drivers(): Rule
    {
        return PHPat::rule()
            ->classes(Selector::inNamespace('/\\\\Domain\\\\/'))
            ->shouldNotDependOn()
            ->classes(
${list}
            )
            ->because('PER-001: Persistence models and ORM mappings belong strictly in secondary-adapters/persistence/.');
    }

    // PER-002 & PER-003: Repository interfaces live in ${requirePortsDir ? 'Domain\\Ports\\' : 'Domain\\'} and never depend on secondary adapters
    public function test_repository_ports_are_interfaces_in_domain(): Rule
    {
        return PHPat::rule()
            ->classes(Selector::inNamespace('/\\\\Domain\\\\/'))
            ->excluding(Selector::inNamespace('/\\\\Domain\\\\(Entities|ValueObjects|Events|Exceptions|Services)\\\\/'))
            ->shouldNotDependOn()
            ->classes(Selector::inNamespace('/\\\\(SecondaryAdapters|Infrastructure)\\\\/'))
            ->because('PER-002/PER-003: Repository ports in ${requirePortsDir ? 'Domain\\\\Ports' : 'Domain'} stay decoupled from adapters and ORM types.');
    }

    // PER-004 & PER-005 (PHPUnit companion check): Lookup contract (${cfg.collectionContract}) & hydration (${cfg.hydrationStyle})
    public static function assertRepositoryPortContract(string $interfaceName): void
    {
        $ref = new \\ReflectionClass($interfaceName);
        if (!$ref->isInterface()) {
            throw new \\RuntimeException("PER-002: {$interfaceName} must be an interface.");
        }
${
	requirePortsDir
		? `        if (!str_contains($ref->getNamespaceName(), 'Domain\\\\Ports')) {
            throw new \\RuntimeException("PER-003: {$interfaceName} must live in Domain\\\\Ports.");
        }`
		: `        if (str_contains($ref->getNamespaceName(), 'Domain\\\\Ports')) {
            throw new \\RuntimeException("PER-003: {$interfaceName} must live in Domain root, not Domain\\\\Ports.");
        }`
}
${
	requireGetById
		? `        if (!$ref->hasMethod('getById')) {
            throw new \\RuntimeException("PER-004: {$interfaceName} must declare getById() under find-or-throw.");
        }`
		: `        if (!$ref->hasMethod('findById')) {
            throw new \\RuntimeException("PER-004: {$interfaceName} must declare findById() under find-or-null.");
        }`
}
    }

    // PER-005 (PHPUnit companion check): Hydration style (${cfg.hydrationStyle}) without Reflection hacks
    public static function assertPersistenceAdapterHydration(string $adapterFilePath): void
    {
        $source = (string) file_get_contents($adapterFilePath);
        if (str_contains($source, 'newInstanceWithoutConstructor')) {
            throw new \\RuntimeException("PER-005: Reflection hydration forbidden in {$adapterFilePath}.");
        }
${
	usePrimitives
		? `        if (!str_contains($source, 'fromPrimitives')) {
            throw new \\RuntimeException("PER-005: {$adapterFilePath} must reconstitute Aggregates via fromPrimitives().");
        }`
		: `        if (!preg_match('/Mapper\\b/', $source)) {
            throw new \\RuntimeException("PER-005: {$adapterFilePath} must delegate hydration to a dedicated *Mapper.");
        }`
}
    }
}
`;
}

function generateKotlinArchTest(cfg: PersistenceSpecConfig): string {
	const orms = FORBIDDEN_ORM_IMPORTS.kotlin;
	const list = orms.map((s) => `        "${s}"`).join(',\n');
	const requirePortsDir = cfg.repositoryPortLocation === 'domain-ports';
	const requireGetById = cfg.collectionContract === 'find-or-throw';

	if (cfg.testMode === 'dataset-filter') {
		return `// Standalone AST / Source Dataset Filter for 08 · Persistence & Repositories (Kotlin / JVM)
// Validates JSONL outputs against PER-001, PER-002, PER-003, PER-004, and PER-005.
// Run with: kotlinc PersistenceDatasetFilter.kt -include-runtime -d filter.jar && java -jar filter.jar raw.jsonl

import java.io.File

object PersistenceDatasetFilter {
    private val forbiddenOrms = listOf(
${list}
    )

    private const val REQUIRE_DOMAIN_PORTS = ${requirePortsDir}
    private const val REQUIRE_GET_BY_ID = ${requireGetById}
    private const val HYDRATION_STYLE = "${cfg.hydrationStyle}"

    fun validatePersistenceSample(code: String, label: String): List<String> {
        val errors = mutableListOf<String>()
        val isDomain = Regex("^package\\s+[\\w.]*\\.domain(\\b|\\.)", RegexOption.MULTILINE).containsMatchIn(code)
        val imports = Regex("^import\\s+([\\w.]+)", RegexOption.MULTILINE)
            .findAll(code)
            .map { it.groupValues[1] }
            .toList()

        // PER-001: No ORM imports or @Entity/@Table annotations in domain
        if (isDomain) {
            for (imp in imports) {
                if (forbiddenOrms.any { imp.startsWith(it) }) {
                    errors += "PER-001: Forbidden ORM/driver import '$imp' in domain ($label)"
                }
            }
            if (Regex("@(Entity|Table|Column|Document)\\b").containsMatchIn(code)) {
                errors += "PER-001: ORM annotation forbidden in domain ($label)"
            }
        }

        // PER-002, PER-003, PER-004: Repository port interface contract & placement
        if (Regex("interface\\s+\\w+Repository\\b").containsMatchIn(code)) {
            if (Regex("\\b(QueryBuilder|Page|Pageable|JpaRepository|CrudRepository)\\b").containsMatchIn(code)) {
                errors += "PER-002: Repository port leaks ORM/framework type in $label"
            }
            if (REQUIRE_DOMAIN_PORTS && !Regex("^package\\s+[\\w.]*\\.domain\\.ports\\b", RegexOption.MULTILINE).containsMatchIn(code)) {
                errors += "PER-003: Repository port must live in domain.ports in $label"
            }
            if (!REQUIRE_DOMAIN_PORTS && Regex("^package\\s+[\\w.]*\\.domain\\.ports\\b", RegexOption.MULTILINE).containsMatchIn(code)) {
                errors += "PER-003: Repository port must live in domain root (not domain.ports) in $label"
            }
            if (REQUIRE_GET_BY_ID && !Regex("fun\\s+getById\\s*\\(").containsMatchIn(code)) {
                errors += "PER-004: Repository port must declare getById() under find-or-throw ($label)"
            }
            if (!REQUIRE_GET_BY_ID && !Regex("fun\\s+findById\\s*\\(").containsMatchIn(code)) {
                errors += "PER-004: Repository port must declare findById() under find-or-null ($label)"
            }
        }

        // PER-005: Hydration style
        if (Regex("class\\s+\\w+Repository\\b").containsMatchIn(code)) {
            if (HYDRATION_STYLE == "primitives-snapshot" && !code.contains("fromPrimitives")) {
                errors += "PER-005: Persistence adapter should reconstitute Aggregates via fromPrimitives() ($label)"
            }
            if (HYDRATION_STYLE == "dedicated-mapper" && !Regex("Mapper\\b").containsMatchIn(code)) {
                errors += "PER-005: Persistence adapter should delegate hydration to a dedicated *Mapper ($label)"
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
            val errs = validatePersistenceSample(line, "line-\${idx + 1}")
            if (errs.isEmpty()) {
                verified.write(line); verified.newLine(); kept++
            } else {
                rejected.write("{\\"line\\":\${idx + 1},\\"errors\\":\${errs.joinToString(prefix = "[\\"", postfix = "\\"]", separator = "\\",\\"")}}")
                rejected.newLine(); dropped++
            }
        }
        verified.close(); rejected.close()
        println("Persistence filter complete: \$kept verified, \$dropped rejected.")
    }
}
`;
	}

	return `package tests.architecture

import com.lemonappdev.konsist.api.Konsist
import com.lemonappdev.konsist.api.verify.assertFalse
import com.lemonappdev.konsist.api.verify.assertTrue
import org.junit.jupiter.api.Test

class PersistenceArchTest {
    private val forbiddenOrms = listOf(
${list}
    )

    @Test
    fun \`PER-001 domain classes never import ORM or carry @Entity annotations\`() {
        Konsist.scopeFromProject()
            .files
            .filter { it.path.contains("/domain/") }
            .assertFalse { file ->
                file.imports.any { imp -> forbiddenOrms.any { orm -> imp.name.startsWith(orm) } }
            }

        val forbidden = setOf("Entity", "Table", "Document", "Column")
        Konsist.scopeFromProject()
            .classes()
            .filter { it.containingFile.path.contains("/domain/") }
            .assertFalse { cls ->
                cls.annotations.any { it.name in forbidden }
            }
    }

    @Test
    fun \`PER-002 and PER-003 repository ports live in ${requirePortsDir ? 'domain/ports/' : 'domain/'} and never leak ORM types\`() {
        val forbiddenTypes = setOf("QueryBuilder", "Page", "Pageable", "JpaRepository", "CrudRepository")
        Konsist.scopeFromProject()
            .interfaces()
            .filter { it.name.endsWith("Repository") && it.containingFile.path.contains("/domain/") }
            .assertTrue { iface ->
                val inRightFolder = ${requirePortsDir ? 'iface.containingFile.path.contains("/domain/ports/")' : 'iface.containingFile.path.contains("/domain/") && !iface.containingFile.path.contains("/domain/ports/")'}
                val cleanReturnTypes = iface.functions().none { fn -> forbiddenTypes.any { t -> fn.text.contains(t) } }
                inRightFolder && cleanReturnTypes
            }
    }

    @Test
    fun \`PER-004 repository ports follow ${cfg.collectionContract} lookup contract\`() {
        Konsist.scopeFromProject()
            .interfaces()
            .filter { it.name.endsWith("Repository") && it.containingFile.path.contains("/domain/") }
            .assertTrue { iface ->
                val names = iface.functions().map { it.name }.toSet()
                ${requireGetById ? 'names.contains("getById")' : 'names.contains("findById")'}
            }
    }

    @Test
    fun \`PER-005 persistence adapters follow ${cfg.hydrationStyle} hydration without reflection\`() {
        Konsist.scopeFromProject()
            .classes()
            .filter { it.name.endsWith("Repository") && it.containingFile.path.contains("/persistence/") }
            .assertTrue { cls ->
                val noReflection = !cls.text.contains("declaredConstructors") && !cls.text.contains("isAccessible = true")
                val matchesHydration = ${cfg.hydrationStyle === 'primitives-snapshot' ? 'cls.text.contains("fromPrimitives")' : 'cls.text.contains("Mapper")'}
                noReflection && matchesHydration
            }
    }
}
`;
}

export function generatePersistenceArchTest(
	cfg: PersistenceSpecConfig,
	_uiLang: 'en' | 'es',
	codeLang: BlueprintLanguage = 'ts'
): string {
	if (codeLang === 'php') return generatePhpArchTest(cfg);
	if (codeLang === 'kotlin') return generateKotlinArchTest(cfg);

	// TypeScript
	const orms = FORBIDDEN_ORM_IMPORTS.ts;
	const ormArray = JSON.stringify(orms, null, 2);
	const requirePortsDir = cfg.repositoryPortLocation === 'domain-ports';
	const requireGetById = cfg.collectionContract === 'find-or-throw';
	const fileNamingRegex =
		cfg.fileNaming === 'pascal' ? '/^[A-Z][A-Za-z0-9]*\\.ts$/' : '/^[a-z0-9]+(?:-[a-z0-9]+)*\\.ts$/';

	if (cfg.testMode === 'dataset-filter') {
		return `// Standalone AST Dataset Filter for 08 · Persistence & Repositories (TypeScript)
// Validates JSONL outputs against PER-000, PER-001, PER-002, PER-003, PER-004, and PER-005.
// Usage: node filter-persistence-dataset.mjs raw-dataset.jsonl verified.jsonl rejected.jsonl
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const FORBIDDEN_ORMS = new Set(${ormArray});
const FORBIDDEN_DECORATORS = new Set(['Entity', 'Table', 'Column', 'PrimaryGeneratedColumn', 'Schema']);
const FORBIDDEN_PORT_TYPES = /\\b(QueryBuilder|SelectQueryBuilder|PrismaPromise|Document|Model|Page|Pageable)\\b/;
const FILE_NAMING_RE = ${fileNamingRegex};
const REQUIRE_DOMAIN_PORTS = ${requirePortsDir};
const REQUIRE_GET_BY_ID = ${requireGetById};
const HYDRATION_STYLE = '${cfg.hydrationStyle}';

export function validatePersistenceSample(code, filePath = '${cfg.fileNaming === 'pascal' ? 'SqlOrderRepository.ts' : 'sql-order-repository.ts'}') {
  const sf = ts.createSourceFile(filePath, code, ts.ScriptTarget.Latest, true);
  const errors = [];
  const isDomain = /\\/domain\\//.test(filePath);

  // PER-000: File naming convention
  const baseName = path.basename(filePath);
  if (!FILE_NAMING_RE.test(baseName)) {
    errors.push(\`PER-000: File "\${baseName}" must follow ${cfg.fileNaming === 'pascal' ? 'PascalCase' : 'kebab-case'} naming\`);
  }

  function visit(node) {
    // PER-001: No ORM imports or decorators in domain/
    if (isDomain && ${cfg.forbidOrmInDomain} && ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const mod = node.moduleSpecifier.text;
      if (FORBIDDEN_ORMS.has(mod) || [...FORBIDDEN_ORMS].some((o) => mod.startsWith(o + '/'))) {
        errors.push(\`PER-001 (no-orm-in-domain): Forbidden ORM/driver import "\${mod}" in \${filePath}\`);
      }
    }
    if (isDomain && ts.isDecorator(node)) {
      const expr = ts.isCallExpression(node.expression) ? node.expression.expression : node.expression;
      if (ts.isIdentifier(expr) && FORBIDDEN_DECORATORS.has(expr.text)) {
        errors.push(\`PER-001 (no-orm-in-domain): Forbidden ORM decorator @\${expr.text} in \${filePath}\`);
      }
    }

    // PER-002, PER-003, PER-004: Repository interface port checks
    if (ts.isInterfaceDeclaration(node) && node.name.text.endsWith('Repository')) {
      const text = node.getText(sf);
      if (FORBIDDEN_PORT_TYPES.test(text)) {
        errors.push(\`PER-002: Repository port "\${node.name.text}" leaks ORM/framework return type\`);
      }
      if (REQUIRE_DOMAIN_PORTS && isDomain && !/\\/domain\\/ports\\//.test(filePath)) {
        errors.push(\`PER-003: Repository port "\${node.name.text}" must live in domain/ports/\`);
      }
      if (!REQUIRE_DOMAIN_PORTS && isDomain && /\\/domain\\/ports\\//.test(filePath)) {
        errors.push(\`PER-003: Repository port "\${node.name.text}" must live in domain/ root (not domain/ports/)\`);
      }
      const methods = new Set(node.members.map((m) => (m.name && ts.isIdentifier(m.name) ? m.name.text : '')).filter(Boolean));
      if (REQUIRE_GET_BY_ID && !methods.has('getById')) {
        errors.push(\`PER-004: Repository port "\${node.name.text}" must declare getById() under find-or-throw\`);
      }
      if (!REQUIRE_GET_BY_ID && !methods.has('findById')) {
        errors.push(\`PER-004: Repository port "\${node.name.text}" must declare findById() under find-or-null\`);
      }
    }

    // PER-005: Persistence adapter hydration style (no Object.setPrototypeOf hacks)
    if (ts.isClassDeclaration(node) && node.name?.text.endsWith('Repository')) {
      const text = node.getText(sf);
      if (/Object\\.setPrototypeOf|Reflect\\.construct/.test(text)) {
        errors.push(\`PER-005: Reflection/prototype hydration forbidden in "\${node.name.text}"\`);
      }
      if (HYDRATION_STYLE === 'primitives-snapshot' && !text.includes('fromPrimitives')) {
        errors.push(\`PER-005: Adapter "\${node.name.text}" should reconstitute via fromPrimitives()\`);
      }
      if (HYDRATION_STYLE === 'dedicated-mapper' && !/Mapper\\b/.test(text)) {
        errors.push(\`PER-005: Adapter "\${node.name.text}" should delegate hydration to a dedicated *Mapper\`);
      }
    }

    ts.forEachChild(node, visit);
  }

  visit(sf);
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
    const filePath = (typeof row.filePath === 'string' && row.filePath.trim()) || commentMatch?.[1] || '${cfg.fileNaming === 'pascal' ? 'SqlOrderRepository.ts' : 'sql-order-repository.ts'}';
    const res = validatePersistenceSample(code, filePath);
    if (res.ok) verified.push(line);
    else rejected.push(JSON.stringify({ line: idx + 1, errors: res.errors, sample: row }));
  });

  fs.writeFileSync(verifiedPath, verified.join('\\n') + (verified.length ? '\\n' : ''));
  fs.writeFileSync(rejectedPath, rejected.join('\\n') + (rejected.length ? '\\n' : ''));
  console.log(\`Persistence filter complete: \${verified.length} verified, \${rejected.length} rejected.\`);
}
`;
	}

	return `import { describe, it, expect } from 'vitest';
import ts from 'typescript';
import fs from 'node:fs';
import path from 'node:path';
import { globSync } from 'glob';

const FORBIDDEN_ORMS = ${ormArray};
const FORBIDDEN_DECORATORS = new Set(['Entity', 'Table', 'Column', 'PrimaryGeneratedColumn', 'Schema']);
const FILE_NAMING_RE = ${fileNamingRegex};

describe('08 · Persistence & Repositories Architecture Rules', () => {
  it('PER-000: persistence adapter files follow ${cfg.fileNaming === 'pascal' ? 'PascalCase' : 'kebab-case'} naming', () => {
    const files = globSync('${cfg.folderGlob}/*.ts', { ignore: ['**/*.spec.ts', '**/*.test.ts', '**/index.ts'] });
    const violations = files
      .map((f) => path.basename(f))
      .filter((name) => !FILE_NAMING_RE.test(name));
    expect(violations).toEqual([]);
  });

  it('PER-001 (no-orm-in-domain): domain/ never imports ORM/DB drivers or ORM decorators', () => {
    const domainFiles = globSync('src/**/domain/**/*.ts', { ignore: ['**/*.spec.ts', '**/*.test.ts'] });
    const violations: string[] = [];

    for (const file of domainFiles) {
      const sf = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
      const visit = (node: ts.Node) => {
        if (${cfg.forbidOrmInDomain} && ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
          const mod = node.moduleSpecifier.text;
          if (FORBIDDEN_ORMS.some((o) => mod === o || mod.startsWith(\`\${o}/\`))) {
            violations.push(\`\${file} imports ORM/DB library "\${mod}"\`);
          }
        }
        if (ts.isDecorator(node)) {
          const expr = ts.isCallExpression(node.expression) ? node.expression.expression : node.expression;
          if (ts.isIdentifier(expr) && FORBIDDEN_DECORATORS.has(expr.text)) {
            violations.push(\`\${file} uses ORM decorator @\${expr.text}\`);
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
    }

    expect(violations).toEqual([]);
  });

  it('PER-002, PER-003 & PER-004: Repository ports live in ${requirePortsDir ? 'domain/ports/' : 'domain/'}, never leak ORM types, and follow ${cfg.collectionContract}', () => {
    const repoFiles = globSync('src/**/domain/**/*repository*.ts', { ignore: ['**/*.spec.ts', '**/*.test.ts'], nocase: true });
    const forbiddenReturnTypes = /\\b(QueryBuilder|SelectQueryBuilder|PrismaPromise|Document|Model|Page|Pageable)\\b/;
    const violations: string[] = [];

    for (const file of repoFiles) {
      const content = fs.readFileSync(file, 'utf8');
      if (forbiddenReturnTypes.test(content)) {
        violations.push(\`\${file} leaks framework/ORM return type in Repository port\`);
      }
${
	requirePortsDir
		? `      if (!/\\/domain\\/ports\\//.test(file)) {
        violations.push(\`\${file} must live inside domain/ports/\`);
      }`
		: `      if (/\\/domain\\/ports\\//.test(file)) {
        violations.push(\`\${file} must live in domain/ root, not domain/ports/\`);
      }`
}
      const sf = ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true);
      sf.forEachChild((node) => {
        if (ts.isInterfaceDeclaration(node) && node.name.text.endsWith('Repository')) {
          const methods = new Set(node.members.map((m) => (m.name && ts.isIdentifier(m.name) ? m.name.text : '')).filter(Boolean));
          if (${requireGetById} && !methods.has('getById')) {
            violations.push(\`\${file}: \${node.name.text} missing getById() under find-or-throw\`);
          }
          if (${!requireGetById} && !methods.has('findById')) {
            violations.push(\`\${file}: \${node.name.text} missing findById() under find-or-null\`);
          }
        }
      });
    }

    expect(violations).toEqual([]);
  });

  it('PER-005: persistence adapters follow ${cfg.hydrationStyle} hydration without reflection hacks', () => {
    const adapterFiles = globSync('${cfg.folderGlob}/*repository*.ts', { ignore: ['**/*.spec.ts', '**/*.test.ts'], nocase: true });
    const violations: string[] = [];

    for (const file of adapterFiles) {
      const content = fs.readFileSync(file, 'utf8');
      if (/Object\\.setPrototypeOf|Reflect\\.construct/.test(content)) {
        violations.push(\`\${file} uses forbidden prototype/reflection hydration\`);
      }
      if ('${cfg.hydrationStyle}' === 'primitives-snapshot' && !content.includes('fromPrimitives')) {
        violations.push(\`\${file} must reconstitute Aggregates via fromPrimitives()\`);
      }
      if ('${cfg.hydrationStyle}' === 'dedicated-mapper' && !/Mapper\\b/.test(content)) {
        violations.push(\`\${file} must delegate hydration to a dedicated *Mapper\`);
      }
    }

    expect(violations).toEqual([]);
  });
});
`;
}
