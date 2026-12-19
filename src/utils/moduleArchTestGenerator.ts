import {
	formatFolderName,
	type BlueprintLanguage,
	type OuterFolderNaming,
	type RepoLayout,
} from './architectureBlueprint';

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

export function moduleArchFilename(codeLang: BlueprintLanguage = 'ts'): string {
	if (codeLang === 'php') return 'ModuleBoundariesArchTest.php';
	if (codeLang === 'kotlin') return 'ModuleBoundariesArchTest.kt';
	return 'module-boundaries.arch.test.ts';
}

export function generateModuleArchTest(
	bc: string,
	outerNaming: OuterFolderNaming,
	codeLang: BlueprintLanguage = 'ts',
	uiLang: string = 'en',
	strictPrimaryAdapters: boolean = false,
	repoLayout: RepoLayout = 'modular-monolith',
	scopeArchTestsToBc: boolean = false
): string {
	const es = uiLang === 'es';
	const bcDir = formatFolderName(bc || 'ordering', codeLang);
	const domDir = formatFolderName('domain', codeLang);
	const appDir = formatFolderName('application', codeLang);
	const { inbound, outbound } = outerDirs(outerNaming, codeLang);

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
	const scopeTitle =
		scopeArchTestsToBc && repoLayout !== 'single-service'
			? `${bcDir}/`
			: repoLayout === 'monorepo'
				? 'packages/*/src/'
				: 'src/';

	if (codeLang === 'php') {
		const inboundForbidden = strictPrimaryAdapters
			? `Selector::inNamespace('/\\\\(${domDir}|${outbound})\\\\/'),`
			: `Selector::inNamespace('/\\\\${outbound}\\\\/'),`;
		const inboundReason = strictPrimaryAdapters
			? 'MOD-003: Strict CQRS — Primary adapters depend only on Application (Commands/Queries/Responses), never Domain or Secondary adapters.'
			: 'MOD-003: Primary adapters must go through Application use cases, never Secondary adapters directly.';
		return `<?php
// tests/Architecture/ModuleBoundariesArchTest.php
// ${es ? 'ADR ejecutable de capas hexagonales y aislamiento entre Modules (PHPat / PHPStan)' : 'Executable ADR for hexagonal layers & Module isolation (PHPat / PHPStan)'}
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
                ${inboundForbidden}
            )
            ->because('${inboundReason}');
    }
}
`;
	}

	if (codeLang === 'kotlin') {
		const primaryRule = strictPrimaryAdapters
			? 'primaryAdapters.dependsOn(application)'
			: 'primaryAdapters.dependsOn(application, domain)';
		return `// src/test/kotlin/com/acme/architecture/ModuleBoundariesArchTest.kt
// ${es ? 'ADR ejecutable de capas hexagonales y aislamiento entre Modules (Konsist + JUnit 5)' : 'Executable ADR for hexagonal layers & Module isolation (Konsist + JUnit 5)'}
package com.acme.architecture

import com.lemonappdev.konsist.api.Konsist
import com.lemonappdev.konsist.api.architecture.KoArchitectureCreator.assertArchitecture
import com.lemonappdev.konsist.api.architecture.Layer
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
            ${primaryRule}
            secondaryAdapters.dependsOn(domain, application)
        }
    }
}
`;
	}

	const tsInboundPattern = strictPrimaryAdapters
		? `${tsPrefix}/(${domDir}|${outbound})/**`
		: `${tsPrefix}/${outbound}/**`;
	const tsInboundTitle = strictPrimaryAdapters
		? `MOD-003: Strict CQRS — Primary adapters (${inbound}/) depend only on Application (never ${domDir}/ or ${outbound}/)`
		: `MOD-003: Primary adapters (${inbound}/) never import Secondary adapters (${outbound}/) directly`;

	return `// tests/unit/architecture/module-boundaries.arch.test.ts
// ${es ? 'ADR ejecutable de capas hexagonales y aislamiento entre Modules (@nielspeter/ts-archunit + Vitest)' : 'Executable ADR for hexagonal layers & Module isolation (@nielspeter/ts-archunit + Vitest)'}
import { describe, it, expect } from 'vitest';
import { filesOfProject } from '@nielspeter/ts-archunit';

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

  it('${tsInboundTitle}', async () => {
    const rule = filesOfProject()
      .matchingPattern('${tsPrefix}/${inbound}/**')
      .shouldNot()
      .dependOnFiles()
      .matchingPattern('${tsInboundPattern}');

    await expect(rule).toPassAsync();
  });

  it('MOD-004: Zero circular dependencies across modules', async () => {
    const rule = filesOfProject()
      .matchingPattern('${tsPrefix}')
      .should()
      .beFreeOfCycles();

    await expect(rule).toPassAsync();
  });
});
`;
}
