import {
	formatFolderName,
	type BlueprintLanguage,
	type EntryPointsBlueprint,
} from './architectureBlueprint';
import { getLanguageProfile } from './blueprintLanguages';

export type EntryPointsSpecConfig = Omit<EntryPointsBlueprint, 'updatedAt'>;
export type EntryPointsPromptMode = 'assistant' | 'dataset';

export const DEFAULT_ENTRY_POINTS_SPEC: EntryPointsSpecConfig = {
	folderGlob: 'src/**/primary-adapters/**',
	folderCustom: false,
	dispatchStyle: 'direct-use-case',
	inputValidation: 'schema-at-edge',
	consumerIdempotency: 'inbox-dedup-table',
	forbidSecondaryInPrimary: true,
	fileNaming: 'kebab',
	includeUnitTests: true,
	datasetSize: '300',
	testMode: 'ts-archunit',
};

export function sampleEntryPointFilePath(
	cfg: EntryPointsSpecConfig,
	codeLang: BlueprintLanguage = 'ts'
): string {
	const clean = cfg.folderGlob
		.replace(/^\*\*\//, 'src/')
		.replace(/\/\*\*$/, '')
		.replace(/\/\*$/, '')
		.replace(/\/\*\*\//g, '/ordering/');
	const baseDir = clean || `src/ordering/${formatFolderName('primary-adapters', codeLang)}`;

	if (codeLang === 'php') return `${baseDir}/Http/PlaceOrderController.php`;
	if (codeLang === 'kotlin') return `${baseDir}/http/PlaceOrderController.kt`;
	return cfg.fileNaming === 'pascal'
		? `${baseDir}/http/PlaceOrderController.ts`
		: `${baseDir}/http/place-order-controller.ts`;
}

export function entryPointsPromptFilename(promptMode: EntryPointsPromptMode): string {
	return promptMode === 'assistant' ? 'entry-points-assistant-prompt.txt' : 'entry-points-dataset-prompt.txt';
}

export function entryPointsArchFilename(
	cfg: EntryPointsSpecConfig,
	codeLang: BlueprintLanguage = 'ts'
): string {
	if (cfg.testMode === 'dataset-filter') {
		return codeLang === 'php'
			? 'filter-entry-points-dataset.php'
			: codeLang === 'kotlin'
				? 'EntryPointsDatasetFilter.kt'
				: 'filter-entry-points-dataset.mjs';
	}
	if (codeLang === 'php') return 'EntryPointsArchTest.php';
	if (codeLang === 'kotlin') return 'EntryPointsArchTest.kt';
	return 'entry-points.arch.spec.ts';
}

export function generateEntryPointsPreview(
	cfg: EntryPointsSpecConfig,
	uiLang: 'en' | 'es',
	codeLang: BlueprintLanguage = 'ts'
): string {
	const isEs = uiLang === 'es';
	const cCtrl = isEs
		? `// Primary Adapter delgado: valida transporte (${cfg.inputValidation}), construye Command y delega (${cfg.dispatchStyle})`
		: `// Thin Primary Adapter: validates transport (${cfg.inputValidation}), builds Command, and dispatches (${cfg.dispatchStyle})`;
	const cConsumer =
		cfg.consumerIdempotency === 'inbox-dedup-table'
			? isEs
				? '// Event Consumer: deduplica eventId en tabla inbox/processed_events antes de ejecutar el Use Case'
				: '// Event Consumer: deduplicates eventId in inbox/processed_events table before invoking Use Case'
			: isEs
				? '// Event Consumer: delega a un Use Case naturalmente idempotente ante entregas duplicadas'
				: '// Event Consumer: delegates to a naturally idempotent Use Case under at-least-once delivery';

	if (codeLang === 'php') {
		const dep = cfg.dispatchStyle === 'command-query-bus' ? 'CommandBus $bus' : 'PlaceOrderUseCase $useCase';
		const call = cfg.dispatchStyle === 'command-query-bus' ? '$this->bus->dispatch($command);' : '$this->useCase->execute($command);';
		const reqType = cfg.inputValidation === 'schema-at-edge' ? 'PlaceOrderRequest $request' : 'Request $request';
		return `<?php

declare(strict_types=1);

namespace Ordering\\PrimaryAdapters\\Http;

${cCtrl}
final readonly class PlaceOrderController
{
    public function __construct(private ${dep}) {}

    public function __invoke(${reqType}): JsonResponse
    {
        $command = new PlaceOrderCommand($request->customerId, $request->items);
        ${call}

        return new JsonResponse(null, 202);
    }
}

${cConsumer}
`;
	}

	if (codeLang === 'kotlin') {
		const dep = cfg.dispatchStyle === 'command-query-bus' ? 'private val bus: CommandBus' : 'private val useCase: PlaceOrderUseCase';
		const call = cfg.dispatchStyle === 'command-query-bus' ? 'bus.dispatch(command)' : 'useCase.execute(command)';
		const reqParam = cfg.inputValidation === 'schema-at-edge' ? '@Valid request: PlaceOrderRequest' : 'request: PlaceOrderRequest';
		return `package ordering.primaryadapters.http

${cCtrl}
class PlaceOrderController(${dep}) {
    fun placeOrder(${reqParam}): HttpResponse {
        val command = PlaceOrderCommand(request.customerId, request.items)
        ${call}
        return HttpResponse.accepted()
    }
}

${cConsumer}
`;
	}

	// TypeScript
	const dep = cfg.dispatchStyle === 'command-query-bus' ? 'private readonly bus: CommandBus' : 'private readonly useCase: PlaceOrderUseCase';
	const call = cfg.dispatchStyle === 'command-query-bus' ? 'await this.bus.dispatch(command);' : 'await this.useCase.execute(command);';
	const parseLine =
		cfg.inputValidation === 'schema-at-edge'
			? 'const payload = PlaceOrderSchema.parse(req.body);\n    const command = { customerId: payload.customerId, items: payload.items };'
			: 'const command = { customerId: String(req.body.customerId), items: req.body.items };';

	return `${cCtrl}
export class PlaceOrderController {
  constructor(${dep}) {}

  async handle(req: PlaceOrderHttpRequest): Promise<HttpResponse> {
    ${parseLine}
    ${call}
    return { status: 202 };
  }
}

${cConsumer}
`;
}

function describeContractLines(
	cfg: EntryPointsSpecConfig,
	uiLang: 'en' | 'es',
	codeLang: BlueprintLanguage
): string[] {
	const profile = getLanguageProfile(codeLang);
	const samplePath = sampleEntryPointFilePath(cfg, codeLang);

	if (uiLang === 'es') {
		const lines = [
			`- Lenguaje: ${profile.label} (ruta de ejemplo: ${samplePath})`,
			`- Glob de Primary Adapters: ${cfg.folderGlob}`,
			codeLang === 'ts'
				? `- Naming de archivo (EP-000): ${cfg.fileNaming === 'pascal' ? 'PascalCase (PlaceOrderController.ts)' : 'kebab-case (place-order-controller.ts)'}.`
				: `- Naming de archivo: ${codeLang === 'php' ? 'PSR-4 PascalCase (PlaceOrderController.php)' : 'Kotlin PascalCase (PlaceOrderController.kt)'}.`,
			`- Validación de entrada: ${cfg.inputValidation === 'schema-at-edge' ? 'Validación de esquema/forma en el borde (DTO/schema) antes de construir el Command; invariantes de negocio siempre en domain/.' : 'Parseo mínimo en el borde; validación completa en Value Objects y Use Cases.'}`,
			`- Regla EP-001 (OBLIGATORIA): Los Primary Adapters nunca importan secondary-adapters/, infrastructure/, driven/, outbound/, repositorios concretos ni clientes de BD/ORM.`,
			`- Regla EP-002 (OBLIGATORIA): Los Primary Adapters pasan primitivos a Commands/Queries y nunca importan Entities, Value Objects, Domain Services ni puertos de domain/ (solo domain/exceptions/ si hay un ExceptionMapper en el borde).`,
			`- Regla EP-003 (OBLIGATORIA — Despacho): ${cfg.dispatchStyle === 'command-query-bus' ? 'Despacho exclusivamente vía CommandBus / QueryBus (prohibido inyectar *UseCase / *Handler concretos en Primary Adapters).' : 'Inyección directa del *UseCase en Primary Adapters (sin depender de CommandBus / QueryBus).'}`,
			`- Regla EP-004 (${cfg.consumerIdempotency === 'inbox-dedup-table' ? 'OBLIGATORIA' : 'Informativa'} — Idempotencia): ${cfg.consumerIdempotency === 'inbox-dedup-table' ? 'Los *EventConsumer / *Subscriber deben deduplicar por eventId mediante tabla Inbox / ProcessedEvents antes de ejecutar el Use Case.' : 'Handlers/Aggregates naturalmente idempotentes ante reintentos at-least-once.'}`,
		];
		if (cfg.includeUnitTests) {
			lines.push(
				`- Tests: incluye tests con ${profile.unitTestRunner} verificando traducción HTTP/CLI/Event -> Command, códigos de respuesta y manejo de duplicados en consumers.`
			);
		}
		return lines;
	}

	const lines = [
		`- Language: ${profile.label} (sample path: ${samplePath})`,
		`- Primary Adapters glob: ${cfg.folderGlob}`,
		codeLang === 'ts'
			? `- File naming (EP-000): ${cfg.fileNaming === 'pascal' ? 'PascalCase (PlaceOrderController.ts)' : 'kebab-case (place-order-controller.ts)'}.`
			: `- File naming: ${codeLang === 'php' ? 'PSR-4 PascalCase (PlaceOrderController.php)' : 'Kotlin PascalCase (PlaceOrderController.kt)'}.`,
		`- Input validation: ${cfg.inputValidation === 'schema-at-edge' ? 'Transport schema validation at the edge before building the Command; business invariants remain strictly in domain/.' : 'Minimal transport parsing at the edge; full validation inside Value Objects and Use Cases.'}`,
		`- Rule EP-001 (MANDATORY): Primary Adapters never import secondary-adapters/, infrastructure/, driven/, outbound/, concrete repositories, or DB/ORM clients.`,
		`- Rule EP-002 (MANDATORY): Primary Adapters pass primitives into Commands/Queries and never import Entities, Value Objects, Domain Services, or domain ports (only domain/exceptions/ for edge ExceptionMappers).`,
		`- Rule EP-003 (MANDATORY — Dispatch): ${cfg.dispatchStyle === 'command-query-bus' ? 'Dispatch strictly via CommandBus / QueryBus (forbid injecting concrete *UseCase / *Handler classes into Primary Adapters).' : 'Direct *UseCase injection into Primary Adapters (no CommandBus / QueryBus dependency).'}`,
		`- Rule EP-004 (${cfg.consumerIdempotency === 'inbox-dedup-table' ? 'MANDATORY' : 'Informational'} — Idempotency): ${cfg.consumerIdempotency === 'inbox-dedup-table' ? '*EventConsumer / *Subscriber classes must deduplicate by eventId using an Inbox / ProcessedEvents store before executing the Use Case.' : 'Naturally idempotent handlers/Aggregates safe to replay under at-least-once delivery.'}`,
	];
	if (cfg.includeUnitTests) {
		lines.push(
			`- Tests: include ${profile.unitTestRunner} tests verifying HTTP/CLI/Event -> Command mapping, response status codes, and duplicate event handling.`
		);
	}
	return lines;
}

export function generateEntryPointsAssistantPrompt(
	cfg: EntryPointsSpecConfig,
	uiLang: 'en' | 'es',
	codeLang: BlueprintLanguage = 'ts'
): string {
	const profile = getLanguageProfile(codeLang);
	const contract = describeContractLines(cfg, uiLang, codeLang).join('\n');

	if (uiLang === 'es') {
		return `Actúa como arquitecto DDD senior en ${profile.label}. Cuando te pida diseñar o implementar un Primary Adapter (HTTP Controller, CLI Command, Scheduled Task o Event Consumer) en este repositorio, aplica estrictamente este contrato ejecutable:

## Contrato arquitectónico obligatorio (10 · Entry Points / Primary Adapters)
${contract}

## Formato de respuesta esperado
1. Ruta exacta de cada archivo nuevo o modificado respetando el glob y el naming configurado.
2. Implementación completa en ${profile.label} del Primary Adapter delgado (validación de borde, construcción de Command/Query con primitivos y despacho vía ${cfg.dispatchStyle === 'command-query-bus' ? 'CommandBus/QueryBus' : 'Use Case directo'}).
${cfg.includeUnitTests ? `3. Suite de tests en ${profile.unitTestRunner} verificando traducción de entrada, respuesta HTTP/CLI y deduplicación en consumers.\n` : ''}4. Breve checklist confirmando cumplimiento de EP-001..EP-004.`;
	}

	return `Act as a senior DDD architect in ${profile.label}. Whenever I ask you to design or implement a Primary Adapter (HTTP Controller, CLI Command, Scheduled Task, or Event Consumer) in this repository, strictly follow this executable contract:

## Mandatory architectural contract (10 · Entry Points / Primary Adapters)
${contract}

## Expected response format
1. Exact file path for each created or modified file following the configured glob and naming convention.
2. Complete ${profile.label} implementation of the thin Primary Adapter (edge validation, primitive Command/Query construction, and dispatch via ${cfg.dispatchStyle === 'command-query-bus' ? 'CommandBus/QueryBus' : 'direct Use Case'}).
${cfg.includeUnitTests ? `3. ${profile.unitTestRunner} test suite verifying input mapping, transport response, and consumer deduplication.\n` : ''}4. Short checklist confirming compliance with EP-001..EP-004.`;
}

export function generateEntryPointsDatasetPrompt(
	cfg: EntryPointsSpecConfig,
	uiLang: 'en' | 'es',
	codeLang: BlueprintLanguage = 'ts'
): string {
	const profile = getLanguageProfile(codeLang);
	const contract = describeContractLines(cfg, uiLang, codeLang).join('\n');

	if (uiLang === 'es') {
		return `Actúa como arquitecto DDD senior en ${profile.label}. Genera un dataset en formato JSONL (${cfg.datasetSize} ejemplos) para entrenar un modelo pequeño en Entry Points (Primary Adapters: HTTP Controllers, CLI, Scheduled Tasks y Event Consumers).

## Contrato arquitectónico obligatorio
${contract}

## Diversidad requerida en el dataset
- Cubre todos los tipos de Entry Point (REST Controller, GraphQL/gRPC, CLI Command, Scheduled Task y Event Consumer con deduplicación) evitando lógica de negocio o imports de repositorios en el borde.
- Cada ejemplo debe pasar el validador AST standalone (\`${entryPointsArchFilename({ ...cfg, testMode: 'dataset-filter' }, codeLang)}\`) sin errores.

## Formato de cada línea JSONL
{"messages":[{"role":"system","content":"..."},{"role":"user","content":"..."},{"role":"assistant","content":"..."}]}`;
	}

	return `Act as a senior DDD architect in ${profile.label}. Generate a JSONL dataset (${cfg.datasetSize} examples) to fine-tune a small model on Entry Points (Primary Adapters: HTTP Controllers, CLI, Scheduled Tasks, and Event Consumers).

## Mandatory architectural contract
${contract}

## Required dataset diversity
- Cover every Entry Point kind (REST Controller, GraphQL/gRPC, CLI Command, Scheduled Task, and deduplicated Event Consumer) with zero business logic or repository imports at the edge.
- Every sample must pass the standalone AST validator (\`${entryPointsArchFilename({ ...cfg, testMode: 'dataset-filter' }, codeLang)}\`) with zero errors.

## JSONL line format
{"messages":[{"role":"system","content":"..."},{"role":"user","content":"..."},{"role":"assistant","content":"..."}]}`;
}

function generatePhpArchTest(cfg: EntryPointsSpecConfig): string {
	const useBus = cfg.dispatchStyle === 'command-query-bus';
	const requireInbox = cfg.consumerIdempotency === 'inbox-dedup-table';

	if (cfg.testMode === 'dataset-filter') {
		return `<?php

declare(strict_types=1);

/**
 * Standalone AST / Source Dataset Filter for 10 · Entry Points (PHP 8.3+)
 * Validates JSONL outputs against EP-001, EP-002, EP-003, and EP-004.
 *
 * Usage:
 *   php filter-entry-points-dataset.php raw-dataset.jsonl verified.jsonl rejected.jsonl
 */

const USE_BUS = ${useBus ? 'true' : 'false'};
const REQUIRE_INBOX = ${requireInbox ? 'true' : 'false'};

/** @return list<string> */
function validateEntryPointSample(string $code, string $label): array
{
    $errors = [];

    // EP-001 & EP-002: Primary adapters never import secondary-adapters/infrastructure or Domain model
    if (preg_match_all('/^use\\s+([^;]+);/m', $code, $uses)) {
        foreach ($uses[1] as $imported) {
            if (preg_match('/\\\\(SecondaryAdapters|Infrastructure|Driven|Outbound)\\\\/i', $imported)) {
                $errors[] = "EP-001: Primary adapter must not import '{$imported}' ({$label})";
            }
            if (preg_match('/\\\\Domain\\\\/i', $imported) && !preg_match('/\\\\Domain\\\\Exceptions\\\\/i', $imported)) {
                $errors[] = "EP-002: Primary adapter must not import domain model '{$imported}' ({$label})";
            }
            // EP-003: Dispatch style
            if (USE_BUS && preg_match('/(UseCase|Handler)$/', trim($imported))) {
                $errors[] = "EP-003: Under command-query-bus, primary adapters must not inject '{$imported}' directly ({$label})";
            }
            if (!USE_BUS && preg_match('/(CommandBus|QueryBus)$/', trim($imported))) {
                $errors[] = "EP-003: Under direct-use-case, primary adapters should not depend on '{$imported}' ({$label})";
            }
        }
    }

    // EP-004: Event Consumer idempotency via Inbox / ProcessedEvents
    if (REQUIRE_INBOX && preg_match('/class\\s+\\w+(Consumer|Subscriber)\\b/', $code)) {
        if (!preg_match('/(Inbox|ProcessedEvent|dedup|alreadyProcessed)/i', $code)) {
            $errors[] = "EP-004: Event Consumer must deduplicate via Inbox/ProcessedEvents ({$label})";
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
        $errs = validateEntryPointSample($code, "line-" . ($idx + 1));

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
    fwrite(STDOUT, "Entry Points filter complete: {$kept} verified, {$dropped} rejected.\\n");
}
`;
	}

	return `<?php

declare(strict_types=1);

namespace Tests\\Architecture;

use PHPat\\Selector\\Selector;
use PHPat\\Test\\Builder\\Rule;
use PHPat\\Test\\PHPat;

final class EntryPointsArchTest
{
    // EP-001 (no-secondary-in-primary) & EP-002 (no-domain-model-in-primary)
    public function test_primary_adapters_respect_hexagonal_entry_boundaries(): Rule
    {
        return PHPat::rule()
            ->classes(Selector::inNamespace('/\\\\(PrimaryAdapters|Ui|Driving|Inbound)\\\\/'))
            ->shouldNotDependOn()
            ->classes(
                Selector::inNamespace('/\\\\(SecondaryAdapters|Infrastructure|Driven|Outbound)\\\\/'),
                Selector::inNamespace('/\\\\Domain\\\\(Entities|ValueObjects|Services|Ports|Events)\\\\/'),
            )
            ->because('EP-001/EP-002: Entry points pass primitives to Application (only Domain\\\\Exceptions allowed for error mapping).');
    }

    // EP-003: Dispatch style (${cfg.dispatchStyle})
    public function test_primary_adapters_follow_configured_dispatch_style(): Rule
    {
        return PHPat::rule()
            ->classes(Selector::inNamespace('/\\\\(PrimaryAdapters|Ui|Driving|Inbound)\\\\/'))
            ->shouldNotDependOn()
            ->classes(${useBus ? "Selector::classname('/(UseCase|Handler)$/', true)" : "Selector::classname('/(CommandBus|QueryBus)$/', true)"})
            ->because('EP-003: ${useBus ? 'Dispatch strictly via CommandBus/QueryBus instead of injecting Use Cases directly.' : 'Inject Use Cases directly instead of using a CommandBus/QueryBus.'}');
    }
${
	requireInbox
		? `
    // EP-004 (PHPUnit companion check): Event Consumers deduplicate via Inbox / ProcessedEvents
    public static function assertConsumerUsesInboxDeduplication(string $consumerFilePath): void
    {
        $source = (string) file_get_contents($consumerFilePath);
        if (!preg_match('/(Inbox|ProcessedEvent|dedup|alreadyProcessed)/i', $source)) {
            throw new \\RuntimeException("EP-004: {$consumerFilePath} must deduplicate eventId via Inbox/ProcessedEvents.");
        }
    }
`
		: ''
}}
`;
}

function generateKotlinArchTest(cfg: EntryPointsSpecConfig): string {
	const useBus = cfg.dispatchStyle === 'command-query-bus';
	const requireInbox = cfg.consumerIdempotency === 'inbox-dedup-table';

	if (cfg.testMode === 'dataset-filter') {
		return `// Standalone AST / Source Dataset Filter for 10 · Entry Points (Kotlin / JVM)
// Validates JSONL outputs against EP-001, EP-002, EP-003, and EP-004.
// Run with: kotlinc EntryPointsDatasetFilter.kt -include-runtime -d filter.jar && java -jar filter.jar raw.jsonl

import java.io.File

object EntryPointsDatasetFilter {
    private const val USE_BUS = ${useBus}
    private const val REQUIRE_INBOX = ${requireInbox}

    fun validateEntryPointSample(code: String, label: String): List<String> {
        val errors = mutableListOf<String>()
        val imports = Regex("^import\\s+([\\w.]+)", RegexOption.MULTILINE)
            .findAll(code)
            .map { it.groupValues[1] }
            .toList()

        // EP-001, EP-002 & EP-003
        for (imp in imports) {
            if (imp.contains(".secondaryadapters.") || imp.contains(".infrastructure.") || imp.contains(".driven.") || imp.contains(".outbound.")) {
                errors += "EP-001: Primary adapter must not import '$imp' ($label)"
            }
            if (imp.contains(".domain.") && !imp.contains(".domain.exceptions.")) {
                errors += "EP-002: Primary adapter must not import domain model '$imp' ($label)"
            }
            if (USE_BUS && (imp.endsWith("UseCase") || imp.endsWith("Handler"))) {
                errors += "EP-003: Under command-query-bus, primary adapters must not inject '$imp' directly ($label)"
            }
            if (!USE_BUS && (imp.endsWith("CommandBus") || imp.endsWith("QueryBus"))) {
                errors += "EP-003: Under direct-use-case, primary adapters should not depend on '$imp' ($label)"
            }
        }

        // EP-004: Event Consumer idempotency via Inbox / ProcessedEvents
        if (REQUIRE_INBOX && Regex("class\\s+\\w+(Consumer|Subscriber)\\b").containsMatchIn(code)) {
            if (!Regex("(Inbox|ProcessedEvent|dedup|alreadyProcessed)", RegexOption.IGNORE_CASE).containsMatchIn(code)) {
                errors += "EP-004: Event Consumer must deduplicate eventId via Inbox/ProcessedEvents ($label)"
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
            val errs = validateEntryPointSample(line, "line-\${idx + 1}")
            if (errs.isEmpty()) {
                verified.write(line); verified.newLine(); kept++
            } else {
                rejected.write("{\\"line\\":\${idx + 1},\\"errors\\":\${errs.joinToString(prefix = "[\\"", postfix = "\\"]", separator = "\\",\\"")}}")
                rejected.newLine(); dropped++
            }
        }
        verified.close(); rejected.close()
        println("Entry Points filter complete: \$kept verified, \$dropped rejected.")
    }
}
`;
	}

	return `package tests.architecture

import com.lemonappdev.konsist.api.Konsist
import com.lemonappdev.konsist.api.verify.assertFalse
import com.lemonappdev.konsist.api.verify.assertTrue
import org.junit.jupiter.api.Test

class EntryPointsArchTest {
    @Test
    fun \`EP-001 no-secondary-in-primary and EP-002 no-domain-model-in-primary\`() {
        Konsist.scopeFromProject()
            .files
            .filter { it.path.contains("/primary-adapters/") || it.path.contains("/primaryadapters/") || it.path.contains("/ui/") }
            .assertFalse { file ->
                file.imports.any { imp ->
                    imp.name.contains(".secondaryadapters.") ||
                        imp.name.contains(".infrastructure.") ||
                        imp.name.contains(".driven.") ||
                        imp.name.contains(".outbound.") ||
                        (imp.name.contains(".domain.") && !imp.name.contains(".domain.exceptions."))
                }
            }
    }

    @Test
    fun \`EP-003 primary adapters follow ${cfg.dispatchStyle} dispatch style\`() {
        Konsist.scopeFromProject()
            .files
            .filter { it.path.contains("/primary-adapters/") || it.path.contains("/primaryadapters/") || it.path.contains("/ui/") }
            .assertFalse { file ->
                file.imports.any { imp ->
                    ${useBus ? 'imp.name.endsWith("UseCase") || imp.name.endsWith("Handler")' : 'imp.name.endsWith("CommandBus") || imp.name.endsWith("QueryBus")'}
                }
            }
    }
${
	requireInbox
		? `
    @Test
    fun \`EP-004 event consumers deduplicate via Inbox or ProcessedEvents\`() {
        Konsist.scopeFromProject()
            .classes()
            .filter { it.name.endsWith("Consumer") || it.name.endsWith("Subscriber") }
            .assertTrue { cls ->
                Regex("(Inbox|ProcessedEvent|dedup|alreadyProcessed)", RegexOption.IGNORE_CASE)
                    .containsMatchIn(cls.text)
            }
    }
`
		: ''
}}
`;
}

export function generateEntryPointsArchTest(
	cfg: EntryPointsSpecConfig,
	_uiLang: 'en' | 'es',
	codeLang: BlueprintLanguage = 'ts'
): string {
	if (codeLang === 'php') return generatePhpArchTest(cfg);
	if (codeLang === 'kotlin') return generateKotlinArchTest(cfg);

	// TypeScript
	const useBus = cfg.dispatchStyle === 'command-query-bus';
	const requireInbox = cfg.consumerIdempotency === 'inbox-dedup-table';
	const fileNamingRegex =
		cfg.fileNaming === 'pascal' ? '/^[A-Z][A-Za-z0-9]*\\.ts$/' : '/^[a-z0-9]+(?:-[a-z0-9]+)*\\.ts$/';

	if (cfg.testMode === 'dataset-filter') {
		return `// Standalone AST Dataset Filter for 10 · Entry Points (TypeScript)
// Validates JSONL outputs against EP-000, EP-001, EP-002, EP-003, and EP-004.
// Usage: node filter-entry-points-dataset.mjs raw-dataset.jsonl verified.jsonl rejected.jsonl
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const FILE_NAMING_RE = ${fileNamingRegex};
const USE_BUS = ${useBus};
const REQUIRE_INBOX = ${requireInbox};

export function validateEntryPointSample(code, filePath = '${cfg.fileNaming === 'pascal' ? 'PlaceOrderController.ts' : 'place-order-controller.ts'}') {
  const sf = ts.createSourceFile(filePath, code, ts.ScriptTarget.Latest, true);
  const errors = [];

  // EP-000: File naming convention
  const baseName = path.basename(filePath);
  if (!FILE_NAMING_RE.test(baseName)) {
    errors.push(\`EP-000: File "\${baseName}" must follow ${cfg.fileNaming === 'pascal' ? 'PascalCase' : 'kebab-case'} naming\`);
  }

  function visit(node) {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const mod = node.moduleSpecifier.text;
      if (${cfg.forbidSecondaryInPrimary} && /\\/(secondary-adapters|infrastructure|driven|outbound)\\//.test(mod)) {
        errors.push(\`EP-001 (no-secondary-in-primary): Primary adapter must not import "\${mod}"\`);
      }
      if (/\\/domain\\//.test(mod) && !/\\/domain\\/exceptions\\//.test(mod)) {
        errors.push(\`EP-002 (no-domain-model-in-primary): Primary adapter must not import domain model "\${mod}"\`);
      }
      if (USE_BUS && /(use-case|usecase|handler)$/i.test(mod)) {
        errors.push(\`EP-003: Under command-query-bus, primary adapters must not import "\${mod}" directly\`);
      }
      if (!USE_BUS && /(command-bus|query-bus|commandbus|querybus)$/i.test(mod)) {
        errors.push(\`EP-003: Under direct-use-case, primary adapters should not depend on "\${mod}"\`);
      }
    }

    // EP-004: Event Consumer idempotency via Inbox / ProcessedEvents
    if (REQUIRE_INBOX && ts.isClassDeclaration(node) && /(Consumer|Subscriber)$/.test(node.name?.text || '')) {
      if (!/(Inbox|ProcessedEvent|dedup|alreadyProcessed)/i.test(node.getText(sf))) {
        errors.push(\`EP-004: Event Consumer "\${node.name?.text}" must deduplicate eventId via Inbox/ProcessedEvents\`);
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
    const filePath = (typeof row.filePath === 'string' && row.filePath.trim()) || commentMatch?.[1] || '${cfg.fileNaming === 'pascal' ? 'PlaceOrderController.ts' : 'place-order-controller.ts'}';
    const res = validateEntryPointSample(code, filePath);
    if (res.ok) verified.push(line);
    else rejected.push(JSON.stringify({ line: idx + 1, errors: res.errors, sample: row }));
  });

  fs.writeFileSync(verifiedPath, verified.join('\\n') + (verified.length ? '\\n' : ''));
  fs.writeFileSync(rejectedPath, rejected.join('\\n') + (rejected.length ? '\\n' : ''));
  console.log(\`Entry Points filter complete: \${verified.length} verified, \${rejected.length} rejected.\`);
}
`;
	}

	return `import { describe, it, expect } from 'vitest';
import { filesOfProject } from '@nielspeter/ts-archunit';
import ts from 'typescript';
import fs from 'node:fs';
import path from 'node:path';
import { globSync } from 'glob';

const FILE_NAMING_RE = ${fileNamingRegex};

describe('10 · Entry Points (Primary Adapters) Architecture Rules', () => {
  it('EP-000: primary adapter files follow ${cfg.fileNaming === 'pascal' ? 'PascalCase' : 'kebab-case'} naming', () => {
    const files = globSync('${cfg.folderGlob}/*.ts', { ignore: ['**/*.spec.ts', '**/*.test.ts', '**/index.ts'] });
    const violations = files
      .map((f) => path.basename(f))
      .filter((name) => !FILE_NAMING_RE.test(name));
    expect(violations).toEqual([]);
  });

  it('EP-001 (no-secondary-in-primary): primary adapters never import secondary-adapters or DB clients', async () => {
    const rule = filesOfProject()
      .matchingPattern('${cfg.folderGlob}')
      .shouldNot()
      .dependOnFiles()
      .matchingPattern('src/**/(secondary-adapters|infrastructure|driven|outbound)/**');

    await expect(rule).toPassAsync();
  });

  it('EP-002 (no-domain-model-in-primary): primary adapters never import domain models (only domain/exceptions/ for error mapping)', async () => {
    const rule = filesOfProject()
      .matchingPattern('${cfg.folderGlob}')
      .shouldNot()
      .dependOnFiles()
      .matchingPattern('src/**/domain/(entities|value-objects|services|ports|events)/**');

    await expect(rule).toPassAsync();
  });

  it('EP-003: primary adapters follow ${cfg.dispatchStyle} dispatch style', () => {
    const files = globSync('${cfg.folderGlob}/*.ts', { ignore: ['**/*.spec.ts', '**/*.test.ts'] });
    const violations: string[] = [];

    for (const file of files) {
      const sf = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
      sf.forEachChild((node) => {
        if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
          const mod = node.moduleSpecifier.text;
          if (${useBus} && /(use-case|usecase|handler)$/i.test(mod)) {
            violations.push(\`\${file} imports UseCase "\${mod}" directly under command-query-bus\`);
          }
          if (${!useBus} && /(command-bus|query-bus|commandbus|querybus)$/i.test(mod)) {
            violations.push(\`\${file} imports Bus "\${mod}" under direct-use-case\`);
          }
        }
      });
    }

    expect(violations).toEqual([]);
  });
${
	requireInbox
		? `
  it('EP-004: event consumers deduplicate eventId via Inbox / ProcessedEvents', () => {
    const files = globSync('${cfg.folderGlob}/*{consumer,subscriber}*.ts', { ignore: ['**/*.spec.ts', '**/*.test.ts'], nocase: true });
    const violations: string[] = [];

    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      if (!/(Inbox|ProcessedEvent|dedup|alreadyProcessed)/i.test(content)) {
        violations.push(\`\${file} missing Inbox / ProcessedEvents deduplication guard\`);
      }
    }

    expect(violations).toEqual([]);
  });
`
		: ''
}});
`;
}
