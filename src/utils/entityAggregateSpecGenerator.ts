import type { EntityAggregateBlueprint } from './architectureBlueprint';

export type EntityAggregateSpecConfig = Omit<EntityAggregateBlueprint, 'updatedAt'>;

export const DEFAULT_ENTITY_SPEC: EntityAggregateSpecConfig = {
	folderGlob: '**/domain/entities/**',
	folderCustom: false,
	fileNaming: 'kebab',
	blockInfraApp: true,
	noRawPrimitives: true,
	idStrategy: 'uuid-v7',
	exceptionsFolder: '../exceptions/',
	eventsFolder: '../events/',
	valueObjectsFolder: '../value-objects/',
	construction: 'private-factory',
	mutationStyle: 'behavior-methods',
	domainEvents: 'record-pull',
	inheritance: 'aggregate-root-base',
	errorHandling: 'domain-error',
	requireToPrimitives: true,
	requireIdEquals: true,
	scenarios: ['lifecycle', 'child-entities', 'invariants', 'domain-events', 'reconstitution', 'id-equality'],
	promptStyles: ['direct', 'spec', 'refactor'],
	includeUnitTests: true,
	datasetSize: '500',
	testMode: 'ts-archunit',
};

const FILE_NAMING_EXAMPLE: Record<EntityAggregateSpecConfig['fileNaming'], string> = {
	kebab: 'order.ts',
	'kebab-entity': 'order.entity.ts',
	pascal: 'Order.ts',
};

const FILE_NAMING_REGEX_SRC: Record<EntityAggregateSpecConfig['fileNaming'], string> = {
	kebab: '^[a-z][a-z0-9]*(?:-[a-z0-9]+)*\\.ts$',
	'kebab-entity': '^[a-z][a-z0-9]*(?:-[a-z0-9]+)*\\.(?:entity|aggregate)\\.ts$',
	pascal: '^[A-Z][A-Za-z0-9]*\\.ts$',
};

const ID_STRATEGY_LABEL: Record<EntityAggregateSpecConfig['idStrategy'], { en: string; es: string }> = {
	'uuid-v7': { en: 'UUIDv7 (time-ordered, client-generated)', es: 'UUIDv7 (ordenable por tiempo, generado en aplicación/dominio)' },
	'uuid-v4': { en: 'UUIDv4 (random, client-generated)', es: 'UUIDv4 (aleatorio, generado en aplicación/dominio)' },
	ulid: { en: 'ULID (lexicographically sortable)', es: 'ULID (ordenable lexicográficamente)' },
	'custom-id': { en: 'Natural business key or DB sequence (e.g. ORD-2026-0042)', es: 'ID natural de negocio o secuencia de BD (ej. ORD-2026-0042)' },
};

export function sampleEntityFilePath(cfg: EntityAggregateSpecConfig): string {
	const dir = cfg.folderGlob
		.replace(/^\*\*\//, 'src/')
		.replace(/\/\*\*$/, '')
		.replace(/\*+/g, 'ordering');
	return `${dir}/${FILE_NAMING_EXAMPLE[cfg.fileNaming]}`;
}

export function generateEntitySignaturePreview(cfg: EntityAggregateSpecConfig, lang: string): string {
	const es = lang === 'es';
	const pathHeader = `// ${sampleEntityFilePath(cfg)}`;
	const voBase = cfg.valueObjectsFolder.endsWith('/') ? cfg.valueObjectsFolder : `${cfg.valueObjectsFolder}/`;
	const excBase = cfg.exceptionsFolder.endsWith('/') ? cfg.exceptionsFolder : `${cfg.exceptionsFolder}/`;
	const evtBase = cfg.eventsFolder.endsWith('/') ? cfg.eventsFolder : `${cfg.eventsFolder}/`;

	const imports: string[] = [];
	if (cfg.inheritance === 'aggregate-root-base') {
		imports.push(`import { AggregateRoot } from '../aggregate-root.js';`);
	}
	if (cfg.errorHandling === 'result') {
		imports.push(`import { Result } from '../result.js';`);
	}
	if (cfg.noRawPrimitives) {
		imports.push(`import { OrderId } from '${voBase}order-id.js';`);
		imports.push(`import { OrderStatus } from '${voBase}order-status.js';`);
		imports.push(`import { Money } from '${voBase}money.js';`);
	}
	imports.push(`import { OrderCannotBeConfirmedError } from '${excBase}order-cannot-be-confirmed-error.js';`);
	if (cfg.domainEvents !== 'none') {
		imports.push(`import { DomainEvent } from '${evtBase}domain-event.js';`);
		imports.push(`import { OrderConfirmed } from '${evtBase}order-confirmed.js';`);
	}

	const idType = cfg.noRawPrimitives ? 'OrderId' : 'string';
	const statusType = cfg.noRawPrimitives ? 'OrderStatus' : `'draft' | 'confirmed' | 'cancelled'`;
	const totalType = cfg.noRawPrimitives ? 'Money' : 'number';
	const idRead = cfg.noRawPrimitives ? 'this._id.value' : 'this._id';
	const statusRead = cfg.noRawPrimitives ? 'this._status.value' : 'this._status';
	const totalRead = cfg.noRawPrimitives ? 'this._total.amount' : 'this._total';
	const idEqualsExpr = cfg.noRawPrimitives ? 'this._id.equals(other._id)' : 'this._id === other._id';

	const classDecl =
		cfg.inheritance === 'aggregate-root-base'
			? 'export class Order extends AggregateRoot {'
			: 'export class Order {';

	const eventsField =
		cfg.domainEvents === 'record-pull' && cfg.inheritance === 'standalone'
			? '  private _domainEvents: DomainEvent[] = [];\n'
			: '';

	const readonlyMod = cfg.mutationStyle === 'immutable-return' ? 'readonly ' : '';
	const ctorScope = cfg.construction === 'private-factory' ? 'private' : 'public';
	const superLine = cfg.inheritance === 'aggregate-root-base' ? '\n    super();' : '';

	const ctorBlock = `${eventsField}  ${ctorScope} constructor(
    private readonly _id: ${idType},
    private ${readonlyMod}_status: ${statusType},
    private readonly _total: ${totalType},
  ) {${superLine}
  }`;

	const draftStatus = cfg.noRawPrimitives ? 'OrderStatus.draft()' : `'draft'`;
	const confirmedStatus = cfg.noRawPrimitives ? 'OrderStatus.confirmed()' : `'confirmed'`;
	const isDraftCheck = cfg.noRawPrimitives ? '!this._status.isDraft()' : `this._status !== 'draft'`;

	const createBlock =
		cfg.construction === 'private-factory'
			? `  public static create(id: ${idType}, total: ${totalType}): Order {
    return new Order(id, ${draftStatus}, total);
  }

  // ${es ? 'Reconstitución desde persistencia: NUNCA emite eventos' : 'Reconstitution from persistence: NEVER records events'}
  public static fromPrimitives(data: { id: string; status: string; total: number }): Order {
    return new Order(
      ${cfg.noRawPrimitives ? 'OrderId.fromData(data.id)' : 'data.id'},
      ${cfg.noRawPrimitives ? 'OrderStatus.fromData(data.status)' : `data.status as 'draft' | 'confirmed' | 'cancelled'`},
      ${cfg.noRawPrimitives ? 'Money.fromData(data.total)' : 'data.total'},
    );
  }`
			: '';

	let confirmBlock = '';
	if (cfg.mutationStyle === 'immutable-return') {
		if (cfg.errorHandling === 'result') {
			const retType =
				cfg.domainEvents === 'return-events'
					? 'Result<{ order: Order; events: DomainEvent[] }, OrderCannotBeConfirmedError>'
					: 'Result<Order, OrderCannotBeConfirmedError>';
			const okVal =
				cfg.domainEvents === 'return-events'
					? '{ order: next, events: [new OrderConfirmed(this._id)] }'
					: 'next';
			const recordLine =
				cfg.domainEvents === 'record-pull' ? '\n    next.record(new OrderConfirmed(this._id));' : '';
			confirmBlock = `  public confirm(): ${retType} {
    if (${isDraftCheck}) {
      return Result.fail(new OrderCannotBeConfirmedError(${idRead}));
    }
    const next = new Order(this._id, ${confirmedStatus}, this._total);${recordLine}
    return Result.ok(${okVal});
  }`;
		} else {
			const retType =
				cfg.domainEvents === 'return-events' ? '{ order: Order; events: DomainEvent[] }' : 'Order';
			const retVal =
				cfg.domainEvents === 'return-events'
					? '{ order: next, events: [new OrderConfirmed(this._id)] }'
					: 'next';
			const recordLine =
				cfg.domainEvents === 'record-pull' ? '\n    next.record(new OrderConfirmed(this._id));' : '';
			confirmBlock = `  public confirm(): ${retType} {
    if (${isDraftCheck}) {
      throw new OrderCannotBeConfirmedError(${idRead});
    }
    const next = new Order(this._id, ${confirmedStatus}, this._total);${recordLine}
    return ${retVal};
  }`;
		}
	} else {
		if (cfg.errorHandling === 'result') {
			const retType =
				cfg.domainEvents === 'return-events'
					? 'Result<DomainEvent[], OrderCannotBeConfirmedError>'
					: 'Result<void, OrderCannotBeConfirmedError>';
			const okVal = cfg.domainEvents === 'return-events' ? '[new OrderConfirmed(this._id)]' : 'undefined';
			const recordLine =
				cfg.domainEvents === 'record-pull' ? '\n    this.record(new OrderConfirmed(this._id));' : '';
			confirmBlock = `  public confirm(): ${retType} {
    if (${isDraftCheck}) {
      return Result.fail(new OrderCannotBeConfirmedError(${idRead}));
    }
    this._status = ${confirmedStatus};${recordLine}
    return Result.ok(${okVal});
  }`;
		} else {
			const retType = cfg.domainEvents === 'return-events' ? 'DomainEvent[]' : 'void';
			const recordOrReturn =
				cfg.domainEvents === 'record-pull'
					? '\n    this.record(new OrderConfirmed(this._id));'
					: cfg.domainEvents === 'return-events'
						? '\n    return [new OrderConfirmed(this._id)];'
						: '';
			confirmBlock = `  public confirm(): ${retType} {
    if (${isDraftCheck}) {
      throw new OrderCannotBeConfirmedError(${idRead});
    }
    this._status = ${confirmedStatus};${recordOrReturn}
  }`;
		}
	}

	const pullBlock =
		cfg.domainEvents === 'record-pull' && cfg.inheritance === 'standalone'
			? `  protected record(event: DomainEvent): void {
    this._domainEvents.push(event);
  }

  public pullDomainEvents(): DomainEvent[] {
    const events = [...this._domainEvents];
    this._domainEvents = [];
    return events;
  }`
			: '';

	const equalsBlock = cfg.requireIdEquals
		? `  public equals(other: Order): boolean {
    return other instanceof Order && ${idEqualsExpr};
  }`
		: '';

	const toPrimitivesBlock = cfg.requireToPrimitives
		? `  public toPrimitives(): { id: string; status: string; total: number } {
    return { id: ${idRead}, status: ${statusRead}, total: ${totalRead} };
  }`
		: '';

	const parts = [
		pathHeader,
		imports.join('\n'),
		'',
		classDecl,
		ctorBlock,
		createBlock,
		confirmBlock,
		pullBlock,
		equalsBlock,
		toPrimitivesBlock,
		'}',
	].filter(Boolean);

	return parts.join('\n\n').replace(`${pathHeader}\n\n`, `${pathHeader}\n`);
}

export function generateEntityDatasetPrompt(cfg: EntityAggregateSpecConfig, lang: string): string {
	const es = lang === 'es';
	const scenarioCatalog: Record<string, { en: string; es: string }> = {
		lifecycle: {
			en: 'State machine transitions (Draft -> Confirmed -> Shipped -> Cancelled with guarded transitions)',
			es: 'Transiciones de estado (Draft -> Confirmed -> Shipped -> Cancelled con invariantes)',
		},
		'child-entities': {
			en: 'Aggregate Root owning child Entities (e.g. Order -> OrderLine, Cart -> CartItem) without leaking mutable collections',
			es: 'Aggregate Root gestionando Entities hijas (Order -> OrderLine, Cart -> CartItem) sin exponer colecciones mutables',
		},
		invariants: {
			en: 'Multi-field business invariants (max items, budget caps, overlapping date ranges)',
			es: 'Invariantes multi-campo (máximo de líneas, límites de importe, solapamiento de fechas)',
		},
		'domain-events': {
			en: 'Recording past-tense Domain Events on state transitions (OrderConfirmed, SubscriptionRenewed)',
			es: 'Registro de Domain Events en pasado al cambiar de estado (OrderConfirmed, SubscriptionRenewed)',
		},
		reconstitution: {
			en: 'Reconstitution from persistence via fromPrimitives() WITHOUT emitting domain events',
			es: 'Reconstitución desde persistencia con fromPrimitives() SIN emitir eventos de dominio',
		},
		'id-equality': {
			en: 'Identity-based equality equals(other) comparing ONLY the entity ID',
			es: 'Igualdad por identidad equals(other) comparando ÚNICAMENTE el ID de la entidad',
		},
	};

	const activeScenarios = (cfg.scenarios.length ? cfg.scenarios : ['lifecycle', 'invariants'])
		.map((s) => `- ${scenarioCatalog[s]?.[es ? 'es' : 'en'] ?? s}`)
		.join('\n');

	const styleMap: Record<string, { en: string; es: string }> = {
		direct: { en: 'Direct implementation request', es: 'Petición directa de implementación' },
		spec: { en: 'Business Rule (BR-*) & Invariant (INV-*) specification', es: 'Especificación con Reglas de Negocio (BR-*) e Invariantes (INV-*)' },
		refactor: { en: 'Refactor from anemic ORM entity (TypeORM/Prisma class with setters)', es: 'Refactor desde entidad anémica de ORM (clase TypeORM/Prisma con setters)' },
	};
	const activeStyles = (cfg.promptStyles.length ? cfg.promptStyles : ['direct', 'spec'])
		.map((s) => `- ${styleMap[s]?.[es ? 'es' : 'en'] ?? s}`)
		.join('\n');

	const idDesc = ID_STRATEGY_LABEL[cfg.idStrategy][es ? 'es' : 'en'];

	if (es) {
		return `Eres un arquitecto DDD experto en TypeScript. Genera un dataset sintético en formato JSONL (${cfg.datasetSize} ejemplos) para hacer fine-tuning de un modelo local especializado en **Entities y Aggregate Roots**.

## Contrato arquitectónico obligatorio (verificado por AST)
- **Ubicación:** \`${cfg.folderGlob}\` (naming: \`${cfg.fileNaming}\`, ej. \`${FILE_NAMING_EXAMPLE[cfg.fileNaming]}\`).
- **Fronteras de imports:** CERO imports desde \`infrastructure/\`, \`application/\`, \`interfaces/\`, \`primary-adapters/\`, \`secondary-adapters/\` ni \`repositories/\`.
- **Identidad:** ${idDesc}.
- **Primitivos crudos:** ${cfg.noRawPrimitives ? 'PROHIBIDOS en propiedades y parámetros del constructor — usar Value Objects dedicados.' : 'Permitidos solo en atributos internos si se validan en la frontera.'}
- **Construcción:** ${cfg.construction === 'private-factory' ? '`private constructor` + factorías estáticas `create()` y `fromPrimitives()` (esta última NUNCA registra eventos).' : '`public constructor` con validación de invariantes.'}
- **Mutación y encapsulación:** ${cfg.mutationStyle === 'behavior-methods' ? 'Tell, don\'t ask — CERO setters públicos (`set ...`); solo métodos de comportamiento con lenguaje ubicuo.' : 'Estilo inmutable — los métodos de comportamiento devuelven una nueva instancia y las propiedades son `private readonly`.'}
- **Domain Events:** ${cfg.domainEvents === 'record-pull' ? 'Registrar eventos con `record(event)` y exponer `pullDomainEvents(): DomainEvent[]` que vacía la cola.' : cfg.domainEvents === 'return-events' ? 'Devolver los eventos junto al resultado de cada operación de negocio.' : 'Sin emisión de eventos desde la entidad.'}
- **Herencia:** ${cfg.inheritance === 'aggregate-root-base' ? 'Extender `AggregateRoot`.' : 'Clase independiente sin herencia obligatoria.'}
- **Errores:** ${cfg.errorHandling === 'result' ? 'Devolver `Result<T, DomainError>` sin lanzar `throw`.' : 'Lanzar excepciones tipadas de dominio (`throw new ...Error()`).'}${cfg.requireToPrimitives ? '\n- **Serialización:** Exigir `toPrimitives()` para hidratar persistencia sin exponer estado mutable.' : ''}${cfg.requireIdEquals ? '\n- **Igualdad:** Exigir `equals(other): boolean` comparando únicamente identidad.' : ''}

## Escenarios a cubrir
${activeScenarios}

## Variedad de prompts de entrada
${activeStyles}

## Anti-patrones estrictamente prohibidos
- Modelos anémicos con getters/setters públicos para cada propiedad.
- Decoradores de ORM (\`@Entity()\`, \`@Column()\`, Prisma types) dentro de \`domain/\`.
- Emitir Domain Events dentro de \`fromPrimitives()\`.
- Exponer arrays mutables de entidades hijas (devolver copia o \`ReadonlyArray\`).

## Formato de salida (JSONL — 1 objeto JSON por línea)
\`\`\`json
{"messages":[{"role":"system","content":"..."},{"role":"user","content":"..."},{"role":"assistant","content":"\`\`\`ts\\n// ${sampleEntityFilePath(cfg)}\\n...\\n\`\`\`"}]${cfg.includeUnitTests ? ',"tests":"...vitest..."' : ''}}
\`\`\``;
	}

	return `You are a senior DDD TypeScript architect. Generate a synthetic JSONL dataset (${cfg.datasetSize} examples) to fine-tune a local model specialized in **Entities and Aggregate Roots**.

## Mandatory Architectural Contract (AST-verified)
- **Location:** \`${cfg.folderGlob}\` (naming: \`${cfg.fileNaming}\`, e.g. \`${FILE_NAMING_EXAMPLE[cfg.fileNaming]}\`).
- **Import boundaries:** ZERO imports from \`infrastructure/\`, \`application/\`, \`interfaces/\`, \`primary-adapters/\`, \`secondary-adapters/\`, or \`repositories/\`.
- **Identity:** ${idDesc}.
- **Raw primitives:** ${cfg.noRawPrimitives ? 'FORBIDDEN in properties and constructor parameters — wrap in dedicated Value Objects.' : 'Allowed internally only when guarded at boundaries.'}
- **Construction:** ${cfg.construction === 'private-factory' ? '`private constructor` + static factories `create()` and `fromPrimitives()` (reconstitution NEVER records events).' : '`public constructor` with invariant guards.'}
- **Mutation & encapsulation:** ${cfg.mutationStyle === 'behavior-methods' ? 'Tell, don\'t ask — ZERO public setters (`set ...`); intent-revealing behavior methods only.' : 'Immutable style — behavior methods return a new instance and all fields are `private readonly`.'}
- **Domain Events:** ${cfg.domainEvents === 'record-pull' ? 'Record events via `record(event)` and expose `pullDomainEvents(): DomainEvent[]` clearing the buffer.' : cfg.domainEvents === 'return-events' ? 'Return emitted events alongside the method result.' : 'No event recording on the entity.'}
- **Inheritance:** ${cfg.inheritance === 'aggregate-root-base' ? 'Extend `AggregateRoot`.' : 'Standalone class without mandatory base class.'}
- **Errors:** ${cfg.errorHandling === 'result' ? 'Return `Result<T, DomainError>` instead of throwing.' : 'Throw typed Domain Errors (`throw new ...Error()`).'}${cfg.requireToPrimitives ? '\n- **Serialization:** Require `toPrimitives()` for persistence mapping without leaking mutable state.' : ''}${cfg.requireIdEquals ? '\n- **Equality:** Require identity-based `equals(other): boolean`.' : ''}

## Scenarios to cover
${activeScenarios}

## Input prompt styles
${activeStyles}

## Strictly forbidden anti-patterns
- Anemic models with public setters for every property.
- ORM decorators (\`@Entity()\`, \`@Column()\`, Prisma types) inside \`domain/\`.
- Recording Domain Events inside \`fromPrimitives()\`.
- Exposing mutable child entity arrays (return a copy or \`ReadonlyArray\`).

## Output format (JSONL — 1 JSON object per line)
\`\`\`json
{"messages":[{"role":"system","content":"..."},{"role":"user","content":"..."},{"role":"assistant","content":"\`\`\`ts\\n// ${sampleEntityFilePath(cfg)}\\n...\\n\`\`\`"}]${cfg.includeUnitTests ? ',"tests":"...vitest..."' : ''}}
\`\`\``;
}

export function generateEntityArchTestTsArchUnit(cfg: EntityAggregateSpecConfig, lang: string): string {
	const es = lang === 'es';
	const fileRegex = FILE_NAMING_REGEX_SRC[cfg.fileNaming];

	return `// tests/unit/architecture/entities-and-aggregates.arch.test.ts
// ${es ? 'ADR ejecutable para Entities y Aggregate Roots (Vitest + @nielspeter/ts-archunit + TS Compiler API)' : 'Executable ADR for Entities & Aggregate Roots (Vitest + @nielspeter/ts-archunit + TS Compiler API)'}
import { describe, it, expect } from 'vitest';
import { filesOfProject } from '@nielspeter/ts-archunit';
import ts from 'typescript';
import fs from 'node:fs';
import { globSync } from 'glob';

const ENTITY_GLOB = '${cfg.folderGlob}';
const FILE_REGEX = new RegExp('${fileRegex}');
const RAW_PRIMITIVES = new Set(['string', 'number', 'boolean']);

describe('Architecture ADR — Entities & Aggregate Roots', () => {
  it('ENT-001: Entities must not depend on infrastructure, application, UI, or repositories', async () => {
    const rule = filesOfProject()
      .matchingPattern(ENTITY_GLOB)
      .shouldNot()
      .dependOnFiles()
      .matchingPattern('**/(infrastructure|application|interfaces|primary-adapters|secondary-adapters|repositories)/**');

    await expect(rule).toPassAsync();
  });

  it('ENT-002: Entity files follow naming convention (${cfg.fileNaming})', () => {
    const files = globSync(ENTITY_GLOB, { nodir: true }).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
    for (const file of files) {
      const name = file.split('/').pop() ?? '';
      expect(FILE_REGEX.test(name), \`Unexpected entity filename: \${file}\`).toBe(true);
    }
  });

  it('ENT-003..008: AST contract (encapsulation, construction, events, primitives)', () => {
    const files = globSync(ENTITY_GLOB, { nodir: true }).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
    for (const file of files) {
      const sf = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
      const classes = sf.statements.filter(ts.isClassDeclaration);
      expect(classes.length, \`\${file} must export a class\`).toBeGreaterThan(0);

      for (const cls of classes) {
        const className = cls.name?.text ?? file;

        // ENT-003: Zero public setters (Tell, don't ask)
        const setters = cls.members.filter(ts.isSetAccessorDeclaration);
        expect(setters.length, \`ENT-003: \${className} must not expose setters\`).toBe(0);

        // ENT-004: Zero ORM decorators in domain
        const decorators = ts.canHaveDecorators(cls) ? ts.getDecorators(cls) ?? [] : [];
        expect(decorators.length, \`ENT-004: \${className} must not use ORM decorators\`).toBe(0);
${
	cfg.construction === 'private-factory'
		? `
        // ENT-005: Private constructor + static factory
        const ctor = cls.members.find(ts.isConstructorDeclaration);
        const isPrivateCtor = ctor?.modifiers?.some((m) => m.kind === ts.SyntaxKind.PrivateKeyword);
        expect(isPrivateCtor, \`ENT-005: \${className} constructor must be private\`).toBe(true);`
		: ''
}${
	cfg.noRawPrimitives
		? `
        // ENT-006: No raw primitives in constructor parameters
        const ctorNode = cls.members.find(ts.isConstructorDeclaration);
        for (const param of ctorNode?.parameters ?? []) {
          const typeText = param.type?.getText(sf) ?? '';
          expect(RAW_PRIMITIVES.has(typeText), \`ENT-006: \${className} ctor param "\${param.name.getText(sf)}" uses raw primitive "\${typeText}"\`).toBe(false);
        }`
		: ''
}${
	cfg.requireToPrimitives
		? `
        // ENT-007: toPrimitives() present
        const hasToPrimitives = cls.members.some((m) => ts.isMethodDeclaration(m) && m.name.getText(sf) === 'toPrimitives');
        expect(hasToPrimitives, \`ENT-007: \${className} must implement toPrimitives()\`).toBe(true);`
		: ''
}${
	cfg.requireIdEquals
		? `
        // ENT-008: Identity equals(other) present
        const hasEquals = cls.members.some((m) => ts.isMethodDeclaration(m) && m.name.getText(sf) === 'equals');
        expect(hasEquals, \`ENT-008: \${className} must implement equals(other)\`).toBe(true);`
		: ''
}
      }
    }
  });
});
`;
}

export function generateEntityDatasetFilterScript(cfg: EntityAggregateSpecConfig, lang: string): string {
	const es = lang === 'es';
	return `// scripts/filter-entity-dataset.ts
// ${es ? 'Filtro AST standalone (TypeScript Compiler API) para validar JSONL antes del fine-tuning' : 'Standalone AST filter (TypeScript Compiler API) to validate JSONL before fine-tuning'}
// Usage: npx tsx scripts/filter-entity-dataset.ts raw.jsonl verified.jsonl rejected.jsonl
import ts from 'typescript';
import fs from 'node:fs';

const FORBIDDEN_IMPORTS = /(infrastructure|application|interfaces|primary-adapters|secondary-adapters|repositories|typeorm|prisma|mongoose)/i;
const RAW_PRIMITIVES = new Set(['string', 'number', 'boolean']);

function verifyEntityCode(code: string): string[] {
  const violations: string[] = [];
  const sf = ts.createSourceFile('entity.ts', code, ts.ScriptTarget.Latest, true);

  // ENT-000: Syntax check
  const parseDiags = (sf as unknown as { parseDiagnostics?: ts.Diagnostic[] }).parseDiagnostics ?? [];
  if (parseDiags.length > 0) violations.push('ENT-000: Syntax error');

  // ENT-001: Forbidden imports
  sf.forEachChild((node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      if (FORBIDDEN_IMPORTS.test(node.moduleSpecifier.text)) {
        violations.push(\`ENT-001: Forbidden import "\${node.moduleSpecifier.text}"\`);
      }
    }
  });

  const cls = sf.statements.find(ts.isClassDeclaration);
  if (!cls) {
    violations.push('ENT-002: Missing exported class');
    return violations;
  }

  // ENT-003: Zero setters
  if (cls.members.some(ts.isSetAccessorDeclaration)) {
    violations.push('ENT-003: Public setter detected (anemic model)');
  }

  // ENT-004: Zero ORM decorators
  if (ts.canHaveDecorators(cls) && (ts.getDecorators(cls)?.length ?? 0) > 0) {
    violations.push('ENT-004: Class decorator detected inside domain');
  }
${
	cfg.construction === 'private-factory'
		? `
  // ENT-005: Private constructor
  const ctor = cls.members.find(ts.isConstructorDeclaration);
  if (!ctor?.modifiers?.some((m) => m.kind === ts.SyntaxKind.PrivateKeyword)) {
    violations.push('ENT-005: Constructor must be private');
  }`
		: ''
}${
	cfg.noRawPrimitives
		? `
  // ENT-006: No raw primitives in constructor
  const ctorCheck = cls.members.find(ts.isConstructorDeclaration);
  for (const p of ctorCheck?.parameters ?? []) {
    const t = p.type?.getText(sf) ?? '';
    if (RAW_PRIMITIVES.has(t)) violations.push(\`ENT-006: Raw primitive "\${t}" in constructor\`);
  }`
		: ''
}${
	cfg.requireToPrimitives
		? `
  // ENT-007: toPrimitives() required
  if (!cls.members.some((m) => ts.isMethodDeclaration(m) && m.name.getText(sf) === 'toPrimitives')) {
    violations.push('ENT-007: Missing toPrimitives()');
  }`
		: ''
}${
	cfg.requireIdEquals
		? `
  // ENT-008: equals(other) required
  if (!cls.members.some((m) => ts.isMethodDeclaration(m) && m.name.getText(sf) === 'equals')) {
    violations.push('ENT-008: Missing equals(other)');
  }`
		: ''
}
  return violations;
}

const [, , inputPath, verifiedPath = 'verified.jsonl', rejectedPath = 'rejected.jsonl'] = process.argv;
if (!inputPath) {
  console.error('Usage: npx tsx scripts/filter-entity-dataset.ts <input.jsonl> [verified.jsonl] [rejected.jsonl]');
  process.exit(1);
}

const lines = fs.readFileSync(inputPath, 'utf8').split(/\\r?\\n/).filter(Boolean);
const verified: string[] = [];
const rejected: string[] = [];

for (const line of lines) {
  try {
    const row = JSON.parse(line);
    const assistant = row.messages?.find((m: { role: string }) => m.role === 'assistant')?.content ?? '';
    const match = assistant.match(/\`\`\`(?:ts|typescript)\\n([\\s\\S]*?)\`\`\`/);
    if (!match) {
      rejected.push(JSON.stringify({ ...row, violations: ['ENT-000: No TypeScript code block found'] }));
      continue;
    }
    const violations = verifyEntityCode(match[1]);
    if (violations.length === 0) verified.push(line);
    else rejected.push(JSON.stringify({ ...row, violations }));
  } catch (err) {
    rejected.push(JSON.stringify({ raw: line, violations: [\`JSON_PARSE_ERROR: \${String(err)}\`] }));
  }
}

fs.writeFileSync(verifiedPath, verified.join('\\n') + (verified.length ? '\\n' : ''));
fs.writeFileSync(rejectedPath, rejected.join('\\n') + (rejected.length ? '\\n' : ''));
console.log(\`Verified: \${verified.length} | Rejected: \${rejected.length}\`);
`;
}
