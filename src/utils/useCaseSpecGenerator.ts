import type { BlueprintLanguage, UseCaseCqrsBlueprint } from './architectureBlueprint';
import { getLanguageProfile } from './blueprintLanguages';

export type UseCaseCqrsSpecConfig = Omit<UseCaseCqrsBlueprint, 'updatedAt'>;

export const DEFAULT_USE_CASE_SPEC: UseCaseCqrsSpecConfig = {
	folderGlob: '**/application/**',
	folderCustom: false,
	entryMethodName: 'execute',
	commandReturnStyle: 'void',
	transactionBoundary: 'use-case',
	queryReadStrategy: 'direct-read-model',
	sharedCollaborators: 'forbidden',
	legacyWhitelistClasses: '',
	enforceSliceColocation: true,
	fileNaming: 'kebab',
	includeUnitTests: true,
	datasetSize: '400',
	testMode: 'ts-archunit',
};

function useCaseFileName(cfg: UseCaseCqrsSpecConfig, codeLang: BlueprintLanguage): string {
	if (codeLang === 'php') return 'PlaceOrderUseCase.php';
	if (codeLang === 'kotlin') return 'PlaceOrderUseCase.kt';
	return cfg.fileNaming === 'pascal' ? 'PlaceOrderUseCase.ts' : 'place-order-use-case.ts';
}

export function sampleUseCaseFilePath(cfg: UseCaseCqrsSpecConfig, codeLang: BlueprintLanguage = 'ts'): string {
	const dir = cfg.folderGlob
		.replace(/^\*\*\//, codeLang === 'kotlin' ? 'src/main/kotlin/com/acme/' : 'src/')
		.replace(/\/\*\*$/, '')
		.replace(/\*+/g, codeLang === 'php' ? 'Ordering' : 'ordering');
	const sub = codeLang === 'php' ? 'Commands/PlaceOrder' : codeLang === 'kotlin' ? 'commands/placeorder' : 'commands/place-order';
	return `${dir}/${sub}/${useCaseFileName(cfg, codeLang)}`;
}

export function useCaseArchFilename(
	testMode: UseCaseCqrsSpecConfig['testMode'],
	codeLang: BlueprintLanguage = 'ts'
): string {
	if (codeLang === 'php') {
		return testMode === 'ts-archunit' ? 'UseCasesAndCqrsArchTest.php' : 'filter-use-case-dataset.php';
	}
	if (codeLang === 'kotlin') {
		return testMode === 'ts-archunit' ? 'UseCasesAndCqrsArchTest.kt' : 'FilterUseCaseDataset.kt';
	}
	return testMode === 'ts-archunit' ? 'use-cases-and-cqrs.arch.test.ts' : 'filter-use-case-dataset.ts';
}

function parseWhitelist(raw: string): string[] {
	return raw
		.split(',')
		.map((s) => s.trim())
		.filter(Boolean);
}

export function generateUseCasePreview(
	cfg: UseCaseCqrsSpecConfig,
	lang: string,
	codeLang: BlueprintLanguage = 'ts'
): string {
	const es = lang === 'es';
	const pathHeader = `// ${sampleUseCaseFilePath(cfg, codeLang)}`;
	const method = cfg.entryMethodName === '__invoke' && codeLang !== 'php' ? (codeLang === 'kotlin' ? 'invoke' : 'execute') : cfg.entryMethodName;

	if (codeLang === 'php') {
		const phpMethod = cfg.entryMethodName;
		const retType =
			cfg.commandReturnStyle === 'void'
				? 'void'
				: cfg.commandReturnStyle === 'id-only'
					? 'string'
					: 'Result';
		const txOpen =
			cfg.transactionBoundary === 'unit-of-work'
				? '        $this->unitOfWork->run(function () use ($order): void {\n            $this->orders->save($order);\n        });'
				: '        $this->orders->save($order);';
		const retStmt =
			cfg.commandReturnStyle === 'void'
				? ''
				: cfg.commandReturnStyle === 'id-only'
					? '\n        return $order->id()->value();'
					: '\n        return Result::ok($order->id()->value());';

		return `${pathHeader}
<?php

declare(strict_types=1);

namespace App\\Ordering\\Application\\Commands\\PlaceOrder;

use App\\Ordering\\Domain\\Entities\\Order;
use App\\Ordering\\Domain\\Ports\\OrderRepository;
use App\\Shared\\Application\\EventBus;

final readonly class PlaceOrderUseCase
{
    public function __construct(
        private OrderRepository $orders,
        private EventBus $eventBus,${cfg.transactionBoundary === 'unit-of-work' ? '\n        private UnitOfWork $unitOfWork,' : ''}
    ) {}

    public function ${phpMethod}(PlaceOrderCommand $command): ${retType}
    {
        $order = Order::create($command->orderId(), $command->total());
${txOpen}
        $this->eventBus->publish(...$order->pullDomainEvents());${retStmt}
    }
}`;
	}

	if (codeLang === 'kotlin') {
		const ktMethod = cfg.entryMethodName === '__invoke' ? 'operator fun invoke' : `fun ${method}`;
		const retType =
			cfg.commandReturnStyle === 'void'
				? 'Unit'
				: cfg.commandReturnStyle === 'id-only'
					? 'String'
					: 'Result<String>';
		const txAnno = cfg.transactionBoundary === 'use-case' ? '    @Transactional\n' : '';
		const retStmt =
			cfg.commandReturnStyle === 'void'
				? ''
				: cfg.commandReturnStyle === 'id-only'
					? '\n        return order.id.value'
					: '\n        return Result.success(order.id.value)';

		return `${pathHeader}
package com.acme.ordering.application.commands.placeorder

import com.acme.ordering.domain.entities.Order
import com.acme.ordering.domain.ports.OrderRepository
import com.acme.shared.application.EventBus

class PlaceOrderUseCase(
    private val orders: OrderRepository,
    private val eventBus: EventBus,
) {
${txAnno}    ${ktMethod}(command: PlaceOrderCommand): ${retType} {
        val order = Order.create(command.orderId, command.total)
        orders.save(order)
        eventBus.publish(order.pullDomainEvents())${retStmt}
    }
}`;
	}

	// TypeScript
	const retType =
		cfg.commandReturnStyle === 'void'
			? 'Promise<void>'
			: cfg.commandReturnStyle === 'id-only'
				? 'Promise<string>'
				: 'Promise<Result<string, DomainError>>';
	const txLine =
		cfg.transactionBoundary === 'unit-of-work'
			? '    await this.uow.run(async () => {\n      await this.orders.save(order);\n    });'
			: `    // ${es ? (cfg.transactionBoundary === 'bus-middleware' ? 'Transacción gestionada por middleware del Command Bus' : 'Frontera transaccional en el caso de uso') : cfg.transactionBoundary === 'bus-middleware' ? 'Transaction managed by Command Bus middleware' : 'Transaction boundary owned by use case'}\n    await this.orders.save(order);`;
	const retStmt =
		cfg.commandReturnStyle === 'void'
			? ''
			: cfg.commandReturnStyle === 'id-only'
				? '\n    return order.id.value;'
				: '\n    return Result.ok(order.id.value);';

	return `${pathHeader}
import { Order } from '../../../domain/entities/order.js';
import type { OrderRepository } from '../../../domain/ports/order-repository.js';
import type { EventBus } from '../../../../shared/application/event-bus.js';
import type { PlaceOrderCommand } from './place-order-command.js';

export class PlaceOrderUseCase {
  public constructor(
    private readonly orders: OrderRepository,
    private readonly eventBus: EventBus,${cfg.transactionBoundary === 'unit-of-work' ? '\n    private readonly uow: UnitOfWork,' : ''}
  ) {}

  public async ${method}(command: PlaceOrderCommand): ${retType} {
    const order = Order.create(command.orderId, command.total);
${txLine}
    await this.eventBus.publish(order.pullDomainEvents());${retStmt}
  }
}`;
}

export function generateUseCaseDatasetPrompt(
	cfg: UseCaseCqrsSpecConfig,
	lang: string,
	codeLang: BlueprintLanguage = 'ts'
): string {
	const es = lang === 'es';
	const profile = getLanguageProfile(codeLang);
	const samplePath = sampleUseCaseFilePath(cfg, codeLang);
	const whitelist = parseWhitelist(cfg.legacyWhitelistClasses);

	if (es) {
		return `Eres un arquitecto DDD experto en **${profile.label}**. Genera un dataset sintético en formato JSONL (${cfg.datasetSize} ejemplos) para entrenar un modelo local especializado en **Commands, Queries, Use Cases y Responses**.

## Contrato arquitectónico obligatorio (verificado con ${profile.archTestTool})
- **Lenguaje y ubicación:** ${profile.label} en \`${cfg.folderGlob}\` (ej. \`${samplePath}\`).
- **Método de entrada único:** \`${cfg.entryMethodName}\` en cada \`*UseCase\`.
- **Retorno de Command (CQS):** ${cfg.commandReturnStyle === 'void' ? '\`void\` estricto (CQS puro).' : cfg.commandReturnStyle === 'id-only' ? 'Solo ID creado (string/VO) para respuestas HTTP 201.' : 'Wrapper \`Result<T, E>\`.'}
- **Frontera transaccional:** ${cfg.transactionBoundary === 'use-case' ? 'En el propio Use Case.' : cfg.transactionBoundary === 'bus-middleware' ? 'Middleware / decorador del Command Bus (cero lógica de transacción manual en el Use Case).' : 'UnitOfWork explícito inyectado.'}
- **Lecturas en Queries:** ${cfg.queryReadStrategy === 'direct-read-model' ? 'Saltan el dominio consultando un puerto \`*ReadModel\` / proyección optimizada.' : 'Consultan el puerto de repositorio de dominio y mapean a \`*Response\`.'}
- **Colaboradores compartidos (APP-003):** ${cfg.sharedCollaborators === 'forbidden' ? 'PROHIBIDOS \`*Helper\`, \`*Manager\` y \`*ApplicationService\` en \`application/\`.' : `Ratchet de migración: prohibidos salvo whitelist explícita (${whitelist.length ? whitelist.join(', ') : 'vacía'}).`}
- **Contratos puros de Command (APP-005):** CERO \`HttpRequest\`, cero SDKs de feature flags, cero propiedades con nombre de flag (\`/(flag|toggle|feature|experiment)/i\`). Los booleanos de negocio legítimos (\`isGift\`, \`acceptTerms\`) SÍ están permitidos.

## Formato de salida (JSONL — 1 objeto JSON por línea)
\`\`\`json
{"messages":[{"role":"system","content":"..."},{"role":"user","content":"..."},{"role":"assistant","content":"\`\`\`${profile.fence}\\n// ${samplePath}\\n...\\n\`\`\`"}]${cfg.includeUnitTests ? `,"tests":"...${profile.unitTestRunner}..."` : ''}}
\`\`\``;
	}

	return `You are a senior DDD **${profile.label}** architect. Generate a synthetic JSONL dataset (${cfg.datasetSize} examples) to fine-tune a local model specialized in **Commands, Queries, Use Cases, and Responses**.

## Mandatory Architectural Contract (verified with ${profile.archTestTool})
- **Language & location:** ${profile.label} in \`${cfg.folderGlob}\` (e.g. \`${samplePath}\`).
- **Single entry method:** \`${cfg.entryMethodName}\` on every \`*UseCase\`.
- **Command return style (CQS):** ${cfg.commandReturnStyle === 'void' ? 'Strict \`void\` (pure CQS).' : cfg.commandReturnStyle === 'id-only' ? 'Created ID only for HTTP 201 responses.' : '\`Result<T, E>\` wrapper.'}
- **Transaction boundary:** ${cfg.transactionBoundary === 'use-case' ? 'Owned by the Use Case.' : cfg.transactionBoundary === 'bus-middleware' ? 'Command Bus middleware / decorator (no manual transaction code in Use Case).' : 'Explicit injected UnitOfWork.'}
- **Query read strategy:** ${cfg.queryReadStrategy === 'direct-read-model' ? 'Bypass domain model via a dedicated \`*ReadModel\` / projection read port.' : 'Query via domain repository port and map to \`*Response\`.'}
- **Shared collaborators (APP-003):** ${cfg.sharedCollaborators === 'forbidden' ? 'FORBID \`*Helper\`, \`*Manager\`, and \`*ApplicationService\` in \`application/\`.' : `Migration ratchet: forbidden except explicit whitelist (${whitelist.length ? whitelist.join(', ') : 'empty'}).`}
- **Pure Command contracts (APP-005):** ZERO \`HttpRequest\`, zero feature-flag SDKs, zero flag/toggle field names (\`/(flag|toggle|feature|experiment)/i\`). Legitimate business booleans (\`isGift\`, \`acceptTerms\`) ARE allowed.${cfg.enforceSliceColocation !== false ? `\n- **Slice co-location (APP-008):** Each Command UseCase lives in the same folder/package as its \`*Command\`; each Query UseCase lives alongside its \`*Query\` and \`*Response\` / \`*ReadModel\`.` : ''}

## Output format (JSONL — 1 JSON object per line)
\`\`\`json
{"messages":[{"role":"system","content":"..."},{"role":"user","content":"..."},{"role":"assistant","content":"\`\`\`${profile.fence}\\n// ${samplePath}\\n...\\n\`\`\`"}]${cfg.includeUnitTests ? `,"tests":"...${profile.unitTestRunner}..."` : ''}}
\`\`\``;
}

export type UseCasePromptMode = 'assistant' | 'dataset';

export function useCasePromptFilename(promptMode: UseCasePromptMode = 'dataset'): string {
	return promptMode === 'assistant' ? 'use-cases-assistant-prompt.txt' : 'use-cases-dataset-prompt.txt';
}

export function generateUseCaseAssistantPrompt(
	cfg: UseCaseCqrsSpecConfig,
	lang: string,
	codeLang: BlueprintLanguage = 'ts'
): string {
	const es = lang === 'es';
	const profile = getLanguageProfile(codeLang);
	const samplePath = sampleUseCaseFilePath(cfg, codeLang);
	const whitelist = parseWhitelist(cfg.legacyWhitelistClasses);
	const method = cfg.entryMethodName === '__invoke' && codeLang !== 'php' ? (codeLang === 'kotlin' ? 'invoke' : 'execute') : cfg.entryMethodName;

	if (es) {
		return `Actúa como un arquitecto DDD senior en **${profile.label}**. Cuando crees o refactorices cualquier **Command**, **Query**, **Use Case** o **Response** en este repositorio, cumple estrictamente este contrato (verificado automáticamente en CI con ${profile.archTestTool}):

## Ubicación y fronteras
- **Carpeta:** \`${cfg.folderGlob}\` (ejemplo: \`${samplePath}\`).${codeLang === 'ts' ? `\n- **Naming de archivo:** \`${cfg.fileNaming}\`.` : ''}
- **Imports prohibidos (APP-005):** CERO dependencias de adaptadores concretos (\`infrastructure/\`, \`ui/\`, \`primary-adapters/\`, \`secondary-adapters/\`, \`driving/\`, \`driven/\`, \`inbound/\`, \`outbound/\`), frameworks HTTP ni SDKs de feature flags.
- **Orquestación plana (APP-006):** un \`*UseCase\` NUNCA inyecta ni llama a otro \`*UseCase\` (extrae reglas compartidas a un Domain Service/Policy o comunica por eventos).

## Contrato interno obligatorio
- **Método de entrada único (APP-001):** \`${method}\` en cada \`*UseCase\`.
- **Retorno de Command (CQS):** ${cfg.commandReturnStyle === 'void' ? '\`void\` estricto (CQS puro).' : cfg.commandReturnStyle === 'id-only' ? 'Solo el ID creado (string/VO) para respuestas HTTP 201.' : 'Wrapper \`Result<T, E>\`.'}
- **Frontera transaccional (APP-002):** ${cfg.transactionBoundary === 'use-case' ? 'En el propio Use Case.' : cfg.transactionBoundary === 'bus-middleware' ? 'Middleware / decorador del Command Bus (cero lógica de transacción manual o `@Transactional` en el Use Case).' : 'UnitOfWork explícito inyectado (sin `@Transactional`).'}
- **Lecturas en Queries:** ${cfg.queryReadStrategy === 'direct-read-model' ? 'Consultar un puerto \`*ReadModel\` / proyección optimizada saltando el modelo de escritura.' : 'Consultar el puerto de repositorio de dominio y mapear a \`*Response\`.'}
- **Colaboradores compartidos (APP-003):** ${cfg.sharedCollaborators === 'forbidden' ? 'PROHIBIDOS \`*Helper\`, \`*Manager\` y \`*ApplicationService\` en \`application/\`.' : `Ratchet de migración: prohibidos salvo whitelist explícita (${whitelist.length ? whitelist.join(', ') : 'vacía'}).`}
- **Contratos puros de Command (APP-005):** CERO propiedades con nombre de flag (\`/(flag|toggle|feature|experiment)/i\`). Los booleanos de negocio legítimos (\`isGift\`, \`acceptTerms\`) SÍ están permitidos.${cfg.enforceSliceColocation !== false ? `\n- **Co-ubicación del slice (APP-008):** Cada Command UseCase convive en la misma carpeta/namespace con su \`*Command\`; cada Query UseCase convive con su \`*Query\` y su \`*Response\` / \`*ReadModel\`.` : ''}${cfg.includeUnitTests ? `\n- **Tests unitarios (${profile.unitTestRunner}):** probar el caso de uso con puertos/fakes en memoria sin infraestructura real.` : ''}

## Tarea
[Describe aquí el Command, Query o Use Case que necesitas crear o refactorizar]`;
	}

	return `Act as a senior DDD architect in **${profile.label}**. Whenever you create or refactor a **Command**, **Query**, **Use Case**, or **Response** in this repository, strictly follow this contract (automatically enforced in CI by ${profile.archTestTool}):

## Placement & boundaries
- **Folder:** \`${cfg.folderGlob}\` (example: \`${samplePath}\`).${codeLang === 'ts' ? `\n- **File naming:** \`${cfg.fileNaming}\`.` : ''}
- **Forbidden imports (APP-005):** ZERO concrete adapters (\`infrastructure/\`, \`ui/\`, \`primary-adapters/\`, \`secondary-adapters/\`, \`driving/\`, \`driven/\`, \`inbound/\`, \`outbound/\`), HTTP frameworks, or feature-flag SDKs.
- **Flat orchestration (APP-006):** a \`*UseCase\` NEVER injects or calls another \`*UseCase\` (extract shared domain logic to a Domain Service/Policy or communicate via events).

## Mandatory internal contract
- **Single entry method (APP-001):** \`${method}\` on every \`*UseCase\`.
- **Command return style (CQS):** ${cfg.commandReturnStyle === 'void' ? 'Strict \`void\` (pure CQS).' : cfg.commandReturnStyle === 'id-only' ? 'Created ID only for HTTP 201 responses.' : '\`Result<T, E>\` wrapper.'}
- **Transaction boundary (APP-002):** ${cfg.transactionBoundary === 'use-case' ? 'Owned by the Use Case.' : cfg.transactionBoundary === 'bus-middleware' ? 'Command Bus middleware / decorator (no manual transactions or `@Transactional` in the Use Case).' : 'Explicit injected UnitOfWork (no `@Transactional`).'}
- **Query read strategy:** ${cfg.queryReadStrategy === 'direct-read-model' ? 'Bypass the write domain model via a dedicated \`*ReadModel\` / projection read port.' : 'Query via domain repository port and map to \`*Response\`.'}
- **Shared collaborators (APP-003):** ${cfg.sharedCollaborators === 'forbidden' ? 'FORBID \`*Helper\`, \`*Manager\`, and \`*ApplicationService\` in \`application/\`.' : `Migration ratchet: forbidden except explicit whitelist (${whitelist.length ? whitelist.join(', ') : 'empty'}).`}
- **Pure Command contracts (APP-005):** ZERO flag/toggle field names (\`/(flag|toggle|feature|experiment)/i\`). Legitimate business booleans (\`isGift\`, \`acceptTerms\`) ARE allowed.${cfg.enforceSliceColocation !== false ? `\n- **Slice co-location (APP-008):** Each Command UseCase lives in the same folder/package as its \`*Command\`; each Query UseCase lives alongside its \`*Query\` and \`*Response\` / \`*ReadModel\`.` : ''}${cfg.includeUnitTests ? `\n- **Unit tests (${profile.unitTestRunner}):** test the use case with in-memory fakes/ports and zero real I/O.` : ''}

## Task
[Describe here the Command, Query, or Use Case to create or refactor]`;
}

export function generateUseCaseArchTest(
	cfg: UseCaseCqrsSpecConfig,
	lang: string,
	codeLang: BlueprintLanguage = 'ts'
): string {
	const es = lang === 'es';
	const whitelist = parseWhitelist(cfg.legacyWhitelistClasses);
	const wlTs = JSON.stringify(whitelist);
	const wlKt = whitelist.map((c) => `"${c}"`).join(', ');
	const tsMethod = cfg.entryMethodName === '__invoke' ? 'execute' : cfg.entryMethodName;
	const ktMethod = cfg.entryMethodName === '__invoke' ? 'invoke' : cfg.entryMethodName;
	const fileRegex =
		cfg.fileNaming === 'pascal' ? '^[A-Z][A-Za-z0-9]*\\.ts$' : '^[a-z][a-z0-9]*(?:-[a-z0-9]+)*\\.ts$';
	const tsReturnRegex =
		cfg.commandReturnStyle === 'void'
			? '/^(Promise<void>|void)$/'
			: cfg.commandReturnStyle === 'id-only'
				? '/^(Promise<)?(string|[A-Z][A-Za-z0-9]*Id)>?$/'
				: '/^(Promise<)?Result</';
	const ktReturnCheck =
		cfg.commandReturnStyle === 'void'
			? `ret == null || ret == "Unit"`
			: cfg.commandReturnStyle === 'id-only'
				? `ret == "String" || ret?.endsWith("Id") == true`
				: `ret?.startsWith("Result") == true`;

	if (codeLang === 'php') {
		return `<?php
// tests/Architecture/UseCasesAndCqrsArchTest.php
// ${es ? 'ADR ejecutable para Commands, Queries y Use Cases con PHPat (PHPStan)' : 'Executable ADR for Commands, Queries & Use Cases with PHPat (PHPStan)'}
declare(strict_types=1);

namespace Tests\\Architecture;

use PHPat\\Selector\\Selector;
use PHPat\\Test\\Builder\\Rule;
use PHPat\\Test\\PHPat;

final class UseCasesAndCqrsArchTest
{
    public function testApplicationDoesNotDependOnConcreteAdaptersOrHttp(): Rule
    {
        return PHPat::rule()
            ->classes(Selector::inNamespace('/\\\\Application\\\\/'))
            ->shouldNotDependOn()
            ->classes(
                Selector::inNamespace('/\\\\(Infrastructure|PrimaryAdapters|SecondaryAdapters|Ui|Interfaces|Driving|Driven|Inbound|Outbound)\\\\/'),
                Selector::inNamespace('Symfony\\Component\\HttpFoundation'),
                Selector::inNamespace('Psr\\Http\\Message'),
            )
            ->because('APP-005: Use cases and Commands must remain transport- and adapter-agnostic.');
    }

    public function testNoCatchAllHelpersOrManagersInApplication(): Rule
    {
        return PHPat::rule()
            ->classes(Selector::inNamespace('/\\\\Application\\\\/'))
            ->shouldNotBeNamed('/(Helper|Manager|ApplicationService)$/')
            ->because('APP-003: Extract shared business rules to DomainService/Policy or external steps to Ability ports.');
    }

    public function testUseCasesDoNotDependOnOtherUseCases(): Rule
    {
        return PHPat::rule()
            ->classes(Selector::classname('/UseCase$/', true))
            ->shouldNotDependOn()
            ->classes(Selector::classname('/UseCase$/', true))
            ->because('APP-006: A UseCase never injects or calls another UseCase directly.');
    }${
			cfg.queryReadStrategy === 'direct-read-model'
				? `

    public function testQueriesBypassWriteDomainEntities(): Rule
    {
        return PHPat::rule()
            ->classes(Selector::inNamespace('/\\\\Application\\\\Queries\\\\/'))
            ->shouldNotDependOn()
            ->classes(Selector::inNamespace('/\\\\Domain\\\\Entities\\\\/'))
            ->because('APP-007: Queries in direct-read-model mode read from ReadModels/projections, never write Entities.');
    }`
				: ''
		}
}

// Companion PHPUnit Reflection/AST contract (method-level rules beyond PHPat):
// APP-001: Every *UseCase exposes public ${cfg.entryMethodName}()
// APP-002 (${cfg.transactionBoundary}): ${cfg.transactionBoundary === 'bus-middleware' ? 'No manual transactions or @Transactional inside UseCases' : cfg.transactionBoundary === 'unit-of-work' ? 'Use injected UnitOfWork, no @Transactional' : 'Transaction owned by UseCase'}
// APP-003 (ratchet whitelist): ${whitelist.length ? whitelist.join(', ') : 'none'}
// APP-004 (CQS return style): Command UseCases return ${cfg.commandReturnStyle}${
			cfg.enforceSliceColocation !== false
				? `

// APP-008 (PHPUnit companion check): Screaming slice co-location
function assertUseCaseSliceColocation(string $useCaseFilePath): void
{
    $dir = dirname($useCaseFilePath);
    $siblings = array_map('basename', glob($dir . '/*.php') ?: []);
    if (str_contains($useCaseFilePath, '/Commands/')) {
        if (!array_filter($siblings, static fn (string $f): bool => str_ends_with($f, 'Command.php'))) {
            throw new \\RuntimeException("APP-008: Command UseCase in {$dir} must have a sibling *Command.php.");
        }
    }
    if (str_contains($useCaseFilePath, '/Queries/')) {
        $hasQuery = (bool) array_filter($siblings, static fn (string $f): bool => str_ends_with($f, 'Query.php'));
        $hasResp = (bool) array_filter($siblings, static fn (string $f): bool => (bool) preg_match('/(Response|ReadModel|Dto)\\.php$/', $f));
        if (!$hasQuery || !$hasResp) {
            throw new \\RuntimeException("APP-008: Query UseCase in {$dir} must have sibling *Query.php and *Response.php.");
        }
    }
}`
				: ''
		}
`;
	}

	if (codeLang === 'kotlin') {
		return `// src/test/kotlin/com/acme/architecture/UseCasesAndCqrsArchTest.kt
// ${es ? 'ADR ejecutable para Commands, Queries y Use Cases con Konsist + JUnit 5' : 'Executable ADR for Commands, Queries & Use Cases with Konsist + JUnit 5'}
package com.acme.architecture

import com.lemonappdev.konsist.api.Konsist
import com.lemonappdev.konsist.api.ext.list.withNameEndingWith
import com.lemonappdev.konsist.api.ext.list.withPackage
import com.lemonappdev.konsist.api.verify.assertFalse
import com.lemonappdev.konsist.api.verify.assertTrue
import org.junit.jupiter.api.Test

class UseCasesAndCqrsArchTest {
    private val appClasses = Konsist.scopeFromProduction().classes().withPackage("..application..")
    private val legacyWhitelist = setOf(${wlKt})

    @Test
    fun \`APP-001 & APP-004 every UseCase exposes (${ktMethod}) and CommandUseCases honor return style (${cfg.commandReturnStyle})\`() {
        appClasses.withNameEndingWith("UseCase").assertTrue { uc ->
            val entry = uc.functions().firstOrNull { it.name == "${ktMethod}" && !it.hasPrivateModifier } ?: return@assertTrue false
            if (uc.packagee?.name?.contains(".commands.") == true || uc.name.endsWith("CommandUseCase")) {
                val ret = entry.returnType?.name
                ${ktReturnCheck}
            } else true
        }
    }${
			cfg.queryReadStrategy === 'direct-read-model'
				? `

    @Test
    fun \`APP-007 queries bypass write domain entities (direct-read-model)\`() {
        appClasses.withPackage("..application.queries..").assertFalse { q ->
            q.containingFile.imports.any { it.name.contains(".domain.entities.") }
        }
    }`
				: ''
		}
${
	cfg.transactionBoundary === 'bus-middleware'
		? `
    @Test
    fun \`APP-002 bus-middleware mode forbids manual transactions inside UseCases\`() {
        appClasses.withNameEndingWith("UseCase").assertFalse { uc ->
            uc.text.contains("@Transactional") || uc.text.contains("UnitOfWork")
        }
    }
`
		: cfg.transactionBoundary === 'unit-of-work'
			? `
    @Test
    fun \`APP-002 unit-of-work mode forbids @Transactional annotations inside UseCases\`() {
        appClasses.withNameEndingWith("UseCase").assertFalse { uc ->
            uc.text.contains("@Transactional")
        }
    }
`
			: ''
}
    @Test
    fun \`APP-003 no catch-all helpers or managers in application (ratchet)\`() {
        val forbidden = listOf("Helper", "Manager", "ApplicationService")
        appClasses
            .filterNot { it.name in legacyWhitelist }
            .assertFalse { cls -> forbidden.any { cls.name.endsWith(it) } }
    }

    @Test
    fun \`APP-005 application classes and commands have zero adapter, HTTP, or flag-toggle leakage\`() {
        val forbidden = listOf(".infrastructure.", ".ui.", ".interfaces.", ".primaryadapters.", ".secondaryadapters.", ".driving.", ".driven.", ".inbound.", ".outbound.")
        val flagPattern = Regex("(flag|toggle|feature|experiment)", RegexOption.IGNORE_CASE)
        appClasses.assertFalse { cls ->
            cls.containingFile.imports.any { imp -> forbidden.any { imp.name.contains(it) } || imp.name.contains("servlet") || imp.name.contains("http") }
        }
        appClasses.withNameEndingWith("Command").assertTrue { cmd ->
            cmd.properties().none { flagPattern.containsMatchIn(it.name) }
        }
    }

    @Test
    fun \`APP-006 use cases never inject another UseCase\`() {
        appClasses.withNameEndingWith("UseCase").assertTrue { uc ->
            uc.primaryConstructor?.parameters?.none { it.type.name.endsWith("UseCase") } ?: true
        }
    }${
			cfg.enforceSliceColocation !== false
				? `

    @Test
    fun \`APP-008 screaming slice co-location (Command+UseCase and Query+UseCase+Response share package)\`() {
        appClasses.withPackage("..application.commands..").withNameEndingWith("UseCase").assertTrue { uc ->
            val pkg = uc.packagee?.name ?: return@assertTrue false
            appClasses.any { it.packagee?.name == pkg && it.name.endsWith("Command") }
        }
        appClasses.withPackage("..application.queries..").withNameEndingWith("UseCase").assertTrue { uc ->
            val pkg = uc.packagee?.name ?: return@assertTrue false
            val hasQuery = appClasses.any { it.packagee?.name == pkg && it.name.endsWith("Query") }
            val hasResp = appClasses.any { it.packagee?.name == pkg && (it.name.endsWith("Response") || it.name.endsWith("ReadModel") || it.name.endsWith("Dto")) }
            hasQuery && hasResp
        }
    }`
				: ''
		}
}
`;
	}

	return `// tests/unit/architecture/use-cases-and-cqrs.arch.test.ts
// ${es ? 'ADR ejecutable para Commands, Queries y Use Cases (@nielspeter/ts-archunit + Vitest)' : 'Executable ADR for Commands, Queries & Use Cases (@nielspeter/ts-archunit + Vitest)'}
import { describe, it, expect } from 'vitest';
import { filesOfProject } from '@nielspeter/ts-archunit';
import ts from 'typescript';
import fs from 'node:fs';
import { globSync } from 'glob';

const APP_GLOB = '${cfg.folderGlob}';
const FILE_NAME_RE = new RegExp('${fileRegex}');
const LEGACY_WHITELIST = new Set<string>(${wlTs});
const FORBIDDEN_HELPERS = /(Helper|Manager|ApplicationService)$/;
const FLAG_FIELD_REGEX = /(flag|toggle|feature|experiment)/i;
const COMMAND_RETURN_RE = ${tsReturnRegex};

describe('Architecture ADR — Commands, Queries & Use Cases', () => {
  it('APP-005a: Application layer never imports concrete adapters or HTTP frameworks', async () => {
    const rule = filesOfProject()
      .matchingPattern(APP_GLOB)
      .shouldNot()
      .dependOnFiles()
      .matchingPattern('**/(infrastructure|primary-adapters|secondary-adapters|ui|interfaces|driving|driven|inbound|outbound)/**');

    await expect(rule).toPassAsync();
  });
${
	cfg.queryReadStrategy === 'direct-read-model'
		? `
  it('APP-007 (direct-read-model): Queries bypass write domain/entities/', async () => {
    const rule = filesOfProject()
      .matchingPattern('**/application/queries/**')
      .shouldNot()
      .dependOnFiles()
      .matchingPattern('**/domain/entities/**');

    await expect(rule).toPassAsync();
  });
`
		: ''
}
  it('APP-000..APP-006: File naming, entry method, CQS return type, transactions, ratchet helpers, pure Commands & flat UseCases', () => {
    const files = globSync(APP_GLOB, { nodir: true }).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
    for (const file of files) {
      const baseName = file.split('/').pop() ?? '';
      expect(FILE_NAME_RE.test(baseName), \`APP-000: Unexpected filename "\${baseName}" (expected ${cfg.fileNaming})\`).toBe(true);
      const code = fs.readFileSync(file, 'utf8');
      const sf = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);
      for (const cls of sf.statements.filter(ts.isClassDeclaration)) {
        const name = cls.name?.text ?? '';
        if (!LEGACY_WHITELIST.has(name)) {
          expect(FORBIDDEN_HELPERS.test(name), \`APP-003: Forbidden catch-all collaborator "\${name}"\`).toBe(false);
        }
        if (name.endsWith('Command')) {
          const ctor = cls.members.find(ts.isConstructorDeclaration);
          for (const p of ctor?.parameters ?? []) {
            const pName = p.name.getText(sf);
            expect(FLAG_FIELD_REGEX.test(pName), \`APP-005: Feature flag leakage "\${pName}" in \${name}\`).toBe(false);
          }
        }
        if (name.endsWith('UseCase')) {
          const entry = cls.members.find(
            (m): m is ts.MethodDeclaration => ts.isMethodDeclaration(m) && !m.modifiers?.some((mod) => mod.kind === ts.SyntaxKind.PrivateKeyword) && m.name.getText(sf) === '${tsMethod}',
          );
          expect(Boolean(entry), \`APP-001: \${name} must expose public ${tsMethod}()\`).toBe(true);
          if ((file.includes('/commands/') || name.endsWith('CommandUseCase')) && entry?.type) {
            const retText = entry.type.getText(sf).replace(/\\s+/g, '');
            expect(COMMAND_RETURN_RE.test(retText), \`APP-004: \${name}.${tsMethod}() return "\${retText}" violates ${cfg.commandReturnStyle} CQS contract\`).toBe(true);
          }
${
	cfg.transactionBoundary === 'bus-middleware'
		? `          expect(/@Transactional|UnitOfWork|beginTransaction/.test(code), \`APP-002: \${name} must not manage transactions manually in bus-middleware mode\`).toBe(false);`
		: cfg.transactionBoundary === 'unit-of-work'
			? `          expect(/@Transactional/.test(code), \`APP-002: \${name} must use injected UnitOfWork instead of @Transactional\`).toBe(false);`
			: ''
}
          const ctor = cls.members.find(ts.isConstructorDeclaration);
          for (const p of ctor?.parameters ?? []) {
            const typeText = p.type ? p.type.getText(sf) : '';
            expect(typeText.endsWith('UseCase'), \`APP-006 (no-use-case-calling-use-case): \${name} must not inject "\${typeText}"\`).toBe(false);
          }
        }
      }
    }
  });${
		cfg.enforceSliceColocation !== false
			? `

  it('APP-008: Screaming slice co-location (Command+UseCase and Query+UseCase+Response in same folder)', () => {
    const useCaseFiles = globSync('${cfg.folderGlob}/*{use-case,usecase,handler}*.ts', {
      ignore: ['**/*.spec.ts', '**/*.test.ts'],
      nocase: true,
    });
    const violations: string[] = [];

    for (const file of useCaseFiles) {
      const dir = path.dirname(file);
      const siblings = fs.readdirSync(dir).filter((f) => f.endsWith('.ts') && !f.endsWith('.spec.ts') && !f.endsWith('.test.ts'));
      if (/\\/commands\\//i.test(file)) {
        if (!siblings.some((f) => /command\\.ts$/i.test(f))) {
          violations.push(\`APP-008: Command UseCase "\${file}" has no sibling *command.ts in \${dir}\`);
        }
      }
      if (/\\/queries\\//i.test(file)) {
        const hasQuery = siblings.some((f) => /query\\.ts$/i.test(f));
        const hasResp = siblings.some((f) => /(response|read-model|readmodel|dto)\\.ts$/i.test(f));
        if (!hasQuery || !hasResp) {
          violations.push(\`APP-008: Query UseCase "\${file}" must have sibling *query.ts and *response.ts in \${dir}\`);
        }
      }
    }

    expect(violations).toEqual([]);
  });`
			: ''
	}
});
`;
}

export function generateUseCaseDatasetFilter(
	cfg: UseCaseCqrsSpecConfig,
	lang: string,
	codeLang: BlueprintLanguage = 'ts'
): string {
	const es = lang === 'es';
	const whitelist = parseWhitelist(cfg.legacyWhitelistClasses);
	const wlTs = JSON.stringify(whitelist);
	const wlPhp = whitelist.map((c) => `'${c}'`).join(', ');
	const wlKt = whitelist.map((c) => `"${c}"`).join(', ');
	const tsMethod = cfg.entryMethodName === '__invoke' ? 'execute' : cfg.entryMethodName;
	const ktMethod = cfg.entryMethodName === '__invoke' ? 'invoke' : cfg.entryMethodName;
	const phpMethod = cfg.entryMethodName;
	const tsReturnRegex =
		cfg.commandReturnStyle === 'void'
			? '/^(Promise<void>|void)$/'
			: cfg.commandReturnStyle === 'id-only'
				? '/^(Promise<)?(string|[A-Z][A-Za-z0-9]*Id)>?$/'
				: '/^(Promise<)?Result</';
	const phpReturnRegex =
		cfg.commandReturnStyle === 'void'
			? 'void'
			: cfg.commandReturnStyle === 'id-only'
				? '(string|[A-Z]\\w*Id)'
				: 'Result';
	const ktReturnCheck =
		cfg.commandReturnStyle === 'void'
			? `ret == null || ret == "Unit"`
			: cfg.commandReturnStyle === 'id-only'
				? `ret == "String" || ret?.endsWith("Id") == true`
				: `ret?.startsWith("Result") == true`;

	if (codeLang === 'php') {
		return `<?php
// scripts/filter-use-case-dataset.php
// ${es ? 'Filtro AST standalone para validar Use Cases y Commands PHP' : 'Standalone AST filter to validate PHP Use Cases & Commands'}
// Usage: php scripts/filter-use-case-dataset.php raw.jsonl verified.jsonl rejected.jsonl
declare(strict_types=1);

$legacyWhitelist = [${wlPhp}];
$verified = [];
$rejected = [];

foreach (file($argv[1] ?? 'php://stdin', FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) as $line) {
    $row = json_decode($line, true);
    $code = $row['messages'][2]['content'] ?? ($row['code'] ?? '');
    if (!preg_match('/\`\`\`php\\n([\\s\\S]*?)\`\`\`/', $code, $m)) {
        $rejected[] = json_encode([...($row ?? []), 'violations' => ['APP-000: Missing PHP code block']]);
        continue;
    }
    $src = $m[1];
    $violations = [];
    if (preg_match('/(HttpFoundation|Psr\\\\Http|\\\\(Infrastructure|PrimaryAdapters|SecondaryAdapters|Ui|Interfaces|Driving|Driven|Inbound|Outbound)\\\\)/', $src)) {
        $violations[] = 'APP-005: HTTP or adapter import inside application/';
    }
    if (preg_match('/class\\s+(\\w+(?:Helper|Manager|ApplicationService))\\b/', $src, $cm) && !in_array($cm[1], $legacyWhitelist, true)) {
        $violations[] = "APP-003: Catch-all helper/manager class {$cm[1]}";
    }
    if (preg_match('/class\\s+(\\w+UseCase)\\b/', $src, $um)) {
        if (!preg_match('/public\\s+function\\s+${phpMethod}\\s*\\(/', $src)) {
            $violations[] = 'APP-001: Missing public ${phpMethod}() entry method';
        }
        if ((str_contains($src, '\\\\Commands\\\\') || str_ends_with($um[1], 'CommandUseCase')) && !preg_match('/public\\s+function\\s+${phpMethod}\\s*\\([^)]*\\)\\s*:\\s*${phpReturnRegex}\\b/', $src)) {
            $violations[] = 'APP-004: Command UseCase return type violates ${cfg.commandReturnStyle} CQS contract';
        }
        ${cfg.transactionBoundary === 'bus-middleware' ? `if (preg_match('/@Transactional|UnitOfWork|beginTransaction/', $src)) { $violations[] = 'APP-002: Manual transaction forbidden in bus-middleware mode'; }` : cfg.transactionBoundary === 'unit-of-work' ? `if (str_contains($src, '@Transactional')) { $violations[] = 'APP-002: Use UnitOfWork instead of @Transactional'; }` : ''}
        if (preg_match('/__construct\\([^)]*\\w+UseCase\\s+\\$/s', $src)) {
            $violations[] = 'APP-006: UseCase must not inject another UseCase';
        }
    }
    ${cfg.queryReadStrategy === 'direct-read-model' ? `if (str_contains($src, '\\\\Queries\\\\') && str_contains($src, '\\\\Domain\\\\Entities\\\\')) { $violations[] = 'APP-007: Query in direct-read-model mode must not import write Entities'; }` : ''}
    ${cfg.enforceSliceColocation !== false ? `if (str_contains($src, '\\\\Commands\\\\') && preg_match('/class\\s+\\w+UseCase\\b/', $src) && !preg_match('/\\w+Command\\b/', $src)) { $violations[] = 'APP-008: Command UseCase must pair with a co-located *Command'; }
    if (str_contains($src, '\\\\Queries\\\\') && preg_match('/class\\s+\\w+UseCase\\b/', $src) && (!preg_match('/\\w+Query\\b/', $src) || !preg_match('/\\w+(Response|ReadModel|Dto)\\b/', $src))) { $violations[] = 'APP-008: Query UseCase must pair with co-located *Query and *Response'; }` : ''}
    if ($violations === []) $verified[] = $line;
    else $rejected[] = json_encode([...$row, 'violations' => $violations]);
}

file_put_contents($argv[2] ?? 'verified.jsonl', implode("\\n", $verified) . ($verified ? "\\n" : ''));
file_put_contents($argv[3] ?? 'rejected.jsonl', implode("\\n", $rejected) . ($rejected ? "\\n" : ''));
echo 'Verified: ' . count($verified) . ' | Rejected: ' . count($rejected) . "\\n";
`;
	}

	if (codeLang === 'kotlin') {
		return `// scripts/FilterUseCaseDataset.kt
// ${es ? 'Filtro AST standalone con Konsist para Use Cases y Commands Kotlin' : 'Standalone AST filter with Konsist for Kotlin Use Cases & Commands'}
import com.lemonappdev.konsist.api.Konsist
import java.io.File

fun verifyKotlinUseCase(code: String): List<String> {
    val tmp = File.createTempFile("uc-sample-", ".kt")
    tmp.writeText(code)
    val violations = mutableListOf<String>()
    val legacyWhitelist = setOf(${wlKt})
    val forbidden = listOf(".infrastructure.", ".ui.", ".interfaces.", ".primaryadapters.", ".secondaryadapters.", ".driving.", ".driven.", ".inbound.", ".outbound.")
    val flagPattern = Regex("(flag|toggle|feature|experiment)", RegexOption.IGNORE_CASE)
    try {
        val file = Konsist.scopeFromFile(tmp.absolutePath).files.firstOrNull()
        val cls = file?.classes()?.firstOrNull() ?: return listOf("APP-000: Missing class")
        if (cls.name !in legacyWhitelist && listOf("Helper", "Manager", "ApplicationService").any { cls.name.endsWith(it) }) {
            violations += "APP-003: Forbidden catch-all class \${cls.name}"
        }
        if (file.imports.any { imp -> forbidden.any { imp.name.contains(it) } || imp.name.contains("HttpServlet") }) {
            violations += "APP-005: Adapter or HTTP import inside application/"
        }
        if (cls.name.endsWith("Command") && cls.properties().any { flagPattern.containsMatchIn(it.name) }) {
            violations += "APP-005: Feature flag field leakage in Command"
        }
        if (cls.name.endsWith("UseCase")) {
            val entry = cls.functions().firstOrNull { it.name == "${ktMethod}" && !it.hasPrivateModifier }
            if (entry == null) {
                violations += "APP-001: Missing public ${ktMethod}() entry method"
            } else if (file.packagee?.name?.contains(".commands.") == true || cls.name.endsWith("CommandUseCase")) {
                val ret = entry.returnType?.name
                if (!(${ktReturnCheck})) violations += "APP-004: Return type '\$ret' violates ${cfg.commandReturnStyle} CQS contract"
            }
            ${cfg.transactionBoundary === 'bus-middleware' ? `if (code.contains("@Transactional") || code.contains("UnitOfWork")) violations += "APP-002: Manual transaction forbidden in bus-middleware mode"` : cfg.transactionBoundary === 'unit-of-work' ? `if (code.contains("@Transactional")) violations += "APP-002: Use UnitOfWork instead of @Transactional"` : ''}
            if (cls.primaryConstructor?.parameters?.any { it.type.name.endsWith("UseCase") } == true) {
                violations += "APP-006: UseCase must not inject another UseCase"
            }
        }
        ${cfg.queryReadStrategy === 'direct-read-model' ? `if (file.packagee?.name?.contains(".queries.") == true && file.imports.any { it.name.contains(".domain.entities.") }) violations += "APP-007: Query in direct-read-model mode must not import write Entities"` : ''}
        ${cfg.enforceSliceColocation !== false ? `if (file.packagee?.name?.contains(".commands.") == true && cls.name.endsWith("UseCase") && !Regex("\\w+Command\\b").containsMatchIn(code)) violations += "APP-008: Command UseCase must pair with a co-located *Command"
        if (file.packagee?.name?.contains(".queries.") == true && cls.name.endsWith("UseCase") && (!Regex("\\w+Query\\b").containsMatchIn(code) || !Regex("\\w+(Response|ReadModel|Dto)\\b").containsMatchIn(code))) violations += "APP-008: Query UseCase must pair with co-located *Query and *Response"` : ''}
    } finally {
        tmp.delete()
    }
    return violations
}
`;
	}

	return `// scripts/filter-use-case-dataset.ts
// ${es ? 'Filtro AST standalone (TypeScript Compiler API) para validar Use Cases y Commands' : 'Standalone AST filter (TypeScript Compiler API) to validate Use Cases & Commands'}
// Usage: npx tsx scripts/filter-use-case-dataset.ts raw.jsonl verified.jsonl rejected.jsonl
import ts from 'typescript';
import fs from 'node:fs';

const LEGACY_WHITELIST = new Set<string>(${wlTs});
const FORBIDDEN_IMPORTS = /(infrastructure|primary-adapters|secondary-adapters|ui|interfaces|driving|driven|inbound|outbound|express|fastify|next\\/server|unleash|launchdarkly)/i;
const FORBIDDEN_HELPERS = /(Helper|Manager|ApplicationService)$/;
const FLAG_FIELD_REGEX = /(flag|toggle|feature|experiment)/i;
const COMMAND_RETURN_RE = ${tsReturnRegex};

export function verifyUseCaseCode(code: string, filePath = ''): string[] {
  const violations: string[] = [];
  const sf = ts.createSourceFile(filePath || 'use-case.ts', code, ts.ScriptTarget.Latest, true);

  sf.forEachChild((node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      if (FORBIDDEN_IMPORTS.test(node.moduleSpecifier.text)) {
        violations.push(\`APP-005: Forbidden import "\${node.moduleSpecifier.text}"\`);
      }
      ${cfg.queryReadStrategy === 'direct-read-model' ? `if ((filePath.includes('/queries/') || /QueryUseCase/.test(code)) && node.moduleSpecifier.text.includes('/entities/')) { violations.push('APP-007: Query in direct-read-model mode must not import write Entities'); }` : ''}
    }
  });

  for (const cls of sf.statements.filter(ts.isClassDeclaration)) {
    const name = cls.name?.text ?? '';
    if (!LEGACY_WHITELIST.has(name) && FORBIDDEN_HELPERS.test(name)) {
      violations.push(\`APP-003: Forbidden helper "\${name}"\`);
    }
    if (name.endsWith('Command')) {
      const ctor = cls.members.find(ts.isConstructorDeclaration);
      for (const p of ctor?.parameters ?? []) {
        if (FLAG_FIELD_REGEX.test(p.name.getText(sf))) {
          violations.push(\`APP-005: Flag field "\${p.name.getText(sf)}" in \${name}\`);
        }
      }
    }
    if (name.endsWith('UseCase')) {
      const entry = cls.members.find(
        (m): m is ts.MethodDeclaration => ts.isMethodDeclaration(m) && !m.modifiers?.some((mod) => mod.kind === ts.SyntaxKind.PrivateKeyword) && m.name.getText(sf) === '${tsMethod}',
      );
      if (!entry) violations.push(\`APP-001: \${name} must expose public ${tsMethod}()\`);
      else if ((filePath.includes('/commands/') || name.endsWith('CommandUseCase')) && entry.type) {
        const retText = entry.type.getText(sf).replace(/\\s+/g, '');
        if (!COMMAND_RETURN_RE.test(retText)) {
          violations.push(\`APP-004: \${name}.${tsMethod}() return "\${retText}" violates ${cfg.commandReturnStyle} CQS contract\`);
        }
      }
${
	cfg.transactionBoundary === 'bus-middleware'
		? `      if (/@Transactional|UnitOfWork|beginTransaction/.test(code)) violations.push('APP-002: Manual transaction forbidden in bus-middleware mode');`
		: cfg.transactionBoundary === 'unit-of-work'
			? `      if (/@Transactional/.test(code)) violations.push('APP-002: Use injected UnitOfWork instead of @Transactional');`
			: ''
}
      const ctor = cls.members.find(ts.isConstructorDeclaration);
      for (const p of ctor?.parameters ?? []) {
        const typeText = p.type?.getText(sf) ?? '';
        if (typeText.endsWith('UseCase')) violations.push(\`APP-006: \${name} must not inject "\${typeText}"\`);
      }
      ${cfg.enforceSliceColocation !== false ? `if ((filePath.includes('/commands/') || name.endsWith('CommandUseCase')) && !/\\w+Command\\b/.test(code)) {
        violations.push(\`APP-008: Command UseCase "\${name}" must pair with a co-located *Command\`);
      }
      if ((filePath.includes('/queries/') || name.endsWith('QueryUseCase')) && (!/\\w+Query\\b/.test(code) || !/\\w+(Response|ReadModel|Dto)\\b/.test(code))) {
        violations.push(\`APP-008: Query UseCase "\${name}" must pair with co-located *Query and *Response\`);
      }` : ''}
    }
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
        code = match ? match[1] : assistant;
      }
      const commentMatch = code.match(/^\\s*\\/\\/\\s*([^\\s]+\\.ts)\\b/);
      const filePath = (typeof row.filePath === 'string' && row.filePath.trim()) || commentMatch?.[1] || '';
      const violations = verifyUseCaseCode(code, filePath);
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
