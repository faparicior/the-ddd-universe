import {
	formatFolderName,
	type BlueprintLanguage,
	type PersistenceBlueprint,
} from './architectureBlueprint';
import { getLanguageProfile } from './blueprintLanguages';

export type PersistenceSpecConfig = Omit<PersistenceBlueprint, 'updatedAt'>;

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

export function generatePersistenceDatasetPrompt(
	cfg: PersistenceSpecConfig,
	uiLang: 'en' | 'es',
	codeLang: BlueprintLanguage = 'ts'
): string {
	const profile = getLanguageProfile(codeLang);
	const orms = FORBIDDEN_ORM_IMPORTS[codeLang].join(', ');
	const samplePath = samplePersistenceFilePath(cfg, codeLang);

	if (uiLang === 'es') {
		return `Actúa como arquitecto DDD senior en ${profile.label}. Genera un dataset en formato JSONL (${cfg.datasetSize} ejemplos) para entrenar un modelo pequeño en Persistence y Repositories en Arquitectura Hexagonal.

## Contrato arquitectónico obligatorio
- Lenguaje: ${profile.label} (ruta de adaptador de ejemplo: ${samplePath})
- Glob de adaptadores de persistencia: ${cfg.folderGlob}
- Ubicación del puerto Repository: ${cfg.repositoryPortLocation === 'domain-ports' ? 'domain/ports/' : 'raíz de domain/'}
- Estrategia de persistencia: ${cfg.persistenceStrategy}
- Estilo de hidratación: ${cfg.hydrationStyle === 'primitives-snapshot' ? 'Order.fromPrimitives(row) / order.toPrimitives() sin emitir eventos al reconstruir.' : 'OrderPersistenceMapper dedicado en secondary-adapters/persistence/ traduciendo entidad de persistencia <-> Aggregate.'}
- Contrato de lectura: ${cfg.collectionContract === 'find-or-throw' ? 'getById() lanza OrderNotFoundError + findById() devuelve null/opcional.' : 'findById() devuelve null/opcional; el Use Case decide cómo responder.'}
- Regla PER-001 (no-orm-in-domain): ${cfg.forbidOrmInDomain ? 'OBLIGATORIA —' : 'Recomendada —'} domain/ nunca importa ORMs ni drivers (${orms}) ni declara anotaciones @Entity/@Table.
- Regla PER-002 (one-repo-per-aggregate): un Repository por Aggregate Root (nunca para Entities hijas), sin devolver QueryBuilder ni tipos de BD.
${cfg.includeUnitTests ? `- Tests: incluye un test de contrato con ${profile.testRunner} (InMemoryOrderRepository + test de integración del adaptador) verificando round-trip save -> findById sin re-emitir eventos.` : ''}

## Formato de cada línea JSONL
{"messages":[{"role":"system","content":"..."},{"role":"user","content":"..."},{"role":"assistant","content":"..."}]}`;
	}

	return `Act as a senior DDD architect in ${profile.label}. Generate a JSONL dataset (${cfg.datasetSize} examples) to fine-tune a small model on Persistence and Repositories in Hexagonal Architecture.

## Mandatory architectural contract
- Language: ${profile.label} (sample adapter path: ${samplePath})
- Persistence adapters glob: ${cfg.folderGlob}
- Repository port location: ${cfg.repositoryPortLocation === 'domain-ports' ? 'domain/ports/' : 'domain/ root'}
- Persistence strategy: ${cfg.persistenceStrategy}
- Hydration style: ${cfg.hydrationStyle === 'primitives-snapshot' ? 'Order.fromPrimitives(row) / order.toPrimitives() without recording events on reconstitution.' : 'Dedicated OrderPersistenceMapper in secondary-adapters/persistence/ translating persistence record <-> Aggregate.'}
- Lookup contract: ${cfg.collectionContract === 'find-or-throw' ? 'getById() throws OrderNotFoundError + findById() returns nullable/optional.' : 'findById() returns nullable/optional; the Use Case decides how to handle absence.'}
- Rule PER-001 (no-orm-in-domain): ${cfg.forbidOrmInDomain ? 'MANDATORY —' : 'Recommended —'} domain/ never imports ORMs or DB drivers (${orms}) and never carries @Entity/@Table annotations.
- Rule PER-002 (one-repo-per-aggregate): one Repository per Aggregate Root (never child Entities), never returning QueryBuilder or DB row types.
${cfg.includeUnitTests ? `- Tests: include a ${profile.testRunner} contract test (InMemoryOrderRepository + adapter integration test) verifying save -> findById round-trip without re-emitting domain events.` : ''}

## JSONL line format
{"messages":[{"role":"system","content":"..."},{"role":"user","content":"..."},{"role":"assistant","content":"..."}]}`;
}

export function generatePersistenceArchTest(
	cfg: PersistenceSpecConfig,
	_uiLang: 'en' | 'es',
	codeLang: BlueprintLanguage = 'ts'
): string {
	const orms = FORBIDDEN_ORM_IMPORTS[codeLang];

	if (codeLang === 'php') {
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
            ->because('PER-001 (no-orm-in-domain): Persistence models and ORM mappings belong strictly in secondary-adapters/persistence/.');
    }
}
`;
	}

	if (codeLang === 'kotlin') {
		const list = orms.map((s) => `        "${s}"`).join(',\n');
		return `package tests.architecture

import com.lemonappdev.konsist.api.Konsist
import com.lemonappdev.konsist.api.verify.assertFalse
import org.junit.jupiter.api.Test

class PersistenceArchTest {
    private val forbiddenOrms = listOf(
${list}
    )

    @Test
    fun \`PER-001 no-orm-in-domain domain classes never import JPA Hibernate or DB libs\`() {
        Konsist.scopeFromProject()
            .files
            .filter { it.path.contains("/domain/") }
            .assertFalse { file ->
                file.imports.any { imp -> forbiddenOrms.any { orm -> imp.name.startsWith(orm) } }
            }
    }

    @Test
    fun \`PER-001 domain classes never carry @Entity or @Table annotations\`() {
        val forbidden = setOf("Entity", "Table", "Document", "Column")
        Konsist.scopeFromProject()
            .classes()
            .filter { it.containingFile.path.contains("/domain/") }
            .assertFalse { cls ->
                cls.annotations.any { it.name in forbidden }
            }
    }
}
`;
	}

	// TypeScript
	const ormArray = JSON.stringify(orms, null, 2);

	if (cfg.testMode === 'dataset-filter') {
		return `// Standalone AST Dataset Filter for 09 · Persistence & Repositories
// Validates JSONL outputs against PER-001 (no-orm-in-domain) and PER-002 (no-persistence-types-in-repo-port).
import ts from 'typescript';

const FORBIDDEN_ORMS = new Set(${ormArray});
const FORBIDDEN_DECORATORS = new Set(['Entity', 'Table', 'Column', 'PrimaryGeneratedColumn', 'Schema']);

export function validatePersistenceSample(code, filePath) {
  const sf = ts.createSourceFile(filePath, code, ts.ScriptTarget.Latest, true);
  const errors = [];
  const isDomain = /\\/domain\\//.test(filePath);

  function visit(node) {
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

const FORBIDDEN_ORMS = ${ormArray};
const FORBIDDEN_DECORATORS = new Set(['Entity', 'Table', 'Column', 'PrimaryGeneratedColumn', 'Schema']);

describe('09 · Persistence & Repositories Architecture Rules', () => {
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

  it('PER-002 (no-framework-types-in-repo-port): Repository ports in domain/ never return ORM/QueryBuilder/Page types', () => {
    const repoFiles = globSync('src/**/domain/**/*repository*.ts', { ignore: ['**/*.spec.ts', '**/*.test.ts'] });
    const forbiddenReturnTypes = /\\b(QueryBuilder|SelectQueryBuilder|PrismaPromise|Document|Model|Page|Pageable)\\b/;
    const violations: string[] = [];

    for (const file of repoFiles) {
      const content = fs.readFileSync(file, 'utf8');
      if (forbiddenReturnTypes.test(content)) {
        violations.push(\`\${file} leaks framework/ORM return type in Repository port\`);
      }
    }

    expect(violations).toEqual([]);
  });
});
`;
}
