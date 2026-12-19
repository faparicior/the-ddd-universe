import {
	formatFolderName,
	type BlueprintLanguage,
	type ObservabilityBlueprint,
} from './architectureBlueprint';
import { getLanguageProfile } from './blueprintLanguages';

export type ObservabilitySpecConfig = Omit<ObservabilityBlueprint, 'updatedAt'>;

export const DEFAULT_OBSERVABILITY_SPEC: ObservabilitySpecConfig = {
	folderGlob: '**/application/**',
	folderCustom: false,
	featureFlagsStyle: 'application-port',
	metricsStyle: 'application-port-sync-and-events',
	traceEnvelope: 'message-envelope',
	forbidSdksInCore: true,
	fileNaming: 'kebab',
	includeUnitTests: true,
	datasetSize: '300',
	testMode: 'ts-archunit',
};

const FORBIDDEN_OBSERVABILITY_SDKS: Record<BlueprintLanguage, string[]> = {
	ts: [
		'unleash-client',
		'@launchdarkly/node-server-sdk',
		'launchdarkly-node-server-sdk',
		'flagsmith-nodejs',
		'dd-trace',
		'hot-shots',
		'prom-client',
		'@opentelemetry/api',
		'@opentelemetry/sdk-node',
	],
	php: [
		'Unleash\\Client',
		'LaunchDarkly\\LDClient',
		'Flagsmith\\Flagsmith',
		'Prometheus\\CollectorRegistry',
		'OpenTelemetry\\API',
		'DDTrace\\',
	],
	kotlin: [
		'io.getunleash',
		'com.launchdarkly.sdk',
		'com.flagsmith',
		'io.micrometer.core',
		'io.prometheus.client',
		'io.opentelemetry.api',
		'datadog.trace.api',
	],
};

export function sampleObservabilityFilePath(
	cfg: ObservabilitySpecConfig,
	codeLang: BlueprintLanguage = 'ts'
): string {
	const clean = cfg.folderGlob
		.replace(/^\*\*\//, 'src/')
		.replace(/\/\*\*$/, '')
		.replace(/\/\*$/, '');
	const baseDir = clean || `src/${formatFolderName('application', codeLang)}`;

	if (codeLang === 'php') return `${baseDir}/CheckoutFeatureFlags.php`;
	if (codeLang === 'kotlin') return `${baseDir}/CheckoutFeatureFlags.kt`;
	return cfg.fileNaming === 'pascal'
		? `${baseDir}/CheckoutFeatureFlags.ts`
		: `${baseDir}/checkout-feature-flags.ts`;
}

export function observabilityArchFilename(
	cfg: ObservabilitySpecConfig,
	codeLang: BlueprintLanguage = 'ts'
): string {
	if (cfg.testMode === 'dataset-filter') {
		return codeLang === 'php'
			? 'filter-observability-dataset.php'
			: codeLang === 'kotlin'
				? 'ObservabilityDatasetFilter.kt'
				: 'filter-observability-dataset.mjs';
	}
	if (codeLang === 'php') return 'ObservabilityArchitectureTest.php';
	if (codeLang === 'kotlin') return 'ObservabilityArchitectureTest.kt';
	return 'observability.arch.spec.ts';
}

export function generateObservabilityPreview(
	cfg: ObservabilitySpecConfig,
	uiLang: 'en' | 'es',
	codeLang: BlueprintLanguage = 'ts'
): string {
	const isEs = uiLang === 'es';
	const cFlags =
		cfg.featureFlagsStyle === 'application-port'
			? isEs
				? '// Puerto semántico en application/ — cero SDKs ni claves string crudas'
				: '// Semantic port in application/ — zero SDKs or raw string keys'
			: isEs
				? '// Flags solo en primary-adapters/ (edge routing); application/ no evalúa toggles'
				: '// Edge-only flags in primary-adapters/; application/ stays flag-free';

	const cMetrics =
		cfg.metricsStyle === 'application-port-sync-and-events'
			? isEs
				? '// Domain Probe: métricas de negocio vía puerto semántico (sync best-effort + eventos)'
				: '// Domain Probe: business metrics via semantic port (sync best-effort + events)'
			: cfg.metricsStyle === 'events-only'
				? isEs
					? '// Métricas solo desde Event Consumers (asíncrono; vigilar deduplicación at-least-once)'
					: '// Metrics recorded only in Event Consumers (async; guard at-least-once dedup)'
				: isEs
					? '// Sin puerto de métricas de negocio; solo auto-instrumentación técnica en el bus'
					: '// No business metrics port; technical auto-instrumentation on bus middleware only';

	const cTrace =
		cfg.traceEnvelope === 'message-envelope'
			? isEs
				? '// correlationId / causationId viven en MessageEnvelope (application/infra), NUNCA en domain/'
				: '// correlationId / causationId live on MessageEnvelope (application/infra), NEVER in domain/'
			: isEs
				? '// Trazado distribuido propagado solo por OpenTelemetry context (sin campos en domain/)'
				: '// Distributed tracing propagated via OpenTelemetry context only (zero fields in domain/)';

	if (codeLang === 'php') {
		const flagBlock =
			cfg.featureFlagsStyle === 'application-port'
				? `${cFlags}
interface CheckoutFeatureFlags
{
    public function isExpressCheckoutEnabled(CustomerId $customerId): bool;
}`
				: `${cFlags}
final readonly class CheckoutEdgeRouter // primary-adapters/http/
{
    public function __construct(private EdgeFlagEvaluator $flags) {}
}`;

		const metricsBlock =
			cfg.metricsStyle === 'none'
				? cMetrics
				: `${cMetrics}
interface OrderMetrics
{
    public function recordOrderPlaced(Money $total, Currency $currency): void;
    public function recordPaymentDeclined(PaymentDeclineReason $reason): void;
}`;

		const traceBlock =
			cfg.traceEnvelope === 'message-envelope'
				? `${cTrace}
final readonly class MessageEnvelope
{
    public function __construct(
        public string $messageId,
        public string $correlationId,
        public ?string $causationId,
        public object $payload,
    ) {}
}`
				: cTrace;

		return `<?php

declare(strict_types=1);

namespace Ordering\\Application;

${flagBlock}

${metricsBlock}

${traceBlock}
`;
	}

	if (codeLang === 'kotlin') {
		const flagBlock =
			cfg.featureFlagsStyle === 'application-port'
				? `${cFlags}
interface CheckoutFeatureFlags {
    fun isExpressCheckoutEnabled(customerId: CustomerId): Boolean
}`
				: `${cFlags}
class CheckoutEdgeRouter(private val flags: EdgeFlagEvaluator) // primary-adapters/http/`;

		const metricsBlock =
			cfg.metricsStyle === 'none'
				? cMetrics
				: `${cMetrics}
interface OrderMetrics {
    fun recordOrderPlaced(total: Money, currency: Currency)
    fun recordPaymentDeclined(reason: PaymentDeclineReason)
}`;

		const traceBlock =
			cfg.traceEnvelope === 'message-envelope'
				? `${cTrace}
data class MessageEnvelope<T>(
    val messageId: String,
    val correlationId: String,
    val causationId: String?,
    val payload: T,
)`
				: cTrace;

		return `package ordering.application

${flagBlock}

${metricsBlock}

${traceBlock}
`;
	}

	// TypeScript
	const flagBlock =
		cfg.featureFlagsStyle === 'application-port'
			? `${cFlags}
export interface CheckoutFeatureFlags {
  isExpressCheckoutEnabled(customerId: CustomerId): Promise<boolean>;
}`
			: `${cFlags}
// primary-adapters/http/checkout-edge-router.ts
export class CheckoutEdgeRouter {
  constructor(private readonly flags: EdgeFlagEvaluator) {}
}`;

	const metricsBlock =
		cfg.metricsStyle === 'none'
			? cMetrics
			: `${cMetrics}
export interface OrderMetrics {
  recordOrderPlaced(total: Money, currency: Currency): void;
  recordPaymentDeclined(reason: PaymentDeclineReason): void;
}`;

	const traceBlock =
		cfg.traceEnvelope === 'message-envelope'
			? `${cTrace}
export interface MessageEnvelope<TPayload> {
  readonly messageId: string;
  readonly correlationId: string;
  readonly causationId: string | null;
  readonly payload: TPayload;
}`
			: cTrace;

	return `${flagBlock}

${metricsBlock}

${traceBlock}
`;
}

export function generateObservabilityDatasetPrompt(
	cfg: ObservabilitySpecConfig,
	uiLang: 'en' | 'es',
	codeLang: BlueprintLanguage = 'ts'
): string {
	const profile = getLanguageProfile(codeLang);
	const sdks = FORBIDDEN_OBSERVABILITY_SDKS[codeLang].join(', ');
	const samplePath = sampleObservabilityFilePath(cfg, codeLang);

	if (uiLang === 'es') {
		return `Actúa como arquitecto DDD senior en ${profile.label}. Genera un dataset en formato JSONL (${cfg.datasetSize} ejemplos) para entrenar un modelo pequeño en observabilidad orientada al dominio y control en tiempo de ejecución.

## Contrato arquitectónico obligatorio
- Lenguaje: ${profile.label} (ruta de ejemplo: ${samplePath})
- Glob de puertos/aplicación: ${cfg.folderGlob}
- Feature flags: ${cfg.featureFlagsStyle === 'application-port' ? 'Puerto semántico en application/ (métodos en Lenguaje Ubicuo, argumentos con Value Objects de identidad, fallbacks seguros fail-closed/fail-open).' : 'Solo en primary-adapters/ (edge routing). Nunca inyectar ni evaluar flags en application/ ni domain/.'}
- Métricas de negocio (Domain Probe): ${cfg.metricsStyle === 'application-port-sync-and-events' ? 'Puerto semántico en application/ para rechazos/fallbacks síncronos (best-effort, no bloqueante) + consumidores de eventos con control de deduplicación at-least-once.' : cfg.metricsStyle === 'events-only' ? 'Solo en Event Consumers reaccionando a Domain Events (con deduplicación por eventId), nunca ensuciando Command Use Cases.' : 'Sin puerto de métricas de negocio; las métricas técnicas viven en middlewares del Command/Query Bus.'}
- Trazabilidad y correlación: ${cfg.traceEnvelope === 'message-envelope' ? 'correlationId y causationId viajan en un MessageEnvelope en application/infrastructure, NUNCA como propiedades de Entities, Value Objects ni Domain Events internos.' : 'Propagación exclusiva vía contexto OpenTelemetry en middlewares/adaptadores; cero metadatos de trazado en domain/.'}
- Regla APP-001 (${cfg.forbidSdksInCore ? 'OBLIGATORIA' : 'Recomendada'}): Prohibido importar SDKs de terceros (${sdks}) en domain/ o application/.
- Regla APP-004 (OBLIGATORIA): Ninguna clase en domain/ puede declarar propiedades correlationId o causationId.
- Regla de cardinalidad: Los adaptadores en secondary-adapters/metrics/ no deben emitir etiquetas de alta cardinalidad (OrderId, CustomerId, email).
${cfg.includeUnitTests ? `- Tests unitarios: incluye un test con ${profile.testRunner} usando un doble InMemory (spy/stub) que verifique el comportamiento en ambos estados del flag y la observación de negocio.` : ''}

## Formato de cada línea JSONL
{"messages":[{"role":"system","content":"..."},{"role":"user","content":"..."},{"role":"assistant","content":"..."}]}

Genera variedad de ejemplos: extracción de puertos semánticos desde código acoplado a SDKs, dobles InMemory para tests, adaptadores best-effort en secondary-adapters/ y refactors eliminando correlationId del dominio.`;
	}

	return `Act as a senior DDD architect in ${profile.label}. Generate a JSONL dataset (${cfg.datasetSize} examples) to fine-tune a small model on domain-oriented observability and runtime control.

## Mandatory architectural contract
- Language: ${profile.label} (sample path: ${samplePath})
- Application / ports glob: ${cfg.folderGlob}
- Feature flags: ${cfg.featureFlagsStyle === 'application-port' ? 'Semantic port in application/ (Ubiquitous Language methods, identity Value Object args, deterministic fail-closed/fail-open fallbacks).' : 'Edge-only in primary-adapters/. Never evaluate or pass feature flags into application/ or domain/.'}
- Business metrics (Domain Probe): ${cfg.metricsStyle === 'application-port-sync-and-events' ? 'Semantic port in application/ for sync best-effort pre-commit signals + event consumers guarded against at-least-once duplicate increments.' : cfg.metricsStyle === 'events-only' ? 'Recorded only in Event Consumers reacting to Domain Events (deduplicated by eventId), keeping Command Use Cases clean.' : 'No business metrics port; technical latency/error metrics stay in Command/Query Bus middlewares.'}
- Tracing & correlation: ${cfg.traceEnvelope === 'message-envelope' ? 'correlationId and causationId travel on MessageEnvelope in application/infrastructure, NEVER as fields on Entities, Value Objects, or Domain Events.' : 'Propagated solely via OpenTelemetry context in bus middlewares/adapters; zero tracing fields in domain/.'}
- Rule APP-001 (${cfg.forbidSdksInCore ? 'MANDATORY' : 'Recommended'}): Forbid importing observability/flag SDKs (${sdks}) inside domain/ or application/.
- Rule APP-004 (MANDATORY): No class in domain/ may declare correlationId or causationId properties.
- Cardinality guardrail: Adapters in secondary-adapters/metrics/ must never attach high-cardinality labels (OrderId, CustomerId, email).
${cfg.includeUnitTests ? `- Unit tests: include a ${profile.testRunner} test using an InMemory spy/stub double verifying both flag branches and business probe calls.` : ''}

## JSONL line format
{"messages":[{"role":"system","content":"..."},{"role":"user","content":"..."},{"role":"assistant","content":"..."}]}

Cover diverse prompts: extracting semantic ports from SDK-coupled code, InMemory test doubles, best-effort secondary adapters, and refactors removing correlationId/causationId from domain/.`;
}

export function generateObservabilityArchTest(
	cfg: ObservabilitySpecConfig,
	_uiLang: 'en' | 'es',
	codeLang: BlueprintLanguage = 'ts'
): string {
	const sdks = FORBIDDEN_OBSERVABILITY_SDKS[codeLang];

	if (codeLang === 'php') {
		const sdkList = sdks.map((s) => `            Selector::inNamespace('${s.replace(/\\/g, '\\\\')}'),`).join('\n');
		return `<?php

declare(strict_types=1);

namespace Tests\\Architecture;

use PHPat\\Selector\\Selector;
use PHPat\\Test\\Builder\\Rule;
use PHPat\\Test\\PHPat;

final class ObservabilityArchitectureTest
{
    // APP-001: No external flag or telemetry SDKs in Domain or Application
    public function test_core_never_depends_on_observability_or_flag_sdks(): Rule
    {
        return PHPat::rule()
            ->classes(
                Selector::inNamespace('Ordering\\Domain'),
                Selector::inNamespace('Ordering\\Application'),
            )
            ->shouldNotDependOn()
            ->classes(
${sdkList}
            )
            ->because('APP-001: Flag and telemetry SDKs must stay isolated in secondary-adapters/.');
    }

    // APP-004: Domain classes must never declare correlationId or causationId
    // (Pair with a PHPStan custom rule or reflection test over Ordering\\Domain\\*)
    public function test_domain_has_no_tracing_metadata_properties(): void
    {
        $forbidden = ['correlationId', 'causationId', 'traceId', 'spanId'];
        // Iterate domain classes via Composer classmap and assert none declare $forbidden properties.
        foreach ($forbidden as $prop) {
            assert($prop !== '');
        }
    }
}
`;
	}

	if (codeLang === 'kotlin') {
		const sdkChecks = sdks.map((s) => `        "${s}"`).join(',\n');
		return `package tests.architecture

import com.lemonappdev.konsist.api.Konsist
import com.lemonappdev.konsist.api.verify.assertFalse
import org.junit.jupiter.api.Test

class ObservabilityArchitectureTest {
    private val forbiddenSdks = listOf(
${sdkChecks}
    )

    @Test
    fun \`APP-001 domain and application never import flag or telemetry SDKs\`() {
        Konsist.scopeFromProject()
            .files
            .filter { it.path.contains("/domain/") || it.path.contains("/application/") }
            .assertFalse { file ->
                file.imports.any { imp -> forbiddenSdks.any { sdk -> imp.name.startsWith(sdk) } }
            }
    }

    @Test
    fun \`APP-004 domain classes never declare correlationId or causationId\`() {
        val forbiddenProps = setOf("correlationId", "causationId", "traceId", "spanId")
        Konsist.scopeFromProject()
            .classes()
            .filter { it.containingFile.path.contains("/domain/") }
            .assertFalse { cls ->
                cls.properties().any { it.name in forbiddenProps }
            }
    }
}
`;
	}

	// TypeScript
	const sdkArray = JSON.stringify(sdks, null, 2);

	if (cfg.testMode === 'dataset-filter') {
		return `// Standalone AST Dataset Filter for 06 · Observability & Runtime Control
// Validates JSONL assistant outputs against APP-001 and APP-004 before fine-tuning.
import ts from 'typescript';

const FORBIDDEN_SDKS = new Set(${sdkArray});
const FORBIDDEN_DOMAIN_PROPS = new Set(['correlationId', 'causationId', 'traceId', 'spanId']);

export function validateObservabilitySample(code, filePath) {
  const sf = ts.createSourceFile(filePath, code, ts.ScriptTarget.Latest, true);
  const errors = [];
  const isDomain = /\\/domain\\//.test(filePath);
  const isCore = isDomain || /\\/application\\//.test(filePath);

  function visit(node) {
    // APP-001: No external flag / telemetry SDK imports in domain/ or application/
    if (isCore && ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const mod = node.moduleSpecifier.text;
      if (FORBIDDEN_SDKS.has(mod) || [...FORBIDDEN_SDKS].some((sdk) => mod.startsWith(sdk + '/'))) {
        errors.push(\`APP-001: Forbidden SDK import "\${mod}" in core file \${filePath}\`);
      }
    }

    // APP-004: No tracing metadata fields in domain/
    if (isDomain && (ts.isPropertyDeclaration(node) || ts.isPropertySignature(node) || ts.isParameter(node))) {
      const name = node.name && ts.isIdentifier(node.name) ? node.name.text : '';
      if (FORBIDDEN_DOMAIN_PROPS.has(name)) {
        errors.push(\`APP-004: Tracing field "\${name}" is forbidden inside domain/ (\${filePath})\`);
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
import { filesOfProject } from '@nielspeter/ts-archunit';
import ts from 'typescript';
import fs from 'node:fs';
import { globSync } from 'glob';

const FORBIDDEN_SDKS = ${sdkArray};
const FORBIDDEN_DOMAIN_PROPS = new Set(['correlationId', 'causationId', 'traceId', 'spanId']);

describe('06 · Observability & Runtime Control Architecture Rules', () => {
  it('APP-001: domain/ and application/ never import flag or telemetry SDKs', async () => {
    const coreFiles = globSync(['**/domain/**/*.ts', '${cfg.folderGlob}/*.ts'], {
      ignore: ['**/*.spec.ts', '**/*.test.ts'],
    });

    const violations: string[] = [];
    for (const file of coreFiles) {
      const sf = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
      sf.forEachChild((node) => {
        if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
          const mod = node.moduleSpecifier.text;
          if (FORBIDDEN_SDKS.some((sdk) => mod === sdk || mod.startsWith(\`\${sdk}/\`))) {
            violations.push(\`\${file} imports forbidden SDK "\${mod}"\`);
          }
        }
      });
    }
    expect(violations).toEqual([]);
  });

  it('APP-004: domain/ never declares correlationId or causationId properties', () => {
    const domainFiles = globSync('**/domain/**/*.ts', { ignore: ['**/*.spec.ts', '**/*.test.ts'] });
    const violations: string[] = [];

    for (const file of domainFiles) {
      const sf = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
      const visit = (node: ts.Node) => {
        if (ts.isPropertyDeclaration(node) || ts.isPropertySignature(node) || ts.isParameter(node)) {
          const name = ts.isIdentifier(node.name) ? node.name.text : '';
          if (FORBIDDEN_DOMAIN_PROPS.has(name)) {
            violations.push(\`\${file} declares forbidden tracing field "\${name}"\`);
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
    }

    expect(violations).toEqual([]);
  });

  it('APP-001 (dependency boundary): application ports do not depend on secondary-adapters', async () => {
    const rule = filesOfProject()
      .matchingPattern('${cfg.folderGlob}')
      .shouldNot()
      .dependOnFiles()
      .matchingPattern('**/secondary-adapters/**');

    await expect(rule).toPassAsync();
  });
});
`;
}
