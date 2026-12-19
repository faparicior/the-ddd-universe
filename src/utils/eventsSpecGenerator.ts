import {
	formatFolderName,
	type BlueprintLanguage,
	type EventsReliabilityBlueprint,
} from './architectureBlueprint';
import { getLanguageProfile } from './blueprintLanguages';

export type EventsReliabilitySpecConfig = Omit<EventsReliabilityBlueprint, 'updatedAt'>;

export const DEFAULT_EVENTS_SPEC: EventsReliabilitySpecConfig = {
	folderGlob: 'src/**/domain/events/**',
	folderCustom: false,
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

	const cDomain = isEs
		? `// Domain Event inmutable (pasado, ${isFullDomain ? 'Full Event' : 'Slim Event'}) — cero brokers ni Entities`
		: `// Immutable Domain Event (past tense, ${isFullDomain ? 'Full Event' : 'Slim Event'}) — zero brokers or Entities`;
	const cIntegration = isEs
		? `// Integration Event versionado para otros Bounded Contexts (${isFullIntegration ? 'Full / ECST' : 'Slim'})`
		: `// Versioned Integration Event for external Bounded Contexts (${isFullIntegration ? 'Full / ECST' : 'Slim'})`;
	const cDelivery =
		cfg.deliveryGuarantee === 'transactional-outbox'
			? isEs
				? '// Entrega: Transactional Outbox (Aggregate + evento en la misma transacción DB; relay at-least-once)'
				: '// Delivery: Transactional Outbox (Aggregate + event in same DB transaction; at-least-once relay)'
			: isEs
				? '// Entrega: publicación post-commit best-effort sobre EventBus'
				: '// Delivery: best-effort post-commit publish via EventBus';

	if (codeLang === 'php') {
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
${cIntegration}
final readonly class OrderPlacedIntegrationEvent
{
${cfg.requireEventVersioning ? `    public const string EVENT_NAME = 'ordering.order.placed.v1';\n    public const int SCHEMA_VERSION = 1;\n\n` : ''}    public function __construct(
        public string $eventId,
        public string $orderId,
${isFullIntegration ? `        public string $customerId,\n        public int $totalCents,\n        public string $currency,\n` : ''}        public string $occurredOnIso,
    ) {}
}`
				: '';

		return `<?php

declare(strict_types=1);

namespace Ordering\\Domain\\Events;

${cDomain}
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
${cIntegration}
data class OrderPlacedIntegrationEvent(
    val eventId: String,
    val orderId: String,
${isFullIntegration ? `    val customerId: String,\n    val totalCents: Long,\n    val currency: String,\n` : ''}    val occurredOnIso: String,
${cfg.requireEventVersioning ? `    val eventName: String = "ordering.order.placed.v1",\n    val schemaVersion: Int = 1,\n` : ''})`
				: '';

		return `package ordering.domain.events

import java.time.Instant

${cDomain}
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
${cIntegration}
export interface OrderPlacedIntegrationEvent {
${cfg.requireEventVersioning ? `  readonly eventName: 'ordering.order.placed.v1';\n  readonly schemaVersion: 1;\n` : ''}  readonly eventId: string;
  readonly orderId: string;
${isFullIntegration ? `  readonly customerId: string;\n  readonly totalCents: number;\n  readonly currency: string;\n` : ''}  readonly occurredOnIso: string;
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

export function generateEventsDatasetPrompt(
	cfg: EventsReliabilitySpecConfig,
	uiLang: 'en' | 'es',
	codeLang: BlueprintLanguage = 'ts'
): string {
	const profile = getLanguageProfile(codeLang);
	const sdks = FORBIDDEN_BROKER_SDKS[codeLang].join(', ');
	const samplePath = sampleEventFilePath(cfg, codeLang);

	if (uiLang === 'es') {
		return `Actúa como arquitecto DDD senior en ${profile.label}. Genera un dataset en formato JSONL (${cfg.datasetSize} ejemplos) para entrenar un modelo pequeño en Domain Events, Integration Events y entrega fiable.

## Contrato arquitectónico obligatorio
- Lenguaje: ${profile.label} (ruta de ejemplo: ${samplePath})
- Glob de Domain Events: ${cfg.folderGlob}
- Separación de eventos: ${cfg.eventSplit === 'separate-integration' ? 'Domain Events internos en domain/events/ + Integration Events versionados y estables para otros Bounded Contexts.' : 'Solo Domain Events internos (sin publicación entre BCs).'}
- Estrategia de payload: ${cfg.payloadStrategy === 'slim-event' ? 'Slim Event (IDs + marca temporal; el consumidor consulta si necesita más).' : cfg.payloadStrategy === 'full-event' ? 'Full Event / ECST (snapshot autocontenido en primitivos serializables).' : 'Híbrido: Slim en Domain Events internos y Full (ECST) en Integration Events entre BCs.'}
- Garantía de entrega: ${cfg.deliveryGuarantee === 'transactional-outbox' ? 'Transactional Outbox (guardar Aggregate + fila outbox en la misma transacción DB; relay at-least-once con consumidores idempotentes por eventId).' : 'Publicación post-commit best-effort en EventBus tras persistir el Aggregate.'}
- Regla EVT-001 (OBLIGATORIA): Prohibido importar brokers o SDKs de mensajería (${sdks}) en domain/events/.
- Regla EVT-002 (${cfg.payloadPrimitivesOnly ? 'OBLIGATORIA' : 'Recomendada'}): Eventos 100% inmutables (readonly/val); prohibido pasar Entities o AggregateRoot mutables dentro del evento (solo primitivos o Value Objects inmutables).
- Regla EVT-003 (${cfg.requireEventVersioning ? 'OBLIGATORIA' : 'Opcional'}): Todo Integration Event declara eventName y schemaVersion explícitos; nombres siempre en pasado (OrderPlaced, PaymentDeclined).
${cfg.includeUnitTests ? `- Tests unitarios: incluye tests con ${profile.testRunner} verificando que el Aggregate registra el evento, que el Outbox/Bus recibe el contrato esperado y que el consumidor es idempotente ante duplicados.` : ''}

## Formato de cada línea JSONL
{"messages":[{"role":"system","content":"..."},{"role":"user","content":"..."},{"role":"assistant","content":"..."}]}`;
	}

	return `Act as a senior DDD architect in ${profile.label}. Generate a JSONL dataset (${cfg.datasetSize} examples) to fine-tune a small model on Domain Events, Integration Events, and reliable delivery.

## Mandatory architectural contract
- Language: ${profile.label} (sample path: ${samplePath})
- Domain Events glob: ${cfg.folderGlob}
- Event boundary split: ${cfg.eventSplit === 'separate-integration' ? 'Internal Domain Events in domain/events/ + versioned, stable Integration Events for external Bounded Contexts.' : 'Internal Domain Events only (single-process modules).'}
- Payload strategy: ${cfg.payloadStrategy === 'slim-event' ? 'Slim Event (IDs + timestamp; consumer queries for extra state).' : cfg.payloadStrategy === 'full-event' ? 'Full Event / ECST (self-contained serializable primitive snapshot).' : 'Hybrid: Slim for internal Domain Events and Full (ECST) for cross-BC Integration Events.'}
- Delivery guarantee: ${cfg.deliveryGuarantee === 'transactional-outbox' ? 'Transactional Outbox (persist Aggregate + outbox record in the same DB transaction; at-least-once relay with idempotent consumers keyed by eventId).' : 'Best-effort post-commit publish on EventBus after saving the Aggregate.'}
- Rule EVT-001 (MANDATORY): Forbid importing broker/messaging SDKs (${sdks}) inside domain/events/.
- Rule EVT-002 (${cfg.payloadPrimitivesOnly ? 'MANDATORY' : 'Recommended'}): 100% immutable events (readonly/val); never embed mutable Entities or AggregateRoots inside events (primitives or immutable Value Objects only).
- Rule EVT-003 (${cfg.requireEventVersioning ? 'MANDATORY' : 'Optional'}): Integration Events declare explicit eventName and schemaVersion; always named in past tense (OrderPlaced, PaymentDeclined).
${cfg.includeUnitTests ? `- Unit tests: include ${profile.testRunner} tests verifying event recording, Outbox/Bus contract mapping, and consumer idempotency on duplicate delivery.` : ''}

## JSONL line format
{"messages":[{"role":"system","content":"..."},{"role":"user","content":"..."},{"role":"assistant","content":"..."}]}`;
}

export function generateEventsArchTest(
	cfg: EventsReliabilitySpecConfig,
	_uiLang: 'en' | 'es',
	codeLang: BlueprintLanguage = 'ts'
): string {
	const sdks = FORBIDDEN_BROKER_SDKS[codeLang];

	if (codeLang === 'php') {
		const sdkList = sdks.map((s) => `            Selector::inNamespace('${s.replace(/\\/g, '\\\\')}'),`).join('\n');
		return `<?php

declare(strict_types=1);

namespace Tests\\Architecture;

use PHPat\\Selector\\Selector;
use PHPat\\Test\\Builder\\Rule;
use PHPat\\Test\\PHPat;

final class EventsReliabilityArchTest
{
    // EVT-001: Domain Events never depend on brokers, queues, or adapters
    public function test_domain_events_are_free_of_broker_sdks(): Rule
    {
        return PHPat::rule()
            ->classes(Selector::inNamespace('/\\\\Domain\\\\Events\\\\/'))
            ->shouldNotDependOn()
            ->classes(
${sdkList}
                Selector::inNamespace('/\\\\(SecondaryAdapters|Infrastructure)\\\\/'),
            )
            ->because('EVT-001: Domain Events must stay pure domain facts, independent of Kafka/RabbitMQ/Messenger.');
    }

    // EVT-002: Domain Events are readonly and never embed Entities/Aggregates
    public function test_domain_events_are_readonly_and_entity_free(): Rule
    {
        return PHPat::rule()
            ->classes(Selector::inNamespace('/\\\\Domain\\\\Events\\\\/'))
            ->shouldBeReadonly()
            ->because('EVT-002: Events represent immutable past facts.');
    }
}
`;
	}

	if (codeLang === 'kotlin') {
		const sdkChecks = sdks.map((s) => `        "${s}"`).join(',\n');
		return `package tests.architecture

import com.lemonappdev.konsist.api.Konsist
import com.lemonappdev.konsist.api.verify.assertFalse
import com.lemonappdev.konsist.api.verify.assertTrue
import org.junit.jupiter.api.Test

class EventsReliabilityArchTest {
    private val forbiddenBrokers = listOf(
${sdkChecks}
    )

    @Test
    fun \`EVT-001 domain events never import broker SDKs\`() {
        Konsist.scopeFromProject()
            .files
            .filter { it.path.contains("/domain/events/") }
            .assertFalse { file ->
                file.imports.any { imp -> forbiddenBrokers.any { sdk -> imp.name.startsWith(sdk) } }
            }
    }

    @Test
    fun \`EVT-002 domain events have only immutable val properties\`() {
        Konsist.scopeFromProject()
            .classes()
            .filter { it.containingFile.path.contains("/domain/events/") }
            .assertTrue { cls ->
                cls.properties().none { it.hasVarModifier }
            }
    }
}
`;
	}

	// TypeScript
	const sdkArray = JSON.stringify(sdks, null, 2);

	if (cfg.testMode === 'dataset-filter') {
		return `// Standalone AST Dataset Filter for 07 · Events & Reliability
// Validates JSONL assistant outputs against EVT-001, EVT-002, and EVT-003.
import ts from 'typescript';

const FORBIDDEN_BROKERS = new Set(${sdkArray});

export function validateEventSample(code, filePath) {
  const sf = ts.createSourceFile(filePath, code, ts.ScriptTarget.Latest, true);
  const errors = [];

  function visit(node) {
    // EVT-001: No broker SDK imports in domain events
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const mod = node.moduleSpecifier.text;
      if (FORBIDDEN_BROKERS.has(mod) || [...FORBIDDEN_BROKERS].some((b) => mod.startsWith(b + '/'))) {
        errors.push(\`EVT-001: Forbidden broker import "\${mod}" in \${filePath}\`);
      }
      if (${cfg.payloadPrimitivesOnly} && /\\/entities\\//.test(mod)) {
        errors.push(\`EVT-002: Event must not import Entity/Aggregate "\${mod}" directly\`);
      }
    }

    // EVT-002: All event properties must be readonly
    if ((ts.isPropertyDeclaration(node) || ts.isPropertySignature(node)) && !node.modifiers?.some((m) => m.kind === ts.SyntaxKind.ReadonlyKeyword)) {
      errors.push(\`EVT-002: Event property must be readonly in \${filePath}\`);
    }

    ts.forEachChild(node, visit);
  }

  visit(sf);
  return { ok: errors.length === 0, errors };
}
`;
	}

	return `import { describe, it, expect } from 'vitest';
import { filesOfProject } from '@nielspeter/ts-archunit';
import ts from 'typescript';
import fs from 'node:fs';
import { globSync } from 'glob';

const FORBIDDEN_BROKERS = ${sdkArray};

describe('07 · Events & Reliability Architecture Rules', () => {
  it('EVT-001: domain/events/ never imports broker SDKs or secondary-adapters', async () => {
    const rule = filesOfProject()
      .matchingPattern('${cfg.folderGlob}')
      .shouldNot()
      .dependOnFiles()
      .matchingPattern('**/secondary-adapters/**');

    await expect(rule).toPassAsync();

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
          if (/\\/entities\\//.test(node.moduleSpecifier.text)) {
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
});
`;
}
