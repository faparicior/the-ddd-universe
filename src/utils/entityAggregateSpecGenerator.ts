import type { BlueprintLanguage, EntityAggregateBlueprint } from './architectureBlueprint';
import { getLanguageProfile } from './blueprintLanguages';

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

function entityFileName(cfg: EntityAggregateSpecConfig, codeLang: BlueprintLanguage): string {
	if (codeLang === 'php') return 'Order.php';
	if (codeLang === 'kotlin') return 'Order.kt';
	if (cfg.fileNaming === 'pascal') return 'Order.ts';
	if (cfg.fileNaming === 'kebab-entity') return 'order.entity.ts';
	return 'order.ts';
}

export function sampleEntityFilePath(cfg: EntityAggregateSpecConfig, codeLang: BlueprintLanguage = 'ts'): string {
	const dir = cfg.folderGlob
		.replace(/^\*\*\//, codeLang === 'kotlin' ? 'src/main/kotlin/com/acme/' : 'src/')
		.replace(/\/\*\*$/, '')
		.replace(/\*+/g, codeLang === 'php' ? 'Ordering' : 'ordering');
	return `${dir}/${entityFileName(cfg, codeLang)}`;
}

export function entityArchFilename(
	testMode: EntityAggregateSpecConfig['testMode'],
	codeLang: BlueprintLanguage = 'ts'
): string {
	if (codeLang === 'php') {
		return testMode === 'ts-archunit' ? 'EntitiesAndAggregatesArchTest.php' : 'filter-entity-dataset.php';
	}
	if (codeLang === 'kotlin') {
		return testMode === 'ts-archunit' ? 'EntitiesAndAggregatesArchTest.kt' : 'FilterEntityDataset.kt';
	}
	return testMode === 'ts-archunit' ? 'entities-and-aggregates.arch.test.ts' : 'filter-entity-dataset.ts';
}

function generatePhpEntityPreview(cfg: EntityAggregateSpecConfig, es: boolean): string {
	const pathHeader = `// ${sampleEntityFilePath(cfg, 'php')}`;
	const idType = cfg.noRawPrimitives ? 'OrderId' : 'string';
	const statusType = cfg.noRawPrimitives ? 'OrderStatus' : 'string';
	const totalType = cfg.noRawPrimitives ? 'Money' : 'int';
	const idRead = cfg.noRawPrimitives ? '$this->id->value()' : '$this->id';
	const statusRead = cfg.noRawPrimitives ? '$this->status->value()' : '$this->status';
	const totalRead = cfg.noRawPrimitives ? '$this->total->amount()' : '$this->total';
	const isDraftCheck = cfg.noRawPrimitives ? '!$this->status->isDraft()' : `$this->status !== 'draft'`;
	const draftVal = cfg.noRawPrimitives ? 'OrderStatus::draft()' : `'draft'`;
	const confirmedVal = cfg.noRawPrimitives ? 'OrderStatus::confirmed()' : `'confirmed'`;
	const readonlyKw = cfg.mutationStyle === 'immutable-return' ? 'readonly ' : '';
	const ctorScope = cfg.construction === 'private-factory' ? 'private' : 'public';
	const classDecl =
		cfg.inheritance === 'aggregate-root-base'
			? `final ${readonlyKw}class Order extends AggregateRoot`
			: `final ${readonlyKw}class Order`;

	const uses: string[] = [];
	if (cfg.inheritance === 'aggregate-root-base') uses.push('use App\\Shared\\Domain\\AggregateRoot;');
	if (cfg.noRawPrimitives) {
		uses.push('use App\\Ordering\\Domain\\ValueObjects\\OrderId;');
		uses.push('use App\\Ordering\\Domain\\ValueObjects\\OrderStatus;');
		uses.push('use App\\Ordering\\Domain\\ValueObjects\\Money;');
	}
	uses.push('use App\\Ordering\\Domain\\Exceptions\\OrderCannotBeConfirmedError;');
	if (cfg.domainEvents !== 'none') {
		uses.push('use App\\Shared\\Domain\\DomainEvent;');
		uses.push('use App\\Ordering\\Domain\\Events\\OrderConfirmed;');
	}

	const eventsField =
		cfg.domainEvents === 'record-pull' && cfg.inheritance === 'standalone'
			? '    /** @var list<DomainEvent> */\n    private array $domainEvents = [];\n\n'
			: '';

	const createBlock =
		cfg.construction === 'private-factory'
			? `    public static function create(${idType} $id, ${totalType} $total): self
    {
        return new self($id, ${draftVal}, $total);
    }

    // ${es ? 'Reconstitución desde persistencia: NUNCA emite eventos' : 'Reconstitution from persistence: NEVER records events'}
    public static function fromPrimitives(array $data): self
    {
        return new self(
            ${cfg.noRawPrimitives ? 'OrderId::create($data[\'id\'])' : '$data[\'id\']'},
            ${cfg.noRawPrimitives ? 'OrderStatus::create($data[\'status\'])' : '$data[\'status\']'},
            ${cfg.noRawPrimitives ? 'Money::fromCents($data[\'total\'])' : '$data[\'total\']'},
        );
    }`
			: '';

	let confirmBlock = '';
	if (cfg.mutationStyle === 'immutable-return') {
		const recordLine =
			cfg.domainEvents === 'record-pull' ? '\n        $next->record(new OrderConfirmed($this->id));' : '';
		confirmBlock = `    public function confirm(): self
    {
        if (${isDraftCheck}) {
            ${cfg.errorHandling === 'result' ? `return Result::fail(new OrderCannotBeConfirmedError(${idRead}));` : `throw new OrderCannotBeConfirmedError(${idRead});`}
        }
        $next = new self($this->id, ${confirmedVal}, $this->total);${recordLine}
        return $next;
    }`;
	} else {
		const retType = cfg.domainEvents === 'return-events' ? 'array' : 'void';
		const eventStmt =
			cfg.domainEvents === 'record-pull'
				? '\n        $this->record(new OrderConfirmed($this->id));'
				: cfg.domainEvents === 'return-events'
					? '\n        return [new OrderConfirmed($this->id)];'
					: '';
		confirmBlock = `    public function confirm(): ${cfg.errorHandling === 'result' ? 'Result' : retType}
    {
        if (${isDraftCheck}) {
            ${cfg.errorHandling === 'result' ? `return Result::fail(new OrderCannotBeConfirmedError(${idRead}));` : `throw new OrderCannotBeConfirmedError(${idRead});`}
        }
        $this->status = ${confirmedVal};${eventStmt}${cfg.errorHandling === 'result' ? '\n        return Result::ok();' : ''}
    }`;
	}

	const pullBlock =
		cfg.domainEvents === 'record-pull' && cfg.inheritance === 'standalone'
			? `    protected function record(DomainEvent $event): void
    {
        $this->domainEvents[] = $event;
    }

    /** @return list<DomainEvent> */
    public function pullDomainEvents(): array
    {
        $events = $this->domainEvents;
        $this->domainEvents = [];
        return $events;
    }`
			: '';

	const equalsBlock = cfg.requireIdEquals
		? `    public function equals(self $other): bool
    {
        return ${cfg.noRawPrimitives ? '$this->id->equals($other->id)' : '$this->id === $other->id'};
    }`
		: '';

	const toPrimitivesBlock = cfg.requireToPrimitives
		? `    public function toPrimitives(): array
    {
        return ['id' => ${idRead}, 'status' => ${statusRead}, 'total' => ${totalRead}];
    }`
		: '';

	return [
		pathHeader,
		'<?php\n\ndeclare(strict_types=1);\n\nnamespace App\\Ordering\\Domain\\Entities;',
		uses.join('\n'),
		`${classDecl}\n{\n${eventsField}    ${ctorScope} function __construct(\n        private readonly ${idType} $id,\n        private ${readonlyKw}${statusType} $status,\n        private readonly ${totalType} $total,\n    ) {}`,
		createBlock,
		confirmBlock,
		pullBlock,
		equalsBlock,
		toPrimitivesBlock,
		'}',
	]
		.filter(Boolean)
		.join('\n\n')
		.replace(`${pathHeader}\n\n`, `${pathHeader}\n`);
}

function generateKotlinEntityPreview(cfg: EntityAggregateSpecConfig, es: boolean): string {
	const pathHeader = `// ${sampleEntityFilePath(cfg, 'kotlin')}`;
	const idType = cfg.noRawPrimitives ? 'OrderId' : 'String';
	const statusType = cfg.noRawPrimitives ? 'OrderStatus' : 'String';
	const totalType = cfg.noRawPrimitives ? 'Money' : 'Long';
	const idRead = cfg.noRawPrimitives ? 'id.value' : 'id';
	const statusRead = cfg.noRawPrimitives ? 'status.value' : 'status';
	const totalRead = cfg.noRawPrimitives ? 'total.amount' : 'total';
	const isDraftCheck = cfg.noRawPrimitives ? '!status.isDraft()' : `status != "draft"`;
	const draftVal = cfg.noRawPrimitives ? 'OrderStatus.DRAFT' : `"draft"`;
	const confirmedVal = cfg.noRawPrimitives ? 'OrderStatus.CONFIRMED' : `"confirmed"`;
	const ctorMod = cfg.construction === 'private-factory' ? 'private constructor' : 'constructor';
	const statusMut = cfg.mutationStyle === 'immutable-return' ? 'val' : 'var';
	const superDecl = cfg.inheritance === 'aggregate-root-base' ? ' : AggregateRoot()' : '';

	const imports: string[] = [];
	if (cfg.inheritance === 'aggregate-root-base') imports.push('import com.acme.shared.domain.AggregateRoot');
	if (cfg.noRawPrimitives) {
		imports.push('import com.acme.ordering.domain.valueobjects.OrderId');
		imports.push('import com.acme.ordering.domain.valueobjects.OrderStatus');
		imports.push('import com.acme.ordering.domain.valueobjects.Money');
	}
	imports.push('import com.acme.ordering.domain.exceptions.OrderCannotBeConfirmedError');
	if (cfg.domainEvents !== 'none') {
		imports.push('import com.acme.shared.domain.DomainEvent');
		imports.push('import com.acme.ordering.domain.events.OrderConfirmed');
	}

	const eventsField =
		cfg.domainEvents === 'record-pull' && cfg.inheritance === 'standalone'
			? '    private val domainEvents = mutableListOf<DomainEvent>()'
			: '';

	const companionBlock =
		cfg.construction === 'private-factory'
			? `    companion object {
        fun create(id: ${idType}, total: ${totalType}): Order =
            Order(id, ${draftVal}, total)

        // ${es ? 'Reconstitución desde persistencia: NUNCA emite eventos' : 'Reconstitution from persistence: NEVER records events'}
        fun fromPrimitives(id: String, status: String, total: Long): Order =
            Order(${cfg.noRawPrimitives ? 'OrderId.create(id)' : 'id'}, ${cfg.noRawPrimitives ? 'OrderStatus.create(status)' : 'status'}, ${cfg.noRawPrimitives ? 'Money.fromCents(total)' : 'total'})
    }`
			: '';

	let confirmBlock = '';
	if (cfg.mutationStyle === 'immutable-return') {
		const recordLine =
			cfg.domainEvents === 'record-pull' ? '\n        next.record(OrderConfirmed(id))' : '';
		confirmBlock = `    fun confirm(): ${cfg.errorHandling === 'result' ? 'Result<Order>' : 'Order'} {
        if (${isDraftCheck}) ${cfg.errorHandling === 'result' ? `return Result.failure(OrderCannotBeConfirmedError(${idRead}))` : `throw OrderCannotBeConfirmedError(${idRead})`}
        val next = Order(id, ${confirmedVal}, total)${recordLine}
        return ${cfg.errorHandling === 'result' ? 'Result.success(next)' : 'next'}
    }`;
	} else {
		const retType =
			cfg.errorHandling === 'result'
				? 'Result<Unit>'
				: cfg.domainEvents === 'return-events'
					? 'List<DomainEvent>'
					: 'Unit';
		const eventStmt =
			cfg.domainEvents === 'record-pull'
				? '\n        record(OrderConfirmed(id))'
				: cfg.domainEvents === 'return-events'
					? '\n        return listOf(OrderConfirmed(id))'
					: '';
		confirmBlock = `    fun confirm(): ${retType} {
        if (${isDraftCheck}) ${cfg.errorHandling === 'result' ? `return Result.failure(OrderCannotBeConfirmedError(${idRead}))` : `throw OrderCannotBeConfirmedError(${idRead})`}
        status = ${confirmedVal}${eventStmt}${cfg.errorHandling === 'result' ? '\n        return Result.success(Unit)' : ''}
    }`;
	}

	const pullBlock =
		cfg.domainEvents === 'record-pull' && cfg.inheritance === 'standalone'
			? `    private fun record(event: DomainEvent) { domainEvents += event }

    fun pullDomainEvents(): List<DomainEvent> =
        domainEvents.toList().also { domainEvents.clear() }`
			: '';

	const equalsBlock = cfg.requireIdEquals
		? `    override fun equals(other: Any?): Boolean =
        this === other || (other is Order && id == other.id)

    override fun hashCode(): Int = id.hashCode()`
		: '';

	const toPrimitivesBlock = cfg.requireToPrimitives
		? `    fun toPrimitives(): Map<String, Any> =
        mapOf("id" to ${idRead}, "status" to ${statusRead}, "total" to ${totalRead})`
		: '';

	return [
		pathHeader,
		'package com.acme.ordering.domain.entities',
		imports.join('\n'),
		`class Order ${ctorMod}(\n    private val id: ${idType},\n    private ${statusMut} status: ${statusType},\n    private val total: ${totalType},\n)${superDecl} {`,
		eventsField,
		companionBlock,
		confirmBlock,
		pullBlock,
		equalsBlock,
		toPrimitivesBlock,
		'}',
	]
		.filter(Boolean)
		.join('\n\n')
		.replace(`${pathHeader}\n\n`, `${pathHeader}\n`);
}

export function generateEntitySignaturePreview(
	cfg: EntityAggregateSpecConfig,
	lang: string,
	codeLang: BlueprintLanguage = 'ts'
): string {
	const es = lang === 'es';
	if (codeLang === 'php') return generatePhpEntityPreview(cfg, es);
	if (codeLang === 'kotlin') return generateKotlinEntityPreview(cfg, es);

	const pathHeader = `// ${sampleEntityFilePath(cfg, 'ts')}`;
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
      ${cfg.noRawPrimitives ? 'OrderId.create(data.id)' : 'data.id'},
      ${cfg.noRawPrimitives ? 'OrderStatus.create(data.status)' : `data.status as 'draft' | 'confirmed' | 'cancelled'`},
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

export function generateEntityDatasetPrompt(
	cfg: EntityAggregateSpecConfig,
	lang: string,
	codeLang: BlueprintLanguage = 'ts'
): string {
	const es = lang === 'es';
	const profile = getLanguageProfile(codeLang);
	const samplePath = sampleEntityFilePath(cfg, codeLang);
	const sampleFile = entityFileName(cfg, codeLang);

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
		refactor: { en: `Refactor from anemic ORM entity (${profile.forbiddenOrms})`, es: `Refactor desde entidad anémica de ORM (${profile.forbiddenOrms})` },
	};
	const activeStyles = (cfg.promptStyles.length ? cfg.promptStyles : ['direct', 'spec'])
		.map((s) => `- ${styleMap[s]?.[es ? 'es' : 'en'] ?? s}`)
		.join('\n');

	const idDesc = ID_STRATEGY_LABEL[cfg.idStrategy][es ? 'es' : 'en'];
	const excBase = cfg.exceptionsFolder.endsWith('/') ? cfg.exceptionsFolder : `${cfg.exceptionsFolder}/`;
	const requireExternalExceptions = excBase !== './' && excBase !== '.';
	const forbiddenExcDesc =
		codeLang === 'php'
			? '`Exception`, `RuntimeException`, `InvalidArgumentException`, `LogicException`, `Error`'
			: codeLang === 'kotlin'
				? '`Exception`, `RuntimeException`, `IllegalArgumentException`, `IllegalStateException`, `Error`, `Throwable`'
				: '`Error`, `RangeError`, `TypeError`, etc.';
	const entityErrorEs =
		cfg.errorHandling === 'result'
			? 'Devolver `Result` sin lanzar excepciones.'
			: `Lanzar excepciones tipadas de dominio terminadas en \`*Error\`${requireExternalExceptions ? ` importadas desde \`${excBase}\` (sin clases \`*Error\` inline)` : ''}. Prohibido lanzar genéricas (${forbiddenExcDesc}).`;
	const entityErrorEn =
		cfg.errorHandling === 'result'
			? 'Return `Result` instead of throwing.'
			: `Throw typed Domain Errors ending with \`*Error\`${requireExternalExceptions ? ` imported from \`${excBase}\` (no inline \`*Error\` classes)` : ''}. Never throw generic built-ins (${forbiddenExcDesc}).`;

	if (es) {
		return `Eres un arquitecto DDD experto en **${profile.label}**. Genera un dataset sintético en formato JSONL (${cfg.datasetSize} ejemplos) para hacer fine-tuning de un modelo local especializado en **Entities y Aggregate Roots**.

## Contrato arquitectónico obligatorio (verificado con ${profile.archTestTool})
- **Lenguaje y ubicación:** ${profile.label} en \`${cfg.folderGlob}\` (ej. \`${sampleFile}\`).
- **Fronteras de imports:** CERO dependencias hacia \`infrastructure/\`, \`application/\`, \`interfaces/\`, \`primary-adapters/\`, \`secondary-adapters/\` ni \`repositories/\`.
- **Identidad:** ${idDesc} — envuelta en un Value Object de identidad.
- **Primitivos crudos:** ${cfg.noRawPrimitives ? 'PROHIBIDOS en propiedades y parámetros del constructor — usar Value Objects dedicados.' : 'Permitidos solo en atributos internos si se validan en la frontera.'}
- **Construcción:** ${cfg.construction === 'private-factory' ? '`private constructor` + factorías estáticas `create()` y `fromPrimitives()` (esta última reconstruye VOs validados y NUNCA registra eventos).' : '`public constructor` con validación de invariantes.'}
- **Mutación y encapsulación:** ${cfg.mutationStyle === 'behavior-methods' ? 'Tell, don\'t ask — CERO setters públicos; solo métodos de comportamiento con lenguaje ubicuo.' : 'Estilo inmutable — los métodos de comportamiento devuelven una nueva instancia.'}
- **Domain Events:** ${cfg.domainEvents === 'record-pull' ? 'Registrar eventos con `record(event)` y exponer `pullDomainEvents()` vaciando la cola.' : cfg.domainEvents === 'return-events' ? 'Devolver los eventos junto al resultado de cada operación.' : 'Sin emisión de eventos desde la entidad.'}
- **Herencia:** ${cfg.inheritance === 'aggregate-root-base' ? 'Extender `AggregateRoot`.' : 'Clase independiente sin herencia obligatoria.'}
- **Errores:** ${entityErrorEs}${cfg.requireToPrimitives ? '\n- **Serialización:** Exigir `toPrimitives()` para hidratar persistencia sin exponer estado mutable.' : ''}${cfg.requireIdEquals ? '\n- **Igualdad:** Exigir `equals()` comparando únicamente identidad.' : ''}

## Escenarios a cubrir
${activeScenarios}

## Variedad de prompts de entrada
${activeStyles}

## Anti-patrones estrictamente prohibidos
- Modelos anémicos con getters/setters públicos para cada propiedad.
- Dependencias o anotaciones de ORM (${profile.forbiddenOrms}) dentro de \`domain/\`.
- Emitir Domain Events dentro de \`fromPrimitives()\`.
- Exponer colecciones mutables de entidades hijas.

## Formato de salida (JSONL — 1 objeto JSON por línea)
\`\`\`json
{"messages":[{"role":"system","content":"..."},{"role":"user","content":"..."},{"role":"assistant","content":"\`\`\`${profile.fence}\\n// ${samplePath}\\n...\\n\`\`\`"}]${cfg.includeUnitTests ? `,"tests":"...${profile.unitTestRunner}..."` : ''}}
\`\`\``;
	}

	return `You are a senior DDD **${profile.label}** architect. Generate a synthetic JSONL dataset (${cfg.datasetSize} examples) to fine-tune a local model specialized in **Entities and Aggregate Roots**.

## Mandatory Architectural Contract (verified with ${profile.archTestTool})
- **Language & location:** ${profile.label} in \`${cfg.folderGlob}\` (e.g. \`${sampleFile}\`).
- **Import boundaries:** ZERO dependencies on \`infrastructure/\`, \`application/\`, \`interfaces/\`, \`primary-adapters/\`, \`secondary-adapters/\`, or \`repositories/\`.
- **Identity:** ${idDesc} — wrapped in an identity Value Object.
- **Raw primitives:** ${cfg.noRawPrimitives ? 'FORBIDDEN in properties and constructor parameters — wrap in dedicated Value Objects.' : 'Allowed internally only when guarded at boundaries.'}
- **Construction:** ${cfg.construction === 'private-factory' ? '`private constructor` + static factories `create()` and `fromPrimitives()` (reconstitution rebuilds validated VOs and NEVER records events).' : '`public constructor` with invariant guards.'}
- **Mutation & encapsulation:** ${cfg.mutationStyle === 'behavior-methods' ? 'Tell, don\'t ask — ZERO public setters; intent-revealing behavior methods only.' : 'Immutable style — behavior methods return a new instance.'}
- **Domain Events:** ${cfg.domainEvents === 'record-pull' ? 'Record events via `record(event)` and expose `pullDomainEvents()` clearing the buffer.' : cfg.domainEvents === 'return-events' ? 'Return emitted events alongside the method result.' : 'No event recording on the entity.'}
- **Inheritance:** ${cfg.inheritance === 'aggregate-root-base' ? 'Extend `AggregateRoot`.' : 'Standalone class without mandatory base class.'}
- **Errors:** ${entityErrorEn}${cfg.requireToPrimitives ? '\n- **Serialization:** Require `toPrimitives()` for persistence mapping without leaking mutable state.' : ''}${cfg.requireIdEquals ? '\n- **Equality:** Require identity-based `equals()`.' : ''}

## Scenarios to cover
${activeScenarios}

## Input prompt styles
${activeStyles}

## Strictly forbidden anti-patterns
- Anemic models with public setters for every property.
- ORM dependencies or attributes (${profile.forbiddenOrms}) inside \`domain/\`.
- Recording Domain Events inside \`fromPrimitives()\`.
- Exposing mutable child entity collections.

## Output format (JSONL — 1 JSON object per line)
\`\`\`json
{"messages":[{"role":"system","content":"..."},{"role":"user","content":"..."},{"role":"assistant","content":"\`\`\`${profile.fence}\\n// ${samplePath}\\n...\\n\`\`\`"}]${cfg.includeUnitTests ? `,"tests":"...${profile.unitTestRunner}..."` : ''}}
\`\`\``;
}

export type EntityPromptMode = 'assistant' | 'dataset';

export function entityPromptFilename(promptMode: EntityPromptMode = 'dataset'): string {
	return promptMode === 'assistant' ? 'entity-aggregate-assistant-prompt.txt' : 'entity-aggregate-dataset-prompt.txt';
}

export function generateEntityAssistantPrompt(
	cfg: EntityAggregateSpecConfig,
	lang: string,
	codeLang: BlueprintLanguage = 'ts'
): string {
	const es = lang === 'es';
	const profile = getLanguageProfile(codeLang);
	const samplePath = sampleEntityFilePath(cfg, codeLang);
	const idDesc = ID_STRATEGY_LABEL[cfg.idStrategy][es ? 'es' : 'en'];
	const excBase = cfg.exceptionsFolder.endsWith('/') ? cfg.exceptionsFolder : `${cfg.exceptionsFolder}/`;
	const requireExternalExceptions = excBase !== './' && excBase !== '.';
	const forbiddenExcDesc =
		codeLang === 'php'
			? '`Exception`, `RuntimeException`, `InvalidArgumentException`, `LogicException`, `Error`'
			: codeLang === 'kotlin'
				? '`Exception`, `RuntimeException`, `IllegalArgumentException`, `IllegalStateException`, `Error`, `Throwable`'
				: '`Error`, `RangeError`, `TypeError`, etc.';
	const assistantErrEs =
		cfg.errorHandling === 'result'
			? 'Devolver `Result` (prohibido `throw`).'
			: `Lanzar excepciones tipadas de dominio terminadas en \`*Error\`${requireExternalExceptions ? ` importadas desde \`${excBase}\` (sin clases \`*Error\` inline)` : ''}. Prohibido lanzar genéricas (${forbiddenExcDesc}).`;
	const assistantErrEn =
		cfg.errorHandling === 'result'
			? 'Return `Result` (no `throw`).'
			: `Throw typed Domain Errors ending with \`*Error\`${requireExternalExceptions ? ` imported from \`${excBase}\` (no inline \`*Error\` classes)` : ''}. Never throw generic built-ins (${forbiddenExcDesc}).`;

	if (es) {
		return `Actúa como un arquitecto DDD senior en **${profile.label}**. Cuando crees o refactorices cualquier **Entity** o **Aggregate Root** en este repositorio, cumple estrictamente este contrato (verificado automáticamente en CI con ${profile.archTestTool}):

## Ubicación y fronteras
- **Carpeta:** \`${cfg.folderGlob}\` (ejemplo: \`${samplePath}\`).${codeLang === 'ts' ? `\n- **Naming de archivo:** \`${cfg.fileNaming}\` (\`${entityFileName(cfg, 'ts')}\`).` : ''}
- **Imports prohibidos:** CERO dependencias hacia capas exteriores (\`application/\`, \`infrastructure/\`, \`ui/\`, \`interfaces/\`, \`primary-adapters/\`, \`secondary-adapters/\`, \`driving/\`, \`driven/\`, \`inbound/\`, \`outbound/\`), \`repositories/\`, ni ORMs/anotaciones (${profile.forbiddenOrms}).
- **Cero I/O en el Aggregate:** nunca inyectar \`*Repository\`, \`*EventBus\` ni \`*Publisher\` en el constructor; referenciar otros Aggregates solo por su Value Object de identidad.

## Contrato interno obligatorio
- **Identidad:** ${idDesc} envuelta en un Value Object tipado.
- **Primitivos crudos:** ${cfg.noRawPrimitives ? 'PROHIBIDOS en propiedades y parámetros del constructor — usar Value Objects dedicados.' : 'Permitidos solo si se validan en la frontera.'}
- **Construcción:** ${cfg.construction === 'private-factory' ? '`private constructor` + factorías estáticas `create()` y `fromPrimitives()` (la reconstitución reconstruye VOs validados y NUNCA registra eventos).' : '`public constructor` con validación de invariantes.'}
- **Mutación y encapsulación:** ${cfg.mutationStyle === 'behavior-methods' ? 'Tell, don\'t ask — CERO setters públicos; solo métodos de comportamiento en lenguaje ubicuo.' : 'Inmutable — todas las propiedades `readonly`/`val`; los métodos de comportamiento devuelven una nueva instancia.'}
- **Domain Events:** ${cfg.domainEvents === 'record-pull' ? 'Registrar eventos en pasado con `record(event)` y exponer `pullDomainEvents()`.' : cfg.domainEvents === 'return-events' ? 'Devolver los eventos emitidos junto al resultado.' : 'Sin emisión de eventos desde la entidad.'}
- **Herencia:** ${cfg.inheritance === 'aggregate-root-base' ? 'Extender `AggregateRoot`.' : 'Clase independiente (*standalone*).'}
- **Errores:** ${assistantErrEs}${cfg.requireToPrimitives ? '\n- **Serialización:** Implementar `toPrimitives()`.' : ''}${cfg.requireIdEquals ? '\n- **Igualdad:** Implementar `equals()` comparando únicamente identidad.' : ''}${cfg.includeUnitTests ? `\n- **Tests unitarios (${profile.unitTestRunner}):** cubrir transiciones de estado, invariantes, reconstitución sin eventos e igualdad por identidad.` : ''}

## Tarea
[Describe aquí la Entity o Aggregate Root que necesitas modelar o refactorizar]`;
	}

	return `Act as a senior DDD architect in **${profile.label}**. Whenever you create or refactor an **Entity** or **Aggregate Root** in this repository, strictly follow this contract (automatically enforced in CI by ${profile.archTestTool}):

## Placement & boundaries
- **Folder:** \`${cfg.folderGlob}\` (example: \`${samplePath}\`).${codeLang === 'ts' ? `\n- **File naming:** \`${cfg.fileNaming}\` (\`${entityFileName(cfg, 'ts')}\`).` : ''}
- **Forbidden imports:** ZERO dependencies on outer layers (\`application/\`, \`infrastructure/\`, \`ui/\`, \`interfaces/\`, \`primary-adapters/\`, \`secondary-adapters/\`, \`driving/\`, \`driven/\`, \`inbound/\`, \`outbound/\`), \`repositories/\`, or ORM libraries/annotations (${profile.forbiddenOrms}).
- **Zero I/O in Aggregates:** never inject \`*Repository\`, \`*EventBus\`, or \`*Publisher\` in the constructor; reference other Aggregates by typed Identity VO only.

## Mandatory internal contract
- **Identity:** ${idDesc} wrapped in a typed Identity Value Object.
- **Raw primitives:** ${cfg.noRawPrimitives ? 'FORBIDDEN in properties and constructor parameters — wrap in dedicated Value Objects.' : 'Allowed internally only when guarded at boundaries.'}
- **Construction:** ${cfg.construction === 'private-factory' ? '`private constructor` + static factories `create()` and `fromPrimitives()` (reconstitution rebuilds validated VOs and NEVER records events).' : '`public constructor` with invariant guards.'}
- **Mutation & encapsulation:** ${cfg.mutationStyle === 'behavior-methods' ? 'Tell, don\'t ask — ZERO public setters; intent-revealing behavior methods only.' : 'Immutable — all properties `readonly`/`val`; behavior methods return a new instance.'}
- **Domain Events:** ${cfg.domainEvents === 'record-pull' ? 'Record past-tense events via `record(event)` and expose `pullDomainEvents()`.' : cfg.domainEvents === 'return-events' ? 'Return emitted events alongside the result.' : 'No event recording on the entity.'}
- **Inheritance:** ${cfg.inheritance === 'aggregate-root-base' ? 'Extend `AggregateRoot`.' : 'Standalone class.'}
- **Errors:** ${assistantErrEn}${cfg.requireToPrimitives ? '\n- **Serialization:** Implement `toPrimitives()`.' : ''}${cfg.requireIdEquals ? '\n- **Equality:** Implement identity-based `equals()`.' : ''}${cfg.includeUnitTests ? `\n- **Unit tests (${profile.unitTestRunner}):** cover state transitions, invariants, event-free reconstitution, and identity equality.` : ''}

## Task
[Describe here the Entity or Aggregate Root to design or refactor]`;
}

function generatePhpArchTest(cfg: EntityAggregateSpecConfig, es: boolean): string {
	return `<?php
// tests/Architecture/EntitiesAndAggregatesArchTest.php
// ${es ? 'ADR ejecutable para Entities y Aggregate Roots con PHPat (PHPStan Architecture Test)' : 'Executable ADR for Entities & Aggregate Roots with PHPat (PHPStan Architecture Test)'}
declare(strict_types=1);

namespace Tests\\Architecture;

use PHPat\\Selector\\Selector;
use PHPat\\Test\\Builder\\Rule;
use PHPat\\Test\\PHPat;

final class EntitiesAndAggregatesArchTest
{
    public function testEntitiesDoNotDependOnOuterLayersOrOrms(): Rule
    {
        return PHPat::rule()
            ->classes(Selector::inNamespace('/\\\\Domain\\\\Entities\\\\/'))
            ->shouldNotDependOn()
            ->classes(
                Selector::inNamespace('/\\\\(Infrastructure|Application|Ui|Interfaces|PrimaryAdapters|SecondaryAdapters|Driving|Driven|Inbound|Outbound|Repositories)\\\\/'),
                Selector::inNamespace('Doctrine\\ORM'),
                Selector::inNamespace('Illuminate\\Database\\Eloquent'),
            )
            ->because('ENT-001/ENT-004: Domain entities must stay framework- and ORM-free.');
    }

    public function testEntitiesAreFinal(): Rule
    {
        return PHPat::rule()
            ->classes(Selector::inNamespace('/\\\\Domain\\\\Entities\\\\/'))
            ->shouldBeFinal()
            ->because('ENT-003: Prefer composition over inheritance in Domain entities.');
    }
${
	cfg.inheritance === 'aggregate-root-base'
		? `
    public function testAggregateRootsExtendBaseClass(): Rule
    {
        return PHPat::rule()
            ->classes(Selector::inNamespace('/\\\\Domain\\\\Entities\\\\/'))
            ->shouldExtend()
            ->classes(Selector::classname('App\\Shared\\Domain\\AggregateRoot'))
            ->because('ENT-005: Aggregate roots share event recording via AggregateRoot.');
    }`
		: ''
}
}

// Companion PHPUnit Reflection/AST contract (method-level rules beyond PHPat):
// ENT-005 (${cfg.construction}): ${cfg.construction === 'private-factory' ? 'private __construct + static create() & fromPrimitives() (never calling record())' : 'public __construct'}
${cfg.noRawPrimitives ? '// ENT-006: Zero raw primitives (string/int/float/bool) in constructor parameters\n' : ''}${cfg.requireToPrimitives ? '// ENT-007: public toPrimitives() required\n' : ''}${cfg.requireIdEquals ? '// ENT-008: public equals(self $other): bool required (identity equality)\n' : ''}// ENT-009: Zero Repository, EventBus, or Publisher injected in constructor
// ENT-010 (${cfg.errorHandling}): ${cfg.errorHandling === 'result' ? 'Return Result instead of throwing' : 'Throw typed domain *Error exceptions (forbid generic Exception, RuntimeException, InvalidArgumentException, LogicException, Error, TypeError, ValueError)'}
${cfg.domainEvents === 'record-pull' && cfg.inheritance === 'standalone' ? '// ENT-011: public pullDomainEvents() required\n' : cfg.domainEvents === 'none' ? '// ENT-011: Zero record() calls or DomainEvent imports\n' : ''}
`;
}

function generateKotlinArchTest(cfg: EntityAggregateSpecConfig, es: boolean): string {
	return `// src/test/kotlin/com/acme/architecture/EntitiesAndAggregatesArchTest.kt
// ${es ? 'ADR ejecutable para Entities y Aggregate Roots con Konsist + JUnit 5' : 'Executable ADR for Entities & Aggregate Roots with Konsist + JUnit 5'}
package com.acme.architecture

import com.lemonappdev.konsist.api.Konsist
import com.lemonappdev.konsist.api.ext.list.withPackage
import com.lemonappdev.konsist.api.verify.assertFalse
import com.lemonappdev.konsist.api.verify.assertTrue
import org.junit.jupiter.api.Test

class EntitiesAndAggregatesArchTest {
    private val entities = Konsist.scopeFromProduction()
        .classes()
        .withPackage("..domain.entities..")

    @Test
    fun \`ENT-001 & ENT-004 entities have no outer-layer or ORM imports\`() {
        val forbidden = listOf(
            ".infrastructure.", ".application.", ".ui.", ".interfaces.",
            ".primaryadapters.", ".secondaryadapters.", ".driving.", ".driven.",
            ".inbound.", ".outbound.", ".repositories."
        )
        entities.assertFalse { cls ->
            cls.containingFile.imports.any { imp ->
                forbidden.any { imp.name.contains(it) } ||
                    imp.name.startsWith("jakarta.persistence.") ||
                    imp.name.startsWith("org.hibernate.")
            }
        }
    }

    @Test
    fun \`ENT-003 entities expose zero public mutable properties (Tell, don't ask)\`() {
        entities.assertTrue { cls ->
            cls.properties().none { ${cfg.mutationStyle === 'immutable-return' ? 'it.hasVarModifier' : 'it.hasVarModifier && it.hasPublicOrDefaultModifier'} }
        }
    }

    @Test
    fun \`ENT-009 aggregates never inject Repository or EventBus\`() {
        val ioSuffixes = Regex("""(Repository|EventBus|Publisher)$""")
        entities.assertTrue { cls ->
            cls.primaryConstructor?.parameters?.none { ioSuffixes.containsMatchIn(it.type.name) } ?: true
        }
    }${
	cfg.inheritance === 'aggregate-root-base'
		? `

    @Test
    fun \`ENT-005 aggregate roots extend AggregateRoot\`() {
        entities.assertTrue { cls -> cls.hasParentWithName("AggregateRoot") }
    }`
		: ''
}${
	cfg.errorHandling === 'result'
		? `

    @Test
    fun \`ENT-010 entities return Result instead of throwing\`() {
        entities.assertFalse { cls -> cls.text.contains(Regex("""\\bthrow\\s+""")) }
    }`
		: ''
}
${
	cfg.construction === 'private-factory'
		? `
    @Test
    fun \`ENT-005 entities use private constructor + companion factory (fromPrimitives without record)\`() {
        entities.assertTrue { cls ->
            val hasPrivateCtor = cls.primaryConstructor?.hasPrivateModifier == true
            val companion = cls.objects().firstOrNull { it.hasCompanionModifier }
            val hasCreate = companion?.functions()?.any { it.name == "create" } == true
            val fromPrim = companion?.functions()?.firstOrNull { it.name == "fromPrimitives" }
            val fromPrimClean = fromPrim != null && !fromPrim.text.contains("record(")
            hasPrivateCtor && hasCreate && fromPrimClean
        }
    }`
		: ''
}${
	cfg.domainEvents === 'record-pull' && cfg.inheritance === 'standalone'
		? `

    @Test
    fun \`ENT-011 standalone record-pull entities expose pullDomainEvents()\`() {
        entities.assertTrue { cls -> cls.functions().any { it.name == "pullDomainEvents" } }
    }`
		: cfg.domainEvents === 'none'
			? `

    @Test
    fun \`ENT-011 entities do not record or import DomainEvent when events are disabled\`() {
        entities.assertFalse { cls ->
            cls.text.contains("record(") || cls.containingFile.imports.any { it.name.endsWith(".DomainEvent") }
        }
    }`
			: ''
}${
	cfg.errorHandling === 'domain-error'
		? `

    @Test
    fun \`ENT-010 domain errors use typed *Error exceptions (no generic built-ins)\`() {
        val genericExceptions = setOf("Exception", "RuntimeException", "IllegalArgumentException", "IllegalStateException", "Error", "Throwable")
        entities.assertTrue { cls ->
            Regex("""throw\\s+([A-Za-z0-9_]+)""").findAll(cls.text).all { m ->
                val errName = m.groupValues[1]
                errName !in genericExceptions && errName.endsWith("Error")
            }
        }
    }`
		: ''
}${
	cfg.noRawPrimitives
		? `
    @Test
    fun \`ENT-006 constructor avoids raw primitives (use Value Objects)\`() {
        val raw = setOf("String", "Int", "Long", "Double", "Boolean")
        entities.assertTrue { cls ->
            cls.primaryConstructor?.parameters?.none { it.type.name in raw } ?: true
        }
    }`
		: ''
}${
	cfg.requireToPrimitives
		? `
    @Test
    fun \`ENT-007 entities implement toPrimitives()\`() {
        entities.assertTrue { cls ->
            cls.functions().any { it.name == "toPrimitives" }
        }
    }`
		: ''
}${
	cfg.requireIdEquals
		? `

    @Test
    fun \`ENT-008 entities implement identity equals()\`() {
        entities.assertTrue { cls ->
            cls.functions().any { it.name == "equals" }
        }
    }`
		: ''
}
}
`;
}

export function generateEntityArchTestTsArchUnit(
	cfg: EntityAggregateSpecConfig,
	lang: string,
	codeLang: BlueprintLanguage = 'ts'
): string {
	const es = lang === 'es';
	if (codeLang === 'php') return generatePhpArchTest(cfg, es);
	if (codeLang === 'kotlin') return generateKotlinArchTest(cfg, es);

	const fileRegex = FILE_NAMING_REGEX_SRC[cfg.fileNaming];
	const excBase = cfg.exceptionsFolder.endsWith('/') ? cfg.exceptionsFolder : `${cfg.exceptionsFolder}/`;
	const requireExternalExceptions = excBase !== './' && excBase !== '.';

	return `// tests/unit/architecture/entities-and-aggregates.arch.test.ts
// ${es ? 'ADR ejecutable para Entities y Aggregate Roots (Vitest + @nielspeter/ts-archunit + TS Compiler API)' : 'Executable ADR for Entities & Aggregate Roots (Vitest + @nielspeter/ts-archunit + TS Compiler API)'}
import { describe, it, expect } from 'vitest';
import { filesOfProject } from '@nielspeter/ts-archunit';
import ts from 'typescript';
import fs from 'node:fs';
import { globSync } from 'glob';

const ENTITY_GLOB = '${cfg.folderGlob}';
const FILE_REGEX = new RegExp('${fileRegex}');
const EXCEPTIONS_FOLDER = '${excBase}';
const GENERIC_JS_ERRORS = new Set(['Error', 'TypeError', 'RangeError', 'SyntaxError', 'ReferenceError', 'URIError', 'EvalError', 'AggregateError']);

function containsRawPrimitive(typeNode?: ts.TypeNode): string | null {
  if (!typeNode) return null;
  if (typeNode.kind === ts.SyntaxKind.StringKeyword) return 'string';
  if (typeNode.kind === ts.SyntaxKind.NumberKeyword) return 'number';
  if (typeNode.kind === ts.SyntaxKind.BooleanKeyword) return 'boolean';
  if (typeNode.kind === ts.SyntaxKind.BigIntKeyword) return 'bigint';
  if (ts.isTypeReferenceNode(typeNode)) {
    const name = ts.isIdentifier(typeNode.typeName) ? typeNode.typeName.text : '';
    if (name === 'Date') return 'Date';
    if ((name === 'Array' || name === 'ReadonlyArray') && typeNode.typeArguments?.length) {
      for (const arg of typeNode.typeArguments) {
        const hit = containsRawPrimitive(arg);
        if (hit) return hit;
      }
    }
  }
  if (ts.isUnionTypeNode(typeNode) || ts.isIntersectionTypeNode(typeNode)) {
    for (const sub of typeNode.types) {
      const hit = containsRawPrimitive(sub);
      if (hit) return hit;
    }
  }
  if (ts.isArrayTypeNode(typeNode)) return containsRawPrimitive(typeNode.elementType);
  if (ts.isTypeOperatorNode(typeNode) || ts.isParenthesizedTypeNode(typeNode)) return containsRawPrimitive(typeNode.type);
  return null;
}

describe('Architecture ADR — Entities & Aggregate Roots', () => {
  it('ENT-001: Entities must not depend on infrastructure, application, UI, or repositories', async () => {
    const rule = filesOfProject()
      .matchingPattern(ENTITY_GLOB)
      .shouldNot()
      .dependOnFiles()
      .matchingPattern('**/(infrastructure|application|interfaces|ui|primary-adapters|secondary-adapters|driving|driven|inbound|outbound|repositories)/**');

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
      const importedFrom = new Map<string, string>();
      for (const stmt of sf.statements) {
        if (ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier)) {
          const named = stmt.importClause?.namedBindings;
          if (named && ts.isNamedImports(named)) {
            for (const el of named.elements) {
              importedFrom.set(el.name.text, stmt.moduleSpecifier.text);
            }
          }
        }
      }
      const allClasses = sf.statements.filter(ts.isClassDeclaration);
      const classes = allClasses.filter((c) => {
        const clsName = c.name?.text ?? '';
        if (clsName.endsWith('Error')) {${
					cfg.errorHandling === 'domain-error' && requireExternalExceptions
						? `\n          expect.fail(\`ENT-010: Domain exception "\${clsName}" must live in "\${EXCEPTIONS_FOLDER}", not inline inside "\${file}"\`);`
						: ''
				}
          return false;
        }
        return true;
      });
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
        // ENT-005: Private constructor + static create() & fromPrimitives() (never calling record())
        const ctor = cls.members.find(ts.isConstructorDeclaration);
        const isPrivateCtor = ctor?.modifiers?.some((m) => m.kind === ts.SyntaxKind.PrivateKeyword);
        expect(isPrivateCtor, \`ENT-005: \${className} constructor must be private\`).toBe(true);
        const hasCreate = cls.members.some((m) => ts.isMethodDeclaration(m) && m.modifiers?.some((mod) => mod.kind === ts.SyntaxKind.StaticKeyword) && m.name.getText(sf) === 'create');
        const fromPrim = cls.members.find((m): m is ts.MethodDeclaration => ts.isMethodDeclaration(m) && Boolean(m.modifiers?.some((mod) => mod.kind === ts.SyntaxKind.StaticKeyword)) && m.name.getText(sf) === 'fromPrimitives');
        expect(hasCreate, \`ENT-005: \${className} must expose static create()\`).toBe(true);
        expect(Boolean(fromPrim), \`ENT-005: \${className} must expose static fromPrimitives()\`).toBe(true);
        expect(/\\brecord\\s*\\(/.test(fromPrim?.body?.getText(sf) ?? ''), \`ENT-005: \${className}.fromPrimitives() must NEVER call record()\`).toBe(false);`
		: ''
}${
	cfg.noRawPrimitives
		? `
        // ENT-006: No raw primitives (including nullable/union/array/Date/bigint) in constructor parameters
        const ctorNode = cls.members.find(ts.isConstructorDeclaration);
        for (const param of ctorNode?.parameters ?? []) {
          const rawHit = containsRawPrimitive(param.type);
          expect(Boolean(rawHit), \`ENT-006: \${className} ctor param "\${param.name.getText(sf)}" uses raw primitive "\${rawHit}"\`).toBe(false);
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
        // ENT-009 (aggregate-no-io-ref-by-id): Aggregate never injects Repository or EventBus
        const ctor = cls.members.find(ts.isConstructorDeclaration);
        for (const p of ctor?.parameters ?? []) {
          const typeText = p.type ? p.type.getText(sf) : '';
          expect(/(Repository|EventBus|Publisher)$/.test(typeText), \`ENT-009: \${className} must not inject I/O collaborator "\${typeText}"\`).toBe(false);
        }${
					cfg.mutationStyle === 'immutable-return'
						? `

        // ENT-003b: Immutable style — all class fields & constructor parameter properties must be readonly
        for (const m of cls.members) {
          if (ts.isPropertyDeclaration(m) && !m.modifiers?.some((mod) => mod.kind === ts.SyntaxKind.ReadonlyKeyword)) {
            expect.fail(\`ENT-003b: \${className} property "\${m.name.getText(sf)}" must be readonly in immutable-return mode\`);
          }
        }
        for (const p of ctor?.parameters ?? []) {
          const isParamProp = p.modifiers?.some((mod) =>
            mod.kind === ts.SyntaxKind.PrivateKeyword ||
            mod.kind === ts.SyntaxKind.PublicKeyword ||
            mod.kind === ts.SyntaxKind.ProtectedKeyword ||
            mod.kind === ts.SyntaxKind.ReadonlyKeyword,
          );
          if (isParamProp && !p.modifiers?.some((mod) => mod.kind === ts.SyntaxKind.ReadonlyKeyword)) {
            expect.fail(\`ENT-003b: \${className} parameter property "\${p.name.getText(sf)}" must be readonly in immutable-return mode\`);
          }
        }`
						: ''
				}${
					cfg.inheritance === 'aggregate-root-base'
						? `

        // ENT-005b: Extends AggregateRoot
        const extendsRoot = (cls.heritageClauses ?? []).some((h) => h.types.some((t) => t.expression.getText(sf).startsWith('AggregateRoot')));
        expect(extendsRoot, \`ENT-005b: \${className} must extend AggregateRoot\`).toBe(true);`
						: ''
				}${
					cfg.errorHandling === 'result'
						? `

        // ENT-010: Result error style — no throw statements
        expect(/\\bthrow\\s+new\\b/.test(cls.getText(sf)), \`ENT-010: \${className} must return Result instead of throwing\`).toBe(false);`
						: `

        // ENT-010: Typed domain exceptions (no generic built-ins, *Error suffix${requireExternalExceptions ? `, imported from ${excBase}` : ''})
        for (const match of cls.getText(sf).matchAll(/\\bthrow\\s+new\\s+([A-Za-z0-9_]+)/g)) {
          const errName = match[1];
          expect(GENERIC_JS_ERRORS.has(errName), \`ENT-010: \${className} must not throw generic built-in "\${errName}"\`).toBe(false);
          expect(errName.endsWith('Error'), \`ENT-010: Thrown exception "\${errName}" in \${className} must end with "Error"\`).toBe(true);${
						requireExternalExceptions
							? `\n          const fromPath = importedFrom.get(errName);\n          const exceptionsBarrel = EXCEPTIONS_FOLDER.replace(/\\/+$/, '');\n          expect(Boolean(fromPath && (fromPath === exceptionsBarrel || fromPath.startsWith(EXCEPTIONS_FOLDER))), \`ENT-010: Domain exception "\${errName}" in \${className} must use a named import ({ \${errName} }) from "\${EXCEPTIONS_FOLDER}<file>" (or "\${exceptionsBarrel}")\`).toBe(true);`
							: ''
					}
        }`
				}${
					cfg.domainEvents === 'record-pull' && cfg.inheritance === 'standalone'
						? `

        // ENT-011: Standalone record-pull entities must expose pullDomainEvents()
        const hasPull = cls.members.some((m) => ts.isMethodDeclaration(m) && m.name.getText(sf) === 'pullDomainEvents');
        expect(hasPull, \`ENT-011: \${className} must expose pullDomainEvents()\`).toBe(true);`
						: cfg.domainEvents === 'none'
							? `

        // ENT-011: Domain events disabled — no record() calls
        expect(/\\brecord\\s*\\(/.test(cls.getText(sf)), \`ENT-011: \${className} must not call record() when domainEvents is none\`).toBe(false);`
							: ''
				}
      }
    }
  });
});
`;
}

export function generateEntityDatasetFilterScript(
	cfg: EntityAggregateSpecConfig,
	lang: string,
	codeLang: BlueprintLanguage = 'ts'
): string {
	const es = lang === 'es';
	const excBase = cfg.exceptionsFolder.endsWith('/') ? cfg.exceptionsFolder : `${cfg.exceptionsFolder}/`;
	const requireExternalExceptions = excBase !== './' && excBase !== '.';
	const fileRegex = FILE_NAMING_REGEX_SRC[cfg.fileNaming];
	if (codeLang === 'php') {
		return `<?php
// scripts/filter-entity-dataset.php
// ${es ? 'Filtro AST standalone (nikic/php-parser) para validar JSONL PHP antes del fine-tuning' : 'Standalone AST filter (nikic/php-parser) to validate PHP JSONL before fine-tuning'}
// Usage: php scripts/filter-entity-dataset.php raw.jsonl verified.jsonl rejected.jsonl
declare(strict_types=1);

require __DIR__ . '/../vendor/autoload.php';

use PhpParser\\Node\\Stmt\\Class_;
use PhpParser\\NodeFinder;
use PhpParser\\ParserFactory;

$parser = (new ParserFactory())->createForNewestSupportedVersion();
$finder = new NodeFinder();
$lines = file($argv[1] ?? 'php://stdin', FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES);
$verified = [];
$rejected = [];

foreach ($lines as $line) {
    $row = json_decode($line, true);
    $assistant = $row['messages'][2]['content'] ?? '';
    if (!preg_match('/\`\`\`php\\n([\\s\\S]*?)\`\`\`/', $assistant, $m)) {
        $rejected[] = json_encode([...$row, 'violations' => ['ENT-000: No PHP code block']]);
        continue;
    }
    $violations = [];
    if (preg_match('/(Doctrine\\\\ORM|Illuminate\\\\Database|\\\\(Infrastructure|Application|Ui|Interfaces|PrimaryAdapters|SecondaryAdapters|Driving|Driven|Inbound|Outbound|Repositories)\\\\)/', $m[1])) {
        $violations[] = 'ENT-001/ENT-004: Forbidden outer-layer or ORM import';
    }
    try {
        $ast = $parser->parse($m[1]) ?? [];
        /** @var Class_|null $cls */
        $cls = $finder->findFirstInstanceOf($ast, Class_::class);
        if (!$cls) {
            $violations[] = 'ENT-002: Missing class declaration';
        } else {
            foreach ($cls->getMethods() as $method) {
                if (str_starts_with($method->name->toString(), 'set') && $method->isPublic()) {
                    $violations[] = 'ENT-003: Public setter detected';
                }
            }
            $ctor = $cls->getMethod('__construct');
            if ($ctor) {
                foreach ($ctor->params as $param) {
                    $typeName = $param->type instanceof \\PhpParser\\Node\\Identifier || $param->type instanceof \\PhpParser\\Node\\Name ? $param->type->toString() : '';
                    if (preg_match('/(Repository|EventBus|Publisher)$/', $typeName)) {
                        $violations[] = "ENT-009: Aggregate must not inject I/O collaborator {$typeName}";
                    }
                    ${cfg.noRawPrimitives ? `if (in_array(strtolower($typeName), ['string', 'int', 'float', 'bool'], true)) { $violations[] = "ENT-006: Raw primitive {$typeName} in constructor"; }` : ''}
                }
            }
            ${
							cfg.construction === 'private-factory'
								? `if ($ctor && !$ctor->isPrivate()) { $violations[] = 'ENT-005: Constructor must be private'; }
            if (!$cls->getMethod('create')?->isStatic()) { $violations[] = 'ENT-005: Missing static create()'; }
            $fromPrim = $cls->getMethod('fromPrimitives');
            if (!$fromPrim?->isStatic()) { $violations[] = 'ENT-005: Missing static fromPrimitives()'; }
            elseif (preg_match('/->record\\s*\\(/', substr($m[1], $fromPrim->getStartFilePos(), $fromPrim->getEndFilePos() - $fromPrim->getStartFilePos()))) { $violations[] = 'ENT-005: fromPrimitives() must NEVER call record()'; }`
								: ''
						}
            ${cfg.mutationStyle === 'immutable-return' ? `if (!$cls->isReadonly()) { $violations[] = 'ENT-003b: Class must be readonly in immutable-return mode'; }` : ''}
            ${cfg.inheritance === 'aggregate-root-base' ? `if (($cls->extends?->toString() ?? '') !== 'AggregateRoot') { $violations[] = 'ENT-005b: Must extend AggregateRoot'; }` : ''}
            ${cfg.requireToPrimitives ? `if (!$cls->getMethod('toPrimitives')) { $violations[] = 'ENT-007: Missing toPrimitives()'; }` : ''}
            ${cfg.requireIdEquals ? `if (!$cls->getMethod('equals')) { $violations[] = 'ENT-008: Missing equals()'; }` : ''}
            ${
							cfg.errorHandling === 'result'
								? `if (preg_match('/\\bthrow\\s+new\\b/', $m[1])) { $violations[] = 'ENT-010: Must return Result instead of throwing'; }`
								: `$genericExceptions = ['Exception', 'RuntimeException', 'InvalidArgumentException', 'LogicException', 'Error', 'TypeError', 'ValueError'];
            if (preg_match_all('/\\bthrow\\s+new\\s+\\\\?([A-Za-z0-9_\\\\]+)/', $m[1], $tm)) {
                foreach ($tm[1] as $rawErr) {
                    $parts = explode('\\\\', $rawErr);
                    $errName = end($parts);
                    if (in_array($errName, $genericExceptions, true)) {
                        $violations[] = "ENT-010: Generic exception {$errName} is forbidden; throw a typed domain *Error exception";
                    } elseif (!str_ends_with($errName, 'Error')) {
                        $violations[] = "ENT-010: Thrown exception {$errName} must end with Error";
                    }
                }
            }${
							requireExternalExceptions
								? `\n            foreach ($finder->findInstanceOf($ast, Class_::class) as $otherCls) {
                $otherName = $otherCls->name?->toString() ?? '';
                if ($otherName !== '' && str_ends_with($otherName, 'Error')) {
                    $violations[] = "ENT-010: Domain exception {$otherName} must live in ${excBase}, not inline inside the Entity file";
                }
            }`
								: ''
						}`
						}
            ${
							cfg.domainEvents === 'record-pull' && cfg.inheritance === 'standalone'
								? `if (!$cls->getMethod('pullDomainEvents')) { $violations[] = 'ENT-011: Missing pullDomainEvents()'; }`
								: cfg.domainEvents === 'none'
									? `if (preg_match('/->record\\s*\\(|DomainEvent/', $m[1])) { $violations[] = 'ENT-011: Domain events are disabled (no record/DomainEvent)'; }`
									: ''
						}
        }
    } catch (Throwable $e) {
        $violations[] = 'ENT-000: Parse error — ' . $e->getMessage();
    }
    if ($violations === []) $verified[] = $line;
    else $rejected[] = json_encode([...$row, 'violations' => $violations]);
}

file_put_contents($argv[2] ?? 'verified.jsonl', implode("\\n", $verified) . "\\n");
file_put_contents($argv[3] ?? 'rejected.jsonl', implode("\\n", $rejected) . "\\n");
echo 'Verified: ' . count($verified) . ' | Rejected: ' . count($rejected) . "\\n";
`;
	}

	if (codeLang === 'kotlin') {
		return `// scripts/FilterEntityDataset.kt
// ${es ? 'Filtro AST standalone con Konsist para validar JSONL Kotlin antes del fine-tuning' : 'Standalone AST filter with Konsist to validate Kotlin JSONL before fine-tuning'}
import com.lemonappdev.konsist.api.Konsist
import java.io.File

fun verifyKotlinEntity(code: String): List<String> {
    val tmp = File.createTempFile("entity-sample-", ".kt")
    tmp.writeText(code)
    val violations = mutableListOf<String>()
    try {
        val file = Konsist.scopeFromFile(tmp.absolutePath).files.firstOrNull()
        val cls = file?.classes()?.firstOrNull()
        if (cls == null) return listOf("ENT-002: Missing class declaration")
        val forbidden = listOf(".infrastructure.", ".application.", ".ui.", ".interfaces.", ".primaryadapters.", ".secondaryadapters.", ".driving.", ".driven.", ".inbound.", ".outbound.", ".repositories.")
        if (file.imports.any { imp -> forbidden.any { imp.name.contains(it) } || imp.name.startsWith("jakarta.persistence.") || imp.name.startsWith("org.hibernate.") }) {
            violations += "ENT-001/ENT-004: Forbidden outer-layer or JPA import"
        }
        if (cls.properties().any { ${cfg.mutationStyle === 'immutable-return' ? 'it.hasVarModifier' : 'it.hasVarModifier && it.hasPublicOrDefaultModifier'} }) {
            violations += "ENT-003: Mutable var detected"
        }
        val ioSuffixes = Regex("""(Repository|EventBus|Publisher)$""")
        if (cls.primaryConstructor?.parameters?.any { ioSuffixes.containsMatchIn(it.type.name) } == true) {
            violations += "ENT-009: Aggregate must not inject I/O collaborator"
        }
${
	cfg.construction === 'private-factory'
		? `        if (cls.primaryConstructor?.hasPrivateModifier != true) violations += "ENT-005: Constructor must be private"
        val companion = cls.objects().firstOrNull { it.hasCompanionModifier }
        if (companion?.functions()?.none { it.name == "create" } != false) violations += "ENT-005: Missing companion create()"
        val fromPrim = companion?.functions()?.firstOrNull { it.name == "fromPrimitives" }
        if (fromPrim == null) violations += "ENT-005: Missing companion fromPrimitives()"
        else if (fromPrim.text.contains("record(")) violations += "ENT-005: fromPrimitives() must NEVER call record()"`
		: ''
}
${cfg.inheritance === 'aggregate-root-base' ? `        if (!cls.hasParentWithName("AggregateRoot")) violations += "ENT-005b: Must extend AggregateRoot"` : ''}
${cfg.noRawPrimitives ? `        if (cls.primaryConstructor?.parameters?.any { it.type.name in setOf("String", "Int", "Long", "Double", "Boolean") } == true) violations += "ENT-006: Raw primitive in constructor"` : ''}
${cfg.requireToPrimitives ? `        if (cls.functions().none { it.name == "toPrimitives" }) violations += "ENT-007: Missing toPrimitives()"` : ''}
${cfg.requireIdEquals ? `        if (cls.functions().none { it.name == "equals" }) violations += "ENT-008: Missing equals()"` : ''}
${
	cfg.errorHandling === 'result'
		? `        if (cls.text.contains(Regex("""\\bthrow\\s+"""))) violations += "ENT-010: Must return Result instead of throwing"`
		: `        val genericExceptions = setOf("Exception", "RuntimeException", "IllegalArgumentException", "IllegalStateException", "Error", "Throwable")
        Regex("""throw\\s+([A-Za-z0-9_]+)""").findAll(cls.text).forEach { m ->
            val errName = m.groupValues[1]
            if (errName in genericExceptions) {
                violations += "ENT-010: Generic exception $errName is forbidden; throw a typed domain *Error exception"
            } else if (!errName.endsWith("Error")) {
                violations += "ENT-010: Thrown exception $errName must end with Error"
            }
        }${
					requireExternalExceptions
						? `\n        file.classes().filter { it.name.endsWith("Error") }.forEach { errCls ->
            violations += "ENT-010: Domain exception \${errCls.name} must live in ${excBase}, not inline inside the Entity file"
        }`
						: ''
				}`
}
${
	cfg.domainEvents === 'record-pull' && cfg.inheritance === 'standalone'
		? `        if (cls.functions().none { it.name == "pullDomainEvents" }) violations += "ENT-011: Missing pullDomainEvents()"`
		: cfg.domainEvents === 'none'
			? `        if (cls.text.contains("record(") || file.imports.any { it.name.endsWith(".DomainEvent") }) violations += "ENT-011: Domain events disabled"`
			: ''
}
    } finally {
        tmp.delete()
    }
    return violations
}
`;
	}

	return `// scripts/filter-entity-dataset.ts
// ${es ? 'Filtro AST standalone (TypeScript Compiler API) para validar JSONL antes del fine-tuning' : 'Standalone AST filter (TypeScript Compiler API) to validate JSONL before fine-tuning'}
// Usage: npx tsx scripts/filter-entity-dataset.ts raw.jsonl verified.jsonl rejected.jsonl
import ts from 'typescript';
import fs from 'node:fs';
import path from 'node:path';

const FORBIDDEN_IMPORTS = /(infrastructure|application|interfaces|ui|primary-adapters|secondary-adapters|driving|driven|inbound|outbound|repositories|typeorm|prisma|mongoose)/i;
const FILE_REGEX = new RegExp('${fileRegex}');
const EXCEPTIONS_FOLDER = '${excBase}';
const GENERIC_JS_ERRORS = new Set(['Error', 'TypeError', 'RangeError', 'SyntaxError', 'ReferenceError', 'URIError', 'EvalError', 'AggregateError']);

function containsRawPrimitive(typeNode?: ts.TypeNode): string | null {
  if (!typeNode) return null;
  if (typeNode.kind === ts.SyntaxKind.StringKeyword) return 'string';
  if (typeNode.kind === ts.SyntaxKind.NumberKeyword) return 'number';
  if (typeNode.kind === ts.SyntaxKind.BooleanKeyword) return 'boolean';
  if (typeNode.kind === ts.SyntaxKind.BigIntKeyword) return 'bigint';
  if (ts.isTypeReferenceNode(typeNode)) {
    const name = ts.isIdentifier(typeNode.typeName) ? typeNode.typeName.text : '';
    if (name === 'Date') return 'Date';
    if ((name === 'Array' || name === 'ReadonlyArray') && typeNode.typeArguments?.length) {
      for (const arg of typeNode.typeArguments) {
        const hit = containsRawPrimitive(arg);
        if (hit) return hit;
      }
    }
  }
  if (ts.isUnionTypeNode(typeNode) || ts.isIntersectionTypeNode(typeNode)) {
    for (const sub of typeNode.types) {
      const hit = containsRawPrimitive(sub);
      if (hit) return hit;
    }
  }
  if (ts.isArrayTypeNode(typeNode)) return containsRawPrimitive(typeNode.elementType);
  if (ts.isTypeOperatorNode(typeNode) || ts.isParenthesizedTypeNode(typeNode)) return containsRawPrimitive(typeNode.type);
  return null;
}

export function verifyEntityCode(code: string, filePath = ''): string[] {
  const violations: string[] = [];
  const sf = ts.createSourceFile(filePath || 'entity.ts', code, ts.ScriptTarget.Latest, true);

  // ENT-000: Syntax check
  const parseDiags = (sf as unknown as { parseDiagnostics?: ts.Diagnostic[] }).parseDiagnostics ?? [];
  if (parseDiags.length > 0) violations.push('ENT-000: Syntax error');

  if (filePath) {
    const baseName = path.basename(filePath);
    if (!FILE_REGEX.test(baseName)) {
      violations.push(\`ENT-002: File "\${baseName}" does not match naming pattern ${fileRegex}\`);
    }
  }

  // ENT-001: Forbidden imports + map named imports for ENT-010 source check
  const importedFrom = new Map<string, string>();
  sf.forEachChild((node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      if (FORBIDDEN_IMPORTS.test(node.moduleSpecifier.text)) {
        violations.push(\`ENT-001: Forbidden import "\${node.moduleSpecifier.text}"\`);
      }
      const named = node.importClause?.namedBindings;
      if (named && ts.isNamedImports(named)) {
        for (const el of named.elements) {
          importedFrom.set(el.name.text, node.moduleSpecifier.text);
        }
      }
    }
  });
${
	cfg.errorHandling === 'domain-error' && requireExternalExceptions
		? `\n  for (const stmt of sf.statements) {
    if (ts.isClassDeclaration(stmt) && (stmt.name?.text ?? '').endsWith('Error')) {
      violations.push(\`ENT-010: Domain exception "\${stmt.name?.text}" must live in "\${EXCEPTIONS_FOLDER}", not inline inside the Entity file\`);
    }
  }\n`
		: ''
}
  const cls = sf.statements.find((s): s is ts.ClassDeclaration => ts.isClassDeclaration(s) && !(s.name?.text ?? '').endsWith('Error'));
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
  // ENT-005: Private constructor + static create() & fromPrimitives() (never calling record())
  const ctor = cls.members.find(ts.isConstructorDeclaration);
  if (!ctor?.modifiers?.some((m) => m.kind === ts.SyntaxKind.PrivateKeyword)) {
    violations.push('ENT-005: Constructor must be private');
  }
  const hasCreate = cls.members.some((m) => ts.isMethodDeclaration(m) && m.modifiers?.some((mod) => mod.kind === ts.SyntaxKind.StaticKeyword) && m.name.getText(sf) === 'create');
  const fromPrim = cls.members.find((m): m is ts.MethodDeclaration => ts.isMethodDeclaration(m) && Boolean(m.modifiers?.some((mod) => mod.kind === ts.SyntaxKind.StaticKeyword)) && m.name.getText(sf) === 'fromPrimitives');
  if (!hasCreate) violations.push('ENT-005: Missing static create()');
  if (!fromPrim) violations.push('ENT-005: Missing static fromPrimitives()');
  else if (/\\brecord\\s*\\(/.test(fromPrim.body?.getText(sf) ?? '')) {
    violations.push('ENT-005: fromPrimitives() must NEVER call record()');
  }`
		: ''
}${
	cfg.noRawPrimitives
		? `
  // ENT-006: No raw primitives (including nullable/union/array/Date/bigint) in constructor
  const ctorCheck = cls.members.find(ts.isConstructorDeclaration);
  for (const p of ctorCheck?.parameters ?? []) {
    const rawHit = containsRawPrimitive(p.type);
    if (rawHit) violations.push(\`ENT-006: Raw primitive "\${rawHit}" in constructor param "\${p.name.getText(sf)}"\`);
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
  // ENT-009: Aggregate never injects Repository, EventBus, or Publisher
  const ctorForIo = cls.members.find(ts.isConstructorDeclaration);
  for (const p of ctorForIo?.parameters ?? []) {
    const t = p.type?.getText(sf) ?? '';
    if (/(Repository|EventBus|Publisher)$/.test(t)) {
      violations.push(\`ENT-009: Aggregate must not inject I/O collaborator "\${t}"\`);
    }
  }${
		cfg.mutationStyle === 'immutable-return'
			? `
  // ENT-003b: Immutable style — all class fields & constructor parameter properties must be readonly
  for (const m of cls.members) {
    if (ts.isPropertyDeclaration(m) && !m.modifiers?.some((mod) => mod.kind === ts.SyntaxKind.ReadonlyKeyword)) {
      violations.push(\`ENT-003b: Property "\${m.name.getText(sf)}" must be readonly\`);
    }
  }
  for (const p of ctorForIo?.parameters ?? []) {
    const isParamProp = p.modifiers?.some((mod) =>
      mod.kind === ts.SyntaxKind.PrivateKeyword ||
      mod.kind === ts.SyntaxKind.PublicKeyword ||
      mod.kind === ts.SyntaxKind.ProtectedKeyword ||
      mod.kind === ts.SyntaxKind.ReadonlyKeyword,
    );
    if (isParamProp && !p.modifiers?.some((mod) => mod.kind === ts.SyntaxKind.ReadonlyKeyword)) {
      violations.push(\`ENT-003b: Parameter property "\${p.name.getText(sf)}" must be readonly\`);
    }
  }`
			: ''
	}${
		cfg.inheritance === 'aggregate-root-base'
			? `
  // ENT-005b: Extends AggregateRoot
  const extendsRoot = (cls.heritageClauses ?? []).some((h) => h.types.some((t) => t.expression.getText(sf).startsWith('AggregateRoot')));
  if (!extendsRoot) violations.push('ENT-005b: Must extend AggregateRoot');`
			: ''
	}${
		cfg.errorHandling === 'result'
			? `
  // ENT-010: Result error style — no throw statements
  if (/\\bthrow\\s+new\\b/.test(cls.getText(sf))) {
    violations.push('ENT-010: Must return Result instead of throwing');
  }`
			: `
  // ENT-010: Typed domain exceptions (no generic built-ins, *Error suffix${requireExternalExceptions ? `, imported from ${excBase}` : ''})
  for (const match of cls.getText(sf).matchAll(/\\bthrow\\s+new\\s+([A-Za-z0-9_]+)/g)) {
    const errName = match[1];
    if (GENERIC_JS_ERRORS.has(errName)) {
      violations.push(\`ENT-010: Generic built-in "\${errName}" is forbidden; throw a typed domain *Error exception\`);
    } else if (!errName.endsWith('Error')) {
      violations.push(\`ENT-010: Thrown exception "\${errName}" must end with "Error"\`);
    }${
			requireExternalExceptions
				? ` else {
      const fromPath = importedFrom.get(errName);
      const exceptionsBarrel = EXCEPTIONS_FOLDER.replace(/\\/+$/, '');
      if (!fromPath || (fromPath !== exceptionsBarrel && !fromPath.startsWith(EXCEPTIONS_FOLDER))) {
        violations.push(\`ENT-010: Domain exception "\${errName}" must use a named import ({ \${errName} }) from "\${EXCEPTIONS_FOLDER}<file>" (or "\${exceptionsBarrel}")\`);
      }
    }`
				: ''
		}
  }`
	}${
		cfg.domainEvents === 'record-pull' && cfg.inheritance === 'standalone'
			? `
  // ENT-011: Standalone record-pull entities must expose pullDomainEvents()
  if (!cls.members.some((m) => ts.isMethodDeclaration(m) && m.name.getText(sf) === 'pullDomainEvents')) {
    violations.push('ENT-011: Missing pullDomainEvents()');
  }`
			: cfg.domainEvents === 'none'
				? `
  // ENT-011: Domain events disabled — no record() calls
  if (/\\brecord\\s*\\(/.test(cls.getText(sf))) {
    violations.push('ENT-011: Must not call record() when domainEvents is none');
  }`
				: ''
	}
  return violations;
}

const [, , inputPath, verifiedPath = 'verified.jsonl', rejectedPath = 'rejected.jsonl'] = process.argv;
if (inputPath) {
  const lines = fs.readFileSync(inputPath, 'utf8').split(/\\r?\\n/).filter(Boolean);
  const verified: string[] = [];
  const rejected: string[] = [];

  for (const line of lines) {
    try {
      const row = JSON.parse(line);
      let code = '';
      if (typeof row.code === 'string' && row.code.trim()) {
        code = row.code;
      } else {
        const assistant = row.messages?.find((m: { role: string }) => m.role === 'assistant')?.content ?? '';
        const match = assistant.match(/\`\`\`(?:ts|typescript)\\n([\\s\\S]*?)\`\`\`/);
        if (!match) {
          rejected.push(JSON.stringify({ ...row, violations: ['ENT-000: No TypeScript code block found'] }));
          continue;
        }
        code = match[1];
      }
      const commentMatch = code.match(/^\\s*\\/\\/\\s*([^\\s]+\\.ts)\\b/);
      const filePath = (typeof row.filePath === 'string' && row.filePath.trim()) || commentMatch?.[1] || '';
      const violations = verifyEntityCode(code, filePath);
      if (violations.length === 0) verified.push(line);
      else rejected.push(JSON.stringify({ ...row, violations }));
    } catch (err) {
      rejected.push(JSON.stringify({ raw: line, violations: [\`JSON_PARSE_ERROR: \${String(err)}\`] }));
    }
  }

  fs.writeFileSync(verifiedPath, verified.join('\\n') + (verified.length ? '\\n' : ''));
  fs.writeFileSync(rejectedPath, rejected.join('\\n') + (rejected.length ? '\\n' : ''));
  console.log(\`Verified: \${verified.length} | Rejected: \${rejected.length}\`);
}
`;
}
