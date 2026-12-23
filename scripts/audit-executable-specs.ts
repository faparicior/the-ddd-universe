/**
 * Automated parity & integrity auditor for Executable Specs Studio (stations 01-10).
 *
 * Verifies:
 * 1. Runtime smoke test of Preview, Assistant Prompt, Dataset Prompt, CI ADR, and Standalone Filter
 *    across TS / PHP / Kotlin and EN / ES.
 * 2. Option-by-option form -> AST coverage matrix across all 6 test outputs (TS/PHP/Kotlin x CI/Standalone).
 * 3. Built `dist/` integrity: all `data-dddu-doc-link` hrefs and `#anchors` resolve (when `dist/` exists).
 *
 * Usage: npm run audit:specs
 */
import fs from 'node:fs';
import path from 'node:path';
import { ARCH_RULE_CATALOG } from '../src/utils/archRuleCatalog';
import type { BlueprintLanguage } from '../src/utils/architectureBlueprint';
import {
	generateModuleArchTest,
	generateModuleDatasetPrompt,
} from '../src/utils/moduleArchTestGenerator';
import {
	DEFAULT_VO_SPEC,
	generateVoArchTest,
	generateVoAssistantPrompt,
	generateVoDatasetPrompt,
	generateVoSignaturePreview,
} from '../src/utils/valueObjectSpecGenerator';
import {
	DEFAULT_ENTITY_SPEC,
	generateEntityArchTestTsArchUnit,
	generateEntityAssistantPrompt,
	generateEntityDatasetFilterScript,
	generateEntityDatasetPrompt,
	generateEntitySignaturePreview,
} from '../src/utils/entityAggregateSpecGenerator';
import {
	DEFAULT_DOMAIN_SERVICE_SPEC,
	generateDomainServiceArchTest,
	generateDomainServiceAssistantPrompt,
	generateDomainServiceDatasetFilter,
	generateDomainServiceDatasetPrompt,
	generateDomainServicePreview,
} from '../src/utils/domainServiceSpecGenerator';
import {
	DEFAULT_USE_CASE_SPEC,
	generateUseCaseArchTest,
	generateUseCaseAssistantPrompt,
	generateUseCaseDatasetFilter,
	generateUseCaseDatasetPrompt,
	generateUseCasePreview,
} from '../src/utils/useCaseSpecGenerator';
import {
	DEFAULT_EVENTS_SPEC,
	generateEventsArchTest,
	generateEventsAssistantPrompt,
	generateEventsDatasetPrompt,
	generateEventsPreview,
} from '../src/utils/eventsSpecGenerator';
import {
	DEFAULT_ERROR_HANDLING_SPEC,
	generateErrorHandlingArchTest,
	generateErrorHandlingAssistantPrompt,
	generateErrorHandlingDatasetPrompt,
	generateErrorHandlingPreview,
} from '../src/utils/errorHandlingSpecGenerator';
import {
	DEFAULT_PERSISTENCE_SPEC,
	generatePersistenceArchTest,
	generatePersistenceAssistantPrompt,
	generatePersistenceDatasetPrompt,
	generatePersistencePreview,
} from '../src/utils/persistenceSpecGenerator';
import {
	DEFAULT_OBSERVABILITY_SPEC,
	generateObservabilityArchTest,
	generateObservabilityAssistantPrompt,
	generateObservabilityDatasetPrompt,
	generateObservabilityPreview,
} from '../src/utils/observabilitySpecGenerator';
import {
	DEFAULT_ENTRY_POINTS_SPEC,
	generateEntryPointsArchTest,
	generateEntryPointsAssistantPrompt,
	generateEntryPointsDatasetPrompt,
	generateEntryPointsPreview,
} from '../src/utils/entryPointsSpecGenerator';

const LANGS: BlueprintLanguage[] = ['ts', 'php', 'kotlin'];
const MODES = ['ts-archunit', 'dataset-filter'] as const;
const UI_LANGS = ['en', 'es'] as const;

let failures = 0;

function assertCheck(label: string, output: string, rules: Array<[string, RegExp]>): void {
	const missing = rules.filter(([, re]) => !re.test(output)).map(([name]) => name);
	if (missing.length > 0) {
		failures += missing.length;
		console.error(`  FAIL ${label}: missing -> ${missing.join(', ')}`);
	}
}

function assertNonEmpty(label: string, output: string): void {
	if (!output || output.trim().length < 40) {
		failures++;
		console.error(`  FAIL ${label}: empty or too short output`);
	}
}

console.log('Auditing Executable Specs Studio (stations 01-10)...');

// ── 01 · Module ───────────────────────────────────────────────────────────────
for (const l of LANGS) {
	for (const ui of UI_LANGS) {
		assertNonEmpty(
			`01-module/${l}/${ui}/dataset-prompt`,
			generateModuleDatasetPrompt('ordering', 'hexagonal', l, ui, 'modular-monolith', {
				packaging: 'component',
				traffic: 'interface',
				cqrs: true,
				domainTypes: true,
				domainPorts: true,
				applicationPorts: true,
				uiByProtocol: true,
				secondaryByAbility: true,
				readModule: true,
			})
		);
	}
	for (const m of MODES) {
		const out = generateModuleArchTest('ordering', 'hexagonal', l, 'en', 'modular-monolith', false, {
			packaging: 'component',
			traffic: 'interface',
			cqrs: true,
			useCaseFolders: true,
			domainTypes: true,
			domainPorts: true,
			applicationPorts: true,
			uiByProtocol: true,
			secondaryByAbility: true,
			readModule: true,
			testMode: m,
		});
		assertCheck(`01-module/${l}/${m}`, out, [
			['MOD-001', /MOD-001/],
			['MOD-002', /MOD-002|MOD-001\.\.003/],
			['MOD-003', /MOD-003|MOD-001\.\.003/],
			['MOD-004(cycles)', /MOD-004/],
			['MOD-005(shared)', /MOD-005/],
			['MOD-006(sibling)', /MOD-006/],
			['MOD-007(component)', /MOD-007/],
			['MOD-008(cqrs)', /MOD-008/],
			['MOD-009(domainTypes)', /MOD-009/],
			['MOD-009(domainPorts)', /domain-ports|domainPorts|DomainPorts|domain.*ports/i],
			['MOD-009(appPorts)', /application-ports|applicationPorts|ApplicationPorts|application.*ports/i],
			['MOD-010(uiByProtocol)', /http.*cli|Http.*Cli|primary-channels|channels/i],
			['MOD-010(secondaryByAbility)', /postgres|Postgres/],
			['MOD-011(readModule)', /MOD-011/],
		]);
	}
}

// ── 02 · Value Objects ────────────────────────────────────────────────────────
const voCfg = {
	...DEFAULT_VO_SPEC,
	objectFreeze: true,
	stateAccess: 'primitives-too' as const,
	requireEquals: true,
	errorHandling: 'result' as const,
	inheritance: 'base-class' as const,
};
for (const l of LANGS) {
	for (const ui of UI_LANGS) {
		assertNonEmpty(`02-vo/${l}/${ui}/preview`, generateVoSignaturePreview(voCfg, ui, l));
		assertNonEmpty(`02-vo/${l}/${ui}/assistant`, generateVoAssistantPrompt(voCfg, ui, l));
		assertNonEmpty(`02-vo/${l}/${ui}/dataset`, generateVoDatasetPrompt(voCfg, ui, l));
	}
	for (const m of MODES) {
		assertCheck(`02-vo/${l}/${m}`, generateVoArchTest(voCfg, m, l), [
			['outerLayers', /PrimaryAdapters|primary-adapters|primaryadapters/i],
			['blockEntitiesRepos', /Entities|entities/],
			['privateCtor+factory', /create/],
			['immutability', /readonly|hasVarModifier/i],
			['toPrimitives', /toPrimitives/],
			['equals', /equals/],
			['errorHandling(result)', /Result|throw/i],
			['inheritance(base)', /ValueObject/],
		]);
		const voDomainErrCfg = {
			...DEFAULT_VO_SPEC,
			errorHandling: 'domain-error' as const,
			enforceErrorSuffix: true,
		};
		assertCheck(`02-vo/${l}/${m}(domain-error)`, generateVoArchTest(voDomainErrCfg, m, l), [
			['VO-007(rule)', /VO-007/],
			['VO-007(noGeneric)', /RangeError|InvalidArgumentException|IllegalArgumentException/],
			['VO-007(noResult)', /Result/],
			['VO-007(suffix)', /\*Error|endsWith\(['"]Error['"]\)|str_ends_with\([^,]+,\s*'Error'\)/],
		]);
	}
}

// ── 03 · Entities & Aggregates ────────────────────────────────────────────────
const entCfg = {
	...DEFAULT_ENTITY_SPEC,
	mutationStyle: 'immutable-return' as const,
	domainEvents: 'record-pull' as const,
	inheritance: 'standalone' as const,
	errorHandling: 'result' as const,
};
for (const l of LANGS) {
	for (const ui of UI_LANGS) {
		assertNonEmpty(`03-entities/${l}/${ui}/preview`, generateEntitySignaturePreview(entCfg, ui, l));
		assertNonEmpty(`03-entities/${l}/${ui}/assistant`, generateEntityAssistantPrompt(entCfg, ui, l));
		assertNonEmpty(`03-entities/${l}/${ui}/dataset`, generateEntityDatasetPrompt(entCfg, ui, l));
	}
	for (const m of MODES) {
		const out =
			m === 'ts-archunit'
				? generateEntityArchTestTsArchUnit(entCfg, 'en', l)
				: generateEntityDatasetFilterScript(entCfg, 'en', l);
		assertCheck(`03-entities/${l}/${m}`, out, [
			['ENT-001(outer)', /PrimaryAdapters|primary-adapters|primaryadapters/i],
			['ENT-003', /ENT-003/],
			['ENT-005(fromPrim)', /fromPrimitives/],
			['ENT-006', /ENT-006/],
			['ENT-007', /toPrimitives/],
			['ENT-008', /equals/],
			['ENT-009', /ENT-009/],
			['ENT-010', /ENT-010/],
			['ENT-011', /pullDomainEvents/],
		]);
		const entDomainErrCfg = {
			...DEFAULT_ENTITY_SPEC,
			errorHandling: 'domain-error' as const,
		};
		const entDomainOut =
			m === 'ts-archunit'
				? generateEntityArchTestTsArchUnit(entDomainErrCfg, 'en', l)
				: generateEntityDatasetFilterScript(entDomainErrCfg, 'en', l);
		assertCheck(`03-entities/${l}/${m}(domain-error)`, entDomainOut, [
			['ENT-010(noGeneric)', /RangeError|InvalidArgumentException|IllegalArgumentException/],
		]);
	}
}

// ── 04 · Domain Services ──────────────────────────────────────────────────────
const dsCfg = {
	...DEFAULT_DOMAIN_SERVICE_SPEC,
	repositoryAccess: 'read-only-ports' as const,
	folderLayout: 'services-and-policies' as const,
};
for (const l of LANGS) {
	for (const ui of UI_LANGS) {
		assertNonEmpty(`04-ds/${l}/${ui}/preview`, generateDomainServicePreview(dsCfg, ui, l));
		assertNonEmpty(`04-ds/${l}/${ui}/assistant`, generateDomainServiceAssistantPrompt(dsCfg, ui, l));
		assertNonEmpty(`04-ds/${l}/${ui}/dataset`, generateDomainServiceDatasetPrompt(dsCfg, ui, l));
	}
	for (const m of MODES) {
		const out =
			m === 'ts-archunit'
				? generateDomainServiceArchTest(dsCfg, 'en', l)
				: generateDomainServiceDatasetFilter(dsCfg, 'en', l);
		assertCheck(`04-ds/${l}/${m}`, out, [
			['DS-001(outer)', /PrimaryAdapters|primary-adapters|primaryadapters/i],
			['DS-001(policiesPure)', /Policies|policies/],
			['DS-002', /DS-002/],
			['DS-003', /DS-003/],
			['DS-004', /DS-004/],
		]);
	}
}

// ── 05 · Use Cases & CQRS ─────────────────────────────────────────────────────
const ucCfg = {
	...DEFAULT_USE_CASE_SPEC,
	commandReturnStyle: 'result' as const,
	transactionBoundary: 'bus-middleware' as const,
	queryReadStrategy: 'direct-read-model' as const,
	sharedCollaborators: 'legacy-whitelist' as const,
	legacyWhitelistClasses: 'LegacyHelper',
};
for (const l of LANGS) {
	for (const ui of UI_LANGS) {
		assertNonEmpty(`05-uc/${l}/${ui}/preview`, generateUseCasePreview(ucCfg, ui, l));
		assertNonEmpty(`05-uc/${l}/${ui}/assistant`, generateUseCaseAssistantPrompt(ucCfg, ui, l));
		assertNonEmpty(`05-uc/${l}/${ui}/dataset`, generateUseCaseDatasetPrompt(ucCfg, ui, l));
	}
	for (const m of MODES) {
		const out =
			m === 'ts-archunit'
				? generateUseCaseArchTest(ucCfg, 'en', l)
				: generateUseCaseDatasetFilter(ucCfg, 'en', l);
		assertCheck(`05-uc/${l}/${m}`, out, [
			['APP-001', /APP-001/],
			['APP-002', /APP-002/],
			['APP-003(whitelist)', /LegacyHelper/],
			['APP-004', /APP-004/],
			['APP-005', /APP-005/],
			['APP-006', /APP-006/],
			['APP-007', /APP-007/],
			['APP-008', /APP-008/],
		]);
	}
}

// ── 06 · Events & Reliability ─────────────────────────────────────────────────
const evCfg = {
	...DEFAULT_EVENTS_SPEC,
	eventSplit: 'separate-integration' as const,
	payloadStrategy: 'hybrid' as const,
	deliveryGuarantee: 'transactional-outbox' as const,
	payloadPrimitivesOnly: true,
	requireEventVersioning: true,
	fileNaming: 'kebab' as const,
	includeUnitTests: true,
};
for (const l of LANGS) {
	for (const ui of UI_LANGS) {
		assertNonEmpty(`06-ev/${l}/${ui}/preview`, generateEventsPreview(evCfg, ui, l));
		const ap = generateEventsAssistantPrompt(evCfg, ui, l);
		const dp = generateEventsDatasetPrompt(evCfg, ui, l);
		assertNonEmpty(`06-ev/${l}/${ui}/assistant`, ap);
		assertNonEmpty(`06-ev/${l}/${ui}/dataset`, dp);
		assertCheck(`06-ev/${l}/${ui}/assistant-runner`, ap, [['unitTestRunner', /Vitest|PHPUnit|JUnit 5/]]);
		assertCheck(`06-ev/${l}/${ui}/dataset-runner`, dp, [['unitTestRunner', /Vitest|PHPUnit|JUnit 5/]]);
	}
	for (const m of MODES) {
		const out = generateEventsArchTest({ ...evCfg, testMode: m }, 'en', l);
		const rules: Array<[string, RegExp]> = [
			['EVT-001(brokers)', /EVT-001/],
			['EVT-001(outer)', /PrimaryAdapters|primary-adapters|primaryadapters/i],
			['EVT-002(immutable)', /EVT-002/],
			['EVT-002(entities)', /Entities|entities/],
			['EVT-003(versioning)', /EVT-003/],
			['EVT-003(outside-domain)', /outsideDomain|outside domain|shouldNotBeNamed|must not live inside domain/i],
			['EVT-004(outbox)', /EVT-004/],
			['EVT-004(outbox-relay)', /OutboxRelay|outbox.*relay/i],
		];
		if (l === 'ts') rules.push(['EVT-000(naming)', /EVT-000/]);
		if (m === 'dataset-filter') {
			rules.push(['CLI(verified.jsonl)', /verified\.jsonl/]);
			if (l === 'ts') rules.push(['CLI(row.filePath)', /row\.filePath/]);
		}
		assertCheck(`06-ev/${l}/${m}`, out, rules);
	}
}

// ── 07 · Error Handling & Exceptions ──────────────────────────────────────────
const errCfg = {
	...DEFAULT_ERROR_HANDLING_SPEC,
	domainErrorStyle: 'domain-error' as const,
	infraTranslation: 'adapter-translates' as const,
	transportMapping: 'central-error-mapper' as const,
	forbidHttpStatusInDomain: true,
	requireErrorCode: true,
	fileNaming: 'kebab' as const,
	includeUnitTests: true,
};
for (const l of LANGS) {
	for (const ui of UI_LANGS) {
		assertNonEmpty(`07-err/${l}/${ui}/preview`, generateErrorHandlingPreview(errCfg, ui, l));
		const ap = generateErrorHandlingAssistantPrompt(errCfg, ui, l);
		const dp = generateErrorHandlingDatasetPrompt(errCfg, ui, l);
		assertNonEmpty(`07-err/${l}/${ui}/assistant`, ap);
		assertNonEmpty(`07-err/${l}/${ui}/dataset`, dp);
		assertCheck(`07-err/${l}/${ui}/assistant-runner`, ap, [['unitTestRunner', /Vitest|PHPUnit|JUnit 5/]]);
		assertCheck(`07-err/${l}/${ui}/dataset-runner`, dp, [['unitTestRunner', /Vitest|PHPUnit|JUnit 5/]]);
	}
	for (const m of MODES) {
		const out = generateErrorHandlingArchTest({ ...errCfg, testMode: m }, 'en', l);
		const rules: Array<[string, RegExp]> = [
			['ERR-001(httpStatus)', /ERR-001/],
			['ERR-002(drivers+outer)', /ERR-002/],
			['ERR-002(outer)', /PrimaryAdapters|primary-adapters|primaryadapters/i],
			['ERR-003(code)', /ERR-003/],
			['ERR-004(style)', /ERR-004/],
			['ERR-005(central-mapper)', /ERR-005/],
		];
		if (l === 'ts') rules.push(['ERR-000(naming)', /ERR-000/]);
		if (m === 'dataset-filter') {
			rules.push(['CLI(verified.jsonl)', /verified\.jsonl/]);
			if (l === 'ts') rules.push(['CLI(row.filePath)', /row\.filePath/]);
		}
		assertCheck(`07-err/${l}/${m}`, out, rules);
	}
}

// ── 08 · Persistence & Repositories ───────────────────────────────────────────
const perCfg = {
	...DEFAULT_PERSISTENCE_SPEC,
	repositoryPortLocation: 'domain-ports' as const,
	persistenceStrategy: 'sql-query-builder' as const,
	hydrationStyle: 'primitives-snapshot' as const,
	collectionContract: 'find-or-throw' as const,
	forbidOrmInDomain: true,
	enforceOneRepoPerAggregate: true,
	fileNaming: 'kebab' as const,
	includeUnitTests: true,
};
for (const l of LANGS) {
	for (const ui of UI_LANGS) {
		assertNonEmpty(`08-per/${l}/${ui}/preview`, generatePersistencePreview(perCfg, ui, l));
		const ap = generatePersistenceAssistantPrompt(perCfg, ui, l);
		const dp = generatePersistenceDatasetPrompt(perCfg, ui, l);
		assertNonEmpty(`08-per/${l}/${ui}/assistant`, ap);
		assertNonEmpty(`08-per/${l}/${ui}/dataset`, dp);
		assertCheck(`08-per/${l}/${ui}/assistant-runner`, ap, [['unitTestRunner', /Vitest|PHPUnit|JUnit 5/]]);
		assertCheck(`08-per/${l}/${ui}/dataset-runner`, dp, [['unitTestRunner', /Vitest|PHPUnit|JUnit 5/]]);
	}
	for (const m of MODES) {
		const out = generatePersistenceArchTest({ ...perCfg, testMode: m }, 'en', l);
		const rules: Array<[string, RegExp]> = [
			['PER-001(orm)', /PER-001/],
			['PER-002(port)', /PER-002/],
			['PER-003(location)', /PER-003/],
			['PER-004(contract)', /PER-004/],
			['PER-005(hydration)', /PER-005/],
			['PER-005(executable)', /fromPrimitives/],
		];
		if (l === 'ts') rules.push(['PER-000(naming)', /PER-000/]);
		if (m === 'dataset-filter') {
			rules.push(['CLI(verified.jsonl)', /verified\.jsonl/]);
			if (l === 'ts') rules.push(['CLI(row.filePath)', /row\.filePath/]);
		}
		assertCheck(`08-per/${l}/${m}`, out, rules);
	}
}

// ── 09 · Observability & Runtime Control ──────────────────────────────────────
const obsCfg = {
	...DEFAULT_OBSERVABILITY_SPEC,
	featureFlagsStyle: 'edge-only' as const,
	metricsStyle: 'events-only' as const,
	traceEnvelope: 'otel-only' as const,
	forbidSdksInCore: true,
	fileNaming: 'kebab' as const,
	includeUnitTests: true,
};
for (const l of LANGS) {
	for (const ui of UI_LANGS) {
		assertNonEmpty(`09-obs/${l}/${ui}/preview`, generateObservabilityPreview(obsCfg, ui, l));
		const ap = generateObservabilityAssistantPrompt(obsCfg, ui, l);
		const dp = generateObservabilityDatasetPrompt(obsCfg, ui, l);
		assertNonEmpty(`09-obs/${l}/${ui}/assistant`, ap);
		assertNonEmpty(`09-obs/${l}/${ui}/dataset`, dp);
		assertCheck(`09-obs/${l}/${ui}/assistant-runner`, ap, [['unitTestRunner', /Vitest|PHPUnit|JUnit 5/]]);
		assertCheck(`09-obs/${l}/${ui}/dataset-runner`, dp, [['unitTestRunner', /Vitest|PHPUnit|JUnit 5/]]);
	}
	for (const m of MODES) {
		const out = generateObservabilityArchTest({ ...obsCfg, testMode: m }, 'en', l);
		const rules: Array<[string, RegExp]> = [
			['OBS-001(sdks)', /OBS-001/],
			['OBS-002(tracing)', /OBS-002/],
			['OBS-003(flags)', /OBS-003/],
			['OBS-004(metrics)', /OBS-004/],
		];
		if (l === 'ts') rules.push(['OBS-000(naming)', /OBS-000/]);
		if (m === 'dataset-filter') {
			rules.push(['CLI(verified.jsonl)', /verified\.jsonl/]);
			if (l === 'ts') rules.push(['CLI(row.filePath)', /row\.filePath/]);
		}
		assertCheck(`09-obs/${l}/${m}`, out, rules);
	}
}

// ── 10 · Entry Points (Primary Adapters) ──────────────────────────────────────
const epCfg = {
	...DEFAULT_ENTRY_POINTS_SPEC,
	dispatchStyle: 'command-query-bus' as const,
	inputValidation: 'schema-at-edge' as const,
	consumerIdempotency: 'inbox-dedup-table' as const,
	forbidSecondaryInPrimary: true,
	fileNaming: 'kebab' as const,
	includeUnitTests: true,
};
for (const l of LANGS) {
	for (const ui of UI_LANGS) {
		assertNonEmpty(`10-ep/${l}/${ui}/preview`, generateEntryPointsPreview(epCfg, ui, l));
		const ap = generateEntryPointsAssistantPrompt(epCfg, ui, l);
		const dp = generateEntryPointsDatasetPrompt(epCfg, ui, l);
		assertNonEmpty(`10-ep/${l}/${ui}/assistant`, ap);
		assertNonEmpty(`10-ep/${l}/${ui}/dataset`, dp);
		assertCheck(`10-ep/${l}/${ui}/assistant-runner`, ap, [['unitTestRunner', /Vitest|PHPUnit|JUnit 5/]]);
		assertCheck(`10-ep/${l}/${ui}/dataset-runner`, dp, [['unitTestRunner', /Vitest|PHPUnit|JUnit 5/]]);
	}
	for (const m of MODES) {
		const out = generateEntryPointsArchTest({ ...epCfg, testMode: m }, 'en', l);
		const rules: Array<[string, RegExp]> = [
			['EP-001(secondary)', /EP-001/],
			['EP-002(domain)', /EP-002/],
			['EP-003(dispatch)', /EP-003/],
			['EP-004(inbox)', /EP-004/],
		];
		if (l === 'ts') rules.push(['EP-000(naming)', /EP-000/]);
		if (m === 'dataset-filter') {
			rules.push(['CLI(verified.jsonl)', /verified\.jsonl/]);
			if (l === 'ts') rules.push(['CLI(row.filePath)', /row\.filePath/]);
		}
		assertCheck(`10-ep/${l}/${m}`, out, rules);
	}
}

// ── Bidirectional Catalog <-> Generators Rule ID sync check ───────────────────
const catalogIds = new Set(ARCH_RULE_CATALOG.map((r) => r.id));
const utilsDir = path.resolve('src/utils');
const generatorIds = new Set<string>();
for (const file of fs.readdirSync(utilsDir)) {
	if (!file.endsWith('Generator.ts')) continue;
	const src = fs.readFileSync(path.join(utilsDir, file), 'utf8');
	for (const m of src.matchAll(/\b((?:MOD|VO|ENT|DS|APP|EVT|ERR|PER|OBS|EP)-\d{3})\b/g)) {
		generatorIds.add(m[1]);
	}
}
const missingInGenerators = [...catalogIds].filter((id) => !generatorIds.has(id)).sort();
const missingInCatalog = [...generatorIds].filter((id) => !catalogIds.has(id)).sort();
if (missingInGenerators.length > 0) {
	failures += missingInGenerators.length;
	console.error(`  FAIL catalog-sync: in ARCH_RULE_CATALOG only (not emitted by generators) -> ${missingInGenerators.join(', ')}`);
}
if (missingInCatalog.length > 0) {
	failures += missingInCatalog.length;
	console.error(`  FAIL catalog-sync: emitted by generators only (missing in ARCH_RULE_CATALOG) -> ${missingInCatalog.join(', ')}`);
}

// ── Built dist/ doc-link & catalog anchor check (if dist/ exists) ─────────────
const distDir = path.resolve('dist');
let checkedLinks = 0;
let checkedCatalogAnchors = 0;
if (fs.existsSync(distDir)) {
	for (const rule of ARCH_RULE_CATALOG) {
		for (const prefix of ['07-ai-ddd/executable-specs', 'es/07-ai-ddd/executable-specs']) {
			const htmlPath = path.join(distDir, prefix, rule.stationSlug, 'index.html');
			if (!fs.existsSync(htmlPath)) continue;
			checkedCatalogAnchors++;
			const html = fs.readFileSync(htmlPath, 'utf8');
			if (!html.includes(`id="${rule.anchor}"`)) {
				failures++;
				console.error(`  FAIL catalog-anchor missing: ${rule.id} -> ${prefix}/${rule.stationSlug}/#${rule.anchor}`);
			}
		}
	}
	for (const rel of ['07-ai-ddd/executable-specs', 'es/07-ai-ddd/executable-specs']) {
		const dir = path.join(distDir, rel);
		if (!fs.existsSync(dir)) continue;
		for (const entry of fs.readdirSync(dir)) {
			const htmlPath = path.join(dir, entry, 'index.html');
			if (!fs.existsSync(htmlPath)) continue;
			const html = fs.readFileSync(htmlPath, 'utf8');
			const re = /<a\s+href="([^"]+)"[^>]*data-dddu-doc-link/g;
			let m: RegExpExecArray | null;
			while ((m = re.exec(html))) {
				checkedLinks++;
				const href = m[1];
				const [rawPath, hash] = href.split('#');
				const targetHtml = path.join(distDir, rawPath.replace(/^\//, ''), 'index.html');
				if (!fs.existsSync(targetHtml)) {
					failures++;
					console.error(`  FAIL doc-link missing page: ${rel}/${entry} -> ${href}`);
					continue;
				}
				if (hash) {
					const targetContent = fs.readFileSync(targetHtml, 'utf8');
					const decoded = decodeURIComponent(hash);
					if (!targetContent.includes(`id="${decoded}"`) && !targetContent.includes(`id="${hash}"`)) {
						failures++;
						console.error(`  FAIL doc-link missing anchor: ${rel}/${entry} -> ${href}`);
					}
				}
			}
		}
	}
}

if (failures > 0) {
	console.error(`\nAudit FAILED with ${failures} issue(s).`);
	process.exit(1);
}

console.log(
	`Audit PASSED: 10 converged stations x 3 languages x 2 modes (60/60 cells, 0 missing) + ${catalogIds.size}/${generatorIds.size} catalog rules synced` +
		(checkedLinks > 0 ? ` + ${checkedLinks} doc links & ${checkedCatalogAnchors} catalog anchors verified in dist/.` : '.')
);
