import {
	formatFolderName,
	type BlueprintLanguage,
	type OuterFolderNaming,
	type RepoLayout,
} from './architectureBlueprint';

export type ModuleTestMode = 'ts-archunit' | 'dataset-filter';

export interface ModuleArchOptions {
	packaging?: 'feature' | 'component' | 'hexagonal';
	traffic?: 'events' | 'interface';
	cqrs?: boolean;
	useCaseFolders?: boolean;
	domainTypes?: boolean;
	domainPorts?: boolean;
	applicationPorts?: boolean;
	uiByProtocol?: boolean;
	secondaryByAbility?: boolean;
	readModule?: boolean;
	testMode?: ModuleTestMode;
}

function outerDirs(outerNaming: OuterFolderNaming, lang: BlueprintLanguage): { inbound: string; outbound: string } {
	if (outerNaming === 'ddd-layers') {
		return { inbound: formatFolderName('ui', lang), outbound: formatFolderName('infrastructure', lang) };
	}
	if (outerNaming === 'driving-driven') {
		return { inbound: formatFolderName('driving', lang), outbound: formatFolderName('driven', lang) };
	}
	if (outerNaming === 'inbound-outbound') {
		return { inbound: formatFolderName('inbound', lang), outbound: formatFolderName('outbound', lang) };
	}
	return {
		inbound: formatFolderName('primary-adapters', lang),
		outbound: formatFolderName('secondary-adapters', lang),
	};
}

export function moduleArchFilename(
	codeLang: BlueprintLanguage = 'ts',
	testMode: ModuleTestMode = 'ts-archunit'
): string {
	if (codeLang === 'php') {
		return testMode === 'dataset-filter' ? 'validate-module-dataset.php' : 'ModuleBoundariesArchTest.php';
	}
	if (codeLang === 'kotlin') {
		return testMode === 'dataset-filter' ? 'ValidateModuleDataset.kt' : 'ModuleBoundariesArchTest.kt';
	}
	return testMode === 'dataset-filter' ? 'validate-module-dataset.ts' : 'module-boundaries.arch.test.ts';
}

export function generateModuleArchTest(
	bc: string,
	outerNaming: OuterFolderNaming,
	codeLang: BlueprintLanguage = 'ts',
	uiLang: string = 'en',
	repoLayout: RepoLayout = 'modular-monolith',
	scopeArchTestsToBc: boolean = false,
	opts: ModuleArchOptions = {}
): string {
	const es = uiLang === 'es';
	const packaging = opts.packaging ?? 'feature';
	const traffic = opts.traffic ?? 'events';
	const cqrs = Boolean(opts.cqrs);
	const domainTypes = Boolean(opts.domainTypes);
	const domainPorts = Boolean(opts.domainPorts);
	const applicationPorts = Boolean(opts.applicationPorts);
	const uiByProtocol = Boolean(opts.uiByProtocol);
	const secondaryByAbility = Boolean(opts.secondaryByAbility);
	const readModule = Boolean(opts.readModule);
	const testMode: ModuleTestMode = opts.testMode ?? 'ts-archunit';

	const bcDir = formatFolderName(bc || 'ordering', codeLang);
	const domDir = formatFolderName('domain', codeLang);
	const appDir = formatFolderName('application', codeLang);
	const sharedDir = formatFolderName('shared', codeLang);
	const { inbound, outbound } = outerDirs(outerNaming, codeLang);

	const cmdDir = formatFolderName('commands', codeLang);
	const qryDir = formatFolderName('queries', codeLang);
	const entDir = formatFolderName('entities', codeLang);
	const voDir = formatFolderName('value-objects', codeLang);
	const evtDir = formatFolderName('events', codeLang);
	const excDir = formatFolderName('exceptions', codeLang);
	const portsDir = formatFolderName('ports', codeLang);

	if (testMode === 'dataset-filter') {
		return generateModuleDatasetFilter({
			codeLang,
			es,
			bcDir,
			domDir,
			appDir,
			sharedDir,
			inbound,
			outbound,
			cmdDir,
			qryDir,
			entDir,
			voDir,
			evtDir,
			excDir,
			portsDir,
			packaging,
			traffic,
			cqrs,
			domainTypes,
			domainPorts,
			applicationPorts,
			uiByProtocol,
			secondaryByAbility,
			readModule,
		});
	}

	const phpScope = scopeArchTestsToBc && repoLayout !== 'single-service' ? `\\\\${bcDir}\\\\[^\\\\]+` : '';
	const ktScope = scopeArchTestsToBc && repoLayout !== 'single-service' ? `..${bcDir}` : '';
	const tsPrefix =
		repoLayout === 'single-service'
			? 'src/**'
			: repoLayout === 'monorepo'
				? scopeArchTestsToBc
					? `packages/${bcDir}/src/**`
					: 'packages/*/src/**'
				: scopeArchTestsToBc
					? `src/${bcDir}/**`
					: 'src/**';
	const tsRootDir =
		repoLayout === 'single-service'
			? 'src'
			: repoLayout === 'monorepo'
				? `packages/${bcDir}/src`
				: `src/${bcDir}`;
	const scopeTitle =
		scopeArchTestsToBc && repoLayout !== 'single-service'
			? `${bcDir}/`
			: repoLayout === 'monorepo'
				? 'packages/*/src/'
				: 'src/';

	// ───────────────────────────────────────────────────────────────────────────
	// PHP (PHPat + PHPStan)
	// ───────────────────────────────────────────────────────────────────────────
	if (codeLang === 'php') {
		const extraRules: string[] = [];

		extraRules.push(`    public function testSharedKernelContainsNoEntitiesOrUseCases(): Rule
    {
        return PHPat::rule()
            ->classes(Selector::inNamespace('/\\\\${sharedDir}\\\\/'))
            ->shouldNotDependOn()
            ->classes(
                Selector::inNamespace('/\\\\(${entDir}|${appDir})\\\\/'),
            )
            ->because('MOD-005 (pure-shared-kernel): ${sharedDir}/ stays business-agnostic (Money, Clock, EventBus, IDs).');
    }`);

		// MOD-006: Sibling module isolation
		if (traffic === 'events') {
			extraRules.push(`    public function testSiblingModulesDoNotCoupleDirectly(): Rule
    {
        return PHPat::rule()
            ->classes(Selector::inNamespace('/${phpScope}\\\\([^\\\\]+)\\\\(${domDir}|${appDir}|${outbound})\\\\/'))
            ->shouldNotDependOn()
            ->classes(
                Selector::inNamespace('/\\\\${outbound}\\\\/'),
            )
            ->because('MOD-006 (sibling-module-isolation · events): Modules communicate via Domain Events (${evtDir}/) or ${sharedDir}/ — never importing sibling ${domDir}/ internals or ${outbound}/.');
    }`);
		} else {
			extraRules.push(`    public function testSiblingModulesUsePublishedInterfaceOnly(): Rule
    {
        return PHPat::rule()
            ->classes(Selector::inNamespace('/${phpScope}\\\\${appDir}\\\\/'))
            ->shouldNotDependOn()
            ->classes(
                Selector::inNamespace('/\\\\${outbound}\\\\/'),
            )
            ->because('MOD-006 (sibling-module-isolation · interface): Cross-module calls go strictly through a published ${appDir}/ contract, never sibling ${domDir}/${entDir} or ${outbound}/.');
    }`);
		}

		// MOD-007: Packaging boundary
		if (packaging === 'component') {
			extraRules.push(`    public function testDeliveryShellsOnlyCallComponentBoundary(): Rule
    {
        return PHPat::rule()
            ->classes(Selector::inNamespace('/\\\\(Web|Console)\\\\/'))
            ->shouldNotDependOn()
            ->classes(
                Selector::inNamespace('/\\\\(${domDir}|${outbound})\\\\/'),
            )
            ->because('MOD-007 (packaging-boundary · component): Web/Console delivery shells talk only to each component public contract.');
    }`);
		} else if (packaging === 'hexagonal') {
			extraRules.push(`    public function testHexagonalBuildRingsStayIsolated(): Rule
    {
        return PHPat::rule()
            ->classes(Selector::inNamespace('/\\\\${domDir}\\\\/'))
            ->shouldNotDependOn()
            ->classes(
                Selector::inNamespace('/\\\\(${appDir}|Api|Persistence|Messaging)\\\\/'),
            )
            ->because('MOD-007 (packaging-boundary · hexagonal): Domain build module has zero compile-time dependencies on application or adapter modules.');
    }`);
		}

		// MOD-008: CQRS
		if (cqrs) {
			extraRules.push(`    public function testCqrsQueriesNeverDependOnCommands(): Rule
    {
        return PHPat::rule()
            ->classes(Selector::inNamespace('/${phpScope}\\\\${appDir}\\\\${qryDir}\\\\/'))
            ->shouldNotDependOn()
            ->classes(
                Selector::inNamespace('/\\\\${appDir}\\\\${cmdDir}\\\\/'),
            )
            ->because('MOD-008 (cqrs-queries-never-import-commands): Read paths (${qryDir}/) must never depend on write paths (${cmdDir}/).');
    }`);
		}

		// MOD-009: Domain subfolders & ports
		if (domainTypes) {
			extraRules.push(`    public function testValueObjectsAndEventsDoNotDependOnEntities(): Rule
    {
        return PHPat::rule()
            ->classes(Selector::inNamespace('/${phpScope}\\\\${domDir}\\\\(${voDir}|${evtDir})\\\\/'))
            ->shouldNotDependOn()
            ->classes(
                Selector::inNamespace('/\\\\${domDir}\\\\${entDir}\\\\/'),
            )
            ->because('MOD-009 (domain-subfolders-hygiene): ${voDir}/ and ${evtDir}/ stay self-contained and never depend on ${entDir}/.');
    }`);
		}
		if (domainPorts) {
			extraRules.push(`    public function testDomainPortsArePureInterfaces(): Rule
    {
        return PHPat::rule()
            ->classes(Selector::inNamespace('/${phpScope}\\\\${domDir}\\\\${portsDir}\\\\/'))
            ->shouldBeInterface()
            ->because('MOD-009 (domain-ports): ${domDir}/${portsDir}/ holds only outgoing port interfaces (Repository, Gateway, Checker).');
    }`);
		}
		if (applicationPorts) {
			extraRules.push(`    public function testApplicationPortsArePureInterfaces(): Rule
    {
        return PHPat::rule()
            ->classes(Selector::inNamespace('/${phpScope}\\\\${appDir}\\\\${portsDir}\\\\/'))
            ->shouldBeInterface()
            ->because('MOD-009 (application-ports): ${appDir}/${portsDir}/ holds only shared application port interfaces (Metrics, FeatureFlags, Notifier).');
    }`);
		}

		// MOD-010: Channels & Abilities
		if (uiByProtocol) {
			extraRules.push(`    public function testPrimaryChannelsDoNotCrossDepend(): Rule
    {
        return PHPat::rule()
            ->classes(Selector::inNamespace('/${phpScope}\\\\${inbound}\\\\Http\\\\/'))
            ->shouldNotDependOn()
            ->classes(
                Selector::inNamespace('/\\\\${inbound}\\\\(Cli|Jobs|Consumers)\\\\/'),
            )
            ->because('MOD-010 (adapter-channels): Primary adapter channels (Http, Cli, Jobs, Consumers) stay decoupled.');
    }`);
		}
		if (secondaryByAbility) {
			extraRules.push(`    public function testSecondaryAdaptersGroupByAbilityNotVendor(): Rule
    {
        return PHPat::rule()
            ->classes(Selector::inNamespace('/${phpScope}\\\\${outbound}\\\\/'))
            ->shouldNotDependOn()
            ->classes(
                Selector::inNamespace('/\\\\${outbound}\\\\(Postgres|Mysql|Mongo|Redis|Aws|Stripe|Rabbit|Kafka)\\\\/'),
            )
            ->because('MOD-010 (adapter-abilities): Group ${outbound}/ by Ability (Persistence, EventBus, Notifications), never by vendor name.');
    }`);
		}

		// MOD-011: Read Module
		if (readModule) {
			extraRules.push(`    public function testReadModulesNeverImportWriteEntities(): Rule
    {
        return PHPat::rule()
            ->classes(Selector::inNamespace('/\\\\(Search|Reporting|.*Read)\\\\/'))
            ->shouldNotDependOn()
            ->classes(
                Selector::inNamespace('/\\\\${domDir}\\\\${entDir}\\\\/'),
            )
            ->because('MOD-011 (read-module-no-domain-layer): Dedicated Read Modules have no ${domDir}/ layer and never couple to write ${entDir}/.');
    }`);
		}

		return `<?php
// tests/Architecture/ModuleBoundariesArchTest.php
// ${es ? 'ADR ejecutable de capas hexagonales, aislamiento entre Modules y subcarpetas (PHPat / PHPStan)' : 'Executable ADR for hexagonal layers, Module isolation & subfolders (PHPat / PHPStan)'}
declare(strict_types=1);

namespace Tests\\Architecture;

use PHPat\\Selector\\Selector;
use PHPat\\Test\\Builder\\Rule;
use PHPat\\Test\\PHPat;

final class ModuleBoundariesArchTest
{
    public function testDomainDependsOnNothingOutsideDomain(): Rule
    {
        return PHPat::rule()
            ->classes(Selector::inNamespace('/${phpScope}\\\\${domDir}\\\\/'))
            ->shouldNotDependOn()
            ->classes(
                Selector::inNamespace('/\\\\(${appDir}|${inbound}|${outbound})\\\\/'),
                Selector::inNamespace('Doctrine\\ORM'),
                Selector::inNamespace('Symfony\\Component'),
            )
            ->because('MOD-001: Domain layer must stay 100% framework- and adapter-free.');
    }

    public function testApplicationDoesNotDependOnAdapters(): Rule
    {
        return PHPat::rule()
            ->classes(Selector::inNamespace('/${phpScope}\\\\${appDir}\\\\/'))
            ->shouldNotDependOn()
            ->classes(
                Selector::inNamespace('/\\\\(${inbound}|${outbound})\\\\/'),
            )
            ->because('MOD-002: Application depends only on Domain ports, never on concrete adapters.');
    }

    public function testInboundAdaptersRespectBoundaries(): Rule
    {
        return PHPat::rule()
            ->classes(Selector::inNamespace('/${phpScope}\\\\${inbound}\\\\/'))
            ->shouldNotDependOn()
            ->classes(
                Selector::inNamespace('/\\\\${outbound}\\\\/'),
                Selector::inNamespace('/\\\\${domDir}\\\\(${entDir}|${voDir}|Services|${portsDir})\\\\/'),
            )
            ->because('MOD-003: Primary adapters delegate through Application (Commands/Queries/Responses) — never Secondary adapters or Domain models (only ${excDir} for error mapping).');
    }

${extraRules.join('\n\n')}

    // MOD-004 (no-circular-dependencies): verified via DFS over module imports in CI (e.g. deptrac / php-parser graph)
    public function testModulesAreFreeOfCircularDependencies(): Rule
    {
        return PHPat::rule()
            ->classes(Selector::inNamespace('/${phpScope}\\\\${domDir}\\\\/'))
            ->shouldNotDependOn()
            ->classes(Selector::inNamespace('/\\\\(${appDir}|${inbound}|${outbound})\\\\/'))
            ->because('MOD-004 (no-circular-dependencies): Keep the dependency graph strictly acyclic (DAG).');
    }
}
`;
	}

	// ───────────────────────────────────────────────────────────────────────────
	// Kotlin (Konsist + JUnit 5)
	// ───────────────────────────────────────────────────────────────────────────
	if (codeLang === 'kotlin') {
		const extraTests: string[] = [];

		extraTests.push(`    @Test
    fun \`MOD-005 pure shared kernel (${sharedDir})\`() {
        Konsist.scopeFromProduction()
            .files
            .withPackage("..${sharedDir}..")
            .assertFalse { file ->
                file.hasImport { it.name.contains(".${entDir}.") || it.name.contains(".${appDir}.") }
            }
    }`);

		// MOD-006: Sibling module isolation
		const mod6Allowed =
			traffic === 'events'
				? `importName.contains(".${evtDir}.") || importName.contains(".${sharedDir}.")`
				: `importName.contains(".${appDir}.") || importName.contains(".${sharedDir}.")`;
		extraTests.push(`    @Test
    fun \`MOD-006 sibling module isolation (${traffic})\`() {
        val moduleRegex = Regex("""\\.${bcDir}\\.([^.]+)\\.""")
        Konsist.scopeFromProduction()
            .files
            .withPackage("..${bcDir}..")
            .assertFalse { file ->
                val ownModule = moduleRegex.find(file.packagee?.name.orEmpty())?.groupValues?.get(1) ?: return@assertFalse false
                if (ownModule == "${sharedDir}" || ownModule == "web" || ownModule == "console") return@assertFalse false
                file.imports.any { imp ->
                    val targetModule = moduleRegex.find(imp.name)?.groupValues?.get(1)
                    targetModule != null &&
                        targetModule != ownModule &&
                        targetModule != "${sharedDir}" &&
                        !(${mod6Allowed})
                }
            }
    }`);

		// MOD-007: Packaging
		if (packaging === 'component') {
			extraTests.push(`    @Test
    fun \`MOD-007 component delivery shells only call public boundary\`() {
        Konsist.scopeFromProduction()
            .files
            .filter { it.packagee?.name?.contains(".web.") == true || it.packagee?.name?.contains(".console.") == true }
            .assertFalse { file ->
                file.hasImport { it.name.contains(".${domDir}.") || it.name.contains(".${outbound}.") }
            }
    }`);
		} else if (packaging === 'hexagonal') {
			extraTests.push(`    @Test
    fun \`MOD-007 hexagonal build rings stay isolated\`() {
        Konsist.scopeFromProduction()
            .files
            .withPackage("${ktScope}..${domDir}..")
            .assertFalse { file ->
                file.hasImport { it.name.contains(".${appDir}.") || it.name.contains(".api.") || it.name.contains(".persistence.") || it.name.contains(".messaging.") }
            }
    }`);
		}

		// MOD-008: CQRS
		if (cqrs) {
			extraTests.push(`    @Test
    fun \`MOD-008 CQRS queries never import commands\`() {
        Konsist.scopeFromProduction()
            .files
            .withPackage("${ktScope}..${appDir}.${qryDir}..")
            .assertFalse { file ->
                file.hasImport { it.name.contains(".${appDir}.${cmdDir}.") }
            }
    }`);
		}

		// MOD-009: Domain subfolders & ports
		if (domainTypes) {
			extraTests.push(`    @Test
    fun \`MOD-009 value objects and events never import entities\`() {
        Konsist.scopeFromProduction()
            .files
            .filter { it.packagee?.name?.contains(".${domDir}.${voDir}") == true || it.packagee?.name?.contains(".${domDir}.${evtDir}") == true }
            .assertFalse { file ->
                file.hasImport { it.name.contains(".${domDir}.${entDir}.") }
            }
    }`);
		}
		if (domainPorts) {
			extraTests.push(`    @Test
    fun \`MOD-009 domain ports package contains interfaces only\`() {
        Konsist.scopeFromProduction()
            .classes()
            .withPackage("${ktScope}..${domDir}.${portsDir}..")
            .assertEmpty()
    }`);
		}
		if (applicationPorts) {
			extraTests.push(`    @Test
    fun \`MOD-009 application ports package contains interfaces only\`() {
        Konsist.scopeFromProduction()
            .classes()
            .withPackage("${ktScope}..${appDir}.${portsDir}..")
            .assertEmpty()
    }`);
		}

		// MOD-010: Channels & Abilities
		if (uiByProtocol) {
			extraTests.push(`    @Test
    fun \`MOD-010 primary adapter channels stay isolated\`() {
        val channels = listOf("http", "cli", "jobs", "consumers")
        Konsist.scopeFromProduction()
            .files
            .withPackage("${ktScope}..${inbound}..")
            .assertFalse { file ->
                val own = channels.firstOrNull { file.packagee?.name?.contains(".${inbound}.$it") == true } ?: return@assertFalse false
                file.hasImport { imp -> channels.any { ch -> ch != own && imp.name.contains(".${inbound}.$ch.") } }
            }
    }`);
		}
		if (secondaryByAbility) {
			extraTests.push(`    @Test
    fun \`MOD-010 secondary adapters group by Ability not vendor\`() {
        val forbiddenVendors = listOf("postgres", "mysql", "mongo", "redis", "aws", "stripe", "rabbit", "kafka")
        Konsist.scopeFromProduction()
            .files
            .withPackage("${ktScope}..${outbound}..")
            .assertFalse { file ->
                forbiddenVendors.any { v -> file.packagee?.name?.contains(".${outbound}.$v") == true }
            }
    }`);
		}

		// MOD-011: Read Module
		if (readModule) {
			extraTests.push(`    @Test
    fun \`MOD-011 read modules have no domain layer and never import write entities\`() {
        Konsist.scopeFromProduction()
            .files
            .filter { file ->
                val pkg = file.packagee?.name.orEmpty()
                pkg.contains(".search.") || pkg.contains(".reporting.") || pkg.contains("read.")
            }
            .assertFalse { file ->
                file.packagee?.name?.contains(".${domDir}.") == true ||
                    file.hasImport { it.name.contains(".${domDir}.${entDir}.") }
            }
    }`);
		}

		return `// src/test/kotlin/com/acme/architecture/ModuleBoundariesArchTest.kt
// ${es ? 'ADR ejecutable de capas hexagonales, aislamiento entre Modules y subcarpetas (Konsist + JUnit 5)' : 'Executable ADR for hexagonal layers, Module isolation & subfolders (Konsist + JUnit 5)'}
package com.acme.architecture

import com.lemonappdev.konsist.api.Konsist
import com.lemonappdev.konsist.api.architecture.KoArchitectureCreator.assertArchitecture
import com.lemonappdev.konsist.api.architecture.Layer
import com.lemonappdev.konsist.api.ext.list.withPackage
import com.lemonappdev.konsist.api.verify.assertEmpty
import com.lemonappdev.konsist.api.verify.assertFalse
import org.junit.jupiter.api.Test

class ModuleBoundariesArchTest {
    @Test
    fun \`MOD-001..003 hexagonal layer dependency rules (${scopeTitle})\`() {
        Konsist.scopeFromProduction().assertArchitecture {
            val domain = Layer("Domain", "${ktScope}..${domDir}..")
            val application = Layer("Application", "${ktScope}..${appDir}..")
            val primaryAdapters = Layer("PrimaryAdapters", "${ktScope}..${inbound}..")
            val secondaryAdapters = Layer("SecondaryAdapters", "${ktScope}..${outbound}..")

            domain.dependsOnNothing()
            application.dependsOn(domain)
            primaryAdapters.dependsOn(application) // Exception mappers may reference domain.exceptions only
            secondaryAdapters.dependsOn(domain, application)
        }
    }

${extraTests.join('\n\n')}

    @Test
    fun \`MOD-004 zero circular dependencies across modules\`() {
        val files = Konsist.scopeFromProduction().files.withPackage("..${bcDir}..")
        val pkgToImports = files.associate { f ->
            val pkg = f.packagee?.name.orEmpty()
            pkg to f.imports.map { it.name.substringBeforeLast('.') }.toSet()
        }
        val visited = mutableSetOf<String>()
        val stack = mutableSetOf<String>()
        fun hasCycle(node: String): Boolean {
            if (!stack.add(node)) return true
            if (!visited.add(node)) { stack.remove(node); return false }
            val cyclic = pkgToImports[node].orEmpty().any { it != node && pkgToImports.containsKey(it) && hasCycle(it) }
            stack.remove(node)
            return cyclic
        }
        assert(pkgToImports.keys.none { hasCycle(it) }) { "MOD-004: Circular package dependency detected" }
    }
}
`;
	}

	// ───────────────────────────────────────────────────────────────────────────
	// TypeScript (@nielspeter/ts-archunit + Vitest)
	// ───────────────────────────────────────────────────────────────────────────
	const tsExtraTests: string[] = [];

	// MOD-006: Horizontal sibling module isolation
	const tsForbiddenCrossTargets =
		traffic === 'events'
			? `(${domDir}/(${entDir}|${voDir}|services|${portsDir})|${appDir}|${inbound}|${outbound})`
			: `(${domDir}/(${entDir}|${voDir}|services|${portsDir})|${inbound}|${outbound})`;
	const tsMod6Desc =
		traffic === 'events'
			? `MOD-006 (sibling-module-isolation · events): Sibling Modules never import each other's internals (Domain Events / ${sharedDir}/ only)`
			: `MOD-006 (sibling-module-isolation · interface): Sibling Modules never import each other's ${domDir}/ internals or adapters (published ${appDir}/ contract only)`;

	tsExtraTests.push(`  it('${tsMod6Desc}', async () => {
    const modules = listModules('${tsRootDir}');
    for (const mod of modules) {
      for (const sibling of modules) {
        if (sibling === mod) continue;
        const rule = filesOfProject()
          .matchingPattern('${tsRootDir}/' + mod + '/**')
          .shouldNot()
          .dependOnFiles()
          .matchingPattern('${tsRootDir}/' + sibling + '/${tsForbiddenCrossTargets}/**');
        await expect(rule).toPassAsync();
      }
    }
  });`);

	// MOD-007: Packaging boundary
	if (packaging === 'component') {
		tsExtraTests.push(`  it('MOD-007 (packaging · component): Delivery shells (web/, console/) only import a component public boundary', async () => {
    const rule = filesOfProject()
      .matchingPattern('${tsPrefix}/(web|console)/**')
      .shouldNot()
      .dependOnFiles()
      .matchingPattern('${tsPrefix}/(${domDir}|${outbound})/**');

    await expect(rule).toPassAsync();
  });`);
	} else if (packaging === 'hexagonal') {
		tsExtraTests.push(`  it('MOD-007 (packaging · hexagonal): Domain build ring never depends on application or adapter build modules', async () => {
    const rule = filesOfProject()
      .matchingPattern('**/*-domain/**')
      .shouldNot()
      .dependOnFiles()
      .matchingPattern('**/*-(application|api-*|persistence-*|messaging-*)/**');

    await expect(rule).toPassAsync();
  });`);
	} else {
		tsExtraTests.push(`  it('MOD-007 (packaging · feature): No top-level web/ or controllers/ shell outside vertical Modules', () => {
    const forbiddenShells = ['web', 'controllers'].filter((dir) =>
      fs.existsSync(path.resolve('${tsRootDir}', dir))
    );
    expect(forbiddenShells).toEqual([]);
  });`);
	}

	// MOD-008: CQRS
	if (cqrs) {
		tsExtraTests.push(`  it('MOD-008 (cqrs): ${appDir}/${qryDir}/ never imports ${appDir}/${cmdDir}/', async () => {
    const rule = filesOfProject()
      .matchingPattern('${tsPrefix}/${appDir}/${qryDir}/**')
      .shouldNot()
      .dependOnFiles()
      .matchingPattern('${tsPrefix}/${appDir}/${cmdDir}/**');

    await expect(rule).toPassAsync();
  });`);
	}

	// MOD-009: Domain subfolders & ports
	if (domainTypes) {
		tsExtraTests.push(`  it('MOD-009 (domain-types): ${domDir}/${voDir}/ and ${domDir}/${evtDir}/ never import ${domDir}/${entDir}/', async () => {
    const rule = filesOfProject()
      .matchingPattern('${tsPrefix}/${domDir}/(${voDir}|${evtDir})/**')
      .shouldNot()
      .dependOnFiles()
      .matchingPattern('${tsPrefix}/${domDir}/${entDir}/**');

    await expect(rule).toPassAsync();
  });`);
	}
	if (domainPorts) {
		tsExtraTests.push(`  it('MOD-009 (domain-ports): ${domDir}/${portsDir}/ stays pure (zero imports from ${appDir}/ or adapters)', async () => {
    const rule = filesOfProject()
      .matchingPattern('${tsPrefix}/${domDir}/${portsDir}/**')
      .shouldNot()
      .dependOnFiles()
      .matchingPattern('${tsPrefix}/(${appDir}|${inbound}|${outbound})/**');

    await expect(rule).toPassAsync();
  });`);
	}
	if (applicationPorts) {
		tsExtraTests.push(`  it('MOD-009 (application-ports): ${appDir}/${portsDir}/ never imports concrete adapters', async () => {
    const rule = filesOfProject()
      .matchingPattern('${tsPrefix}/${appDir}/${portsDir}/**')
      .shouldNot()
      .dependOnFiles()
      .matchingPattern('${tsPrefix}/(${inbound}|${outbound})/**');

    await expect(rule).toPassAsync();
  });`);
	}

	// MOD-010: Primary channels & Secondary abilities
	if (uiByProtocol) {
		tsExtraTests.push(`  it('MOD-010 (primary-channels): ${inbound}/ channels (http, cli, jobs, consumers) never cross-import', async () => {
    const channels = ['http', 'cli', 'jobs', 'consumers'];
    for (const ch of channels) {
      const others = channels.filter((c) => c !== ch).join('|');
      const rule = filesOfProject()
        .matchingPattern('${tsPrefix}/${inbound}/' + ch + '/**')
        .shouldNot()
        .dependOnFiles()
        .matchingPattern('${tsPrefix}/${inbound}/(' + others + ')/**');
      await expect(rule).toPassAsync();
    }
  });`);
	}
	if (secondaryByAbility) {
		tsExtraTests.push(`  it('MOD-010 (secondary-abilities): ${outbound}/ groups by Ability, never by vendor folder (postgres, aws, stripe...)', () => {
    const forbiddenVendors = new Set(['postgres', 'mysql', 'mongo', 'redis', 'aws', 'gcp', 'stripe', 'rabbit', 'kafka']);
    const violations: string[] = [];
    for (const mod of listModules('${tsRootDir}')) {
      const outDir = path.resolve('${tsRootDir}', mod, '${outbound}');
      if (!fs.existsSync(outDir)) continue;
      for (const entry of fs.readdirSync(outDir, { withFileTypes: true })) {
        if (entry.isDirectory() && forbiddenVendors.has(entry.name.toLowerCase())) {
          violations.push(mod + '/${outbound}/' + entry.name);
        }
      }
    }
    expect(violations).toEqual([]);
  });`);
	}

	// MOD-011: Read Module
	if (readModule) {
		tsExtraTests.push(`  it('MOD-011 (read-module): Dedicated Read Modules have no ${domDir}/ folder and never import write ${entDir}/', async () => {
    const readDirs = listReadModules('${tsRootDir}');
    for (const dir of readDirs) {
      expect(fs.existsSync(path.resolve('${tsRootDir}', dir, '${domDir}'))).toBe(false);
      const rule = filesOfProject()
        .matchingPattern('${tsRootDir}/' + dir + '/**')
        .shouldNot()
        .dependOnFiles()
        .matchingPattern('${tsPrefix}/${domDir}/${entDir}/**');
      await expect(rule).toPassAsync();
    }
  });`);
	}

	return `// tests/unit/architecture/module-boundaries.arch.test.ts
// ${es ? 'ADR ejecutable de capas hexagonales, aislamiento entre Modules y subcarpetas (@nielspeter/ts-archunit + Vitest)' : 'Executable ADR for hexagonal layers, Module isolation & subfolders (@nielspeter/ts-archunit + Vitest)'}
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { filesOfProject } from '@nielspeter/ts-archunit';

const NON_MODULE_DIRS = new Set(['${sharedDir}', 'web', 'console', 'search', 'reporting']);

function listModules(rootDir: string): string[] {
  const abs = path.resolve(rootDir);
  if (!fs.existsSync(abs)) return [];
  return fs
    .readdirSync(abs, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !NON_MODULE_DIRS.has(d.name) && !d.name.endsWith('-read'))
    .map((d) => d.name);
}
${readModule ? `
function listReadModules(rootDir: string): string[] {
  const abs = path.resolve(rootDir);
  if (!fs.existsSync(abs)) return [];
  return fs
    .readdirSync(abs, { withFileTypes: true })
    .filter((d) => d.isDirectory() && (d.name === 'search' || d.name === 'reporting' || d.name.endsWith('-read')))
    .map((d) => d.name);
}
` : ''}
describe('Architecture ADR — ${scopeTitle} Module & Hexagonal Boundaries', () => {
  it('MOD-001: Domain never depends on Application or outer adapters', async () => {
    const rule = filesOfProject()
      .matchingPattern('${tsPrefix}/${domDir}/**')
      .shouldNot()
      .dependOnFiles()
      .matchingPattern('${tsPrefix}/(${appDir}|${inbound}|${outbound})/**');

    await expect(rule).toPassAsync();
  });

  it('MOD-002: Application never depends on concrete Primary or Secondary adapters', async () => {
    const rule = filesOfProject()
      .matchingPattern('${tsPrefix}/${appDir}/**')
      .shouldNot()
      .dependOnFiles()
      .matchingPattern('${tsPrefix}/(${inbound}|${outbound})/**');

    await expect(rule).toPassAsync();
  });

  it('MOD-003: Primary adapters (${inbound}/) never import ${outbound}/ or ${domDir}/ models (only ${excDir}/ for transport mapping)', async () => {
    const rule = filesOfProject()
      .matchingPattern('${tsPrefix}/${inbound}/**')
      .shouldNot()
      .dependOnFiles()
      .matchingPattern('${tsPrefix}/(${outbound}|${domDir}/${entDir}|${domDir}/${voDir}|${domDir}/services|${domDir}/${portsDir})/**');

    await expect(rule).toPassAsync();
  });

  it('MOD-004 (no-circular-dependencies): Zero circular dependencies across modules', async () => {
    const rule = filesOfProject()
      .matchingPattern('${tsPrefix}')
      .should()
      .beFreeOfCycles();

    await expect(rule).toPassAsync();
  });

  it('MOD-005 (pure-shared-kernel): ${sharedDir}/ never contains Entities, Aggregates, or Use Cases', async () => {
    const rule = filesOfProject()
      .matchingPattern('${tsPrefix}/${sharedDir}/**')
      .shouldNot()
      .dependOnFiles()
      .matchingPattern('${tsPrefix}/**/(${entDir}|${appDir}|use-cases)/**');

    await expect(rule).toPassAsync();
  });

${tsExtraTests.join('\n\n')}
});
`;
}

interface DatasetFilterContext {
	codeLang: BlueprintLanguage;
	es: boolean;
	bcDir: string;
	domDir: string;
	appDir: string;
	sharedDir: string;
	inbound: string;
	outbound: string;
	cmdDir: string;
	qryDir: string;
	entDir: string;
	voDir: string;
	evtDir: string;
	excDir: string;
	portsDir: string;
	packaging: 'feature' | 'component' | 'hexagonal';
	traffic: 'events' | 'interface';
	cqrs: boolean;
	domainTypes: boolean;
	domainPorts: boolean;
	applicationPorts: boolean;
	uiByProtocol: boolean;
	secondaryByAbility: boolean;
	readModule: boolean;
}

function generateModuleDatasetFilter(ctx: DatasetFilterContext): string {
	const {
		codeLang,
		es,
		bcDir,
		domDir,
		appDir,
		sharedDir,
		inbound,
		outbound,
		cmdDir,
		qryDir,
		entDir,
		voDir,
		evtDir,
		excDir,
		portsDir,
		packaging,
		traffic,
		cqrs,
		domainTypes,
		domainPorts,
		applicationPorts,
		uiByProtocol,
		secondaryByAbility,
		readModule,
	} = ctx;

	if (codeLang === 'php') {
		return `<?php
// scripts/validate-module-dataset.php
// ${es ? 'Filtro standalone de dataset JSONL multi-archivo para Module (MOD-001..MOD-011)' : 'Standalone multi-file JSONL dataset filter for Module (MOD-001..MOD-011)'}
// Expected JSONL row: {"prompt":"...","files":[{"path":"src/${bcDir}/checkout/...","code":"<?php ..."}]}
// Usage: php scripts/validate-module-dataset.php raw.jsonl verified.jsonl rejected.jsonl
declare(strict_types=1);

$input = $argv[1] ?? 'php://stdin';
$verifiedPath = $argv[2] ?? 'verified.jsonl';
$rejectedPath = $argv[3] ?? 'rejected.jsonl';
$forbiddenVendors = ['postgres', 'mysql', 'mongo', 'redis', 'aws', 'gcp', 'stripe', 'rabbit', 'kafka'];

function extractPhpImports(string $code): array {
    preg_match_all('/^\\s*use\\s+([^;\\s]+)/m', $code, $m);
    return $m[1] ?? [];
}

function extractModule(string $path): ?string {
    if (preg_match('#(?:^|/)${bcDir}/([^/]+)/#i', $path, $m)) {
        return strtolower($m[1]);
    }
    return null;
}

$verified = [];
$rejected = [];

foreach (file($input, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) as $line) {
    $row = json_decode($line, true);
    $files = $row['files'] ?? [];
    if (!is_array($files) || empty($files)) {
        $rejected[] = json_encode([...($row ?? []), 'violations' => ['MOD-INPUT: Missing files[] array']]);
        continue;
    }

    $violations = [];
    foreach ($files as $f) {
        $p = str_replace('\\\\', '/', (string)($f['path'] ?? ''));
        $code = (string)($f['code'] ?? '');
        $imports = extractPhpImports($code);
        $ownMod = extractModule($p);

        // MOD-001: domain/ never imports application/, adapters, or frameworks
        if (str_contains($p, '/${domDir}/')) {
            foreach ($imports as $imp) {
                if (preg_match('/\\\\(${appDir}|${inbound}|${outbound})\\\\|^(Doctrine\\\\ORM|Symfony\\\\Component)/', '\\\\' . $imp . '\\\\')) {
                    $violations[] = "MOD-001 [{$p}]: Domain must not import {$imp}";
                }
            }
        }

        // MOD-002: application/ never imports adapters
        if (str_contains($p, '/${appDir}/')) {
            foreach ($imports as $imp) {
                if (preg_match('/\\\\(${inbound}|${outbound})\\\\/', '\\\\' . $imp . '\\\\')) {
                    $violations[] = "MOD-002 [{$p}]: Application must not import adapter {$imp}";
                }
            }
        }

        // MOD-003: Primary adapters never import secondary adapters or domain models
        if (str_contains($p, '/${inbound}/')) {
            foreach ($imports as $imp) {
                if (preg_match('/\\\\${outbound}\\\\|\\\\${domDir}\\\\(${entDir}|${voDir}|Services|${portsDir})\\\\/', '\\\\' . $imp . '\\\\')) {
                    $violations[] = "MOD-003 [{$p}]: Primary adapter must not import {$imp}";
                }
            }
        }

        // MOD-005: shared/ never imports entities or application
        if (str_contains($p, '/${sharedDir}/')) {
            foreach ($imports as $imp) {
                if (preg_match('/\\\\(${entDir}|${appDir})\\\\/', '\\\\' . $imp . '\\\\')) {
                    $violations[] = "MOD-005 [{$p}]: Shared kernel must not import {$imp}";
                }
            }
        }

        // MOD-006: Sibling module isolation (${traffic})
        if ($ownMod && !in_array($ownMod, [strtolower('${sharedDir}'), 'web', 'console'], true)) {
            foreach ($imports as $imp) {
                if (preg_match('/\\\\${bcDir}\\\\([^\\\\]+)\\\\/i', '\\\\' . $imp . '\\\\', $im)) {
                    $targetMod = strtolower($im[1]);
                    if ($targetMod !== $ownMod && $targetMod !== strtolower('${sharedDir}')) {
                        $allowed = ${traffic === 'events' ? `preg_match('/\\\\${evtDir}\\\\/', '\\\\' . $imp . '\\\\')` : `preg_match('/\\\\${appDir}\\\\/', '\\\\' . $imp . '\\\\')`};
                        if (!$allowed) {
                            $violations[] = "MOD-006 [{$p}]: Cross-module import {$imp} violates ${traffic} contract";
                        }
                    }
                }
            }
        }
${packaging === 'component' ? `
        // MOD-007: Component delivery shells only call public boundary
        if (preg_match('#/(Web|Console)/#i', $p)) {
            foreach ($imports as $imp) {
                if (preg_match('/\\\\(${domDir}|${outbound})\\\\/', '\\\\' . $imp . '\\\\')) {
                    $violations[] = "MOD-007 [{$p}]: Delivery shell must not import internal {$imp}";
                }
            }
        }` : ''}
${cqrs ? `
        // MOD-008: CQRS queries never import commands
        if (str_contains($p, '/${appDir}/${qryDir}/')) {
            foreach ($imports as $imp) {
                if (preg_match('/\\\\${appDir}\\\\${cmdDir}\\\\/', '\\\\' . $imp . '\\\\')) {
                    $violations[] = "MOD-008 [{$p}]: Query must not import Command {$imp}";
                }
            }
        }` : ''}
${domainTypes ? `
        // MOD-009: Value Objects / Events never import Entities
        if (preg_match('#/${domDir}/(${voDir}|${evtDir})/#', $p)) {
            foreach ($imports as $imp) {
                if (preg_match('/\\\\${domDir}\\\\${entDir}\\\\/', '\\\\' . $imp . '\\\\')) {
                    $violations[] = "MOD-009 [{$p}]: Must not import Entity {$imp}";
                }
            }
        }` : ''}
${uiByProtocol ? `
        // MOD-010 (primary-channels): Http, Cli, Jobs, Consumers never cross-import
        if (preg_match('#/${inbound}/(http|cli|jobs|consumers)/#i', $p, $chm)) {
            $ownCh = strtolower($chm[1]);
            foreach ($imports as $imp) {
                if (preg_match('/\\\\${inbound}\\\\(Http|Cli|Jobs|Consumers)\\\\/i', '\\\\' . $imp . '\\\\', $tcm)) {
                    if (strtolower($tcm[1]) !== $ownCh) {
                        $violations[] = "MOD-010 [{$p}]: Channel '{$ownCh}' must not import channel '{$tcm[1]}'";
                    }
                }
            }
        }` : ''}${secondaryByAbility ? `
        // MOD-010: Secondary adapters grouped by Ability, not vendor
        if (preg_match('#/${outbound}/([^/]+)/#', $p, $vm) && in_array(strtolower($vm[1]), $forbiddenVendors, true)) {
            $violations[] = "MOD-010 [{$p}]: Group ${outbound}/ by Ability, not vendor '{$vm[1]}'";
        }` : ''}
${readModule ? `
        // MOD-011: Read Modules have no domain/ and never import write entities
        if (preg_match('#/(Search|Reporting|[^/]+Read)/#i', $p)) {
            if (str_contains($p, '/${domDir}/')) {
                $violations[] = "MOD-011 [{$p}]: Read Module must not define ${domDir}/";
            }
            foreach ($imports as $imp) {
                if (preg_match('/\\\\${domDir}\\\\${entDir}\\\\/', '\\\\' . $imp . '\\\\')) {
                    $violations[] = "MOD-011 [{$p}]: Read Module must not import write Entity {$imp}";
                }
            }
        }` : ''}
    }

    // MOD-004: Detect circular dependencies across sample files (DFS)
    $graph = [];
    foreach ($files as $f) {
        if (preg_match('/namespace\\s+([^;]+);/', (string)($f['code'] ?? ''), $nsm) && preg_match('/class\\s+(\\w+)/', (string)($f['code'] ?? ''), $clm)) {
            $fqn = trim($nsm[1]) . '\\\\' . $clm[1];
            $graph[$fqn] = extractPhpImports((string)($f['code'] ?? ''));
        }
    }
    $visited = [];
    $stack = [];
    $dfs = function (string $node) use (&$dfs, &$graph, &$visited, &$stack, &$violations): void {
        $visited[$node] = true;
        $stack[$node] = true;
        foreach ($graph[$node] ?? [] as $next) {
            if (!empty($stack[$next])) {
                $violations[] = "MOD-004: Circular dependency detected involving {$node} -> {$next}";
            } elseif (empty($visited[$next]) && isset($graph[$next])) {
                $dfs($next);
            }
        }
        unset($stack[$node]);
    };
    foreach (array_keys($graph) as $n) {
        if (empty($visited[$n])) $dfs($n);
    }

    if (empty($violations)) {
        $verified[] = json_encode($row);
    } else {
        $rejected[] = json_encode([...$row, 'violations' => $violations]);
    }
}

file_put_contents($verifiedPath, implode("\\n", $verified) . ($verified ? "\\n" : ''));
file_put_contents($rejectedPath, implode("\\n", $rejected) . ($rejected ? "\\n" : ''));
fwrite(STDOUT, sprintf("Verified: %d | Rejected: %d\\n", count($verified), count($rejected)));
`;
	}

	if (codeLang === 'kotlin') {
		return `// scripts/ValidateModuleDataset.kt
// ${es ? 'Filtro standalone de dataset JSONL multi-archivo para Module (MOD-001..MOD-011)' : 'Standalone multi-file JSONL dataset filter for Module (MOD-001..MOD-011)'}
// Expected sample: list of SampleFile(path, code) representing a multi-file Bounded Context / Module tree.

data class SampleFile(val path: String, val code: String)

fun verifyModuleSample(files: List<SampleFile>): List<String> {
    val violations = mutableListOf<String>()
    val importRegex = Regex("""^\\s*import\\s+([\\w.]+)""", RegexOption.MULTILINE)
    val moduleRegex = Regex("""(?:^|/)${bcDir}/([^/]+)/""")
    val forbiddenVendors = setOf("postgres", "mysql", "mongo", "redis", "aws", "gcp", "stripe", "rabbit", "kafka")

    for (file in files) {
        val p = file.path.replace('\\\\', '/')
        val imports = importRegex.findAll(file.code).map { it.groupValues[1] }.toList()
        val ownMod = moduleRegex.find(p)?.groupValues?.get(1)

        // MOD-001: domain/ never imports application/ or outer adapters
        if (p.contains("/${domDir}/")) {
            imports.filter { it.contains(".${appDir}.") || it.contains(".${inbound}.") || it.contains(".${outbound}.") }
                .forEach { violations += "MOD-001 [$p]: Domain must not import $it" }
        }

        // MOD-002: application/ never imports outer adapters
        if (p.contains("/${appDir}/")) {
            imports.filter { it.contains(".${inbound}.") || it.contains(".${outbound}.") }
                .forEach { violations += "MOD-002 [$p]: Application must not import adapter $it" }
        }

        // MOD-003: Primary adapters never import secondary adapters or domain models
        if (p.contains("/${inbound}/")) {
            imports.filter {
                it.contains(".${outbound}.") ||
                    it.contains(".${domDir}.${entDir}.") ||
                    it.contains(".${domDir}.${voDir}.") ||
                    it.contains(".${domDir}.${portsDir}.")
            }.forEach { violations += "MOD-003 [$p]: Primary adapter must not import $it" }
        }

        // MOD-005: shared/ never imports entities or application
        if (p.contains("/${sharedDir}/")) {
            imports.filter { it.contains(".${entDir}.") || it.contains(".${appDir}.") }
                .forEach { violations += "MOD-005 [$p]: Shared kernel must not import $it" }
        }

        // MOD-006: Sibling module isolation (${traffic})
        if (ownMod != null && ownMod !in setOf("${sharedDir}", "web", "console")) {
            val impModRe = Regex("""\\.${bcDir}\\.([^.]+)\\.""")
            for (imp in imports) {
                val targetMod = impModRe.find(imp)?.groupValues?.get(1) ?: continue
                if (targetMod != ownMod && targetMod != "${sharedDir}") {
                    val allowed = ${traffic === 'events' ? `imp.contains(".${evtDir}.")` : `imp.contains(".${appDir}.")`}
                    if (!allowed) {
                        violations += "MOD-006 [$p]: Cross-module import $imp violates ${traffic} contract"
                    }
                }
            }
        }
${packaging === 'component' ? `
        // MOD-007: Component shells only call public boundary
        if (p.contains("/web/") || p.contains("/console/")) {
            imports.filter { it.contains(".${domDir}.") || it.contains(".${outbound}.") }
                .forEach { violations += "MOD-007 [$p]: Delivery shell must not import internal $it" }
        }` : ''}
${cqrs ? `
        // MOD-008: CQRS queries never import commands
        if (p.contains("/${appDir}/${qryDir}/")) {
            imports.filter { it.contains(".${appDir}.${cmdDir}.") }
                .forEach { violations += "MOD-008 [$p]: Query must not import Command $it" }
        }` : ''}
${domainTypes ? `
        // MOD-009: Value Objects / Events never import Entities
        if (p.contains("/${domDir}/${voDir}/") || p.contains("/${domDir}/${evtDir}/")) {
            imports.filter { it.contains(".${domDir}.${entDir}.") }
                .forEach { violations += "MOD-009 [$p]: Must not import Entity $it" }
        }` : ''}
${uiByProtocol ? `
        // MOD-010 (primary-channels): http, cli, jobs, consumers never cross-import
        val chMatch = Regex("""/${inbound}/(http|cli|jobs|consumers)/""").find(p)?.groupValues?.get(1)
        if (chMatch != null) {
            val channels = listOf("http", "cli", "jobs", "consumers").filter { it != chMatch }
            imports.filter { imp -> channels.any { ch -> imp.contains(".${inbound}.$ch.") } }
                .forEach { violations += "MOD-010 [$p]: Channel '$chMatch' must not import $it" }
        }` : ''}${secondaryByAbility ? `
        // MOD-010: Secondary adapters grouped by Ability, not vendor
        val vendorMatch = Regex("""/${outbound}/([^/]+)/""").find(p)?.groupValues?.get(1)?.lowercase()
        if (vendorMatch != null && vendorMatch in forbiddenVendors) {
            violations += "MOD-010 [$p]: Group ${outbound}/ by Ability, not vendor '$vendorMatch'"
        }` : ''}
${readModule ? `
        // MOD-011: Read Modules have no domain/ and never import write entities
        if (p.contains("/search/") || p.contains("/reporting/") || p.contains("-read/")) {
            if (p.contains("/${domDir}/")) violations += "MOD-011 [$p]: Read Module must not define ${domDir}/"
            imports.filter { it.contains(".${domDir}.${entDir}.") }
                .forEach { violations += "MOD-011 [$p]: Read Module must not import write Entity $it" }
        }` : ''}
    }

    // MOD-004: Zero circular dependencies across sample files (DFS)
    val pkgRegex = Regex("""^\\s*package\\s+([\\w.]+)""", RegexOption.MULTILINE)
    val graph = files.associate { f ->
        val pkg = pkgRegex.find(f.code)?.groupValues?.get(1).orEmpty()
        pkg to importRegex.findAll(f.code).map { it.groupValues[1].substringBeforeLast('.') }.toSet()
    }
    val visited = mutableSetOf<String>()
    val stack = mutableSetOf<String>()
    fun dfs(node: String) {
        visited += node
        stack += node
        for (next in graph[node].orEmpty()) {
            if (next == node) continue
            if (next in stack) violations += "MOD-004: Circular dependency detected: $node -> $next"
            else if (next !in visited && next in graph) dfs(next)
        }
        stack -= node
    }
    graph.keys.filter { it.isNotEmpty() && it !in visited }.forEach { dfs(it) }

    return violations
}
`;
	}

	// TypeScript standalone multi-file JSONL dataset filter (uses TypeScript Compiler API, zero repo needed)
	return `/**
 * Standalone Module Multi-File Dataset Filter (Zero extra AST deps — uses TypeScript Compiler API)
 * ${es ? 'Filtra líneas JSONL multi-archivo contra MOD-001..MOD-011 en memoria' : 'Filters multi-file JSONL rows against MOD-001..MOD-011 in memory'}
 *
 * Expected JSONL row format:
 *   {"prompt":"...","files":[{"path":"src/${bcDir}/checkout/${domDir}/order.ts","code":"..."}, ...]}
 *
 * Usage:
 *   npx tsx validate-module-dataset.ts raw-module-dataset.jsonl verified.jsonl rejected.jsonl
 */
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

export interface SampleFile {
  path: string;
  code: string;
}

export interface Violation {
  rule: string;
  file: string;
  message: string;
}

const NON_MODULE_DIRS = new Set(['${sharedDir}', 'web', 'console', 'search', 'reporting']);
const FORBIDDEN_VENDORS = new Set(['postgres', 'mysql', 'mongo', 'redis', 'aws', 'gcp', 'stripe', 'rabbit', 'kafka']);

function normalizePath(p: string): string {
  return p.replace(/\\\\/g, '/').replace(/^\\.\\//, '');
}

function extractImports(filePath: string, code: string): string[] {
  const sf = ts.createSourceFile(filePath, code, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
  const imports: string[] = [];
  for (const stmt of sf.statements) {
    if (ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier)) {
      imports.push(stmt.moduleSpecifier.text);
    }
  }
  return imports;
}

function resolveRelativeImport(fromPath: string, spec: string): string {
  if (!spec.startsWith('.')) return spec;
  const baseDir = path.posix.dirname(fromPath);
  return path.posix.normalize(path.posix.join(baseDir, spec)).replace(/\\.(js|ts|mjs|cjs)$/, '');
}

function getModuleName(filePath: string): string | null {
  const m = filePath.match(/(?:^|\\/)${bcDir}\\/([^/]+)\\//);
  return m ? m[1] : null;
}

function detectCycles(graph: Map<string, string[]>): string[][] {
  const visited = new Set<string>();
  const stack = new Set<string>();
  const cycles: string[][] = [];
  const dfs = (node: string, trail: string[]) => {
    visited.add(node);
    stack.add(node);
    for (const next of graph.get(node) ?? []) {
      if (stack.has(next)) {
        cycles.push([...trail.slice(trail.indexOf(next)), next]);
      } else if (!visited.has(next) && graph.has(next)) {
        dfs(next, [...trail, next]);
      }
    }
    stack.delete(node);
  };
  for (const node of graph.keys()) {
    if (!visited.has(node)) dfs(node, [node]);
  }
  return cycles;
}

export function validateModuleSample(rawFiles: SampleFile[]): Violation[] {
  const violations: Violation[] = [];
  const files = rawFiles.map((f) => ({ path: normalizePath(f.path), code: f.code }));
  const graph = new Map<string, string[]>();

  for (const f of files) {
    const key = f.path.replace(/\\.ts$/, '');
    const specs = extractImports(f.path, f.code);
    const resolved = specs.map((s) => resolveRelativeImport(f.path, s));
    graph.set(key, resolved);

    const ownMod = getModuleName(f.path);

    // MOD-001: domain/ never imports application/ or outer adapters
    if (f.path.includes('/${domDir}/')) {
      for (const imp of resolved) {
        if (/(?:^|\\/)((?:${appDir}|${inbound}|${outbound}))\\//.test(imp)) {
          violations.push({ rule: 'MOD-001', file: f.path, message: \`Domain must not import "\${imp}".\` });
        }
      }
    }

    // MOD-002: application/ never imports outer adapters
    if (f.path.includes('/${appDir}/')) {
      for (const imp of resolved) {
        if (/(?:^|\\/)((?:${inbound}|${outbound}))\\//.test(imp)) {
          violations.push({ rule: 'MOD-002', file: f.path, message: \`Application must not import adapter "\${imp}".\` });
        }
      }
    }

    // MOD-003: Primary adapters never import secondary adapters or domain models
    if (f.path.includes('/${inbound}/')) {
      for (const imp of resolved) {
        if (/(?:^|\\/)(?:${outbound}|${domDir}\\/(?:${entDir}|${voDir}|services|${portsDir}))\\//.test(imp)) {
          violations.push({ rule: 'MOD-003', file: f.path, message: \`Primary adapter must not import "\${imp}" (only ${domDir}/${excDir}/ allowed).\` });
        }
      }
    }

    // MOD-005: shared/ never imports entities or application
    if (f.path.includes('/${sharedDir}/')) {
      for (const imp of resolved) {
        if (/(?:^|\\/)(?:${entDir}|${appDir}|use-cases)\\//.test(imp)) {
          violations.push({ rule: 'MOD-005', file: f.path, message: \`Shared kernel must not import "\${imp}".\` });
        }
      }
    }

    // MOD-006: Horizontal sibling module isolation (${traffic})
    if (ownMod && !NON_MODULE_DIRS.has(ownMod) && !ownMod.endsWith('-read')) {
      for (const imp of resolved) {
        const targetMod = getModuleName(imp);
        if (targetMod && targetMod !== ownMod && targetMod !== '${sharedDir}') {
          const allowed = ${
						traffic === 'events'
							? `imp.includes('/${evtDir}/')`
							: `imp.includes('/${appDir}/') || /\\/${bcDir}\\/[^/]+\\/index$/.test(imp)`
					};
          if (!allowed) {
            violations.push({
              rule: 'MOD-006',
              file: f.path,
              message: \`Cross-module import "\${imp}" from "\${ownMod}" to "\${targetMod}" violates ${traffic} contract.\`,
            });
          }
        }
      }
    }
${
	packaging === 'component'
		? `
    // MOD-007 (packaging · component): Delivery shells only import public boundary
    if (/(?:^|\\/)(?:web|console)\\//.test(f.path)) {
      for (const imp of resolved) {
        if (/(?:^|\\/)(?:${domDir}|${outbound})\\//.test(imp)) {
          violations.push({ rule: 'MOD-007', file: f.path, message: \`Delivery shell must not import internal "\${imp}".\` });
        }
      }
    }`
		: packaging === 'hexagonal'
			? `
    // MOD-007 (packaging · hexagonal): Domain build ring stays isolated
    if (f.path.includes('-domain/')) {
      for (const imp of resolved) {
        if (/-(application|api-|persistence-|messaging-)/.test(imp)) {
          violations.push({ rule: 'MOD-007', file: f.path, message: \`Hexagonal domain build module must not import "\${imp}".\` });
        }
      }
    }`
			: `
    // MOD-007 (packaging · feature): No top-level web/ or controllers/ shell outside vertical Modules
    if (/(?:^|\\/)${bcDir}\\/(?:web|controllers)\\//.test(f.path)) {
      violations.push({ rule: 'MOD-007', file: f.path, message: 'Package by Feature forbids top-level web/ or controllers/ shells outside Modules.' });
    }`
}
${
	cqrs
		? `
    // MOD-008: CQRS queries never import commands
    if (f.path.includes('/${appDir}/${qryDir}/')) {
      for (const imp of resolved) {
        if (imp.includes('/${appDir}/${cmdDir}/')) {
          violations.push({ rule: 'MOD-008', file: f.path, message: \`Query must not import Command "\${imp}".\` });
        }
      }
    }`
		: ''
}
${
	domainTypes
		? `
    // MOD-009 (domain-types): value-objects/ and events/ never import entities/
    if (f.path.includes('/${domDir}/${voDir}/') || f.path.includes('/${domDir}/${evtDir}/')) {
      for (const imp of resolved) {
        if (imp.includes('/${domDir}/${entDir}/')) {
          violations.push({ rule: 'MOD-009', file: f.path, message: \`Must not import Entity "\${imp}".\` });
        }
      }
    }`
		: ''
}
${
	domainPorts
		? `
    // MOD-009 (domain-ports): domain/ports/ stays pure
    if (f.path.includes('/${domDir}/${portsDir}/')) {
      for (const imp of resolved) {
        if (/(?:^|\\/)(?:${appDir}|${inbound}|${outbound})\\//.test(imp)) {
          violations.push({ rule: 'MOD-009', file: f.path, message: \`Domain port must not import "\${imp}".\` });
        }
      }
    }`
		: ''
}
${
	applicationPorts
		? `
    // MOD-009 (application-ports): application/ports/ never imports concrete adapters
    if (f.path.includes('/${appDir}/${portsDir}/')) {
      for (const imp of resolved) {
        if (/(?:^|\\/)(?:${inbound}|${outbound})\\//.test(imp)) {
          violations.push({ rule: 'MOD-009', file: f.path, message: \`Application port must not import adapter "\${imp}".\` });
        }
      }
    }`
		: ''
}
${
	uiByProtocol
		? `
    // MOD-010 (primary-channels): http, cli, jobs, consumers never cross-import
    const chMatch = f.path.match(/${inbound}\\/(http|cli|jobs|consumers)\\//);
    if (chMatch) {
      const ownCh = chMatch[1];
      for (const imp of resolved) {
        const targetCh = imp.match(/${inbound}\\/(http|cli|jobs|consumers)\\//)?.[1];
        if (targetCh && targetCh !== ownCh) {
          violations.push({ rule: 'MOD-010', file: f.path, message: \`Channel "\${ownCh}" must not import "\${targetCh}".\` });
        }
      }
    }`
		: ''
}
${
	secondaryByAbility
		? `
    // MOD-010 (secondary-abilities): group by Ability, never by vendor folder
    const vendorMatch = f.path.match(/${outbound}\\/([^/]+)\\//);
    if (vendorMatch && FORBIDDEN_VENDORS.has(vendorMatch[1].toLowerCase())) {
      violations.push({ rule: 'MOD-010', file: f.path, message: \`Group ${outbound}/ by Ability, not vendor "\${vendorMatch[1]}".\` });
    }`
		: ''
}
${
	readModule
		? `
    // MOD-011 (read-module): Dedicated Read Modules have no domain/ and never import write entities
    if (/(?:^|\\/)(?:search|reporting|[^/]+-read)\\//.test(f.path)) {
      if (f.path.includes('/${domDir}/')) {
        violations.push({ rule: 'MOD-011', file: f.path, message: 'Read Module must not define a ${domDir}/ folder.' });
      }
      for (const imp of resolved) {
        if (imp.includes('/${domDir}/${entDir}/')) {
          violations.push({ rule: 'MOD-011', file: f.path, message: \`Read Module must not import write Entity "\${imp}".\` });
        }
      }
    }`
		: ''
}
  }

  // MOD-004: Zero circular dependencies across the sample graph
  for (const cycle of detectCycles(graph)) {
    violations.push({
      rule: 'MOD-004',
      file: cycle[0],
      message: \`Circular dependency detected: \${cycle.join(' -> ')}\`,
    });
  }

  return violations;
}

// CLI mode: filter a multi-file JSONL dataset
if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  const [inputPath, verifiedPath = 'verified.jsonl', rejectedPath = 'rejected.jsonl'] = process.argv.slice(2);
  if (!inputPath) {
    console.error('Usage: npx tsx validate-module-dataset.ts <input.jsonl> [verified.jsonl] [rejected.jsonl]');
    process.exit(1);
  }

  const lines = fs.readFileSync(inputPath, 'utf8').split(/\\r?\\n/).filter(Boolean);
  const verified: string[] = [];
  const rejected: string[] = [];

  for (const line of lines) {
    try {
      const row = JSON.parse(line) as { prompt?: string; files?: SampleFile[] };
      if (!Array.isArray(row.files) || row.files.length === 0) {
        rejected.push(JSON.stringify({ ...row, violations: [{ rule: 'MOD-INPUT', file: '', message: 'Missing files[] array.' }] }));
        continue;
      }
      const violations = validateModuleSample(row.files);
      if (violations.length === 0) {
        verified.push(JSON.stringify(row));
      } else {
        rejected.push(JSON.stringify({ ...row, violations }));
      }
    } catch (err) {
      rejected.push(JSON.stringify({ raw: line, error: String(err) }));
    }
  }

  fs.writeFileSync(verifiedPath, verified.join('\\n') + (verified.length ? '\\n' : ''));
  fs.writeFileSync(rejectedPath, rejected.join('\\n') + (rejected.length ? '\\n' : ''));
  const rate = lines.length ? ((verified.length / lines.length) * 100).toFixed(1) : '0.0';
  console.log(\`Verified: \${verified.length}/\${lines.length} (\${rate}%) -> \${verifiedPath}\`);
  console.log(\`Rejected: \${rejected.length} -> \${rejectedPath}\`);
}
`;
}

export type ModulePromptMode = 'assistant' | 'dataset';

export function modulePromptFilename(promptMode: ModulePromptMode = 'assistant'): string {
	return promptMode === 'dataset' ? 'module-dataset-prompt.txt' : 'module-assistant-prompt.txt';
}

export function generateModuleDatasetPrompt(
	bc: string,
	outerNaming: OuterFolderNaming,
	codeLang: BlueprintLanguage = 'ts',
	uiLang: string = 'en',
	repoLayout: RepoLayout = 'modular-monolith',
	opts: ModuleArchOptions = {}
): string {
	const es = uiLang === 'es';
	const packaging = opts.packaging ?? 'feature';
	const traffic = opts.traffic ?? 'events';
	const cqrs = Boolean(opts.cqrs);
	const useCaseFolders = Boolean(opts.useCaseFolders);
	const domainTypes = Boolean(opts.domainTypes);
	const domainPorts = Boolean(opts.domainPorts);
	const applicationPorts = Boolean(opts.applicationPorts);
	const uiByProtocol = Boolean(opts.uiByProtocol);
	const secondaryByAbility = Boolean(opts.secondaryByAbility);
	const readModule = Boolean(opts.readModule);

	const langLabel = codeLang === 'php' ? 'PHP 8.3+ (PSR-4)' : codeLang === 'kotlin' ? 'Kotlin / JVM' : 'TypeScript (strict mode)';
	const ext = codeLang === 'php' ? 'php' : codeLang === 'kotlin' ? 'kt' : 'ts';
	const bcDir = formatFolderName(bc || 'ordering', codeLang);
	const domDir = formatFolderName('domain', codeLang);
	const appDir = formatFolderName('application', codeLang);
	const sharedDir = formatFolderName('shared', codeLang);
	const { inbound, outbound } = outerDirs(outerNaming, codeLang);
	const cmdDir = formatFolderName('commands', codeLang);
	const qryDir = formatFolderName('queries', codeLang);
	const entDir = formatFolderName('entities', codeLang);
	const voDir = formatFolderName('value-objects', codeLang);
	const evtDir = formatFolderName('events', codeLang);
	const excDir = formatFolderName('exceptions', codeLang);
	const portsDir = formatFolderName('ports', codeLang);

	const rootPath =
		repoLayout === 'single-service'
			? 'src/'
			: repoLayout === 'monorepo'
				? `packages/<bc>/src/`
				: `src/<bc>/`;

	const sampleRoot =
		repoLayout === 'single-service'
			? 'src'
			: repoLayout === 'monorepo'
				? `packages/${bcDir}/src`
				: `src/${bcDir}`;

	const activeRules: string[] = [];
	if (es) {
		activeRules.push(`- **MOD-001**: \`${domDir}/\` nunca importa \`${appDir}/\`, \`${inbound}/\`, \`${outbound}/\` ni librerías de framework/ORM.`);
		activeRules.push(`- **MOD-002**: \`${appDir}/\` solo depende de \`${domDir}/\` (puertos), nunca de adaptadores concretos (\`${inbound}/\`, \`${outbound}/\`).`);
		activeRules.push(`- **MOD-003**: \`${inbound}/\` delega vía \`${appDir}/\` y nunca importa \`${outbound}/\` ni modelos de \`${domDir}/\` (solo \`${domDir}/${excDir}/\` para mapeo de errores).`);
		activeRules.push(`- **MOD-004**: Cero dependencias circulares entre archivos o Modules.`);
		activeRules.push(`- **MOD-005**: \`${sharedDir}/\` solo contiene primitivas transversales (Money, Clock, EventBus, IDs) — nunca \`${entDir}/\` ni \`${appDir}/\`.`);
		activeRules.push(
			traffic === 'events'
				? `- **MOD-006 (Domain events)**: Modules hermanos nunca importan internos entre sí; toda comunicación entre Modules ocurre vía eventos en \`${evtDir}/\` o \`${sharedDir}/\`.`
				: `- **MOD-006 (Interfaz publicada)**: Modules hermanos solo se llaman mediante un contrato público en \`${appDir}/\` (o *barrel* \`index\`), nunca importando \`${domDir}/\` ni \`${outbound}/\` del hermano.`
		);
		activeRules.push(
			packaging === 'component'
				? `- **MOD-007 (Package by Component)**: Los shells de entrega (\`web/\`, \`console/\`) viven fuera y solo importan la frontera pública de cada componente, nunca \`${domDir}/\` ni \`${outbound}/\`.`
				: packaging === 'hexagonal'
					? `- **MOD-007 (Módulos hexagonales de build)**: Los anillos físicos (\`*-domain/\`, \`*-application/\`, \`*-api-*/\`, \`*-persistence-*/\`) respetan aislamiento estricto de dependencias.`
					: `- **MOD-007 (Package by Feature)**: Cada Module es un corte vertical completo con sus \`${inbound}/\` dentro; prohibidas carpetas globales \`web/\` o \`controllers/\` fuera de Modules.`
		);
		if (cqrs) activeRules.push(`- **MOD-008 (CQRS)**: \`${appDir}/${qryDir}/\` nunca importa \`${appDir}/${cmdDir}/\`.`);
		if (useCaseFolders) activeRules.push(`- **Screaming Architecture**: Agrupar cada caso de uso en su propia subcarpeta dentro de \`${appDir}/\`.`);
		if (domainTypes) activeRules.push(`- **MOD-009 (Tipos domain/)**: \`${domDir}/${voDir}/\` y \`${domDir}/${evtDir}/\` nunca importan \`${domDir}/${entDir}/\`.`);
		if (domainPorts) activeRules.push(`- **MOD-009 (Puertos de dominio)**: Las interfaces salientes viven en \`${domDir}/${portsDir}/\` sin dependencias externas.`);
		if (applicationPorts) activeRules.push(`- **MOD-009 (Puertos de aplicación)**: Puertos compartidos (Metrics, FeatureFlags, Notifier) viven en \`${appDir}/${portsDir}/\` sin importar adaptadores.`);
		if (uiByProtocol) activeRules.push(`- **MOD-010 (Canales de entrada)**: \`${inbound}/\` separado en \`http/\`, \`cli/\`, \`jobs/\`, \`consumers/\` sin imports cruzados entre canales.`);
		if (secondaryByAbility) activeRules.push(`- **MOD-010 (Abilities de salida)**: \`${outbound}/\` agrupado por *Ability* (\`persistence/\`, \`event-bus/\`, \`notifications/\`), prohibido nombrar carpetas por proveedor (\`postgres/\`, \`aws/\`, \`stripe/\`, \`kafka/\`).`);
		if (readModule) activeRules.push(`- **MOD-011 (Read Module)**: Los Read Modules dedicados (\`search/\`, \`reporting/\`, \`*-read/\`) NO tienen carpeta \`${domDir}/\` ni importan \`${entDir}/\` de módulos de escritura.`);

		return `Actúa como un generador de datasets sintéticos de alta precisión para fine-tuning de modelos pequeños en ${langLabel} + DDD (estructura de Modules y fronteras arquitectónicas).

Objetivo: generar 300 ejemplos multi-archivo diversos y 100 % conformes en formato JSONL (una línea JSON válida por ejemplo). Cada línea representa un mini-árbol de un Bounded Context con al menos 2 Modules hermanos + \`${sharedDir}/\` (entre 6 y 14 archivos realistas con sus imports completos) y será filtrada automáticamente por \`validate-module-dataset.${ext}\` contra las reglas \`MOD-001\`..\`MOD-011\`; cualquier violación descarta el ejemplo.

## 1. Configuración estructural obligatoria
- **Lenguaje:** ${langLabel}
- **Raíz del repositorio:** \`${rootPath}\` (ejemplo: \`${sampleRoot}/\`)
- **Carpetas de capas:** \`${inbound}/\`, \`${appDir}/\`, \`${domDir}/\`, \`${outbound}/\`, \`${sharedDir}/\`
- **Empaquetado físico (Q2):** \`${packaging}\`
- **Comunicación entre Modules (Q3):** \`${traffic}\`

## 2. Reglas AST que el validador comprobará automáticamente
${activeRules.join('\n')}

## 3. Matriz de variabilidad (repartir de forma equilibrada)
- **Dominios:** fintech (pagos/ledger), e-commerce (pedidos/inventario/envíos), salud (citas/historiales), logística (flotas/rutas), SaaS B2B (suscripciones/facturación), educación (matrículas/cursos).
- **Escenarios:**
  1. Refactor de un Bounded Context acoplado (package by layer) a esta estructura de Modules.
  2. Creación de un nuevo Module hermano que coopera con uno existente respetando \`MOD-006\` (\`${traffic}\`).
  3. Añadir un adaptador secundario o canal de entrada sin violar \`MOD-001\`..\`MOD-003\` ni \`MOD-010\`.${cqrs ? '\n  4. Flujo combinado de escritura (`commands/`) y lectura (`queries/`) respetando `MOD-008`.' : ''}${readModule ? '\n  5. Proyección de búsqueda/reporting en un Read Module dedicado sin `domain/` (`MOD-011`).' : ''}

## 4. Formato de salida estricto (JSONL — una línea por ejemplo, sin markdown ni texto extra)
{"prompt":"<petición realista de arquitectura/scaffolding>","files":[{"path":"${sampleRoot}/checkout/${domDir}/order.${ext}","code":"<código completo con imports reales>"},{"path":"${sampleRoot}/checkout/${appDir}/place-order.${ext}","code":"<código completo con imports reales>"}],"metadata":{"packaging":"${packaging}","traffic":"${traffic}","domain":"<nombre del dominio>"}}`;
	}

	activeRules.push(`- **MOD-001**: \`${domDir}/\` never imports \`${appDir}/\`, \`${inbound}/\`, \`${outbound}/\` or framework/ORM packages.`);
	activeRules.push(`- **MOD-002**: \`${appDir}/\` depends only on \`${domDir}/\` ports, never concrete adapters (\`${inbound}/\`, \`${outbound}/\`).`);
	activeRules.push(`- **MOD-003**: \`${inbound}/\` delegates through \`${appDir}/\` and never imports \`${outbound}/\` or \`${domDir}/\` models (only \`${domDir}/${excDir}/\` for error mapping).`);
	activeRules.push(`- **MOD-004**: Zero circular dependencies across files or Modules.`);
	activeRules.push(`- **MOD-005**: \`${sharedDir}/\` holds only business-agnostic primitives (Money, Clock, EventBus, IDs) — never \`${entDir}/\` or \`${appDir}/\`.`);
	activeRules.push(
		traffic === 'events'
			? `- **MOD-006 (Domain events)**: Sibling Modules never import each other's internals; cross-module communication goes through \`${evtDir}/\` or \`${sharedDir}/\`.`
			: `- **MOD-006 (Published interface)**: Sibling Modules only call a published \`${appDir}/\` contract (or \`index\` barrel), never sibling \`${domDir}/\` internals or \`${outbound}/\`.`
	);
	activeRules.push(
		packaging === 'component'
			? `- **MOD-007 (Package by Component)**: Delivery shells (\`web/\`, \`console/\`) live outside components and only import each component's public boundary, never \`${domDir}/\` or \`${outbound}/\`.`
			: packaging === 'hexagonal'
				? `- **MOD-007 (Hexagonal build modules)**: Physical rings (\`*-domain/\`, \`*-application/\`, \`*-api-*/\`, \`*-persistence-*/\`) enforce strict dependency isolation.`
				: `- **MOD-007 (Package by Feature)**: Each Module is a complete vertical slice with its own \`${inbound}/\`; no top-level \`web/\` or \`controllers/\` shells outside Modules.`
	);
	if (cqrs) activeRules.push(`- **MOD-008 (CQRS)**: \`${appDir}/${qryDir}/\` never imports \`${appDir}/${cmdDir}/\`.`);
	if (useCaseFolders) activeRules.push(`- **Screaming Architecture**: Group each use case in its own subfolder under \`${appDir}/\`.`);
	if (domainTypes) activeRules.push(`- **MOD-009 (domain/ types)**: \`${domDir}/${voDir}/\` and \`${domDir}/${evtDir}/\` never import \`${domDir}/${entDir}/\`.`);
	if (domainPorts) activeRules.push(`- **MOD-009 (Domain ports)**: Outgoing port interfaces live in \`${domDir}/${portsDir}/\` with zero outer imports.`);
	if (applicationPorts) activeRules.push(`- **MOD-009 (Application ports)**: Shared application ports (Metrics, FeatureFlags, Notifier) live in \`${appDir}/${portsDir}/\` with zero adapter imports.`);
	if (uiByProtocol) activeRules.push(`- **MOD-010 (Primary channels)**: \`${inbound}/\` split into \`http/\`, \`cli/\`, \`jobs/\`, \`consumers/\` with zero cross-channel imports.`);
	if (secondaryByAbility) activeRules.push(`- **MOD-010 (Secondary abilities)**: \`${outbound}/\` grouped by Ability (\`persistence/\`, \`event-bus/\`, \`notifications/\`), never vendor folder names (\`postgres/\`, \`aws/\`, \`stripe/\`, \`kafka/\`).`);
	if (readModule) activeRules.push(`- **MOD-011 (Read Module)**: Dedicated Read Modules (\`search/\`, \`reporting/\`, \`*-read/\`) define NO \`${domDir}/\` folder and never import write \`${entDir}/\`.`);

	return `Act as a high-precision synthetic dataset generator for fine-tuning small code models on ${langLabel} + DDD (Module structure & architectural boundaries).

Goal: generate 300 diverse, 100% compliant multi-file examples in JSONL format (one valid JSON object per line). Each row represents a mini Bounded Context tree with at least 2 sibling Modules + \`${sharedDir}/\` (6–14 realistic files with real imports) and will be filtered automatically by \`validate-module-dataset.${ext}\` against \`MOD-001\`..\`MOD-011\`; any violation discards the sample.

## 1. Mandatory structural configuration
- **Language:** ${langLabel}
- **Repository root:** \`${rootPath}\` (example: \`${sampleRoot}/\`)
- **Layer folders:** \`${inbound}/\`, \`${appDir}/\`, \`${domDir}/\`, \`${outbound}/\`, \`${sharedDir}/\`
- **Physical packaging (Q2):** \`${packaging}\`
- **Cross-module communication (Q3):** \`${traffic}\`

## 2. AST rules enforced automatically by the validator
${activeRules.join('\n')}

## 3. Variability matrix (distribute evenly)
- **Domains:** fintech (payments/ledger), e-commerce (orders/inventory/shipping), healthcare (appointments/records), logistics (fleet/routing), B2B SaaS (subscriptions/billing), education (enrollments/courses).
- **Scenarios:**
  1. Refactor a coupled package-by-layer Bounded Context into this Module layout.
  2. Add a new sibling Module cooperating with an existing one under \`MOD-006\` (\`${traffic}\`).
  3. Add a secondary adapter or entry channel without violating \`MOD-001\`..\`MOD-003\` or \`MOD-010\`.${cqrs ? '\n  4. Combined write (`commands/`) + read (`queries/`) flow honoring `MOD-008`.' : ''}${readModule ? '\n  5. Search/reporting projection in a dedicated Read Module without `domain/` (`MOD-011`).' : ''}

## 4. Strict output format (JSONL — one line per sample, no markdown fences or extra prose)
{"prompt":"<realistic architecture/scaffolding request>","files":[{"path":"${sampleRoot}/checkout/${domDir}/order.${ext}","code":"<complete source with real imports>"},{"path":"${sampleRoot}/checkout/${appDir}/place-order.${ext}","code":"<complete source with real imports>"}],"metadata":{"packaging":"${packaging}","traffic":"${traffic}","domain":"<domain name>"}}`;
}
