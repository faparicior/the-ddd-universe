import {
	formatFolderName,
	type BlueprintLanguage,
	type ObservabilityBlueprint,
} from './architectureBlueprint';
import { getLanguageProfile } from './blueprintLanguages';

export type ObservabilitySpecConfig = Omit<ObservabilityBlueprint, 'updatedAt'>;
export type ObservabilityPromptMode = 'assistant' | 'dataset';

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

export function observabilityPromptFilename(promptMode: ObservabilityPromptMode): string {
	return promptMode === 'assistant' ? 'observability-assistant-prompt.txt' : 'observability-dataset-prompt.txt';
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

function describeContractLines(
	cfg: ObservabilitySpecConfig,
	uiLang: 'en' | 'es',
	codeLang: BlueprintLanguage
): string[] {
	const profile = getLanguageProfile(codeLang);
	const sdks = FORBIDDEN_OBSERVABILITY_SDKS[codeLang].join(', ');
	const samplePath = sampleObservabilityFilePath(cfg, codeLang);

	if (uiLang === 'es') {
		const lines = [
			`- Lenguaje: ${profile.label} (ruta de ejemplo: ${samplePath})`,
			`- Glob de puertos/aplicación: ${cfg.folderGlob}`,
			codeLang === 'ts'
				? `- Naming de archivo (OBS-000): ${cfg.fileNaming === 'pascal' ? 'PascalCase (CheckoutFeatureFlags.ts)' : 'kebab-case (checkout-feature-flags.ts)'}.`
				: `- Naming de archivo: ${codeLang === 'php' ? 'PSR-4 PascalCase (CheckoutFeatureFlags.php)' : 'Kotlin PascalCase (CheckoutFeatureFlags.kt)'}.`,
			`- Regla OBS-001 (OBLIGATORIA): Prohibido importar SDKs de terceros (${sdks}) o secondary-adapters/ en domain/ o application/.`,
			`- Regla OBS-002 (OBLIGATORIA): Ninguna clase en domain/ puede declarar correlationId, causationId, traceId o spanId. Estrategia elegida: ${cfg.traceEnvelope === 'message-envelope' ? 'MessageEnvelope en application/infrastructure.' : 'Propagación exclusiva vía OpenTelemetry context (sin campos de trazado tampoco en Commands/Queries).'}`,
			`- Regla OBS-003 (OBLIGATORIA — Feature Flags): ${cfg.featureFlagsStyle === 'application-port' ? 'Puerto semántico (interfaz) en application/ con métodos en Lenguaje Ubicuo y argumentos Value Object; prohibido en domain/.' : 'Edge-only en primary-adapters/: prohibido inyectar o declarar *FeatureFlags en application/ o domain/.'}`,
			`- Regla OBS-004 (OBLIGATORIA — Métricas de negocio): ${cfg.metricsStyle === 'application-port-sync-and-events' ? 'Puerto semántico (Domain Probe) en application/ best-effort + Event Consumers con deduplicación.' : cfg.metricsStyle === 'events-only' ? 'Solo desde Event Consumers (prohibido inyectar *Metrics en Command/Query Use Cases).' : 'Sin puerto de métricas de negocio (prohibido inyectar *Metrics en Use Cases; solo auto-instrumentación del Bus).'}`,
			`- Regla de cardinalidad: Los adaptadores en secondary-adapters/metrics/ no deben emitir etiquetas de alta cardinalidad (OrderId, CustomerId, email).`,
		];
		if (cfg.includeUnitTests) {
			lines.push(
				`- Tests unitarios: incluye un test con ${profile.unitTestRunner} usando un doble InMemory (spy/stub) que verifique el comportamiento en ambos estados del flag y la observación de negocio.`
			);
		}
		return lines;
	}

	const lines = [
		`- Language: ${profile.label} (sample path: ${samplePath})`,
		`- Application / ports glob: ${cfg.folderGlob}`,
		codeLang === 'ts'
			? `- File naming (OBS-000): ${cfg.fileNaming === 'pascal' ? 'PascalCase (CheckoutFeatureFlags.ts)' : 'kebab-case (checkout-feature-flags.ts)'}.`
			: `- File naming: ${codeLang === 'php' ? 'PSR-4 PascalCase (CheckoutFeatureFlags.php)' : 'Kotlin PascalCase (CheckoutFeatureFlags.kt)'}.`,
		`- Rule OBS-001 (MANDATORY): Forbid importing observability/flag SDKs (${sdks}) or secondary-adapters/ inside domain/ or application/.`,
		`- Rule OBS-002 (MANDATORY): No class in domain/ may declare correlationId, causationId, traceId, or spanId. Selected strategy: ${cfg.traceEnvelope === 'message-envelope' ? 'MessageEnvelope in application/infrastructure.' : 'OpenTelemetry context propagation only (zero tracing fields on Commands/Queries either).'}`,
		`- Rule OBS-003 (MANDATORY — Feature Flags): ${cfg.featureFlagsStyle === 'application-port' ? 'Semantic port (interface) in application/ with Ubiquitous Language methods and Value Object args; forbidden in domain/.' : 'Edge-only in primary-adapters/: forbid injecting or declaring *FeatureFlags inside application/ or domain/.'}`,
		`- Rule OBS-004 (MANDATORY — Business Metrics): ${cfg.metricsStyle === 'application-port-sync-and-events' ? 'Semantic Domain Probe port in application/ (best-effort) + deduplicated Event Consumers.' : cfg.metricsStyle === 'events-only' ? 'Event Consumers only (forbid injecting *Metrics into Command/Query Use Cases).' : 'No business metrics port (forbid injecting *Metrics into Use Cases; bus auto-instrumentation only).'}`,
		`- Cardinality guardrail: Adapters in secondary-adapters/metrics/ must never attach high-cardinality labels (OrderId, CustomerId, email).`,
	];
	if (cfg.includeUnitTests) {
		lines.push(
			`- Unit tests: include a ${profile.unitTestRunner} test using an InMemory spy/stub double verifying both flag branches and business probe calls.`
		);
	}
	return lines;
}

export function generateObservabilityAssistantPrompt(
	cfg: ObservabilitySpecConfig,
	uiLang: 'en' | 'es',
	codeLang: BlueprintLanguage = 'ts'
): string {
	const profile = getLanguageProfile(codeLang);
	const contract = describeContractLines(cfg, uiLang, codeLang).join('\n');

	if (uiLang === 'es') {
		return `Actúa como arquitecto DDD senior en ${profile.label}. Cuando te pida diseñar o implementar un puerto de Feature Flags, una métrica de negocio (Domain Probe), trazabilidad o un adaptador de telemetría en este repositorio, aplica estrictamente este contrato ejecutable:

## Contrato arquitectónico obligatorio (09 · Observability & Runtime Control)
${contract}

## Formato de respuesta esperado
1. Ruta exacta de cada archivo nuevo o modificado respetando el glob y el naming configurado.
2. Implementación completa en ${profile.label} de los puertos semánticos, el adaptador best-effort en secondary-adapters/ y el doble InMemory.
${cfg.includeUnitTests ? `3. Suite de tests en ${profile.unitTestRunner} con doble InMemory cubriendo ambos estados del flag y las observaciones de negocio.\n` : ''}4. Breve checklist confirmando cumplimiento de OBS-001..OBS-004 y cardinalidad segura.`;
	}

	return `Act as a senior DDD architect in ${profile.label}. Whenever I ask you to design or implement a Feature Flags port, business metric (Domain Probe), tracing envelope, or telemetry adapter in this repository, strictly follow this executable contract:

## Mandatory architectural contract (09 · Observability & Runtime Control)
${contract}

## Expected response format
1. Exact file path for each created or modified file following the configured glob and naming convention.
2. Complete ${profile.label} implementation of semantic ports, best-effort adapter in secondary-adapters/, and InMemory double.
${cfg.includeUnitTests ? `3. ${profile.unitTestRunner} test suite using InMemory doubles covering both flag branches and business probes.\n` : ''}4. Short checklist confirming compliance with OBS-001..OBS-004 and safe label cardinality.`;
}

export function generateObservabilityDatasetPrompt(
	cfg: ObservabilitySpecConfig,
	uiLang: 'en' | 'es',
	codeLang: BlueprintLanguage = 'ts'
): string {
	const profile = getLanguageProfile(codeLang);
	const contract = describeContractLines(cfg, uiLang, codeLang).join('\n');

	if (uiLang === 'es') {
		return `Actúa como arquitecto DDD senior en ${profile.label}. Genera un dataset en formato JSONL (${cfg.datasetSize} ejemplos) para entrenar un modelo pequeño en observabilidad orientada al dominio y control en tiempo de ejecución.

## Contrato arquitectónico obligatorio
${contract}

## Diversidad requerida en el dataset
- Genera variedad de ejemplos: extracción de puertos semánticos desde código acoplado a SDKs, dobles InMemory para tests, adaptadores best-effort en secondary-adapters/ y refactors eliminando correlationId del dominio.
- Cada ejemplo debe pasar el validador AST standalone (\`${observabilityArchFilename({ ...cfg, testMode: 'dataset-filter' }, codeLang)}\`) sin errores.

## Formato de cada línea JSONL
{"messages":[{"role":"system","content":"..."},{"role":"user","content":"..."},{"role":"assistant","content":"..."}]}`;
	}

	return `Act as a senior DDD architect in ${profile.label}. Generate a JSONL dataset (${cfg.datasetSize} examples) to fine-tune a small model on domain-oriented observability and runtime control.

## Mandatory architectural contract
${contract}

## Required dataset diversity
- Cover diverse prompts: extracting semantic ports from SDK-coupled code, InMemory test doubles, best-effort secondary adapters, and refactors removing correlationId/causationId from domain/.
- Every sample must pass the standalone AST validator (\`${observabilityArchFilename({ ...cfg, testMode: 'dataset-filter' }, codeLang)}\`) with zero errors.

## JSONL line format
{"messages":[{"role":"system","content":"..."},{"role":"user","content":"..."},{"role":"assistant","content":"..."}]}`;
}

function generatePhpArchTest(cfg: ObservabilitySpecConfig): string {
	const sdks = FORBIDDEN_OBSERVABILITY_SDKS.php;
	const edgeOnlyFlags = cfg.featureFlagsStyle === 'edge-only';
	const forbidMetricsInUseCases = cfg.metricsStyle !== 'application-port-sync-and-events';
	const otelOnly = cfg.traceEnvelope === 'otel-only';

	if (cfg.testMode === 'dataset-filter') {
		const sdkPhp = sdks.map((s) => `    '${s.replace(/\\/g, '\\\\')}',`).join('\n');
		return `<?php

declare(strict_types=1);

/**
 * Standalone AST / Source Dataset Filter for 09 · Observability & Runtime Control (PHP 8.3+)
 * Validates JSONL outputs against OBS-001, OBS-002, OBS-003, and OBS-004.
 *
 * Usage:
 *   php filter-observability-dataset.php raw-dataset.jsonl verified.jsonl rejected.jsonl
 */

const FORBIDDEN_SDKS = [
${sdkPhp}
];

const EDGE_ONLY_FLAGS = ${edgeOnlyFlags ? 'true' : 'false'};
const FORBID_METRICS_IN_USE_CASES = ${forbidMetricsInUseCases ? 'true' : 'false'};
const OTEL_ONLY = ${otelOnly ? 'true' : 'false'};

/** @return list<string> */
function validateObservabilitySample(string $code, string $label): array
{
    $errors = [];
    $isDomain = (bool) preg_match('/^namespace\\s+[^;]*\\\\Domain(\\\\|;)/m', $code);
    $isApplication = (bool) preg_match('/^namespace\\s+[^;]*\\\\Application(\\\\|;)/m', $code);

    // OBS-001: No external flag or telemetry SDKs in Domain or Application
    if ($isDomain || $isApplication) {
        foreach (FORBIDDEN_SDKS as $sdk) {
            if (str_contains($code, $sdk)) {
                $errors[] = "OBS-001: Forbidden observability/flag SDK '{$sdk}' in core ({$label})";
            }
        }
    }

    // OBS-002: No tracing metadata fields in Domain (or in Application when otel-only)
    if ($isDomain && preg_match('/\\$(correlationId|causationId|traceId|spanId)\\b/', $code)) {
        $errors[] = "OBS-002: Tracing metadata property forbidden inside Domain ({$label})";
    }
    if (OTEL_ONLY && $isApplication && preg_match('/class\\s+MessageEnvelope\\b/', $code)) {
        $errors[] = "OBS-002: MessageEnvelope not expected under otel-only tracing strategy ({$label})";
    }

    // OBS-003: Feature flags placement
    if ($isDomain && preg_match('/(FeatureFlags|FlagEvaluator)\\b/', $code)) {
        $errors[] = "OBS-003: Feature flags must never live inside Domain ({$label})";
    }
    if (EDGE_ONLY_FLAGS && $isApplication && preg_match('/(FeatureFlags|FlagEvaluator)\\b/', $code)) {
        $errors[] = "OBS-003: Edge-only flags forbid *FeatureFlags inside Application ({$label})";
    }

    // OBS-004: Business metrics placement
    if (FORBID_METRICS_IN_USE_CASES && preg_match('/class\\s+\\w+(UseCase|Handler)\\b/', $code) && preg_match('/Metrics\\b/', $code)) {
        $errors[] = "OBS-004: Use Cases must not inject *Metrics under '${cfg.metricsStyle}' strategy ({$label})";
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
        $errs = validateObservabilitySample($code, "line-" . ($idx + 1));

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
    fwrite(STDOUT, "Observability filter complete: {$kept} verified, {$dropped} rejected.\\n");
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

final class ObservabilityArchitectureTest
{
    // OBS-001: No external flag or telemetry SDKs (nor secondary-adapters) in Domain or Application
    public function test_core_never_depends_on_observability_or_flag_sdks(): Rule
    {
        return PHPat::rule()
            ->classes(
                Selector::inNamespace('/\\\\Domain\\\\/'),
                Selector::inNamespace('/\\\\Application\\\\/'),
            )
            ->shouldNotDependOn()
            ->classes(
${sdkList}
                Selector::inNamespace('/\\\\(SecondaryAdapters|Infrastructure)\\\\/'),
            )
            ->because('OBS-001: Flag and telemetry SDKs must stay isolated in secondary-adapters/.');
    }

    // OBS-003: Feature flags placement (${cfg.featureFlagsStyle})
    public function test_feature_flags_respect_boundary(): Rule
    {
        return PHPat::rule()
            ->classes(${edgeOnlyFlags ? "Selector::inNamespace('/\\\\(Domain|Application)\\\\/')" : "Selector::inNamespace('/\\\\Domain\\\\/')"})
            ->shouldNotDependOn()
            ->classes(Selector::classname('/(FeatureFlags|FlagEvaluator)$/', true))
            ->because('OBS-003: ${edgeOnlyFlags ? 'Edge-only flags stay strictly in primary-adapters/.' : 'Feature flag ports live in Application, never in Domain.'}');
    }
${
	forbidMetricsInUseCases
		? `
    // OBS-004: Command/Query Use Cases do not inject *Metrics under '${cfg.metricsStyle}'
    public function test_use_cases_do_not_depend_on_metrics_ports(): Rule
    {
        return PHPat::rule()
            ->classes(Selector::classname('/(UseCase|Handler)$/', true))
            ->shouldNotDependOn()
            ->classes(Selector::classname('/Metrics$/', true))
            ->because('OBS-004: Under ${cfg.metricsStyle}, Use Cases stay free of metrics ports.');
    }
`
		: ''
}
    // OBS-002 (PHPUnit companion check): Domain classes must never declare correlationId/causationId/traceId/spanId
    public static function assertDomainClassHasNoTracingFields(string $className): void
    {
        $ref = new \\ReflectionClass($className);
        foreach (['correlationId', 'causationId', 'traceId', 'spanId'] as $prop) {
            if ($ref->hasProperty($prop)) {
                throw new \\RuntimeException("OBS-002: {$className} must not declare tracing field \${$prop} inside Domain.");
            }
        }
    }
}
`;
}

function generateKotlinArchTest(cfg: ObservabilitySpecConfig): string {
	const sdks = FORBIDDEN_OBSERVABILITY_SDKS.kotlin;
	const sdkChecks = sdks.map((s) => `        "${s}"`).join(',\n');
	const edgeOnlyFlags = cfg.featureFlagsStyle === 'edge-only';
	const forbidMetricsInUseCases = cfg.metricsStyle !== 'application-port-sync-and-events';
	const otelOnly = cfg.traceEnvelope === 'otel-only';

	if (cfg.testMode === 'dataset-filter') {
		return `// Standalone AST / Source Dataset Filter for 09 · Observability & Runtime Control (Kotlin / JVM)
// Validates JSONL outputs against OBS-001, OBS-002, OBS-003, and OBS-004.
// Run with: kotlinc ObservabilityDatasetFilter.kt -include-runtime -d filter.jar && java -jar filter.jar raw.jsonl

import java.io.File

object ObservabilityDatasetFilter {
    private val forbiddenSdks = listOf(
${sdkChecks}
    )

    private const val EDGE_ONLY_FLAGS = ${edgeOnlyFlags}
    private const val FORBID_METRICS_IN_USE_CASES = ${forbidMetricsInUseCases}
    private const val OTEL_ONLY = ${otelOnly}

    fun validateObservabilitySample(code: String, label: String): List<String> {
        val errors = mutableListOf<String>()
        val isDomain = Regex("^package\\s+[\\w.]*\\.domain(\\b|\\.)", RegexOption.MULTILINE).containsMatchIn(code)
        val isApplication = Regex("^package\\s+[\\w.]*\\.application(\\b|\\.)", RegexOption.MULTILINE).containsMatchIn(code)
        val imports = Regex("^import\\s+([\\w.]+)", RegexOption.MULTILINE)
            .findAll(code)
            .map { it.groupValues[1] }
            .toList()

        // OBS-001: No external flag or telemetry SDKs in core
        if (isDomain || isApplication) {
            for (imp in imports) {
                if (forbiddenSdks.any { imp.startsWith(it) }) {
                    errors += "OBS-001: Forbidden SDK import '$imp' in core ($label)"
                }
            }
        }

        // OBS-002: No tracing metadata fields in domain
        if (isDomain && Regex("\\b(val|var)\\s+(correlationId|causationId|traceId|spanId)\\b").containsMatchIn(code)) {
            errors += "OBS-002: Tracing metadata property forbidden inside domain ($label)"
        }
        if (OTEL_ONLY && isApplication && Regex("class\\s+MessageEnvelope\\b").containsMatchIn(code)) {
            errors += "OBS-002: MessageEnvelope not expected under otel-only strategy ($label)"
        }

        // OBS-003: Feature flags placement
        if (isDomain && Regex("(FeatureFlags|FlagEvaluator)\\b").containsMatchIn(code)) {
            errors += "OBS-003: Feature flags must never live inside domain ($label)"
        }
        if (EDGE_ONLY_FLAGS && isApplication && Regex("(FeatureFlags|FlagEvaluator)\\b").containsMatchIn(code)) {
            errors += "OBS-003: Edge-only flags forbid *FeatureFlags inside application ($label)"
        }

        // OBS-004: Business metrics placement
        if (FORBID_METRICS_IN_USE_CASES && Regex("class\\s+\\w+(UseCase|Handler)\\b").containsMatchIn(code) &&
            Regex("Metrics\\b").containsMatchIn(code)
        ) {
            errors += "OBS-004: Use Cases must not inject *Metrics under '${cfg.metricsStyle}' ($label)"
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
            val errs = validateObservabilitySample(line, "line-\${idx + 1}")
            if (errs.isEmpty()) {
                verified.write(line); verified.newLine(); kept++
            } else {
                rejected.write("{\\"line\\":\${idx + 1},\\"errors\\":\${errs.joinToString(prefix = "[\\"", postfix = "\\"]", separator = "\\",\\"")}}")
                rejected.newLine(); dropped++
            }
        }
        verified.close(); rejected.close()
        println("Observability filter complete: \$kept verified, \$dropped rejected.")
    }
}
`;
	}

	return `package tests.architecture

import com.lemonappdev.konsist.api.Konsist
import com.lemonappdev.konsist.api.verify.assertFalse
import org.junit.jupiter.api.Test

class ObservabilityArchitectureTest {
    private val forbiddenSdks = listOf(
${sdkChecks}
    )

    @Test
    fun \`OBS-001 domain and application never import flag or telemetry SDKs\`() {
        Konsist.scopeFromProject()
            .files
            .filter { it.path.contains("/domain/") || it.path.contains("/application/") }
            .assertFalse { file ->
                file.imports.any { imp ->
                    forbiddenSdks.any { sdk -> imp.name.startsWith(sdk) } ||
                        imp.name.contains(".secondaryadapters.") ||
                        imp.name.contains(".infrastructure.")
                }
            }
    }

    @Test
    fun \`OBS-002 domain classes never declare correlationId or causationId\`() {
        val forbiddenProps = setOf("correlationId", "causationId", "traceId", "spanId")
        Konsist.scopeFromProject()
            .classes()
            .filter { it.containingFile.path.contains("/domain/") }
            .assertFalse { cls ->
                cls.properties().any { it.name in forbiddenProps }
            }
    }

    @Test
    fun \`OBS-003 feature flags respect configured boundary (${cfg.featureFlagsStyle})\`() {
        Konsist.scopeFromProject()
            .files
            .filter { ${edgeOnlyFlags ? 'it.path.contains("/domain/") || it.path.contains("/application/")' : 'it.path.contains("/domain/")'} }
            .assertFalse { file ->
                file.imports.any { it.name.endsWith("FeatureFlags") || it.name.endsWith("FlagEvaluator") }
            }
    }
${
	forbidMetricsInUseCases
		? `
    @Test
    fun \`OBS-004 use cases do not inject metrics ports under ${cfg.metricsStyle}\`() {
        Konsist.scopeFromProject()
            .classes()
            .filter { (it.name.endsWith("UseCase") || it.name.endsWith("Handler")) && it.containingFile.path.contains("/application/") }
            .assertFalse { cls ->
                cls.constructors.any { c -> c.parameters.any { p -> p.type.name.endsWith("Metrics") } }
            }
    }
`
		: ''
}}
`;
}

export function generateObservabilityArchTest(
	cfg: ObservabilitySpecConfig,
	_uiLang: 'en' | 'es',
	codeLang: BlueprintLanguage = 'ts'
): string {
	if (codeLang === 'php') return generatePhpArchTest(cfg);
	if (codeLang === 'kotlin') return generateKotlinArchTest(cfg);

	// TypeScript
	const sdks = FORBIDDEN_OBSERVABILITY_SDKS.ts;
	const sdkArray = JSON.stringify(sdks, null, 2);
	const edgeOnlyFlags = cfg.featureFlagsStyle === 'edge-only';
	const forbidMetricsInUseCases = cfg.metricsStyle !== 'application-port-sync-and-events';
	const otelOnly = cfg.traceEnvelope === 'otel-only';
	const fileNamingRegex =
		cfg.fileNaming === 'pascal' ? '/^[A-Z][A-Za-z0-9]*\\.ts$/' : '/^[a-z0-9]+(?:-[a-z0-9]+)*\\.ts$/';

	if (cfg.testMode === 'dataset-filter') {
		return `// Standalone AST Dataset Filter for 09 · Observability & Runtime Control (TypeScript)
// Validates JSONL outputs against OBS-000, OBS-001, OBS-002, OBS-003, and OBS-004.
// Usage: node filter-observability-dataset.mjs raw-dataset.jsonl verified.jsonl rejected.jsonl
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const FORBIDDEN_SDKS = new Set(${sdkArray});
const FORBIDDEN_DOMAIN_PROPS = new Set(['correlationId', 'causationId', 'traceId', 'spanId']);
const FILE_NAMING_RE = ${fileNamingRegex};
const EDGE_ONLY_FLAGS = ${edgeOnlyFlags};
const FORBID_METRICS_IN_USE_CASES = ${forbidMetricsInUseCases};
const OTEL_ONLY = ${otelOnly};

export function validateObservabilitySample(code, filePath = '${cfg.fileNaming === 'pascal' ? 'CheckoutFeatureFlags.ts' : 'checkout-feature-flags.ts'}') {
  const sf = ts.createSourceFile(filePath, code, ts.ScriptTarget.Latest, true);
  const errors = [];
  const isDomain = /\\/domain\\//.test(filePath);
  const isApplication = /\\/application\\//.test(filePath);
  const isCore = isDomain || isApplication;

  // OBS-000: File naming convention
  const baseName = path.basename(filePath);
  if (!FILE_NAMING_RE.test(baseName)) {
    errors.push(\`OBS-000: File "\${baseName}" must follow ${cfg.fileNaming === 'pascal' ? 'PascalCase' : 'kebab-case'} naming\`);
  }

  function visit(node) {
    // OBS-001: No external flag / telemetry SDK imports in domain/ or application/
    if (isCore && ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const mod = node.moduleSpecifier.text;
      if (FORBIDDEN_SDKS.has(mod) || [...FORBIDDEN_SDKS].some((sdk) => mod.startsWith(sdk + '/'))) {
        errors.push(\`OBS-001: Forbidden SDK import "\${mod}" in core file \${filePath}\`);
      }
    }

    // OBS-002: No tracing metadata fields in domain/ (or MessageEnvelope under otel-only)
    if (isDomain && (ts.isPropertyDeclaration(node) || ts.isPropertySignature(node) || ts.isParameter(node))) {
      const name = node.name && ts.isIdentifier(node.name) ? node.name.text : '';
      if (FORBIDDEN_DOMAIN_PROPS.has(name)) {
        errors.push(\`OBS-002: Tracing field "\${name}" is forbidden inside domain/ (\${filePath})\`);
      }
    }
    if (OTEL_ONLY && isApplication && (ts.isInterfaceDeclaration(node) || ts.isClassDeclaration(node)) && node.name?.text === 'MessageEnvelope') {
      errors.push(\`OBS-002: MessageEnvelope not expected under otel-only tracing strategy (\${filePath})\`);
    }

    // OBS-003: Feature flags placement
    if ((isDomain || (EDGE_ONLY_FLAGS && isApplication)) && (ts.isInterfaceDeclaration(node) || ts.isClassDeclaration(node))) {
      if (/(FeatureFlags|FlagEvaluator)$/.test(node.name?.text || '')) {
        errors.push(\`OBS-003: "\${node.name?.text}" is forbidden in \${filePath} under '${cfg.featureFlagsStyle}'\`);
      }
    }

    // OBS-004: Business metrics placement in Use Cases
    if (FORBID_METRICS_IN_USE_CASES && ts.isClassDeclaration(node) && /(UseCase|Handler)$/.test(node.name?.text || '')) {
      if (/Metrics\\b/.test(node.getText(sf))) {
        errors.push(\`OBS-004: Use Case "\${node.name?.text}" must not inject *Metrics under '${cfg.metricsStyle}'\`);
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
    const filePath = (typeof row.filePath === 'string' && row.filePath.trim()) || commentMatch?.[1] || '${cfg.fileNaming === 'pascal' ? 'CheckoutFeatureFlags.ts' : 'checkout-feature-flags.ts'}';
    const res = validateObservabilitySample(code, filePath);
    if (res.ok) verified.push(line);
    else rejected.push(JSON.stringify({ line: idx + 1, errors: res.errors, sample: row }));
  });

  fs.writeFileSync(verifiedPath, verified.join('\\n') + (verified.length ? '\\n' : ''));
  fs.writeFileSync(rejectedPath, rejected.join('\\n') + (rejected.length ? '\\n' : ''));
  console.log(\`Observability filter complete: \${verified.length} verified, \${rejected.length} rejected.\`);
}
`;
	}

	return `import { describe, it, expect } from 'vitest';
import { filesOfProject } from '@nielspeter/ts-archunit';
import ts from 'typescript';
import fs from 'node:fs';
import path from 'node:path';
import { globSync } from 'glob';

const FORBIDDEN_SDKS = ${sdkArray};
const FORBIDDEN_DOMAIN_PROPS = new Set(['correlationId', 'causationId', 'traceId', 'spanId']);
const FILE_NAMING_RE = ${fileNamingRegex};

describe('09 · Observability & Runtime Control Architecture Rules', () => {
  it('OBS-000: application port files follow ${cfg.fileNaming === 'pascal' ? 'PascalCase' : 'kebab-case'} naming', () => {
    const files = globSync('${cfg.folderGlob}/*.ts', { ignore: ['**/*.spec.ts', '**/*.test.ts', '**/index.ts'] });
    const violations = files
      .map((f) => path.basename(f))
      .filter((name) => !FILE_NAMING_RE.test(name));
    expect(violations).toEqual([]);
  });

  it('OBS-001: domain/ and application/ never import flag/telemetry SDKs or secondary-adapters', async () => {
    const rule = filesOfProject()
      .matchingPattern('${cfg.folderGlob}')
      .shouldNot()
      .dependOnFiles()
      .matchingPattern('**/secondary-adapters/**');
    await expect(rule).toPassAsync();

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

  it('OBS-002: domain/ never declares correlationId, causationId, traceId, or spanId', () => {
    const domainFiles = globSync('**/domain/**/*.ts', { ignore: ['**/*.spec.ts', '**/*.test.ts'] });
    const violations: string[] = [];

    for (const file of domainFiles) {
      const sf = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
      const visit = (node: ts.Node) => {
        if (ts.isPropertyDeclaration(node) || ts.isPropertySignature(node) || ts.isParameter(node)) {
          const name = node.name && ts.isIdentifier(node.name) ? node.name.text : '';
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

  it('OBS-003: feature flags respect configured boundary (${cfg.featureFlagsStyle})', () => {
    const scope = ${edgeOnlyFlags ? `['**/domain/**/*.ts', '${cfg.folderGlob}/*.ts']` : `['**/domain/**/*.ts']`};
    const files = globSync(scope, { ignore: ['**/*.spec.ts', '**/*.test.ts'] });
    const violations: string[] = [];

    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      if (/(FeatureFlags|FlagEvaluator)\\b/.test(content)) {
        violations.push(\`\${file} references feature flags outside allowed boundary (${cfg.featureFlagsStyle})\`);
      }
    }

    expect(violations).toEqual([]);
  });
${
	forbidMetricsInUseCases
		? `
  it('OBS-004: Use Cases do not inject *Metrics ports under ${cfg.metricsStyle}', () => {
    const files = globSync('${cfg.folderGlob}/*{use-case,usecase,handler}*.ts', { ignore: ['**/*.spec.ts', '**/*.test.ts'], nocase: true });
    const violations: string[] = [];

    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      if (/Metrics\\b/.test(content)) {
        violations.push(\`\${file} references *Metrics under '${cfg.metricsStyle}'\`);
      }
    }

    expect(violations).toEqual([]);
  });
`
		: ''
}});
`;
}
