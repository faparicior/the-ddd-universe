import type { BlueprintLanguage, DomainServiceBlueprint } from './architectureBlueprint';
import { getLanguageProfile } from './blueprintLanguages';

export type DomainServiceSpecConfig = Omit<DomainServiceBlueprint, 'updatedAt'>;

export const DEFAULT_DOMAIN_SERVICE_SPEC: DomainServiceSpecConfig = {
	folderGlob: '**/domain/services/**',
	folderCustom: false,
	folderLayout: 'services-and-policies',
	repositoryAccess: 'pure-no-repos',
	requireStateless: true,
	forbidPersistenceAndBus: true,
	namingSuffixes: ['Service', 'Policy', 'Specification'],
	fileNaming: 'kebab',
	includeUnitTests: true,
	datasetSize: '300',
	testMode: 'ts-archunit',
};

function serviceFileName(cfg: DomainServiceSpecConfig, codeLang: BlueprintLanguage): string {
	const isPolicy = cfg.folderLayout === 'services-and-policies' && cfg.repositoryAccess === 'pure-no-repos';
	if (codeLang === 'php') return isPolicy ? 'OrderPricingPolicy.php' : 'OrderPricingService.php';
	if (codeLang === 'kotlin') return isPolicy ? 'OrderPricingPolicy.kt' : 'OrderPricingService.kt';
	if (cfg.fileNaming === 'pascal') return isPolicy ? 'OrderPricingPolicy.ts' : 'OrderPricingService.ts';
	return isPolicy ? 'order-pricing-policy.ts' : 'order-pricing-service.ts';
}

export function sampleDomainServiceFilePath(
	cfg: DomainServiceSpecConfig,
	codeLang: BlueprintLanguage = 'ts'
): string {
	const isPolicy = cfg.folderLayout === 'services-and-policies' && cfg.repositoryAccess === 'pure-no-repos';
	const dir = cfg.folderGlob
		.replace(/^\*\*\//, codeLang === 'kotlin' ? 'src/main/kotlin/com/acme/' : 'src/')
		.replace(/\/\*\*$/, '')
		.replace(/\*+/g, codeLang === 'php' ? 'Ordering' : 'ordering')
		.replace(/services$/i, isPolicy ? (codeLang === 'php' ? 'Policies' : 'policies') : (codeLang === 'php' ? 'Services' : 'services'));
	return `${dir}/${serviceFileName(cfg, codeLang)}`;
}

export function domainServiceArchFilename(
	testMode: DomainServiceSpecConfig['testMode'],
	codeLang: BlueprintLanguage = 'ts'
): string {
	if (codeLang === 'php') {
		return testMode === 'ts-archunit' ? 'DomainServicesArchTest.php' : 'filter-domain-service-dataset.php';
	}
	if (codeLang === 'kotlin') {
		return testMode === 'ts-archunit' ? 'DomainServicesArchTest.kt' : 'FilterDomainServiceDataset.kt';
	}
	return testMode === 'ts-archunit' ? 'domain-services.arch.test.ts' : 'filter-domain-service-dataset.ts';
}

export function generateDomainServicePreview(
	cfg: DomainServiceSpecConfig,
	lang: string,
	codeLang: BlueprintLanguage = 'ts'
): string {
	const es = lang === 'es';
	const pure = cfg.repositoryAccess === 'pure-no-repos';
	const clsName =
		cfg.folderLayout === 'services-and-policies' && pure ? 'OrderPricingPolicy' : 'OrderPricingService';
	const pathHeader = `// ${sampleDomainServiceFilePath(cfg, codeLang)}`;

	if (codeLang === 'php') {
		const ns =
			cfg.folderLayout === 'services-and-policies' && pure
				? 'App\\Ordering\\Domain\\Policies'
				: 'App\\Ordering\\Domain\\Services';
		if (pure) {
			return `${pathHeader}
<?php

declare(strict_types=1);

namespace ${ns};

use App\\Ordering\\Domain\\Entities\\Order;
use App\\Ordering\\Domain\\ValueObjects\\CustomerTier;
use App\\Ordering\\Domain\\ValueObjects\\Money;

// ${es ? 'Núcleo funcional puro: 0 repositorios, 0 I/O, sin estado mutable' : 'Pure Functional Core: 0 repositories, 0 I/O, stateless'}
final readonly class ${clsName}
{
    public function calculateTotal(Order $order, CustomerTier $tier): Money
    {
        $subtotal = $order->subtotal();
        if ($tier->isVip() && $subtotal->isGreaterThanOrEqual(Money::fromCents(10_000))) {
            return $subtotal->applyDiscountPercent(10);
        }

        return $subtotal;
    }
}`;
		}
		return `${pathHeader}
<?php

declare(strict_types=1);

namespace ${ns};

use App\\Ordering\\Domain\\Entities\\Order;
use App\\Ordering\\Domain\\Ports\\CustomerTierFinder;
use App\\Ordering\\Domain\\ValueObjects\\Money;

// ${es ? 'Excepción Evans/Vernon: solo puertos de lectura en domain/ — nunca save() ni EventBus' : 'Evans/Vernon exception: read-only domain ports only — never save() or EventBus'}
final readonly class ${clsName}
{
    public function __construct(
        private CustomerTierFinder $tierFinder,
    ) {}

    public function calculateTotal(Order $order): Money
    {
        $subtotal = $order->subtotal();
        if (!$subtotal->isGreaterThanOrEqual(Money::fromCents(10_000))) {
            return $subtotal;
        }

        $tier = $this->tierFinder->findByCustomerId($order->customerId());
        return $tier->isVip() ? $subtotal->applyDiscountPercent(10) : $subtotal;
    }
}`;
	}

	if (codeLang === 'kotlin') {
		const pkg =
			cfg.folderLayout === 'services-and-policies' && pure
				? 'com.acme.ordering.domain.policies'
				: 'com.acme.ordering.domain.services';
		if (pure) {
			return `${pathHeader}
package ${pkg}

import com.acme.ordering.domain.entities.Order
import com.acme.ordering.domain.valueobjects.CustomerTier
import com.acme.ordering.domain.valueobjects.Money

// ${es ? 'Núcleo funcional puro: 0 repositorios, 0 I/O, sin estado mutable' : 'Pure Functional Core: 0 repositories, 0 I/O, stateless'}
class ${clsName} {
    fun calculateTotal(order: Order, tier: CustomerTier): Money {
        val subtotal = order.subtotal()
        return if (tier.isVip() && subtotal >= Money.fromCents(10_000)) {
            subtotal.applyDiscountPercent(10)
        } else {
            subtotal
        }
    }
}`;
		}
		return `${pathHeader}
package ${pkg}

import com.acme.ordering.domain.entities.Order
import com.acme.ordering.domain.ports.CustomerTierFinder
import com.acme.ordering.domain.valueobjects.Money

// ${es ? 'Excepción Evans/Vernon: solo puertos de lectura en domain/ — nunca save() ni EventBus' : 'Evans/Vernon exception: read-only domain ports only — never save() or EventBus'}
class ${clsName}(
    private val tierFinder: CustomerTierFinder,
) {
    fun calculateTotal(order: Order): Money {
        val subtotal = order.subtotal()
        if (subtotal < Money.fromCents(10_000)) return subtotal
        val tier = tierFinder.findByCustomerId(order.customerId())
        return if (tier.isVip()) subtotal.applyDiscountPercent(10) else subtotal
    }
}`;
	}

	// TypeScript
	if (pure) {
		return `${pathHeader}
import type { Order } from '../entities/order.js';
import { CustomerTier } from '../value-objects/customer-tier.js';
import { Money } from '../value-objects/money.js';

// ${es ? 'Núcleo funcional puro: 0 repositorios, 0 I/O, sin estado mutable' : 'Pure Functional Core: 0 repositories, 0 I/O, stateless'}
export class ${clsName} {
  public calculateTotal(order: Order, tier: CustomerTier): Money {
    const subtotal = order.subtotal();
    if (tier.isVip() && subtotal.isGreaterThanOrEqual(Money.fromCents(10_000))) {
      return subtotal.applyDiscountPercent(10);
    }
    return subtotal;
  }
}`;
	}

	return `${pathHeader}
import type { Order } from '../entities/order.js';
import type { CustomerTierFinder } from '../ports/customer-tier-finder.js';
import { Money } from '../value-objects/money.js';

// ${es ? 'Excepción Evans/Vernon: solo puertos de lectura en domain/ — nunca save() ni EventBus' : 'Evans/Vernon exception: read-only domain ports only — never save() or EventBus'}
export class ${clsName} {
  public constructor(private readonly tierFinder: CustomerTierFinder) {}

  public async calculateTotal(order: Order): Promise<Money> {
    const subtotal = order.subtotal();
    if (!subtotal.isGreaterThanOrEqual(Money.fromCents(10_000))) {
      return subtotal;
    }
    const tier = await this.tierFinder.findByCustomerId(order.customerId());
    return tier.isVip() ? subtotal.applyDiscountPercent(10) : subtotal;
  }
}`;
}

export function generateDomainServiceDatasetPrompt(
	cfg: DomainServiceSpecConfig,
	lang: string,
	codeLang: BlueprintLanguage = 'ts'
): string {
	const es = lang === 'es';
	const profile = getLanguageProfile(codeLang);
	const samplePath = sampleDomainServiceFilePath(cfg, codeLang);
	const suffixes = (cfg.namingSuffixes.length ? cfg.namingSuffixes : ['Service', 'Policy']).join(', ');

	if (es) {
		return `Eres un arquitecto DDD experto en **${profile.label}**. Genera un dataset sintético en formato JSONL (${cfg.datasetSize} ejemplos) para hacer fine-tuning de un modelo local especializado en **Domain Services, Policies y Specifications**.

## Contrato arquitectónico obligatorio (verificado con ${profile.archTestTool})
- **Lenguaje y ubicación:** ${profile.label} en \`${cfg.folderGlob}\` (${cfg.folderLayout === 'services-and-policies' ? 'separando `domain/services/` y `domain/policies/`' : 'todo en `domain/services/`'}).
- **Acceso a repositorios (DS-001):** ${cfg.repositoryAccess === 'pure-no-repos' ? '**Núcleo funcional puro (Khorikov):** CERO repositorios, puertos ni I/O. El Use Case carga todos los datos antes y pasa valores puros.' : '**Puertos de lectura únicamente (Evans/Vernon):** `domain/policies/` sigue 100% puro; `domain/services/` solo puede depender de interfaces de lectura (`*Finder`, `*Checker`, `*QueryPort`) definidas en `domain/`.'}
- **Línea roja innegociable (DS-003):** NUNCA \`save()\`/\`persist()\`, NUNCA \`@Transactional\`, NUNCA \`EventBus\`, NUNCA infraestructura concreta (${profile.forbiddenOrms}).
- **Stateless (DS-002):** ${cfg.requireStateless ? 'Todas las propiedades deben ser inmutables (`readonly` / `val` / `final`); cero estado mutable entre llamadas.' : 'Preferiblemente sin estado mutable.'}
- **Naming:** usar sufijos semánticos (${suffixes}). **PROHIBIDOS** nombres CRUD anémicos (\`*Updater\`, \`*Creator\`, \`*Manager\`, \`*Helper\`).

## Formato de salida (JSONL — 1 objeto JSON por línea)
\`\`\`json
{"messages":[{"role":"system","content":"..."},{"role":"user","content":"..."},{"role":"assistant","content":"\`\`\`${profile.fence}\\n// ${samplePath}\\n...\\n\`\`\`"}]${cfg.includeUnitTests ? `,"tests":"...${profile.unitTestRunner}..."` : ''}}
\`\`\``;
	}

	return `You are a senior DDD **${profile.label}** architect. Generate a synthetic JSONL dataset (${cfg.datasetSize} examples) to fine-tune a local model specialized in **Domain Services, Policies, and Specifications**.

## Mandatory Architectural Contract (verified with ${profile.archTestTool})
- **Language & location:** ${profile.label} in \`${cfg.folderGlob}\` (${cfg.folderLayout === 'services-and-policies' ? 'splitting `domain/services/` and `domain/policies/`' : 'grouped under `domain/services/`'}).
- **Repository access (DS-001):** ${cfg.repositoryAccess === 'pure-no-repos' ? '**Pure Functional Core (Khorikov):** ZERO repositories, ports, or I/O. The Use Case pre-loads all facts and passes pure values.' : '**Read-only domain ports (Evans/Vernon):** `domain/policies/` stays 100% pure; `domain/services/` may depend only on read-only interfaces (`*Finder`, `*Checker`, `*QueryPort`) defined in `domain/`.'}
- **Non-negotiable red line (DS-003):** NEVER \`save()\`/\`persist()\`, NEVER \`@Transactional\`, NEVER \`EventBus\`, NEVER concrete infrastructure (${profile.forbiddenOrms}).
- **Stateless (DS-002):** ${cfg.requireStateless ? 'All fields must be immutable (`readonly` / `val` / `final`); zero mutable state across calls.' : 'Keep stateless by default.'}
- **Naming:** use semantic suffixes (${suffixes}). **FORBID** anemic CRUD names (\`*Updater\`, \`*Creator\`, \`*Manager\`, \`*Helper\`).

## Output format (JSONL — 1 JSON object per line)
\`\`\`json
{"messages":[{"role":"system","content":"..."},{"role":"user","content":"..."},{"role":"assistant","content":"\`\`\`${profile.fence}\\n// ${samplePath}\\n...\\n\`\`\`"}]${cfg.includeUnitTests ? `,"tests":"...${profile.unitTestRunner}..."` : ''}}
\`\`\``;
}

export type DomainServicePromptMode = 'assistant' | 'dataset';

export function domainServicePromptFilename(promptMode: DomainServicePromptMode = 'dataset'): string {
	return promptMode === 'assistant' ? 'domain-service-assistant-prompt.txt' : 'domain-service-dataset-prompt.txt';
}

export function generateDomainServiceAssistantPrompt(
	cfg: DomainServiceSpecConfig,
	lang: string,
	codeLang: BlueprintLanguage = 'ts'
): string {
	const es = lang === 'es';
	const profile = getLanguageProfile(codeLang);
	const samplePath = sampleDomainServiceFilePath(cfg, codeLang);
	const suffixes = (cfg.namingSuffixes.length ? cfg.namingSuffixes : ['Service', 'Policy']).join(', ');

	if (es) {
		return `Actúa como un arquitecto DDD senior en **${profile.label}**. Cuando crees o refactorices cualquier **Domain Service**, **Policy** o **Specification** en este repositorio, cumple estrictamente este contrato (verificado automáticamente en CI con ${profile.archTestTool}):

## Ubicación y fronteras
- **Carpeta:** \`${cfg.folderGlob}\` (${cfg.folderLayout === 'services-and-policies' ? 'separando `domain/services/` y `domain/policies/`' : 'agrupado en `domain/services/`'}; ejemplo: \`${samplePath}\`).${codeLang === 'ts' ? `\n- **Naming de archivo:** \`${cfg.fileNaming}\`.` : ''}
- **Acceso a repositorios (DS-001):** ${cfg.repositoryAccess === 'pure-no-repos' ? '**Núcleo funcional puro (Khorikov):** CERO repositorios, puertos ni I/O. El Use Case carga los datos y pasa valores puros.' : '**Puertos de lectura únicamente (Evans/Vernon):** `domain/policies/` sigue 100 % puro; `domain/services/` solo puede inyectar puertos de lectura (`*Finder`, `*Checker`, `*QueryPort`) de `domain/`.'}
- **Línea roja innegociable (DS-003):** CERO dependencias de capas exteriores (\`application/\`, \`infrastructure/\`, \`ui/\`, \`interfaces/\`, \`primary-adapters/\`, \`secondary-adapters/\`, \`driving/\`, \`driven/\`, \`inbound/\`, \`outbound/\`), NUNCA \`save()\`/\`persist()\`/\`delete()\`, NUNCA \`@Transactional\`, NUNCA \`EventBus\` ni ORMs (${profile.forbiddenOrms}).

## Contrato interno obligatorio
- **Stateless (DS-002):** ${cfg.requireStateless ? 'Todas las propiedades deben ser inmutables (`readonly` / `val` / `final readonly`); cero estado mutable entre llamadas.' : 'Mantener sin estado mutable por defecto.'}
- **Naming semántico (DS-004):** terminar la clase con uno de los sufijos permitidos (${suffixes}). **PROHIBIDOS** nombres CRUD anémicos (\`*Manager\`, \`*Helper\`, \`*Updater\`, \`*Creator\`).${cfg.includeUnitTests ? `\n- **Tests unitarios (${profile.unitTestRunner}):** cubrir reglas de negocio, casos límite y pureza sin I/O.` : ''}

## Tarea
[Describe aquí el Domain Service, Policy o Specification que necesitas crear o refactorizar]`;
	}

	return `Act as a senior DDD architect in **${profile.label}**. Whenever you create or refactor a **Domain Service**, **Policy**, or **Specification** in this repository, strictly follow this contract (automatically enforced in CI by ${profile.archTestTool}):

## Placement & boundaries
- **Folder:** \`${cfg.folderGlob}\` (${cfg.folderLayout === 'services-and-policies' ? 'splitting `domain/services/` and `domain/policies/`' : 'grouped under `domain/services/`'}; example: \`${samplePath}\`).${codeLang === 'ts' ? `\n- **File naming:** \`${cfg.fileNaming}\`.` : ''}
- **Repository access (DS-001):** ${cfg.repositoryAccess === 'pure-no-repos' ? '**Pure Functional Core (Khorikov):** ZERO repositories, ports, or I/O. The Use Case pre-loads all facts and passes pure values.' : '**Read-only domain ports (Evans/Vernon):** `domain/policies/` stays 100% pure; `domain/services/` may inject only read-only ports (`*Finder`, `*Checker`, `*QueryPort`) from `domain/`.'}
- **Non-negotiable red line (DS-003):** ZERO outer-layer imports (\`application/\`, \`infrastructure/\`, \`ui/\`, \`interfaces/\`, \`primary-adapters/\`, \`secondary-adapters/\`, \`driving/\`, \`driven/\`, \`inbound/\`, \`outbound/\`), NEVER \`save()\`/\`persist()\`/\`delete()\`, NEVER \`@Transactional\`, NEVER \`EventBus\`, and NEVER ORMs (${profile.forbiddenOrms}).

## Mandatory internal contract
- **Stateless (DS-002):** ${cfg.requireStateless ? 'All properties must be immutable (`readonly` / `val` / `final readonly`); zero mutable state across calls.' : 'Keep stateless by default.'}
- **Semantic naming (DS-004):** class name must end with an allowed suffix (${suffixes}). **FORBID** anemic CRUD names (\`*Manager\`, \`*Helper\`, \`*Updater\`, \`*Creator\`).${cfg.includeUnitTests ? `\n- **Unit tests (${profile.unitTestRunner}):** cover business rules, edge cases, and I/O-free purity.` : ''}

## Task
[Describe here the Domain Service, Policy, or Specification to create or refactor]`;
}

export function generateDomainServiceArchTest(
	cfg: DomainServiceSpecConfig,
	lang: string,
	codeLang: BlueprintLanguage = 'ts'
): string {
	const es = lang === 'es';
	const pure = cfg.repositoryAccess === 'pure-no-repos';
	const suffixes = cfg.namingSuffixes.length ? cfg.namingSuffixes : ['Service', 'Policy', 'Specification'];
	const suffixPattern = suffixes.join('|');

	if (codeLang === 'php') {
		return `<?php
// tests/Architecture/DomainServicesArchTest.php
// ${es ? 'ADR ejecutable para Domain Services & Policies con PHPat (PHPStan)' : 'Executable ADR for Domain Services & Policies with PHPat (PHPStan)'}
declare(strict_types=1);

namespace Tests\\Architecture;

use PHPat\\Selector\\Selector;
use PHPat\\Test\\Builder\\Rule;
use PHPat\\Test\\PHPat;

final class DomainServicesArchTest
{
    public function testDomainServicesHaveZeroInfrastructureOrEventBus(): Rule
    {
        return PHPat::rule()
            ->classes(Selector::inNamespace('/\\\\Domain\\\\(Services|Policies)\\\\/'))
            ->shouldNotDependOn()
            ->classes(
                Selector::inNamespace('/\\\\(Infrastructure|Application|Ui|Interfaces|PrimaryAdapters|SecondaryAdapters|Driving|Driven|Inbound|Outbound)\\\\/'),
                Selector::classname('/EventBus$/'),
                Selector::inNamespace('Doctrine\\ORM'),
                ${pure ? `Selector::inNamespace('/\\\\Domain\\\\(Ports|Repositories)\\\\/'),` : ''}
            )
            ->because('DS-001/DS-003: Domain services and policies stay pure and never touch infra or EventBus.');
    }
${
	!pure && cfg.folderLayout === 'services-and-policies'
		? `
    public function testPoliciesStayStrictlyPure(): Rule
    {
        return PHPat::rule()
            ->classes(Selector::inNamespace('/\\\\Domain\\\\Policies\\\\/'))
            ->shouldNotDependOn()
            ->classes(Selector::inNamespace('/\\\\Domain\\\\(Ports|Repositories)\\\\/'))
            ->because('DS-001: Policies in domain/policies/ never inject ports or repositories.');
    }
`
		: ''
}${
	cfg.requireStateless
		? `
    public function testDomainServicesAreFinalAndReadonly(): Rule
    {
        return PHPat::rule()
            ->classes(Selector::inNamespace('/\\\\Domain\\\\(Services|Policies)\\\\/'))
            ->shouldBeFinal()
            ->andClasses(Selector::inNamespace('/\\\\Domain\\\\(Services|Policies)\\\\/'))
            ->shouldBeReadonly()
            ->because('DS-002: Domain services and policies must be stateless.');
    }
`
		: ''
}
    public function testDomainServicesUseSemanticNaming(): Rule
    {
        return PHPat::rule()
            ->classes(Selector::inNamespace('/\\\\Domain\\\\(Services|Policies)\\\\/'))
            ->shouldBeNamed('/(${suffixPattern})$/', true)
            ->because('DS-004: Domain services must use configured semantic suffixes (${suffixes.join(', ')}) and never Manager/Helper/Updater/Creator.');
    }
}
`;
	}

	if (codeLang === 'kotlin') {
		const ktSuffixes = suffixes.map((s) => `"${s}"`).join(', ');
		return `// src/test/kotlin/com/acme/architecture/DomainServicesArchTest.kt
// ${es ? 'ADR ejecutable para Domain Services & Policies con Konsist + JUnit 5' : 'Executable ADR for Domain Services & Policies with Konsist + JUnit 5'}
package com.acme.architecture

import com.lemonappdev.konsist.api.Konsist
import com.lemonappdev.konsist.api.ext.list.withPackage
import com.lemonappdev.konsist.api.verify.assertFalse
import com.lemonappdev.konsist.api.verify.assertTrue
import org.junit.jupiter.api.Test

class DomainServicesArchTest {
    private val services = Konsist.scopeFromProduction()
        .classes()
        .withPackage("..domain.services..", "..domain.policies..")

    @Test
    fun \`DS-001 & DS-003 no outer-layer, transaction, EventBus, save(), or forbidden repo imports\`() {
        val forbidden = listOf(
            ".infrastructure.", ".application.", ".ui.", ".interfaces.",
            ".primaryadapters.", ".secondaryadapters.", ".driving.", ".driven.",
            ".inbound.", ".outbound."
        )
        services.assertFalse { cls ->
            cls.containingFile.imports.any { imp ->
                forbidden.any { imp.name.contains(it) } ||
                    imp.name.contains("EventBus") ||
                    imp.name.contains("Transactional")${pure ? ` || imp.name.contains(".ports.") || imp.name.endsWith("Repository")` : ''}
            } || cls.text.contains(Regex("""\\.(save|persist|delete|publish)\\s*\\("""))
        }
    }
${
	!pure && cfg.folderLayout === 'services-and-policies'
		? `
    @Test
    fun \`DS-001 policies stay strictly pure (no ports or repositories)\`() {
        Konsist.scopeFromProduction().classes().withPackage("..domain.policies..").assertFalse { cls ->
            cls.containingFile.imports.any { it.name.contains(".ports.") || it.name.endsWith("Repository") }
        }
    }
`
		: ''
}${
	cfg.requireStateless
		? `
    @Test
    fun \`DS-002 domain services and policies are stateless (val only)\`() {
        services.assertTrue { cls ->
            cls.properties().none { it.hasVarModifier }
        }
    }
`
		: ''
}
    @Test
    fun \`DS-004 semantic naming (no anemic CRUD manager or helper names)\`() {
        val allowed = listOf(${ktSuffixes})
        val forbidden = listOf("Manager", "Helper", "Updater", "Creator")
        services.assertTrue { cls ->
            allowed.any { cls.name.endsWith(it) } && forbidden.none { cls.name.endsWith(it) }
        }
    }
}
`;
	}

	return `// tests/unit/architecture/domain-services.arch.test.ts
// ${es ? 'ADR ejecutable para Domain Services & Policies (@nielspeter/ts-archunit + Vitest)' : 'Executable ADR for Domain Services & Policies (@nielspeter/ts-archunit + Vitest)'}
import { describe, it, expect } from 'vitest';
import { filesOfProject } from '@nielspeter/ts-archunit';
import ts from 'typescript';
import fs from 'node:fs';
import { globSync } from 'glob';

const SERVICE_GLOB = '${cfg.folderGlob}';
const ALLOWED_SUFFIXES = /(${suffixPattern})$/;
const FORBIDDEN_NAMES = /(Manager|Helper|Updater|Creator)$/;
const FORBIDDEN_CALLS = /\\.(save|persist|delete|publish)\\s*\\(|@Transactional/;

describe('Architecture ADR — Domain Services & Policies', () => {
  it('DS-001 & DS-003: Zero outer-layer, EventBus, transaction, or forbidden port imports', async () => {
    const rule = filesOfProject()
      .matchingPattern(SERVICE_GLOB)
      .shouldNot()
      .dependOnFiles()
      .matchingPattern('**/(infrastructure|application|interfaces|ui|primary-adapters|secondary-adapters|driving|driven|inbound|outbound|event-bus${pure ? '|repositories|ports' : ''})/**');

    await expect(rule).toPassAsync();
  });
${
	!pure && cfg.folderLayout === 'services-and-policies'
		? `
  it('DS-001 (policies): domain/policies/ stays 100% pure (zero ports or repositories)', async () => {
    const rule = filesOfProject()
      .matchingPattern('**/domain/policies/**')
      .shouldNot()
      .dependOnFiles()
      .matchingPattern('**/(repositories|ports)/**');

    await expect(rule).toPassAsync();
  });
`
		: ''
}
  it('DS-002..DS-004: Stateless classes, no write/tx calls, and semantic naming', () => {
    const files = globSync(SERVICE_GLOB, { nodir: true }).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
    for (const file of files) {
      const code = fs.readFileSync(file, 'utf8');
      expect(FORBIDDEN_CALLS.test(code), \`DS-003: Persistence write, publish(), or @Transactional in \${file}\`).toBe(false);

      const sf = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);
      for (const stmt of sf.statements.filter(ts.isClassDeclaration)) {
        const name = stmt.name?.text ?? file;
        expect(FORBIDDEN_NAMES.test(name), \`DS-004: Anemic name "\${name}"\`).toBe(false);
        expect(ALLOWED_SUFFIXES.test(name), \`DS-004: "\${name}" must end with (${suffixes.join(', ')})\`).toBe(true);
${
	cfg.requireStateless
		? `
        for (const member of stmt.members) {
          if (ts.isPropertyDeclaration(member)) {
            const isReadonly = member.modifiers?.some((m) => m.kind === ts.SyntaxKind.ReadonlyKeyword);
            expect(isReadonly, \`DS-002: Mutable field in \${name}\`).toBe(true);
          }
          if (ts.isConstructorDeclaration(member)) {
            for (const p of member.parameters) {
              const isParamProp = p.modifiers?.some((m) => m.kind === ts.SyntaxKind.PrivateKeyword || m.kind === ts.SyntaxKind.PublicKeyword || m.kind === ts.SyntaxKind.ProtectedKeyword);
              if (isParamProp) {
                const isReadonly = p.modifiers?.some((m) => m.kind === ts.SyntaxKind.ReadonlyKeyword);
                expect(isReadonly, \`DS-002: Mutable constructor parameter property in \${name}\`).toBe(true);
              }
            }
          }
        }`
		: ''
}
      }
    }
  });
});
`;
}

export function generateDomainServiceDatasetFilter(
	cfg: DomainServiceSpecConfig,
	lang: string,
	codeLang: BlueprintLanguage = 'ts'
): string {
	const es = lang === 'es';
	const pure = cfg.repositoryAccess === 'pure-no-repos';
	const suffixes = cfg.namingSuffixes.length ? cfg.namingSuffixes : ['Service', 'Policy', 'Specification'];
	const suffixPattern = suffixes.join('|');

	if (codeLang === 'php') {
		return `<?php
// scripts/filter-domain-service-dataset.php
// ${es ? 'Filtro AST standalone (nikic/php-parser) para Domain Services & Policies' : 'Standalone AST filter (nikic/php-parser) for Domain Services & Policies'}
// Usage: php scripts/filter-domain-service-dataset.php raw.jsonl verified.jsonl rejected.jsonl
declare(strict_types=1);
require __DIR__ . '/../vendor/autoload.php';

use PhpParser\\Node\\Stmt\\Class_;
use PhpParser\\NodeFinder;
use PhpParser\\ParserFactory;

$parser = (new ParserFactory())->createForNewestSupportedVersion();
$finder = new NodeFinder();
$verified = [];
$rejected = [];

foreach (file($argv[1] ?? 'php://stdin', FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) as $line) {
    $row = json_decode($line, true);
    $code = $row['messages'][2]['content'] ?? ($row['code'] ?? '');
    if (!preg_match('/\`\`\`php\\n([\\s\\S]*?)\`\`\`/', $code, $m)) {
        $rejected[] = json_encode([...($row ?? []), 'violations' => ['DS-000: Missing PHP code block']]);
        continue;
    }
    $violations = [];
    if (preg_match('/(EventBus|Transactional|->save\\(|->persist\\(|->delete\\(|->publish\\(|Doctrine\\\\ORM|\\\\(Infrastructure|Application|Ui|Interfaces|PrimaryAdapters|SecondaryAdapters|Driving|Driven|Inbound|Outbound)\\\\${pure ? '|Repository|\\\\Ports\\\\' : ''})/', $m[1])) {
        $violations[] = 'DS-001/DS-003: Forbidden dependency or persistence/EventBus call';
    }
    try {
        $ast = $parser->parse($m[1]) ?? [];
        /** @var Class_|null $cls */
        $cls = $finder->findFirstInstanceOf($ast, Class_::class);
        if (!$cls) {
            $violations[] = 'DS-000: Missing class declaration';
        } else {
            $name = $cls->name?->toString() ?? '';
            ${cfg.requireStateless ? `if (!$cls->isReadonly()) $violations[] = 'DS-002: Must be readonly (stateless)';` : ''}
            if (preg_match('/(Manager|Helper|Updater|Creator)$/', $name)) {
                $violations[] = "DS-004: Anemic class name {$name}";
            } elseif (!preg_match('/(${suffixPattern})$/', $name)) {
                $violations[] = "DS-004: Class {$name} must end with (${suffixes.join(', ')})";
            }
        }
    } catch (\\Throwable $e) {
        $violations[] = 'DS-000: Parse error — ' . $e->getMessage();
    }
    if ($violations === []) $verified[] = $line;
    else $rejected[] = json_encode([...$row, 'violations' => $violations]);
}

file_put_contents($argv[2] ?? 'verified.jsonl', implode("\\n", $verified) . ($verified ? "\\n" : ''));
file_put_contents($argv[3] ?? 'rejected.jsonl', implode("\\n", $rejected) . ($rejected ? "\\n" : ''));
echo 'Verified: ' . count($verified) . ' | Rejected: ' . count($rejected) . "\\n";
`;
	}

	if (codeLang === 'kotlin') {
		const ktSuffixes = suffixes.map((s) => `"${s}"`).join(', ');
		return `// scripts/FilterDomainServiceDataset.kt
// ${es ? 'Filtro AST standalone con Konsist para Domain Services & Policies' : 'Standalone AST filter with Konsist for Domain Services & Policies'}
import com.lemonappdev.konsist.api.Konsist
import java.io.File

fun verifyKotlinDomainService(code: String): List<String> {
    val tmp = File.createTempFile("ds-sample-", ".kt")
    tmp.writeText(code)
    val violations = mutableListOf<String>()
    val forbiddenImports = listOf(".infrastructure.", ".application.", ".ui.", ".interfaces.", ".primaryadapters.", ".secondaryadapters.", ".driving.", ".driven.", ".inbound.", ".outbound.")
    val allowedSuffixes = listOf(${ktSuffixes})
    val forbiddenSuffixes = listOf("Manager", "Helper", "Updater", "Creator")
    try {
        val file = Konsist.scopeFromFile(tmp.absolutePath).files.firstOrNull()
        val cls = file?.classes()?.firstOrNull() ?: return listOf("DS-000: Missing class")
        if (file.imports.any { imp -> forbiddenImports.any { imp.name.contains(it) } }) {
            violations += "DS-001: Forbidden outer-layer import"
        }
        ${cfg.requireStateless ? `if (cls.properties().any { it.hasVarModifier }) violations += "DS-002: Mutable var detected"` : ''}
        if (code.contains("@Transactional") || code.contains("EventBus") || code.contains(Regex("""\\.(save|persist|delete|publish)\\s*\\("""))) {
            violations += "DS-003: Transaction, EventBus, or persistence write detected"
        }
        ${pure ? `if (file.imports.any { it.name.endsWith("Repository") || it.name.contains(".ports.") }) violations += "DS-001: Repository/port import forbidden in pure mode"` : ''}
        if (forbiddenSuffixes.any { cls.name.endsWith(it) } || allowedSuffixes.none { cls.name.endsWith(it) }) {
            violations += "DS-004: Class \${cls.name} violates semantic naming (${suffixes.joinToString(", ")})"
        }
    } finally {
        tmp.delete()
    }
    return violations
}
`;
	}

	return `// scripts/filter-domain-service-dataset.ts
// ${es ? 'Filtro AST standalone (TypeScript Compiler API) para validar Domain Services & Policies' : 'Standalone AST filter (TypeScript Compiler API) to validate Domain Services & Policies'}
// Usage: npx tsx scripts/filter-domain-service-dataset.ts raw.jsonl verified.jsonl rejected.jsonl
import ts from 'typescript';
import fs from 'node:fs';

const FORBIDDEN_IMPORTS = /(infrastructure|application|interfaces|ui|primary-adapters|secondary-adapters|driving|driven|inbound|outbound|event-bus${pure ? '|repositories|ports' : ''})/i;
const FORBIDDEN_CALLS = /\\.(save|persist|delete|publish)\\s*\\(/;
const ALLOWED_SUFFIXES = /(${suffixPattern})$/;
const FORBIDDEN_NAMES = /(Manager|Helper|Updater|Creator)$/;

export function verifyDomainServiceCode(code: string): string[] {
  const violations: string[] = [];
  const sf = ts.createSourceFile('service.ts', code, ts.ScriptTarget.Latest, true);

  sf.forEachChild((node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      if (FORBIDDEN_IMPORTS.test(node.moduleSpecifier.text)) {
        violations.push(\`DS-001/DS-003: Forbidden import "\${node.moduleSpecifier.text}"\`);
      }
    }
  });

  if (FORBIDDEN_CALLS.test(code) || /@Transactional/.test(code)) {
    violations.push('DS-003: Persistence write, EventBus publish, or @Transactional detected');
  }

  const cls = sf.statements.find(ts.isClassDeclaration);
  if (!cls) return [...violations, 'DS-000: Missing class declaration'];
  const name = cls.name?.text ?? '';
  if (FORBIDDEN_NAMES.test(name)) violations.push(\`DS-004: Anemic class name "\${name}"\`);
  else if (!ALLOWED_SUFFIXES.test(name)) violations.push(\`DS-004: Class "\${name}" must end with (${suffixes.join(', ')})\`);
${
	cfg.requireStateless
		? `
  for (const m of cls.members) {
    if (ts.isPropertyDeclaration(m) && !m.modifiers?.some((mod) => mod.kind === ts.SyntaxKind.ReadonlyKeyword)) {
      violations.push('DS-002: Mutable property detected (must be stateless)');
    }
    if (ts.isConstructorDeclaration(m)) {
      for (const p of m.parameters) {
        const isParamProp = p.modifiers?.some((mod) => mod.kind === ts.SyntaxKind.PrivateKeyword || mod.kind === ts.SyntaxKind.PublicKeyword || mod.kind === ts.SyntaxKind.ProtectedKeyword);
        if (isParamProp && !p.modifiers?.some((mod) => mod.kind === ts.SyntaxKind.ReadonlyKeyword)) {
          violations.push('DS-002: Mutable constructor parameter property detected');
        }
      }
    }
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
      const assistant = row.messages?.find((m: { role: string }) => m.role === 'assistant')?.content ?? row.code ?? '';
      const match = assistant.match(/\`\`\`(?:ts|typescript)\\n([\\s\\S]*?)\`\`\`/);
      const code = match ? match[1] : assistant;
      const violations = verifyDomainServiceCode(code);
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
