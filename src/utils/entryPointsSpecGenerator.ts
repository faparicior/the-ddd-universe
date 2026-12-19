import {
	formatFolderName,
	type BlueprintLanguage,
	type EntryPointsBlueprint,
} from './architectureBlueprint';
import { getLanguageProfile } from './blueprintLanguages';

export type EntryPointsSpecConfig = Omit<EntryPointsBlueprint, 'updatedAt'>;

export const DEFAULT_ENTRY_POINTS_SPEC: EntryPointsSpecConfig = {
	folderGlob: 'src/**/primary-adapters/**',
	folderCustom: false,
	dispatchStyle: 'direct-use-case',
	inputValidation: 'schema-at-edge',
	consumerIdempotency: 'inbox-dedup-table',
	strictCqrsBoundary: false,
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
		return `<?php

declare(strict_types=1);

namespace Ordering\\PrimaryAdapters\\Http;

${cCtrl}
final readonly class PlaceOrderController
{
    public function __construct(private ${dep}) {}

    public function __invoke(PlaceOrderRequest $request): JsonResponse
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
		return `package ordering.primaryadapters.http

${cCtrl}
class PlaceOrderController(${dep}) {
    fun placeOrder(request: PlaceOrderRequest): HttpResponse {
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

	return `${cCtrl}
export class PlaceOrderController {
  constructor(${dep}) {}

  async handle(req: PlaceOrderHttpRequest): Promise<HttpResponse> {
    const command = { customerId: req.body.customerId, items: req.body.items };
    ${call}
    return { status: 202 };
  }
}

${cConsumer}
`;
}

export function generateEntryPointsDatasetPrompt(
	cfg: EntryPointsSpecConfig,
	uiLang: 'en' | 'es',
	codeLang: BlueprintLanguage = 'ts'
): string {
	const profile = getLanguageProfile(codeLang);
	const samplePath = sampleEntryPointFilePath(cfg, codeLang);

	if (uiLang === 'es') {
		return `Actúa como arquitecto DDD senior en ${profile.label}. Genera un dataset en formato JSONL (${cfg.datasetSize} ejemplos) para entrenar un modelo pequeño en Entry Points (Primary Adapters: HTTP Controllers, CLI, Scheduled Tasks y Event Consumers).

## Contrato arquitectónico obligatorio
- Lenguaje: ${profile.label} (ruta de ejemplo: ${samplePath})
- Glob de Primary Adapters: ${cfg.folderGlob}
- Despacho a aplicación: ${cfg.dispatchStyle === 'command-query-bus' ? 'Vía CommandBus / QueryBus (desacoplado con middlewares transversales).' : 'Inyección directa del CommandUseCase / QueryUseCase.'}
- Validación de entrada: ${cfg.inputValidation === 'schema-at-edge' ? 'Validación de esquema/forma en el borde (DTO/schema) antes de construir el Command; invariantes de negocio siempre en domain/.' : 'Parseo mínimo en el borde; validación completa en Value Objects y Use Cases.'}
- Idempotencia en Event Consumers: ${cfg.consumerIdempotency === 'inbox-dedup-table' ? 'Deduplicación explícita por eventId (Inbox / processed_events) ante entregas at-least-once.' : 'Handlers/Aggregates naturalmente idempotentes ante reintentos.'}
- Regla EP-001 (no-secondary-in-primary): ${cfg.forbidSecondaryInPrimary ? 'OBLIGATORIA —' : 'Recomendada —'} los Primary Adapters nunca importan secondary-adapters/, repositorios concretos ni clientes de BD/ORM.
- Regla EP-002 (strict-cqrs-entry): ${cfg.strictCqrsBoundary ? 'ACTIVA — primary-adapters/ solo importa application/ (Commands, Queries, Responses), nunca domain/.' : 'Permitido importar Value Objects de entrada si es necesario, pero nunca lógica de negocio ni Aggregate mutations en el adaptador.'}
${cfg.includeUnitTests ? `- Tests: incluye tests con ${profile.testRunner} verificando traducción HTTP/CLI/Event -> Command, códigos de respuesta y manejo de duplicados en consumers.` : ''}

## Formato de cada línea JSONL
{"messages":[{"role":"system","content":"..."},{"role":"user","content":"..."},{"role":"assistant","content":"..."}]}`;
	}

	return `Act as a senior DDD architect in ${profile.label}. Generate a JSONL dataset (${cfg.datasetSize} examples) to fine-tune a small model on Entry Points (Primary Adapters: HTTP Controllers, CLI, Scheduled Tasks, and Event Consumers).

## Mandatory architectural contract
- Language: ${profile.label} (sample path: ${samplePath})
- Primary Adapters glob: ${cfg.folderGlob}
- Application dispatch: ${cfg.dispatchStyle === 'command-query-bus' ? 'Via CommandBus / QueryBus (decoupled with cross-cutting middlewares).' : 'Direct CommandUseCase / QueryUseCase injection.'}
- Input validation: ${cfg.inputValidation === 'schema-at-edge' ? 'Transport schema validation at the edge before building the Command; business invariants remain strictly in domain/.' : 'Minimal transport parsing at the edge; full validation inside Value Objects and Use Cases.'}
- Event Consumer idempotency: ${cfg.consumerIdempotency === 'inbox-dedup-table' ? 'Explicit eventId deduplication (Inbox / processed_events table) under at-least-once delivery.' : 'Naturally idempotent handlers/Aggregates safe to replay.'}
- Rule EP-001 (no-secondary-in-primary): ${cfg.forbidSecondaryInPrimary ? 'MANDATORY —' : 'Recommended —'} Primary Adapters never import secondary-adapters/, concrete repositories, or DB/ORM clients.
- Rule EP-002 (strict-cqrs-entry): ${cfg.strictCqrsBoundary ? 'ENABLED — primary-adapters/ imports only application/ (Commands, Queries, Responses), never domain/.' : 'Thin adapters only: zero business rules or direct Aggregate mutations inside controllers/jobs/consumers.'}
${cfg.includeUnitTests ? `- Tests: include ${profile.testRunner} tests verifying HTTP/CLI/Event -> Command mapping, response status codes, and duplicate event handling.` : ''}

## JSONL line format
{"messages":[{"role":"system","content":"..."},{"role":"user","content":"..."},{"role":"assistant","content":"..."}]}`;
}

export function generateEntryPointsArchTest(
	cfg: EntryPointsSpecConfig,
	_uiLang: 'en' | 'es',
	codeLang: BlueprintLanguage = 'ts'
): string {
	if (codeLang === 'php') {
		const forbidden = cfg.strictCqrsBoundary
			? `                Selector::inNamespace('/\\\\(SecondaryAdapters|Infrastructure|Domain)\\\\/'),`
			: `                Selector::inNamespace('/\\\\(SecondaryAdapters|Infrastructure)\\\\/'),`;
		return `<?php

declare(strict_types=1);

namespace Tests\\Architecture;

use PHPat\\Selector\\Selector;
use PHPat\\Test\\Builder\\Rule;
use PHPat\\Test\\PHPat;

final class EntryPointsArchTest
{
    // EP-001 (no-secondary-in-primary)${cfg.strictCqrsBoundary ? ' & EP-002 (strict-cqrs-entry)' : ''}
    public function test_primary_adapters_respect_hexagonal_entry_boundaries(): Rule
    {
        return PHPat::rule()
            ->classes(Selector::inNamespace('/\\\\(PrimaryAdapters|Ui|Driving|Inbound)\\\\/'))
            ->shouldNotDependOn()
            ->classes(
${forbidden}
            )
            ->because('EP-001: Entry points must delegate through Application Use Cases or Bus, never Secondary adapters.');
    }
}
`;
	}

	if (codeLang === 'kotlin') {
		const check = cfg.strictCqrsBoundary
			? `imp.name.contains(".secondaryadapters.") || imp.name.contains(".infrastructure.") || imp.name.contains(".domain.")`
			: `imp.name.contains(".secondaryadapters.") || imp.name.contains(".infrastructure.")`;
		return `package tests.architecture

import com.lemonappdev.konsist.api.Konsist
import com.lemonappdev.konsist.api.verify.assertFalse
import org.junit.jupiter.api.Test

class EntryPointsArchTest {
    @Test
    fun \`EP-001 no-secondary-in-primary${cfg.strictCqrsBoundary ? ' and EP-002 strict-cqrs-entry' : ''}\`() {
        Konsist.scopeFromProject()
            .files
            .filter { it.path.contains("/primary-adapters/") || it.path.contains("/primaryadapters/") || it.path.contains("/ui/") }
            .assertFalse { file ->
                file.imports.any { imp -> ${check} }
            }
    }
}
`;
	}

	// TypeScript
	if (cfg.testMode === 'dataset-filter') {
		return `// Standalone AST Dataset Filter for 10 · Entry Points (Primary Adapters)
// Validates JSONL outputs against EP-001 (no-secondary-in-primary) and EP-002 (strict-cqrs-entry).
import ts from 'typescript';

export function validateEntryPointSample(code, filePath) {
  const sf = ts.createSourceFile(filePath, code, ts.ScriptTarget.Latest, true);
  const errors = [];

  function visit(node) {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const mod = node.moduleSpecifier.text;
      if (${cfg.forbidSecondaryInPrimary} && /\\/(secondary-adapters|infrastructure|driven|outbound)\\//.test(mod)) {
        errors.push(\`EP-001 (no-secondary-in-primary): Primary adapter must not import "\${mod}"\`);
      }
      if (${cfg.strictCqrsBoundary} && /\\/domain\\//.test(mod)) {
        errors.push(\`EP-002 (strict-cqrs-entry): Strict CQRS primary adapter must not import domain ("\${mod}")\`);
      }
    }
    ts.forEachChild(node, visit);
  }

  visit(sf);
  return { ok: errors.length === 0, errors };
}
`;
	}

	const strictTest = cfg.strictCqrsBoundary
		? `
  it('EP-002 (strict-cqrs-entry): primary adapters depend only on application/, never domain/', async () => {
    const rule = filesOfProject()
      .matchingPattern('${cfg.folderGlob}')
      .shouldNot()
      .dependOnFiles()
      .matchingPattern('src/**/domain/**');

    await expect(rule).toPassAsync();
  });`
		: '';

	return `import { describe, it, expect } from 'vitest';
import { filesOfProject } from '@nielspeter/ts-archunit';

describe('10 · Entry Points (Primary Adapters) Architecture Rules', () => {
  it('EP-001 (no-secondary-in-primary): primary adapters never import secondary-adapters or DB clients', async () => {
    const rule = filesOfProject()
      .matchingPattern('${cfg.folderGlob}')
      .shouldNot()
      .dependOnFiles()
      .matchingPattern('src/**/(secondary-adapters|infrastructure|driven|outbound)/**');

    await expect(rule).toPassAsync();
  });${strictTest}
});
`;
}
