import {
	formatFolderName,
	type BlueprintLanguage,
	type EventsReliabilityBlueprint,
} from './architectureBlueprint';
import { getLanguageProfile } from './blueprintLanguages';

export type EventsReliabilitySpecConfig = Omit<EventsReliabilityBlueprint, 'updatedAt'>;
export type EventsPromptMode = 'assistant' | 'dataset';

export const DEFAULT_EVENTS_SPEC: EventsReliabilitySpecConfig = {
	folderGlob: 'src/**/domain/events/**',
	folderCustom: false,
	integrationFolderGlob: 'src/**/application/integration-events/**',
	integrationFolderCustom: false,
	eventSplit: 'separate-integration',
	payloadStrategy: 'hybrid',
	deliveryGuarantee: 'transactional-outbox',
	payloadPrimitivesOnly: true,
	requireEventVersioning: true,
	fileNaming: 'kebab',
	includeUnitTests: true,
	datasetSize: '300',
	testMode: 'ts-archunit',
};

const FORBIDDEN_BROKER_SDKS: Record<BlueprintLanguage, string[]> = {
	ts: ['kafkajs', 'amqplib', '@aws-sdk/client-sns', '@aws-sdk/client-sqs', 'ioredis', 'bullmq', 'nats'],
	php: ['Symfony\\Component\\Messenger', 'Enqueue\\', 'PhpAmqpLib\\', 'RdKafka\\', 'Aws\\Sns\\'],
	kotlin: [
		'org.springframework.kafka',
		'org.apache.kafka',
		'org.springframework.amqp',
		'software.amazon.awssdk.services.sns',
		'io.nats.client',
	],
};

const OUTER_LAYER_GLOBS_TS = [
	'**/infrastructure/**',
	'**/application/**',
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
	'Infrastructure|Application|Interfaces|Ui|PrimaryAdapters|SecondaryAdapters|Driving|Driven|Inbound|Outbound';

const OUTER_LAYER_PKG_KT = [
	'.infrastructure.',
	'.application.',
	'.interfaces.',
	'.ui.',
	'.primaryadapters.',
	'.secondaryadapters.',
	'.driving.',
	'.driven.',
	'.inbound.',
	'.outbound.',
];

function effectiveIntegrationGlob(cfg: EventsReliabilitySpecConfig, codeLang: BlueprintLanguage = 'ts'): string {
	const raw = cfg.integrationFolderGlob?.trim();
	if (raw) return raw;
	return `src/**/${formatFolderName('application', codeLang)}/${formatFolderName('integration-events', codeLang)}/**`;
}

export function sampleEventFilePath(
	cfg: EventsReliabilitySpecConfig,
	codeLang: BlueprintLanguage = 'ts'
): string {
	const clean = cfg.folderGlob
		.replace(/^\*\*\//, 'src/')
		.replace(/\/\*\*$/, '')
		.replace(/\/\*$/, '')
		.replace(/\/\*\*\//g, '/ordering/');
	const baseDir = clean || `src/ordering/${formatFolderName('domain', codeLang)}/${formatFolderName('events', codeLang)}`;

	if (codeLang === 'php') return `${baseDir}/OrderPlaced.php`;
	if (codeLang === 'kotlin') return `${baseDir}/OrderPlaced.kt`;
	return cfg.fileNaming === 'pascal' ? `${baseDir}/OrderPlaced.ts` : `${baseDir}/order-placed.ts`;
}

export function sampleIntegrationEventFilePath(
	cfg: EventsReliabilitySpecConfig,
	codeLang: BlueprintLanguage = 'ts'
): string {
	const clean = effectiveIntegrationGlob(cfg, codeLang)
		.replace(/^\*\*\//, 'src/')
		.replace(/\/\*\*$/, '')
		.replace(/\/\*$/, '')
		.replace(/\/\*\*\//g, '/ordering/');
	const baseDir =
		clean ||
		`src/ordering/${formatFolderName('application', codeLang)}/${formatFolderName('integration-events', codeLang)}`;

	if (codeLang === 'php') return `${baseDir}/OrderPlacedIntegrationEvent.php`;
	if (codeLang === 'kotlin') return `${baseDir}/OrderPlacedIntegrationEvent.kt`;
	return cfg.fileNaming === 'pascal'
		? `${baseDir}/OrderPlacedIntegrationEvent.ts`
		: `${baseDir}/order-placed-integration-event.ts`;
}

function derivePhpNamespaceFromPath(filePath: string): string {
	const dir = filePath
		.replace(/^src\//i, '')
		.replace(/^packages\/[^/]+\/src\//i, '')
		.replace(/\/[^/]+$/, '');
	return dir
		.split('/')
		.filter(Boolean)
		.map((seg) =>
			seg
				.split(/[-_]/)
				.filter(Boolean)
				.map((p) => p.charAt(0).toUpperCase() + p.slice(1))
				.join('')
		)
		.join('\\');
}

function deriveKotlinPackageFromPath(filePath: string): string {
	const dir = filePath
		.replace(/^src\//i, '')
		.replace(/^packages\/[^/]+\/src\//i, '')
		.replace(/\/[^/]+$/, '');
	return dir
		.split('/')
		.filter(Boolean)
		.map((seg) => seg.replace(/[^a-zA-Z0-9]/g, '').toLowerCase())
		.join('.');
}

export function eventsPromptFilename(promptMode: EventsPromptMode): string {
	return promptMode === 'assistant' ? 'events-assistant-prompt.txt' : 'events-dataset-prompt.txt';
}

export function eventsArchFilename(
	cfg: EventsReliabilitySpecConfig,
	codeLang: BlueprintLanguage = 'ts'
): string {
	if (cfg.testMode === 'dataset-filter') {
		return codeLang === 'php'
			? 'filter-events-dataset.php'
			: codeLang === 'kotlin'
				? 'EventsDatasetFilter.kt'
				: 'filter-events-dataset.mjs';
	}
	if (codeLang === 'php') return 'EventsReliabilityArchTest.php';
	if (codeLang === 'kotlin') return 'EventsReliabilityArchTest.kt';
	return 'events-reliability.arch.spec.ts';
}

export function generateEventsPreview(
	cfg: EventsReliabilitySpecConfig,
	uiLang: 'en' | 'es',
	codeLang: BlueprintLanguage = 'ts'
): string {
	const isEs = uiLang === 'es';
	const isFullDomain = cfg.payloadStrategy === 'full-event';
	const isFullIntegration = cfg.payloadStrategy === 'full-event' || cfg.payloadStrategy === 'hybrid';
	const domainPath = sampleEventFilePath(cfg, codeLang);
	const integrationPath = sampleIntegrationEventFilePath(cfg, codeLang);

	const cDomain = isEs
		? `// 1) ${domainPath}\n// Domain Event inmutable (pasado, ${isFullDomain ? 'Full Event' : 'Slim Event'}) — cero brokers ni Entities`
		: `// 1) ${domainPath}\n// Immutable Domain Event (past tense, ${isFullDomain ? 'Full Event' : 'Slim Event'}) — zero brokers or Entities`;
	const cIntegration = isEs
		? `// 2) ${integrationPath}\n// Integration Event versionado fuera de domain/ (${isFullIntegration ? 'Full / ECST' : 'Slim'}) + traductor desde Domain Event`
		: `// 2) ${integrationPath}\n// Versioned Integration Event outside domain/ (${isFullIntegration ? 'Full / ECST' : 'Slim'}) + translator from Domain Event`;
	const cDelivery =
		cfg.deliveryGuarantee === 'transactional-outbox'
			? isEs
				? '// Entrega: Transactional Outbox (Aggregate + evento en la misma transacción DB; relay at-least-once)'
				: '// Delivery: Transactional Outbox (Aggregate + event in same DB transaction; at-least-once relay)'
			: cfg.deliveryGuarantee === 'in-process-pre-commit'
				? isEs
					? '// Entrega: in-process pre-commit dentro de T1 (solo proyecciones / Read Models locales en la misma BD)'
					: '// Delivery: in-process pre-commit inside T1 (local Read Models / projections in the same DB only)'
				: isEs
					? '// Entrega: publicación post-commit best-effort (solo efectos no críticos: métricas, caché con TTL)'
					: '// Delivery: best-effort post-commit publish (non-critical side effects only: metrics, TTL cache)';

	if (codeLang === 'php') {
		const domainNs = derivePhpNamespaceFromPath(domainPath) || 'Ordering\\Domain\\Events';
		const integrationNs = derivePhpNamespaceFromPath(integrationPath) || 'Ordering\\Application\\IntegrationEvents';
		const domainFields = isFullDomain
			? `        public string $orderId,
        public string $customerId,
        public int $totalCents,
        public string $currency,
        public \\DateTimeImmutable $occurredOn,`
			: `        public string $orderId,
        public \\DateTimeImmutable $occurredOn,`;

		const integrationBlock =
			cfg.eventSplit === 'separate-integration'
				? `
// ─────────────────────────────────────────────────────────────────────────────
${cIntegration}
namespace ${integrationNs};

use ${domainNs}\\OrderPlaced;

final readonly class OrderPlacedIntegrationEvent
{
${cfg.requireEventVersioning ? `    public const string EVENT_NAME = 'ordering.order.placed.v1';\n    public const int SCHEMA_VERSION = 1;\n\n` : ''}    public function __construct(
        public string $eventId,
        public string $orderId,
${isFullIntegration ? `        public string $customerId,\n        public int $totalCents,\n        public string $currency,\n` : ''}        public string $occurredOnIso,
    ) {}

    public static function fromDomainEvent(OrderPlaced $event, string $eventId${isFullIntegration && !isFullDomain ? ', string $customerId, int $totalCents, string $currency' : ''}): self
    {
        return new self(
            eventId: $eventId,
            orderId: $event->orderId,
${isFullIntegration ? (isFullDomain ? `            customerId: $event->customerId,\n            totalCents: $event->totalCents,\n            currency: $event->currency,\n` : `            customerId: $customerId,\n            totalCents: $totalCents,\n            currency: $currency,\n`) : ''}            occurredOnIso: $event->occurredOn->format(\\DateTimeInterface::ATOM),
        );
    }
}`
				: '';

		return `<?php

declare(strict_types=1);

${cDomain}
namespace ${domainNs};

final readonly class OrderPlaced
{
    public function __construct(
${domainFields}
    ) {}
}
${integrationBlock}

${cDelivery}
`;
	}

	if (codeLang === 'kotlin') {
		const domainPkg = deriveKotlinPackageFromPath(domainPath) || 'ordering.domain.events';
		const integrationPkg = deriveKotlinPackageFromPath(integrationPath) || 'ordering.application.integrationevents';
		const domainFields = isFullDomain
			? `    val orderId: String,
    val customerId: String,
    val totalCents: Long,
    val currency: String,
    val occurredOn: Instant,`
			: `    val orderId: String,
    val occurredOn: Instant,`;

		const integrationBlock =
			cfg.eventSplit === 'separate-integration'
				? `
// ─────────────────────────────────────────────────────────────────────────────
${cIntegration}
package ${integrationPkg}

import ${domainPkg}.OrderPlaced

data class OrderPlacedIntegrationEvent(
    val eventId: String,
    val orderId: String,
${isFullIntegration ? `    val customerId: String,\n    val totalCents: Long,\n    val currency: String,\n` : ''}    val occurredOnIso: String,
${cfg.requireEventVersioning ? `    val eventName: String = "ordering.order.placed.v1",\n    val schemaVersion: Int = 1,\n` : ''}) {
    companion object {
        fun fromDomainEvent(event: OrderPlaced, eventId: String${isFullIntegration && !isFullDomain ? ', customerId: String, totalCents: Long, currency: String' : ''}) =
            OrderPlacedIntegrationEvent(
                eventId = eventId,
                orderId = event.orderId,
${isFullIntegration ? (isFullDomain ? `                customerId = event.customerId,\n                totalCents = event.totalCents,\n                currency = event.currency,\n` : `                customerId = customerId,\n                totalCents = totalCents,\n                currency = currency,\n`) : ''}                occurredOnIso = event.occurredOn.toString(),
            )
    }
}`
				: '';

		return `${cDomain}
package ${domainPkg}

import java.time.Instant

data class OrderPlaced(
${domainFields}
)
${integrationBlock}

${cDelivery}
`;
	}

	// TypeScript
	const domainFields = isFullDomain
		? `  readonly orderId: string;
  readonly customerId: string;
  readonly totalCents: number;
  readonly currency: string;
  readonly occurredOn: Date;`
		: `  readonly orderId: string;
  readonly occurredOn: Date;`;

	const integrationBlock =
		cfg.eventSplit === 'separate-integration'
			? `
// ─────────────────────────────────────────────────────────────────────────────
${cIntegration}
export interface OrderPlacedIntegrationEvent {
${cfg.requireEventVersioning ? `  readonly eventName: 'ordering.order.placed.v1';\n  readonly schemaVersion: 1;\n` : ''}  readonly eventId: string;
  readonly orderId: string;
${isFullIntegration ? `  readonly customerId: string;\n  readonly totalCents: number;\n  readonly currency: string;\n` : ''}  readonly occurredOnIso: string;
}

export function toOrderPlacedIntegrationEvent(
  event: OrderPlaced,
  eventId: string,${isFullIntegration && !isFullDomain ? '\n  snapshot: { customerId: string; totalCents: number; currency: string },' : ''}
): OrderPlacedIntegrationEvent {
  return {
${cfg.requireEventVersioning ? `    eventName: 'ordering.order.placed.v1',\n    schemaVersion: 1,\n` : ''}    eventId,
    orderId: event.orderId,
${isFullIntegration ? (isFullDomain ? `    customerId: event.customerId,\n    totalCents: event.totalCents,\n    currency: event.currency,\n` : `    customerId: snapshot.customerId,\n    totalCents: snapshot.totalCents,\n    currency: snapshot.currency,\n`) : ''}    occurredOnIso: event.occurredOn.toISOString(),
  };
}`
			: '';

	return `${cDomain}
export interface OrderPlaced {
${domainFields}
}
${integrationBlock}

${cDelivery}
`;
}

function describeContractLines(
	cfg: EventsReliabilitySpecConfig,
	uiLang: 'en' | 'es',
	codeLang: BlueprintLanguage
): string[] {
	const profile = getLanguageProfile(codeLang);
	const sdks = FORBIDDEN_BROKER_SDKS[codeLang].join(', ');
	const samplePath = sampleEventFilePath(cfg, codeLang);
	const integrationGlob = effectiveIntegrationGlob(cfg, codeLang);
	const integrationSamplePath = sampleIntegrationEventFilePath(cfg, codeLang);

	if (uiLang === 'es') {
		const deliveryText =
			cfg.deliveryGuarantee === 'transactional-outbox'
				? 'Transactional Outbox (guardar Aggregate + fila outbox en la misma transacción DB; relay at-least-once con consumidores idempotentes por eventId).'
				: cfg.deliveryGuarantee === 'in-process-pre-commit'
					? 'In-process pre-commit dentro de T1 (solo proyecciones / Read Models locales en la misma BD; prohibido llamar a APIs externas o mutar un segundo Aggregate en T1).'
					: 'Publicación post-commit best-effort tras T1 (solo efectos no críticos como métricas o caché con TTL, asumiendo pérdida en fallo).';

		const lines = [
			`- Lenguaje: ${profile.label} (Domain Event ejemplo: ${samplePath})`,
			`- Glob de Domain Events: ${cfg.folderGlob}`,
			...(cfg.eventSplit === 'separate-integration'
				? [
						`- Glob de Integration Events (Published Language fuera de domain/): ${integrationGlob} (ejemplo: ${integrationSamplePath}).`,
					]
				: []),
			codeLang === 'ts'
				? `- Naming de archivo (EVT-000): ${cfg.fileNaming === 'pascal' ? 'PascalCase (OrderPlaced.ts)' : 'kebab-case (order-placed.ts)'}.`
				: `- Naming de archivo: ${codeLang === 'php' ? 'PSR-4 PascalCase (OrderPlaced.php)' : 'Kotlin PascalCase (OrderPlaced.kt)'}.`,
			`- Separación de eventos: ${cfg.eventSplit === 'separate-integration' ? 'Domain Events internos en domain/events/ + Integration Events versionados fuera de domain/ (promoción selectiva: no publiques todos los Domain Events 1:1; traduce solo los del Published Language antes de persistir en Outbox, nunca dentro del Aggregate).' : 'Solo Domain Events internos (comunicación in-process dentro del mismo BC).'}`,
			`- Estrategia de payload: ${cfg.payloadStrategy === 'slim-event' ? 'Slim Event (IDs + marca temporal; el consumidor consulta si necesita más).' : cfg.payloadStrategy === 'full-event' ? 'Full Event / ECST (snapshot autocontenido en primitivos serializables).' : 'Híbrido: Slim en Domain Events internos y Full (ECST) en Integration Events entre BCs (captura el snapshot dentro de T1; no consultes repositorios más tarde en un listener/relay asíncrono).'}`,
			`- Garantía de entrega: ${deliveryText}`,
			`- Regla EVT-001 (OBLIGATORIA): Prohibido importar brokers/SDKs de mensajería (${sdks}) o capas externas (infrastructure, application, ui, primary/secondary adapters, driving/driven, inbound/outbound) desde domain/events/.`,
			`- Regla EVT-002 (${cfg.payloadPrimitivesOnly ? 'OBLIGATORIA' : 'Recomendada'}): Eventos 100% inmutables (readonly/val); prohibido importar o embeber Entities/AggregateRoots mutables en el payload (solo primitivos o Value Objects inmutables).`,
			`- Regla EVT-003 (${cfg.eventSplit === 'separate-integration' ? 'OBLIGATORIA' : 'Opcional'}): Los *IntegrationEvent nunca pueden vivir dentro de domain/ (deben residir en ${integrationGlob})${cfg.requireEventVersioning ? ` y declaran ${codeLang === 'php' ? 'EVENT_NAME y SCHEMA_VERSION' : 'eventName y schemaVersion'} explícitos` : ''}; nombres siempre en pasado (OrderPlaced, PaymentDeclined).`,
			`- Regla EVT-004 (${cfg.deliveryGuarantee === 'transactional-outbox' ? 'OBLIGATORIA' : 'Informativa'}): ${cfg.deliveryGuarantee === 'transactional-outbox' ? 'Sin publicación directa a brokers (kafka.send, channel.publish, sns.publish) desde el flujo de escritura o domain/events/; traduce antes de persistir en outbox_events (dentro de T1) y mantén *OutboxRelay sin importar domain/events/.' : cfg.deliveryGuarantee === 'in-process-pre-commit' ? 'Listeners in-process pre-commit corren dentro de T1 solo para Read Models locales (cero brokers ni HTTP externos).' : 'Publicación post-commit vía puerto EventBus desacoplado.'}`,
		];
		if (cfg.includeUnitTests) {
			lines.push(
				`- Tests unitarios: incluye tests con ${profile.unitTestRunner} verificando que el Aggregate registra el Domain Event, que el traductor mapea al Integration Event esperado y que el consumidor es idempotente ante duplicados por eventId.`
			);
		}
		return lines;
	}

	const deliveryText =
		cfg.deliveryGuarantee === 'transactional-outbox'
			? 'Transactional Outbox (persist Aggregate + outbox record in the same DB transaction; at-least-once relay with idempotent consumers keyed by eventId).'
			: cfg.deliveryGuarantee === 'in-process-pre-commit'
				? 'In-process pre-commit inside T1 (local Read Models / projections in the same DB only; never call external APIs or mutate a second Aggregate inside T1).'
				: 'Best-effort post-commit publish after T1 (non-critical side effects only such as metrics or TTL cache, accepting occasional loss).';

	const lines = [
		`- Language: ${profile.label} (Domain Event sample: ${samplePath})`,
		`- Domain Events glob: ${cfg.folderGlob}`,
		...(cfg.eventSplit === 'separate-integration'
			? [
					`- Integration Events glob (Published Language outside domain/): ${integrationGlob} (sample: ${integrationSamplePath}).`,
				]
			: []),
		codeLang === 'ts'
			? `- File naming (EVT-000): ${cfg.fileNaming === 'pascal' ? 'PascalCase (OrderPlaced.ts)' : 'kebab-case (order-placed.ts)'}.`
			: `- File naming: ${codeLang === 'php' ? 'PSR-4 PascalCase (OrderPlaced.php)' : 'Kotlin PascalCase (OrderPlaced.kt)'}.`,
		`- Event boundary split: ${cfg.eventSplit === 'separate-integration' ? 'Internal Domain Events in domain/events/ + versioned Integration Events outside domain/ (selective promotion: never publish every Domain Event 1:1; translate only Published Language facts before writing to Outbox, never inside the Aggregate).' : 'Internal Domain Events only (in-process within the same BC).'}`,
		`- Payload strategy: ${cfg.payloadStrategy === 'slim-event' ? 'Slim Event (IDs + timestamp; consumer queries for extra state).' : cfg.payloadStrategy === 'full-event' ? 'Full Event / ECST (self-contained serializable primitive snapshot).' : 'Hybrid: Slim for internal Domain Events and Full (ECST) for cross-BC Integration Events (capture the snapshot inside T1; never query repositories later in an async listener/relay).'}`,
		`- Delivery guarantee: ${deliveryText}`,
		`- Rule EVT-001 (MANDATORY): Forbid importing broker/messaging SDKs (${sdks}) or outer layers (infrastructure, application, ui, primary/secondary adapters, driving/driven, inbound/outbound) inside domain/events/.`,
		`- Rule EVT-002 (${cfg.payloadPrimitivesOnly ? 'MANDATORY' : 'Recommended'}): 100% immutable events (readonly/val); never import or embed mutable Entities/AggregateRoots in payloads (primitives or immutable Value Objects only).`,
		`- Rule EVT-003 (${cfg.eventSplit === 'separate-integration' ? 'MANDATORY' : 'Optional'}): *IntegrationEvent classes/types must never live inside domain/ (they live in ${integrationGlob})${cfg.requireEventVersioning ? ` and declare explicit ${codeLang === 'php' ? 'EVENT_NAME and SCHEMA_VERSION' : 'eventName and schemaVersion'}` : ''}; always named in past tense (OrderPlaced, PaymentDeclined).`,
		`- Rule EVT-004 (${cfg.deliveryGuarantee === 'transactional-outbox' ? 'MANDATORY' : 'Informational'}): ${cfg.deliveryGuarantee === 'transactional-outbox' ? 'No direct broker publish calls (kafka.send, channel.publish, sns.publish) in domain/events/ or write handlers; translate before writing to outbox_events (inside T1) and keep *OutboxRelay free of domain/events/ imports.' : cfg.deliveryGuarantee === 'in-process-pre-commit' ? 'Pre-commit in-process listeners run inside T1 for local Read Models only (zero external brokers or HTTP calls).' : 'Post-commit publish through a decoupled EventBus port.'}`,
	];
	if (cfg.includeUnitTests) {
		lines.push(
			`- Unit tests: include ${profile.unitTestRunner} tests verifying Domain Event recording, Integration Event translation/Outbox contract, and consumer idempotency on duplicate delivery.`
		);
	}
	return lines;
}

export function generateEventsAssistantPrompt(
	cfg: EventsReliabilitySpecConfig,
	uiLang: 'en' | 'es',
	codeLang: BlueprintLanguage = 'ts'
): string {
	const profile = getLanguageProfile(codeLang);
	const contract = describeContractLines(cfg, uiLang, codeLang).join('\n');

	if (uiLang === 'es') {
		return `Actúa como arquitecto DDD senior en ${profile.label}. Cuando te pida diseñar o implementar un evento de dominio, evento de integración, mapeo Outbox o consumidor idempotente en este repositorio, aplica estrictamente este contrato ejecutable:

## Contrato arquitectónico obligatorio (06 · Events & Reliability)
${contract}

## Formato de respuesta esperado
1. Ruta exacta de cada archivo nuevo o modificado respetando los globs separados (Domain Events en domain/events/${cfg.eventSplit === 'separate-integration' ? ` e Integration Events en ${effectiveIntegrationGlob(cfg, codeLang)}` : ''}) y el naming configurado.
2. Implementación completa en ${profile.label} del Domain Event${cfg.eventSplit === 'separate-integration' ? ', Integration Event versionado y traductor en el borde' : ''} y del mecanismo de entrega (${cfg.deliveryGuarantee === 'transactional-outbox' ? 'Outbox + consumidor idempotente' : cfg.deliveryGuarantee === 'in-process-pre-commit' ? 'proyección in-process pre-commit dentro de T1' : 'EventBus post-commit'}).
${cfg.includeUnitTests ? `3. Suite de tests en ${profile.unitTestRunner} cubriendo registro del evento, contrato de salida e idempotencia ante duplicados.\n` : ''}4. Breve checklist confirmando cumplimiento de EVT-001..EVT-004.`;
	}

	return `Act as a senior DDD architect in ${profile.label}. Whenever I ask you to design or implement a Domain Event, Integration Event, Outbox mapper, or idempotent consumer in this repository, strictly follow this executable contract:

## Mandatory architectural contract (06 · Events & Reliability)
${contract}

## Expected response format
1. Exact file path for each created or modified file respecting separate globs (Domain Events in domain/events/${cfg.eventSplit === 'separate-integration' ? ` and Integration Events in ${effectiveIntegrationGlob(cfg, codeLang)}` : ''}) and the configured naming convention.
2. Complete ${profile.label} implementation of the Domain Event${cfg.eventSplit === 'separate-integration' ? ', versioned Integration Event, and boundary translator' : ''} and delivery mechanism (${cfg.deliveryGuarantee === 'transactional-outbox' ? 'Transactional Outbox + idempotent consumer' : cfg.deliveryGuarantee === 'in-process-pre-commit' ? 'in-process pre-commit local projection inside T1' : 'post-commit EventBus'}).
${cfg.includeUnitTests ? `3. ${profile.unitTestRunner} test suite verifying event recording, outbound contract, and duplicate-delivery idempotency.\n` : ''}4. Short checklist confirming compliance with EVT-001..EVT-004.`;
}

export function generateEventsDatasetPrompt(
	cfg: EventsReliabilitySpecConfig,
	uiLang: 'en' | 'es',
	codeLang: BlueprintLanguage = 'ts'
): string {
	const profile = getLanguageProfile(codeLang);
	const contract = describeContractLines(cfg, uiLang, codeLang).join('\n');

	if (uiLang === 'es') {
		return `Actúa como arquitecto DDD senior en ${profile.label}. Genera un dataset en formato JSONL (${cfg.datasetSize} ejemplos) para entrenar un modelo pequeño en Domain Events, Integration Events y entrega fiable.

## Contrato arquitectónico obligatorio
${contract}

## Diversidad requerida en el dataset
- Cubre múltiples dominios (Ordering, Billing, Inventory, Shipping, Identity) y casos límite (duplicados at-least-once, evolución de schemaVersion v1→v2, traducción DomainEvent → IntegrationEvent fuera de domain/, rechazo de Entities dentro del payload).
- Cada ejemplo debe pasar el validador AST standalone (\`${eventsArchFilename({ ...cfg, testMode: 'dataset-filter' }, codeLang)}\`) sin errores.

## Formato de cada línea JSONL
{"messages":[{"role":"system","content":"..."},{"role":"user","content":"..."},{"role":"assistant","content":"..."}]}`;
	}

	return `Act as a senior DDD architect in ${profile.label}. Generate a JSONL dataset (${cfg.datasetSize} examples) to fine-tune a small model on Domain Events, Integration Events, and reliable delivery.

## Mandatory architectural contract
${contract}

## Required dataset diversity
- Cover multiple domains (Ordering, Billing, Inventory, Shipping, Identity) and edge cases (at-least-once duplicates, schemaVersion v1→v2 evolution, DomainEvent → IntegrationEvent translation outside domain/, rejecting Entities inside payloads).
- Every sample must pass the standalone AST validator (\`${eventsArchFilename({ ...cfg, testMode: 'dataset-filter' }, codeLang)}\`) with zero errors.

## JSONL line format
{"messages":[{"role":"system","content":"..."},{"role":"user","content":"..."},{"role":"assistant","content":"..."}]}`;
}

function generatePhpArchTest(cfg: EventsReliabilitySpecConfig): string {
	const sdks = FORBIDDEN_BROKER_SDKS.php;
	const separateIntegration = cfg.eventSplit === 'separate-integration';
	const checkVersioning = separateIntegration && cfg.requireEventVersioning;
	const enforceOutbox = cfg.deliveryGuarantee === 'transactional-outbox';

	if (cfg.testMode === 'dataset-filter') {
		const sdkPhp = sdks.map((s) => `    '${s.replace(/\\/g, '\\\\')}',`).join('\n');
		return `<?php

declare(strict_types=1);

/**
 * Standalone AST / Token Dataset Filter for 06 · Events & Reliability (PHP 8.3+)
 * Validates JSONL assistant outputs against EVT-001, EVT-002, EVT-003, and EVT-004.
 *
 * Usage:
 *   php filter-events-dataset.php raw-dataset.jsonl verified.jsonl rejected.jsonl
 */

const FORBIDDEN_BROKERS = [
${sdkPhp}
];

const OUTER_LAYER_REGEX = '/\\\\(${OUTER_LAYER_NS_PHP})\\\\/i';
const PAYLOAD_PRIMITIVES_ONLY = ${cfg.payloadPrimitivesOnly ? 'true' : 'false'};
const SEPARATE_INTEGRATION = ${separateIntegration ? 'true' : 'false'};
const REQUIRE_INTEGRATION_VERSIONING = ${checkVersioning ? 'true' : 'false'};
const ENFORCE_OUTBOX = ${enforceOutbox ? 'true' : 'false'};

/** @return list<string> */
function validateEventSample(string $code, string $label): array
{
    $errors = [];

    // EVT-001: No broker SDKs or outer layers inside Domain Events
    foreach (FORBIDDEN_BROKERS as $sdk) {
        if (str_contains($code, $sdk)) {
            $errors[] = "EVT-001: Forbidden broker SDK '{$sdk}' in {$label}";
        }
    }
    if (preg_match_all('/^use\\s+([^;]+);/m', $code, $uses)) {
        foreach ($uses[1] as $imported) {
            if (preg_match(OUTER_LAYER_REGEX, $imported)) {
                $errors[] = "EVT-001: Forbidden outer-layer import '{$imported}' in {$label}";
            }
            if (PAYLOAD_PRIMITIVES_ONLY && preg_match('/\\\\(Entities|Aggregates)\\\\/i', $imported)) {
                $errors[] = "EVT-002: Event must not import Entity/Aggregate '{$imported}' in {$label}";
            }
        }
    }

    // EVT-002 & EVT-003: Readonly immutability + Integration Events outside Domain\ and versioned
    $inDomainNamespace = (bool) preg_match('/^namespace\\s+[^;]*\\\\Domain(\\\\|;)/m', $code);
    if (preg_match_all('/\\b(final\\s+)?(readonly\\s+)?class\\s+([A-Za-z0-9_]+)/', $code, $classes, PREG_SET_ORDER)) {
        foreach ($classes as $match) {
            $isReadonly = trim($match[2]) === 'readonly';
            $className = $match[3];
            if (!$isReadonly) {
                $errors[] = "EVT-002: Event class '{$className}' must be declared readonly in {$label}";
            }
            if (SEPARATE_INTEGRATION && str_ends_with($className, 'IntegrationEvent')) {
                if ($inDomainNamespace && !preg_match('/^namespace\\s+[^;]*\\\\(Application|Contracts|SecondaryAdapters|Infrastructure)\\\\/m', $code)) {
                    $errors[] = "EVT-003: IntegrationEvent '{$className}' must live outside Domain\\\\ (e.g. ${effectiveIntegrationGlob(cfg, 'php')}) in {$label}";
                }
                if (REQUIRE_INTEGRATION_VERSIONING && (!str_contains($code, 'EVENT_NAME') || !str_contains($code, 'SCHEMA_VERSION'))) {
                    $errors[] = "EVT-003: IntegrationEvent '{$className}' must declare EVENT_NAME and SCHEMA_VERSION in {$label}";
                }
            }
        }
    }

    // EVT-004: Transactional Outbox forbids direct broker publish calls & OutboxRelay importing Domain\Events
    if (ENFORCE_OUTBOX && preg_match('/->\\s*(publishToBroker|basic_publish|produce|sendMessage)\\s*\\(/i', $code)) {
        $errors[] = "EVT-004: Direct broker publish detected; use Transactional Outbox persistence in {$label}";
    }
    if (ENFORCE_OUTBOX && preg_match('/class\\s+\\w*Outbox(Relay|Worker)\\b/', $code) && preg_match('/use\\s+[^;]*\\\\Domain\\\\Events\\\\/', $code)) {
        $errors[] = "EVT-004: OutboxRelay must not import Domain\\\\Events\\\\; translate before persisting into outbox_events ({$label})";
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
        $errs = validateEventSample($code, "line-" . ($idx + 1));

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
    fwrite(STDOUT, "Events filter complete: {$kept} verified, {$dropped} rejected.\\n");
}
`;
	}

	const sdkList = sdks.map((s) => `            Selector::inNamespace('${s.replace(/\\/g, '\\\\')}'),`).join('\n');
	return `<?php

declare(strict_types=1);

namespace Tests\\Architecture;

use PHPat\\Selector\\Selector;
use PHPat\\Test\\Builder\\Rule;
use PHPat\\Test\\PHPat;

final class EventsReliabilityArchTest
{
    // EVT-001: Domain Events never depend on brokers, queues, or outer adapter layers
    public function test_domain_events_are_free_of_broker_sdks_and_outer_layers(): Rule
    {
        return PHPat::rule()
            ->classes(Selector::inNamespace('/\\\\Domain\\\\Events\\\\/'))
            ->shouldNotDependOn()
            ->classes(
${sdkList}
                Selector::inNamespace('/\\\\(${OUTER_LAYER_NS_PHP})\\\\/'),
            )
            ->because('EVT-001: Domain Events must stay pure domain facts, independent of Kafka/RabbitMQ/Messenger and outer layers.');
    }

    // EVT-002: Domain Events are readonly (immutable past facts)
    public function test_domain_events_are_readonly(): Rule
    {
        return PHPat::rule()
            ->classes(Selector::inNamespace('/\\\\Domain\\\\Events\\\\/'))
            ->shouldBeReadonly()
            ->because('EVT-002: Events represent immutable past facts.');
    }
${
	cfg.payloadPrimitivesOnly
		? `
    // EVT-002: Domain Events never embed Entities or AggregateRoots
    public function test_domain_events_do_not_depend_on_entities(): Rule
    {
        return PHPat::rule()
            ->classes(Selector::inNamespace('/\\\\Domain\\\\Events\\\\/'))
            ->shouldNotDependOn()
            ->classes(Selector::inNamespace('/\\\\Domain\\\\(Entities|Aggregates)\\\\/'))
            ->because('EVT-002: Event payloads must use primitives or immutable Value Objects, never mutable Entities.');
    }
`
		: ''
}${
	separateIntegration
		? `
    // EVT-003: Integration Events never live inside Domain\\ (Published Language lives in ${effectiveIntegrationGlob(cfg, 'php')})
    public function test_domain_does_not_contain_integration_events(): Rule
    {
        return PHPat::rule()
            ->classes(Selector::inNamespace('/\\\\Domain\\\\/'))
            ->shouldNotBeNamed('/IntegrationEvent$/', true)
            ->because('EVT-003: Integration Events are public contracts and must live outside Domain\\\\ (e.g. ${effectiveIntegrationGlob(cfg, 'php')}).');
    }
${
	checkVersioning
		? `
    // EVT-003 (PHPUnit companion check): Every *IntegrationEvent must declare EVENT_NAME & SCHEMA_VERSION
    public static function assertIntegrationEventVersioning(string $className): void
    {
        $ref = new \\ReflectionClass($className);
        if (!$ref->hasConstant('EVENT_NAME') || !$ref->hasConstant('SCHEMA_VERSION')) {
            throw new \\RuntimeException("EVT-003: {$className} must declare EVENT_NAME and SCHEMA_VERSION constants.");
        }
    }
`
		: ''
}`
		: ''
}${
	enforceOutbox
		? `
    // EVT-004: Transactional Outbox — Domain Events never depend on direct broker publishers,
    // and OutboxRelay never imports Domain\Events (translation happens before writing to outbox_events)
    public function test_transactional_outbox_forbids_direct_broker_publishers_in_domain_events(): Rule
    {
        return PHPat::rule()
            ->classes(Selector::inNamespace('/\\\\Domain\\\\Events\\\\/'))
            ->shouldNotDependOn()
            ->classes(Selector::classname('/(Kafka|Rabbit|Amqp|Sns|Sqs).*(Producer|Publisher)/', true))
            ->because('EVT-004: Persist events via Transactional Outbox in the same DB transaction instead of publishing directly to a broker.');
    }

    public function test_outbox_relay_does_not_depend_on_domain_events(): Rule
    {
        return PHPat::rule()
            ->classes(Selector::classname('/Outbox(Relay|Worker)$/', true))
            ->shouldNotDependOn()
            ->classes(Selector::inNamespace('/\\\\Domain\\\\Events\\\\/'))
            ->because('EVT-004: Translate Domain Events to Integration Events before inserting into outbox_events, never inside the async relay.');
    }
`
		: ''
}}
`;
}

function generateKotlinArchTest(cfg: EventsReliabilitySpecConfig): string {
	const sdks = FORBIDDEN_BROKER_SDKS.kotlin;
	const separateIntegration = cfg.eventSplit === 'separate-integration';
	const checkVersioning = separateIntegration && cfg.requireEventVersioning;
	const enforceOutbox = cfg.deliveryGuarantee === 'transactional-outbox';
	const sdkChecks = sdks.map((s) => `        "${s}"`).join(',\n');
	const outerChecks = OUTER_LAYER_PKG_KT.map((p) => `        "${p}"`).join(',\n');

	if (cfg.testMode === 'dataset-filter') {
		return `// Standalone AST / Source Dataset Filter for 06 · Events & Reliability (Kotlin / JVM)
// Validates JSONL assistant outputs against EVT-001, EVT-002, EVT-003, and EVT-004.
// Run with: kotlinc EventsDatasetFilter.kt -include-runtime -d filter.jar && java -jar filter.jar raw.jsonl

import java.io.File

object EventsDatasetFilter {
    private val forbiddenBrokers = listOf(
${sdkChecks}
    )

    private val forbiddenOuterLayers = listOf(
${outerChecks}
    )

    private const val PAYLOAD_PRIMITIVES_ONLY = ${cfg.payloadPrimitivesOnly}
    private const val SEPARATE_INTEGRATION = ${separateIntegration}
    private const val REQUIRE_INTEGRATION_VERSIONING = ${checkVersioning}
    private const val ENFORCE_OUTBOX = ${enforceOutbox}

    fun validateEventSample(code: String, label: String): List<String> {
        val errors = mutableListOf<String>()
        val imports = Regex("^import\\s+([\\w.]+)", RegexOption.MULTILINE)
            .findAll(code)
            .map { it.groupValues[1] }
            .toList()

        // EVT-001: No broker SDKs or outer layers
        for (imp in imports) {
            if (forbiddenBrokers.any { imp.startsWith(it) }) {
                errors += "EVT-001: Forbidden broker import '$imp' in $label"
            }
            if (forbiddenOuterLayers.any { imp.contains(it, ignoreCase = true) }) {
                errors += "EVT-001: Forbidden outer-layer import '$imp' in $label"
            }
            if (PAYLOAD_PRIMITIVES_ONLY && (imp.contains(".domain.entities.") || imp.contains(".domain.aggregates."))) {
                errors += "EVT-002: Event must not import Entity/Aggregate '$imp' in $label"
            }
        }

        // EVT-002: Immutability — no mutable var properties in events
        if (Regex("\\bvar\\s+\\w+\\s*:").containsMatchIn(code)) {
            errors += "EVT-002: Mutable 'var' property detected in event ($label); use 'val' only"
        }

        // EVT-003: Integration Events must live outside domain/ and declare explicit eventName + schemaVersion
        if (SEPARATE_INTEGRATION && Regex("class\\s+\\w+IntegrationEvent\\b").containsMatchIn(code)) {
            val onlyDomainPkg = Regex("^package\\s+[\\w.]*\\.domain\\b", RegexOption.MULTILINE).containsMatchIn(code) &&
                !Regex("^package\\s+[\\w.]*\\.(application|contracts|secondaryadapters|infrastructure)\\b", RegexOption.MULTILINE).containsMatchIn(code)
            if (onlyDomainPkg) {
                errors += "EVT-003: IntegrationEvent must live outside domain/ (e.g. ${effectiveIntegrationGlob(cfg, 'kotlin')}) in $label"
            }
            if (REQUIRE_INTEGRATION_VERSIONING && (!code.contains("eventName") || !code.contains("schemaVersion"))) {
                errors += "EVT-003: IntegrationEvent must declare explicit eventName and schemaVersion in $label"
            }
        }

        // EVT-004: Transactional Outbox forbids direct broker publish calls & OutboxRelay importing domain.events
        if (ENFORCE_OUTBOX && Regex("(kafkaTemplate|rabbitTemplate|snsClient|producer)\\.(send|publish)\\s*\\(").containsMatchIn(code)) {
            errors += "EVT-004: Direct broker publish detected; persist via Transactional Outbox in $label"
        }
        if (ENFORCE_OUTBOX && Regex("class\\s+\\w*Outbox(Relay|Worker)\\b").containsMatchIn(code) &&
            imports.any { it.contains(".domain.events.") }
        ) {
            errors += "EVT-004: OutboxRelay must not import domain.events; translate before writing to outbox_events in $label"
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
            val errs = validateEventSample(line, "line-\${idx + 1}")
            if (errs.isEmpty()) {
                verified.write(line); verified.newLine(); kept++
            } else {
                rejected.write("{\\"line\\":\${idx + 1},\\"errors\\":\${errs.joinToString(prefix = "[\\"", postfix = "\\"]", separator = "\\",\\"")}}")
                rejected.newLine(); dropped++
            }
        }
        verified.close(); rejected.close()
        println("Events filter complete: \$kept verified, \$dropped rejected.")
    }
}
`;
	}

	return `package tests.architecture

import com.lemonappdev.konsist.api.Konsist
import com.lemonappdev.konsist.api.verify.assertFalse
import com.lemonappdev.konsist.api.verify.assertTrue
import org.junit.jupiter.api.Test

class EventsReliabilityArchTest {
    private val forbiddenBrokers = listOf(
${sdkChecks}
    )

    private val forbiddenOuterLayers = listOf(
${outerChecks}
    )

    @Test
    fun \`EVT-001 domain events never import broker SDKs or outer layers\`() {
        Konsist.scopeFromProject()
            .files
            .filter { it.path.contains("/domain/events/") }
            .assertFalse { file ->
                file.imports.any { imp ->
                    forbiddenBrokers.any { sdk -> imp.name.startsWith(sdk) } ||
                        forbiddenOuterLayers.any { layer -> imp.name.contains(layer, ignoreCase = true) }
                }
            }
    }

    @Test
    fun \`EVT-002 domain events have only immutable val properties and never embed Entities\`() {
        Konsist.scopeFromProject()
            .classes()
            .filter { it.containingFile.path.contains("/domain/events/") }
            .assertTrue { cls ->
                cls.properties().none { it.hasVarModifier }
            }
${
	cfg.payloadPrimitivesOnly
		? `
        Konsist.scopeFromProject()
            .files
            .filter { it.path.contains("/domain/events/") }
            .assertFalse { file ->
                file.imports.any { it.name.contains(".domain.entities.") || it.name.contains(".domain.aggregates.") }
            }`
		: ''
}
    }
${
	separateIntegration
		? `
    @Test
    fun \`EVT-003 integration events live outside domain and declare eventName and schemaVersion\`() {
        Konsist.scopeFromProject()
            .classes()
            .filter { it.name.endsWith("IntegrationEvent") }
            .assertTrue { cls ->
                val outsideDomain = !cls.containingFile.path.contains("/domain/")
${
	checkVersioning
		? `                val names = cls.properties().map { it.name }.toSet()
                outsideDomain && names.contains("eventName") && names.contains("schemaVersion")`
		: `                outsideDomain`
}
            }
    }
`
		: ''
}${
	enforceOutbox
		? `
    @Test
    fun \`EVT-004 transactional outbox forbids direct broker publish in domain events and keeps OutboxRelay decoupled\`() {
        Konsist.scopeFromProject()
            .files
            .filter { it.path.contains("/domain/events/") }
            .assertFalse { file ->
                Regex("(kafkaTemplate|rabbitTemplate|snsClient|producer)\\\\.(send|publish)\\\\s*\\\\(")
                    .containsMatchIn(file.text)
            }

        Konsist.scopeFromProject()
            .classes()
            .filter { it.name.endsWith("OutboxRelay") || it.name.endsWith("OutboxWorker") }
            .assertFalse { cls ->
                cls.containingFile.imports.any { it.name.contains(".domain.events.") }
            }
    }
`
		: ''
}}
`;
}

export function generateEventsArchTest(
	cfg: EventsReliabilitySpecConfig,
	_uiLang: 'en' | 'es',
	codeLang: BlueprintLanguage = 'ts'
): string {
	if (codeLang === 'php') return generatePhpArchTest(cfg);
	if (codeLang === 'kotlin') return generateKotlinArchTest(cfg);

	// TypeScript
	const sdks = FORBIDDEN_BROKER_SDKS.ts;
	const sdkArray = JSON.stringify(sdks, null, 2);
	const outerGlobsArray = JSON.stringify(OUTER_LAYER_GLOBS_TS, null, 2);
	const integrationGlob = effectiveIntegrationGlob(cfg, 'ts');
	const separateIntegration = cfg.eventSplit === 'separate-integration';
	const checkVersioning = separateIntegration && cfg.requireEventVersioning;
	const enforceOutbox = cfg.deliveryGuarantee === 'transactional-outbox';
	const fileNamingRegex =
		cfg.fileNaming === 'pascal' ? '/^[A-Z][A-Za-z0-9]*\\.ts$/' : '/^[a-z0-9]+(?:-[a-z0-9]+)*\\.ts$/';

	if (cfg.testMode === 'dataset-filter') {
		return `// Standalone AST Dataset Filter for 06 · Events & Reliability (TypeScript)
// Validates JSONL assistant outputs against EVT-000, EVT-001, EVT-002, EVT-003, and EVT-004.
// Usage: node filter-events-dataset.mjs raw-dataset.jsonl verified.jsonl rejected.jsonl
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const FORBIDDEN_BROKERS = new Set(${sdkArray});
const OUTER_LAYER_RE = /\\/(infrastructure|application|interfaces|ui|primary-adapters|secondary-adapters|driving|driven|inbound|outbound)(\\/|$)/i;
const FILE_NAMING_RE = ${fileNamingRegex};
const PAYLOAD_PRIMITIVES_ONLY = ${cfg.payloadPrimitivesOnly};
const SEPARATE_INTEGRATION = ${separateIntegration};
const REQUIRE_INTEGRATION_VERSIONING = ${checkVersioning};
const ENFORCE_OUTBOX = ${enforceOutbox};

export function validateEventSample(code, filePath = '${cfg.fileNaming === 'pascal' ? 'OrderPlaced.ts' : 'order-placed.ts'}') {
  const sf = ts.createSourceFile(filePath, code, ts.ScriptTarget.Latest, true);
  const errors = [];

  // EVT-000: File naming convention
  const baseName = path.basename(filePath);
  if (!FILE_NAMING_RE.test(baseName)) {
    errors.push(\`EVT-000: File "\${baseName}" must follow ${cfg.fileNaming === 'pascal' ? 'PascalCase' : 'kebab-case'} naming\`);
  }

  function visit(node) {
    // EVT-001: No broker SDK or outer-layer imports in domain events
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const mod = node.moduleSpecifier.text;
      if (FORBIDDEN_BROKERS.has(mod) || [...FORBIDDEN_BROKERS].some((b) => mod.startsWith(b + '/'))) {
        errors.push(\`EVT-001: Forbidden broker import "\${mod}" in \${filePath}\`);
      }
      if (OUTER_LAYER_RE.test(mod)) {
        errors.push(\`EVT-001: Forbidden outer-layer import "\${mod}" in \${filePath}\`);
      }
      if (PAYLOAD_PRIMITIVES_ONLY && /\\/(entities|aggregates)\\//i.test(mod)) {
        errors.push(\`EVT-002: Event must not import Entity/Aggregate "\${mod}" directly\`);
      }
    }

    // EVT-002: All event properties must be readonly
    if ((ts.isPropertyDeclaration(node) || ts.isPropertySignature(node)) && !node.modifiers?.some((m) => m.kind === ts.SyntaxKind.ReadonlyKeyword)) {
      errors.push(\`EVT-002: Event property must be readonly in \${filePath}\`);
    }

    // EVT-003: Integration Events must live outside domain/ and declare explicit eventName + schemaVersion
    if (
      SEPARATE_INTEGRATION &&
      (ts.isInterfaceDeclaration(node) || ts.isClassDeclaration(node)) &&
      node.name?.text.endsWith('IntegrationEvent')
    ) {
      if (/\\/domain\\//i.test(filePath)) {
        errors.push(\`EVT-003: IntegrationEvent "\${node.name.text}" must live outside domain/ (e.g. ${integrationGlob})\`);
      }
      if (REQUIRE_INTEGRATION_VERSIONING) {
        const members = new Set(
          node.members
            .map((m) => (m.name && ts.isIdentifier(m.name) ? m.name.text : ''))
            .filter(Boolean)
        );
        if (!members.has('eventName') || !members.has('schemaVersion')) {
          errors.push(\`EVT-003: IntegrationEvent "\${node.name.text}" must declare eventName and schemaVersion\`);
        }
      }
    }

    // EVT-004: Transactional Outbox forbids direct broker publish calls & OutboxRelay importing domain/events/
    if (ENFORCE_OUTBOX && ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const callText = node.expression.getText(sf);
      if (/(kafka|producer|channel|sns|sqs|nats)\\.(send|publish)$/i.test(callText)) {
        errors.push(\`EVT-004: Direct broker publish "\${callText}()" forbidden under Transactional Outbox\`);
      }
    }
    if (
      ENFORCE_OUTBOX &&
      /outbox[-_]?(relay|worker)/i.test(filePath) &&
      ts.isImportDeclaration(node) &&
      ts.isStringLiteral(node.moduleSpecifier) &&
      /\\/domain\\/events\\//i.test(node.moduleSpecifier.text)
    ) {
      errors.push(\`EVT-004: OutboxRelay must not import domain/events/ ("\${node.moduleSpecifier.text}"); translate before writing to outbox_events\`);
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
    const filePath = (typeof row.filePath === 'string' && row.filePath.trim()) || commentMatch?.[1] || '${cfg.fileNaming === 'pascal' ? 'OrderPlaced.ts' : 'order-placed.ts'}';
    const res = validateEventSample(code, filePath);
    if (res.ok) verified.push(line);
    else rejected.push(JSON.stringify({ line: idx + 1, errors: res.errors, sample: row }));
  });

  fs.writeFileSync(verifiedPath, verified.join('\\n') + (verified.length ? '\\n' : ''));
  fs.writeFileSync(rejectedPath, rejected.join('\\n') + (rejected.length ? '\\n' : ''));
  console.log(\`Events filter complete: \${verified.length} verified, \${rejected.length} rejected.\`);
}
`;
	}

	return `import { describe, it, expect } from 'vitest';
import { filesOfProject } from '@nielspeter/ts-archunit';
import ts from 'typescript';
import fs from 'node:fs';
import path from 'node:path';
import { globSync } from 'glob';

const FORBIDDEN_BROKERS = ${sdkArray};
const OUTER_LAYER_GLOBS = ${outerGlobsArray};
const FILE_NAMING_RE = ${fileNamingRegex};

describe('06 · Events & Reliability Architecture Rules', () => {
  it('EVT-000: domain/events/ files follow ${cfg.fileNaming === 'pascal' ? 'PascalCase' : 'kebab-case'} naming', () => {
    const files = globSync('${cfg.folderGlob}/*.ts', { ignore: ['**/*.spec.ts', '**/*.test.ts', '**/index.ts'] });
    const violations = files
      .map((f) => path.basename(f))
      .filter((name) => !FILE_NAMING_RE.test(name));
    expect(violations).toEqual([]);
  });

  it('EVT-001: domain/events/ never imports broker SDKs or outer layers', async () => {
    for (const outerGlob of OUTER_LAYER_GLOBS) {
      const rule = filesOfProject()
        .matchingPattern('${cfg.folderGlob}')
        .shouldNot()
        .dependOnFiles()
        .matchingPattern(outerGlob);
      await expect(rule).toPassAsync();
    }

    const files = globSync('${cfg.folderGlob}/*.ts', { ignore: ['**/*.spec.ts', '**/*.test.ts'] });
    const violations: string[] = [];
    for (const file of files) {
      const sf = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
      sf.forEachChild((node) => {
        if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
          const mod = node.moduleSpecifier.text;
          if (FORBIDDEN_BROKERS.some((b) => mod === b || mod.startsWith(\`\${b}/\`))) {
            violations.push(\`\${file} imports broker SDK "\${mod}"\`);
          }
        }
      });
    }
    expect(violations).toEqual([]);
  });

  it('EVT-002: domain events are immutable (readonly) and never embed Entities', () => {
    const files = globSync('${cfg.folderGlob}/*.ts', { ignore: ['**/*.spec.ts', '**/*.test.ts'] });
    const violations: string[] = [];

    for (const file of files) {
      const sf = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
      const visit = (node: ts.Node) => {
        if (${cfg.payloadPrimitivesOnly} && ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
          if (/\\/(entities|aggregates)\\//i.test(node.moduleSpecifier.text)) {
            violations.push(\`\${file} embeds Entity via "\${node.moduleSpecifier.text}"\`);
          }
        }
        if ((ts.isPropertyDeclaration(node) || ts.isPropertySignature(node)) && !node.modifiers?.some((m) => m.kind === ts.SyntaxKind.ReadonlyKeyword)) {
          violations.push(\`\${file} declares mutable property\`);
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
    }

    expect(violations).toEqual([]);
  });
${
	separateIntegration
		? `
  it('EVT-003: Integration Events live outside domain/ (${integrationGlob})${checkVersioning ? ' and declare eventName + schemaVersion' : ''}', () => {
    const files = globSync('src/**/*.ts', { ignore: ['**/*.spec.ts', '**/*.test.ts'] });
    const violations: string[] = [];

    for (const file of files) {
      const sf = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
      const visit = (node: ts.Node) => {
        if (
          (ts.isInterfaceDeclaration(node) || ts.isClassDeclaration(node)) &&
          node.name?.text.endsWith('IntegrationEvent')
        ) {
          if (/\\/domain\\//i.test(file)) {
            violations.push(\`\${file}: \${node.name.text} must not live inside domain/ (move to ${integrationGlob})\`);
          }
${
	checkVersioning
		? `          const members = new Set(
            node.members
              .map((m) => (m.name && ts.isIdentifier(m.name) ? m.name.text : ''))
              .filter(Boolean)
          );
          if (!members.has('eventName') || !members.has('schemaVersion')) {
            violations.push(\`\${file}: \${node.name.text} missing eventName or schemaVersion\`);
          }`
		: ''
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
}${
	enforceOutbox
		? `
  it('EVT-004: Transactional Outbox forbids direct broker publish and keeps OutboxRelay decoupled from domain/events/', () => {
    const files = globSync('${cfg.folderGlob}/*.ts', { ignore: ['**/*.spec.ts', '**/*.test.ts'] });
    const violations: string[] = [];

    for (const file of files) {
      const sf = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
      const visit = (node: ts.Node) => {
        if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
          const callText = node.expression.getText(sf);
          if (/(kafka|producer|channel|sns|sqs|nats)\\.(send|publish)$/i.test(callText)) {
            violations.push(\`\${file} calls "\${callText}()" directly instead of Transactional Outbox\`);
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
    }

    const relayFiles = globSync('src/**/*outbox*{relay,worker}*.ts', { ignore: ['**/*.spec.ts', '**/*.test.ts'], nocase: true });
    for (const file of relayFiles) {
      const sf = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
      sf.forEachChild((node) => {
        if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) && /\\/domain\\/events\\//i.test(node.moduleSpecifier.text)) {
          violations.push(\`\${file} imports domain/events/ ("\${node.moduleSpecifier.text}"); translate before writing to outbox_events\`);
        }
      });
    }

    expect(violations).toEqual([]);
  });
`
		: ''
}});
`;
}
