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
- **Pure Command contracts (APP-005):** ZERO \`HttpRequest\`, zero feature-flag SDKs, zero flag/toggle field names (\`/(flag|toggle|feature|experiment)/i\`). Legitimate business booleans (\`isGift\`, \`acceptTerms\`) ARE allowed.

## Output format (JSONL — 1 JSON object per line)
\`\`\`json
{"messages":[{"role":"system","content":"..."},{"role":"user","content":"..."},{"role":"assistant","content":"\`\`\`${profile.fence}\\n// ${samplePath}\\n...\\n\`\`\`"}]${cfg.includeUnitTests ? `,"tests":"...${profile.unitTestRunner}..."` : ''}}
\`\`\``;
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
                Selector::inNamespace('/\\\\(Infrastructure|PrimaryAdapters|SecondaryAdapters|Ui)\\\\/'),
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
    fun \`APP-003 no catch-all helpers or managers in application (ratchet)\`() {
        val forbidden = listOf("Helper", "Manager", "ApplicationService")
        appClasses
            .filterNot { it.name in legacyWhitelist }
            .assertFalse { cls -> forbidden.any { cls.name.endsWith(it) } }
    }

    @Test
    fun \`APP-005 commands have zero HTTP or flag-toggle leakage\`() {
        val flagPattern = Regex("(flag|toggle|feature|experiment)", RegexOption.IGNORE_CASE)
        appClasses.withNameEndingWith("Command").assertTrue { cmd ->
            cmd.containingFile.imports.none { it.name.contains("servlet") || it.name.contains("http") } &&
                cmd.properties().none { flagPattern.containsMatchIn(it.name) }
        }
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
const LEGACY_WHITELIST = new Set<string>(${wlTs});
const FORBIDDEN_HELPERS = /(Helper|Manager|ApplicationService)$/;
const FLAG_FIELD_REGEX = /(flag|toggle|feature|experiment)/i;

describe('Architecture ADR — Commands, Queries & Use Cases', () => {
  it('APP-005a: Application layer never imports concrete adapters or HTTP frameworks', async () => {
    const rule = filesOfProject()
      .matchingPattern(APP_GLOB)
      .shouldNot()
      .dependOnFiles()
      .matchingPattern('**/(infrastructure|primary-adapters|secondary-adapters|ui)/**');

    await expect(rule).toPassAsync();
  });

  it('APP-003 & APP-005b: No catch-all helpers (with ratchet whitelist) and pure Command fields', () => {
    const files = globSync(APP_GLOB, { nodir: true }).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
    for (const file of files) {
      const sf = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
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
          const ctor = cls.members.find(ts.isConstructorDeclaration);
          for (const p of ctor?.parameters ?? []) {
            const typeText = p.type ? p.type.getText(sf) : '';
            expect(typeText.endsWith('UseCase'), \`APP-006 (no-use-case-calling-use-case): \${name} must not inject "\${typeText}"\`).toBe(false);
          }
        }
      }
    }
  });
});
`;
}

export function generateUseCaseDatasetFilter(
	cfg: UseCaseCqrsSpecConfig,
	lang: string,
	codeLang: BlueprintLanguage = 'ts'
): string {
	const es = lang === 'es';
	if (codeLang === 'php') {
		return `<?php
// scripts/filter-use-case-dataset.php
// ${es ? 'Filtro AST standalone para validar Use Cases y Commands PHP' : 'Standalone AST filter to validate PHP Use Cases & Commands'}
declare(strict_types=1);

foreach (file($argv[1] ?? 'php://stdin', FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) as $line) {
    $row = json_decode($line, true);
    $code = $row['messages'][2]['content'] ?? '';
    if (!preg_match('/\`\`\`php\\n([\\s\\S]*?)\`\`\`/', $code, $m)) continue;
    $violations = [];
    if (preg_match('/(HttpFoundation|Psr\\\\Http|\\\\Infrastructure\\\\|\\\\SecondaryAdapters\\\\)/', $m[1])) {
        $violations[] = 'APP-005: HTTP or adapter import inside application/';
    }
    if (preg_match('/class\\s+\\w+(Helper|Manager|ApplicationService)\\b/', $m[1])) {
        $violations[] = 'APP-003: Catch-all helper/manager class detected';
    }
    echo ($violations === [] ? 'PASS' : 'FAIL: ' . implode(', ', $violations)) . "\\n";
}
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
    try {
        val file = Konsist.scopeFromFile(tmp.absolutePath).files.firstOrNull()
        val cls = file?.classes()?.firstOrNull() ?: return listOf("APP-000: Missing class")
        if (listOf("Helper", "Manager", "ApplicationService").any { cls.name.endsWith(it) }) {
            violations += "APP-003: Forbidden catch-all class \${cls.name}"
        }
        if (file.imports.any { it.name.contains(".infrastructure.") || it.name.contains("HttpServlet") }) {
            violations += "APP-005: Adapter or HTTP import inside application/"
        }
    } finally {
        tmp.delete()
    }
    return violations
}
`;
	}

	return `// scripts/filter-use-case-dataset.ts
// ${es ? 'Filtro AST standalone (TypeScript Compiler API) para validar Use Cases y Commands' : 'Standalone AST filter (TypeScript Compiler API) to validate Use Cases & Commands'}
import ts from 'typescript';

const FORBIDDEN_IMPORTS = /(infrastructure|primary-adapters|secondary-adapters|express|fastify|next\/server|unleash|launchdarkly)/i;
const FORBIDDEN_HELPERS = /(Helper|Manager|ApplicationService)$/;
const FLAG_FIELD_REGEX = /(flag|toggle|feature|experiment)/i;

export function verifyUseCaseCode(code: string): string[] {
  const violations: string[] = [];
  const sf = ts.createSourceFile('use-case.ts', code, ts.ScriptTarget.Latest, true);

  sf.forEachChild((node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      if (FORBIDDEN_IMPORTS.test(node.moduleSpecifier.text)) {
        violations.push(\`APP-005: Forbidden import "\${node.moduleSpecifier.text}"\`);
      }
    }
  });

  for (const cls of sf.statements.filter(ts.isClassDeclaration)) {
    const name = cls.name?.text ?? '';
    if (FORBIDDEN_HELPERS.test(name)) violations.push(\`APP-003: Forbidden helper "\${name}"\`);
    if (name.endsWith('Command')) {
      const ctor = cls.members.find(ts.isConstructorDeclaration);
      for (const p of ctor?.parameters ?? []) {
        if (FLAG_FIELD_REGEX.test(p.name.getText(sf))) {
          violations.push(\`APP-005: Flag field "\${p.name.getText(sf)}" in \${name}\`);
        }
      }
    }
  }
  return violations;
}
`;
}
