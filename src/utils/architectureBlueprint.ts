/**
 * Shared client-side Architecture Blueprint store (localStorage, versioned).
 *
 * Each interactive DDD questionnaire/builder owns its own slice (e.g. `module`,
 * `boundedContext`, `valueObject`). Downstream builders can inherit defaults
 * from upstream slices while letting the user override any field explicitly.
 * A future Blueprint Dashboard can read the same JSON object to audit
 * cross-card consistency and export a full ADR + architecture test bundle.
 */

export const BLUEPRINT_STORAGE_KEY = 'dddu.blueprint.v1';

export type BlueprintLanguage = 'ts' | 'php' | 'kotlin';

export type OuterFolderNaming = 'hexagonal' | 'ddd-layers' | 'driving-driven' | 'inbound-outbound';

export type RepoLayout = 'modular-monolith' | 'monorepo' | 'single-service';

export interface BoundedContextBlueprint {
	name?: string;
	classification?: 'core' | 'supporting' | 'generic';
	updatedAt?: string;
}

export interface ModuleBlueprint {
	bc: string;
	repoLayout?: RepoLayout;
	scopeArchTestsToBc?: boolean;
	outerNaming?: OuterFolderNaming;
	model: 'aggregate' | 'capability';
	packaging: 'feature' | 'component' | 'hexagonal';
	traffic: 'events' | 'interface';
	enforcement: 'archtests' | 'build';
	cqrs: boolean;
	useCaseFolders: boolean;
	domainTypes: boolean;
	domainPorts?: boolean;
	applicationPorts?: boolean;
	strictPrimaryAdapters?: boolean;
	uiByProtocol?: boolean;
	secondaryByAbility?: boolean;
	readModule?: boolean;
	updatedAt?: string;
}

export interface ValueObjectBlueprint {
	folderGlob: string;
	folderCustom: boolean;
	fileNaming: 'kebab' | 'kebab-vo' | 'pascal';
	blockEntitiesRepos: boolean;
	enforceErrorSuffix: boolean;
	exceptionsFolder: string;
	construction: 'private-factory' | 'public-ctor';
	factories: string[];
	objectFreeze: boolean;
	stateAccess: 'value-or-semantic' | 'primitives-too';
	requireEquals: boolean;
	errorHandling: 'domain-error' | 'result';
	inheritance: 'standalone' | 'base-class';
	primitives: string[];
	promptStyles: string[];
	includeUnitTests: boolean;
	datasetSize: string;
	testMode: 'ts-archunit' | 'dataset-filter';
	updatedAt?: string;
}

export interface EntityAggregateBlueprint {
	folderGlob: string;
	folderCustom: boolean;
	fileNaming: 'kebab' | 'kebab-entity' | 'pascal';
	blockInfraApp: boolean;
	noRawPrimitives: boolean;
	idStrategy: 'uuid-v7' | 'uuid-v4' | 'ulid' | 'custom-id';
	exceptionsFolder: string;
	eventsFolder: string;
	valueObjectsFolder: string;
	construction: 'private-factory' | 'public-ctor';
	mutationStyle: 'behavior-methods' | 'immutable-return';
	domainEvents: 'record-pull' | 'return-events' | 'none';
	inheritance: 'aggregate-root-base' | 'standalone';
	errorHandling: 'domain-error' | 'result';
	requireToPrimitives: boolean;
	requireIdEquals: boolean;
	scenarios: string[];
	promptStyles: string[];
	includeUnitTests: boolean;
	datasetSize: string;
	testMode: 'ts-archunit' | 'dataset-filter';
	updatedAt?: string;
}

export interface DomainServiceBlueprint {
	folderGlob: string;
	folderCustom: boolean;
	folderLayout: 'services-only' | 'services-and-policies';
	repositoryAccess: 'pure-no-repos' | 'read-ports-only';
	requireStateless: boolean;
	forbidPersistenceAndBus: boolean;
	namingSuffixes: string[];
	fileNaming: 'kebab' | 'pascal';
	includeUnitTests: boolean;
	datasetSize: string;
	testMode: 'ts-archunit' | 'dataset-filter';
	updatedAt?: string;
}

export interface UseCaseCqrsBlueprint {
	folderGlob: string;
	folderCustom: boolean;
	entryMethodName: 'execute' | 'handle' | '__invoke';
	commandReturnStyle: 'void' | 'id-only' | 'result-wrapper';
	transactionBoundary: 'use-case' | 'bus-middleware' | 'unit-of-work';
	queryReadStrategy: 'direct-read-model' | 'repository-port';
	sharedCollaborators: 'forbidden' | 'legacy-whitelist';
	legacyWhitelistClasses: string;
	fileNaming: 'kebab' | 'pascal';
	includeUnitTests: boolean;
	datasetSize: string;
	testMode: 'ts-archunit' | 'dataset-filter';
	updatedAt?: string;
}

export interface ObservabilityBlueprint {
	folderGlob: string;
	folderCustom: boolean;
	featureFlagsStyle: 'application-port' | 'edge-only';
	metricsStyle: 'application-port-sync-and-events' | 'events-only' | 'none';
	traceEnvelope: 'message-envelope' | 'otel-only';
	forbidSdksInCore: boolean;
	fileNaming: 'kebab' | 'pascal';
	includeUnitTests: boolean;
	datasetSize: string;
	testMode: 'ts-archunit' | 'dataset-filter';
	updatedAt?: string;
}

export interface EventsReliabilityBlueprint {
	folderGlob: string;
	folderCustom: boolean;
	eventSplit: 'separate-integration' | 'domain-only';
	payloadStrategy: 'slim-event' | 'full-event' | 'hybrid';
	deliveryGuarantee: 'transactional-outbox' | 'post-commit-best-effort';
	payloadPrimitivesOnly: boolean;
	requireEventVersioning: boolean;
	fileNaming: 'kebab' | 'pascal';
	includeUnitTests: boolean;
	datasetSize: string;
	testMode: 'ts-archunit' | 'dataset-filter';
	updatedAt?: string;
}

export interface ErrorHandlingBlueprint {
	folderGlob: string;
	folderCustom: boolean;
	domainErrorStyle: 'domain-error' | 'result';
	infraTranslation: 'adapter-translates' | 'let-crash-technical';
	transportMapping: 'central-error-mapper' | 'controller-try-catch';
	forbidHttpStatusInDomain: boolean;
	requireErrorCode: boolean;
	fileNaming: 'kebab' | 'pascal';
	includeUnitTests: boolean;
	datasetSize: string;
	testMode: 'ts-archunit' | 'dataset-filter';
	updatedAt?: string;
}

export interface PersistenceBlueprint {
	folderGlob: string;
	folderCustom: boolean;
	repositoryPortLocation: 'domain-root' | 'domain-ports';
	persistenceStrategy: 'sql-query-builder' | 'orm-mapped-model' | 'nosql-document' | 'key-value-cache';
	hydrationStyle: 'primitives-snapshot' | 'dedicated-mapper';
	collectionContract: 'find-or-null' | 'find-or-throw';
	forbidOrmInDomain: boolean;
	enforceOneRepoPerAggregate: boolean;
	fileNaming: 'kebab' | 'pascal';
	includeUnitTests: boolean;
	datasetSize: string;
	testMode: 'ts-archunit' | 'dataset-filter';
	updatedAt?: string;
}

export interface EntryPointsBlueprint {
	folderGlob: string;
	folderCustom: boolean;
	dispatchStyle: 'direct-use-case' | 'command-query-bus';
	inputValidation: 'schema-at-edge' | 'domain-only';
	consumerIdempotency: 'inbox-dedup-table' | 'idempotent-handler';
	strictCqrsBoundary: boolean;
	forbidSecondaryInPrimary: boolean;
	fileNaming: 'kebab' | 'pascal';
	includeUnitTests: boolean;
	datasetSize: string;
	testMode: 'ts-archunit' | 'dataset-filter';
	updatedAt?: string;
}

export interface ArchitectureBlueprint {
	version: 1;
	language?: BlueprintLanguage;
	boundedContext?: BoundedContextBlueprint;
	module?: ModuleBlueprint;
	valueObject?: ValueObjectBlueprint;
	entityAggregate?: EntityAggregateBlueprint;
	domainService?: DomainServiceBlueprint;
	useCaseCqrs?: UseCaseCqrsBlueprint;
	observability?: ObservabilityBlueprint;
	eventsReliability?: EventsReliabilityBlueprint;
	errorHandling?: ErrorHandlingBlueprint;
	persistence?: PersistenceBlueprint;
	entryPoints?: EntryPointsBlueprint;
}

function emptyBlueprint(): ArchitectureBlueprint {
	return { version: 1 };
}

export function formatFolderName(kebab: string, lang: BlueprintLanguage): string {
	if (lang === 'php') {
		return kebab
			.split('-')
			.filter(Boolean)
			.map((p) => p.charAt(0).toUpperCase() + p.slice(1))
			.join('');
	}
	if (lang === 'kotlin') {
		return kebab.replace(/-/g, '').toLowerCase();
	}
	return kebab;
}

export function readBlueprint(): ArchitectureBlueprint {
	if (typeof window === 'undefined') return emptyBlueprint();
	try {
		const raw = window.localStorage.getItem(BLUEPRINT_STORAGE_KEY);
		if (!raw) return emptyBlueprint();
		const parsed = JSON.parse(raw) as Partial<ArchitectureBlueprint>;
		if (!parsed || parsed.version !== 1) return emptyBlueprint();
		return { version: 1, ...parsed };
	} catch {
		return emptyBlueprint();
	}
}

function writeBlueprint(bp: ArchitectureBlueprint): void {
	if (typeof window === 'undefined') return;
	try {
		window.localStorage.setItem(BLUEPRINT_STORAGE_KEY, JSON.stringify(bp));
		window.dispatchEvent(new CustomEvent('dddu:blueprint-updated', { detail: bp }));
	} catch {
		// Ignore storage quota or private-mode errors gracefully.
	}
}

export function updateBlueprintLanguage(language: BlueprintLanguage): ArchitectureBlueprint {
	const current = readBlueprint();
	const next: ArchitectureBlueprint = {
		...current,
		version: 1,
		language,
	};
	writeBlueprint(next);
	return next;
}

export type BlueprintSliceKey =
	| 'boundedContext'
	| 'module'
	| 'valueObject'
	| 'entityAggregate'
	| 'domainService'
	| 'useCaseCqrs'
	| 'observability'
	| 'eventsReliability'
	| 'errorHandling'
	| 'persistence'
	| 'entryPoints';

export function updateBlueprintSlice<K extends BlueprintSliceKey>(
	key: K,
	value: NonNullable<ArchitectureBlueprint[K]>
): ArchitectureBlueprint {
	const current = readBlueprint();
	const next: ArchitectureBlueprint = {
		...current,
		version: 1,
		[key]: { ...value, updatedAt: new Date().toISOString() },
	};
	writeBlueprint(next);
	return next;
}

export function clearBlueprintSlice<K extends BlueprintSliceKey>(
	key: K
): ArchitectureBlueprint {
	const current = readBlueprint();
	const next: ArchitectureBlueprint = { ...current, version: 1 };
	delete next[key];
	writeBlueprint(next);
	return next;
}

export function buildLayerGlob(
	mod: ModuleBlueprint | undefined,
	language: BlueprintLanguage,
	layerSegments: string[]
): string {
	const subPath = layerSegments.map((s) => formatFolderName(s, language)).join('/');
	const layout: RepoLayout = mod?.repoLayout ?? 'modular-monolith';
	const scopeToBc = Boolean(mod?.scopeArchTestsToBc);
	const bc = formatFolderName(mod?.bc || 'ordering', language);

	if (layout === 'single-service') {
		return `src/**/${subPath}/**`;
	}
	if (layout === 'monorepo') {
		return scopeToBc
			? `packages/${bc}/src/**/${subPath}/**`
			: `packages/*/src/**/${subPath}/**`;
	}
	// modular-monolith (default)
	return scopeToBc ? `src/${bc}/**/${subPath}/**` : `src/**/${subPath}/**`;
}

export interface DerivedValueObjectContext {
	inheritedFromModule: boolean;
	language: BlueprintLanguage;
	bcName: string | null;
	domainTypes: boolean;
	folderGlob: string;
	exceptionsFolder: string;
	summary: string;
}

export function deriveValueObjectContext(bp: ArchitectureBlueprint): DerivedValueObjectContext {
	const language: BlueprintLanguage = bp.language ?? 'ts';
	const mod = bp.module;
	const domainDir = formatFolderName('domain', language);
	const voDir = formatFolderName('value-objects', language);
	const excDir = formatFolderName('exceptions', language);

	if (!mod) {
		return {
			inheritedFromModule: false,
			language,
			bcName: bp.boundedContext?.name ?? null,
			domainTypes: true,
			folderGlob: buildLayerGlob(undefined, language, ['domain', 'value-objects']),
			exceptionsFolder: `../${excDir}/`,
			summary: '',
		};
	}

	const bc = formatFolderName(mod.bc || 'ordering', language);
	const folderGlob = mod.domainTypes
		? buildLayerGlob(mod, language, ['domain', 'value-objects'])
		: buildLayerGlob(mod, language, ['domain']);
	const exceptionsFolder = mod.domainTypes ? `../${excDir}/` : './';
	const scopeLabel = mod.scopeArchTestsToBc ? `${bc}/` : (mod.repoLayout === 'monorepo' ? 'packages/*/' : 'src/*');

	return {
		inheritedFromModule: true,
		language,
		bcName: bc,
		domainTypes: mod.domainTypes,
		folderGlob,
		exceptionsFolder,
		summary: `${scopeLabel} · ${mod.domainTypes ? `${domainDir}/${voDir}/` : `${domainDir}/ (flat)`}`,
	};
}

export interface DerivedEntityAggregateContext {
	inheritedFromModule: boolean;
	inheritedFromVo: boolean;
	language: BlueprintLanguage;
	bcName: string | null;
	domainTypes: boolean;
	folderGlob: string;
	exceptionsFolder: string;
	eventsFolder: string;
	valueObjectsFolder: string;
	fileNaming: 'kebab' | 'kebab-entity' | 'pascal';
	construction: 'private-factory' | 'public-ctor';
	errorHandling: 'domain-error' | 'result';
	summary: string;
}

export function deriveEntityAggregateContext(bp: ArchitectureBlueprint): DerivedEntityAggregateContext {
	const language: BlueprintLanguage = bp.language ?? 'ts';
	const mod = bp.module;
	const vo = bp.valueObject;
	const domainDir = formatFolderName('domain', language);
	const entDir = formatFolderName('entities', language);
	const voDir = formatFolderName('value-objects', language);
	const excDir = formatFolderName('exceptions', language);
	const evtDir = formatFolderName('events', language);

	const voNaming: 'kebab' | 'kebab-entity' | 'pascal' =
		vo?.fileNaming === 'pascal' ? 'pascal' : vo?.fileNaming === 'kebab-vo' ? 'kebab-entity' : 'kebab';
	const construction = vo?.construction ?? 'private-factory';
	const errorHandling = vo?.errorHandling ?? 'domain-error';

	if (!mod) {
		return {
			inheritedFromModule: false,
			inheritedFromVo: Boolean(vo),
			language,
			bcName: bp.boundedContext?.name ?? null,
			domainTypes: true,
			folderGlob: buildLayerGlob(undefined, language, ['domain', 'entities']),
			exceptionsFolder: `../${excDir}/`,
			eventsFolder: `../${evtDir}/`,
			valueObjectsFolder: `../${voDir}/`,
			fileNaming: voNaming,
			construction,
			errorHandling,
			summary: vo ? `Value Objects: ${vo.construction} · ${vo.errorHandling}` : '',
		};
	}

	const bc = formatFolderName(mod.bc || 'ordering', language);
	const folderGlob = mod.domainTypes
		? buildLayerGlob(mod, language, ['domain', 'entities'])
		: buildLayerGlob(mod, language, ['domain']);
	const exceptionsFolder = mod.domainTypes ? `../${excDir}/` : './';
	const eventsFolder = mod.domainTypes ? `../${evtDir}/` : './';
	const valueObjectsFolder = mod.domainTypes ? `../${voDir}/` : './';
	const scopeLabel = mod.scopeArchTestsToBc ? `${bc}/` : (mod.repoLayout === 'monorepo' ? 'packages/*/' : 'src/*');

	const summaryParts = [
		`${scopeLabel} · ${mod.domainTypes ? `${domainDir}/${entDir}/` : `${domainDir}/ (flat)`}`,
		vo ? `VO: ${vo.construction}, ${vo.errorHandling}` : '',
	].filter(Boolean);

	return {
		inheritedFromModule: true,
		inheritedFromVo: Boolean(vo),
		language,
		bcName: bc,
		domainTypes: mod.domainTypes,
		folderGlob,
		exceptionsFolder,
		eventsFolder,
		valueObjectsFolder,
		fileNaming: voNaming,
		construction,
		errorHandling,
		summary: summaryParts.join(' · '),
	};
}

export interface DerivedDomainServiceContext {
	inheritedFromModule: boolean;
	language: BlueprintLanguage;
	bcName: string | null;
	domainTypes: boolean;
	folderGlob: string;
	fileNaming: 'kebab' | 'pascal';
	summary: string;
}

export function deriveDomainServiceContext(bp: ArchitectureBlueprint): DerivedDomainServiceContext {
	const language: BlueprintLanguage = bp.language ?? 'ts';
	const mod = bp.module;
	const vo = bp.valueObject;
	const domainDir = formatFolderName('domain', language);
	const svcDir = formatFolderName('services', language);
	const fileNaming: 'kebab' | 'pascal' = vo?.fileNaming === 'pascal' ? 'pascal' : 'kebab';

	if (!mod) {
		return {
			inheritedFromModule: false,
			language,
			bcName: bp.boundedContext?.name ?? null,
			domainTypes: true,
			folderGlob: buildLayerGlob(undefined, language, ['domain', 'services']),
			fileNaming,
			summary: '',
		};
	}

	const bc = formatFolderName(mod.bc || 'ordering', language);
	const folderGlob = mod.domainTypes
		? buildLayerGlob(mod, language, ['domain', 'services'])
		: buildLayerGlob(mod, language, ['domain']);
	const scopeLabel = mod.scopeArchTestsToBc ? `${bc}/` : (mod.repoLayout === 'monorepo' ? 'packages/*/' : 'src/*');

	return {
		inheritedFromModule: true,
		language,
		bcName: bc,
		domainTypes: mod.domainTypes,
		folderGlob,
		fileNaming,
		summary: `${scopeLabel} · ${mod.domainTypes ? `${domainDir}/${svcDir}/` : `${domainDir}/ (flat)`}`,
	};
}

export interface DerivedUseCaseCqrsContext {
	inheritedFromModule: boolean;
	language: BlueprintLanguage;
	bcName: string | null;
	cqrs: boolean;
	useCaseFolders: boolean;
	folderGlob: string;
	fileNaming: 'kebab' | 'pascal';
	summary: string;
}

export function deriveUseCaseCqrsContext(bp: ArchitectureBlueprint): DerivedUseCaseCqrsContext {
	const language: BlueprintLanguage = bp.language ?? 'ts';
	const mod = bp.module;
	const vo = bp.valueObject;
	const appDir = formatFolderName('application', language);
	const fileNaming: 'kebab' | 'pascal' = vo?.fileNaming === 'pascal' ? 'pascal' : 'kebab';

	if (!mod) {
		return {
			inheritedFromModule: false,
			language,
			bcName: bp.boundedContext?.name ?? null,
			cqrs: true,
			useCaseFolders: true,
			folderGlob: buildLayerGlob(undefined, language, ['application']),
			fileNaming,
			summary: '',
		};
	}

	const bc = formatFolderName(mod.bc || 'ordering', language);
	const folderGlob = buildLayerGlob(mod, language, ['application']);
	const scopeLabel = mod.scopeArchTestsToBc ? `${bc}/${appDir}/` : `${folderGlob.replace(/\/\*\*$/, '/')}`;
	const extras = [mod.cqrs ? 'CQRS' : '', mod.useCaseFolders ? 'Screaming' : ''].filter(Boolean).join(' · ');

	return {
		inheritedFromModule: true,
		language,
		bcName: bc,
		cqrs: mod.cqrs,
		useCaseFolders: mod.useCaseFolders,
		folderGlob,
		fileNaming,
		summary: `${scopeLabel}${extras ? ` · ${extras}` : ''}`,
	};
}

export interface DerivedObservabilityContext {
	inheritedFromModule: boolean;
	language: BlueprintLanguage;
	bcName: string | null;
	applicationPorts: boolean;
	folderGlob: string;
	fileNaming: 'kebab' | 'pascal';
	summary: string;
}

export function deriveObservabilityContext(bp: ArchitectureBlueprint): DerivedObservabilityContext {
	const language: BlueprintLanguage = bp.language ?? 'ts';
	const mod = bp.module;
	const vo = bp.valueObject;
	const appDir = formatFolderName('application', language);
	const portsDir = formatFolderName('ports', language);
	const fileNaming: 'kebab' | 'pascal' = vo?.fileNaming === 'pascal' ? 'pascal' : 'kebab';

	if (!mod) {
		return {
			inheritedFromModule: false,
			language,
			bcName: bp.boundedContext?.name ?? null,
			applicationPorts: false,
			folderGlob: buildLayerGlob(undefined, language, ['application']),
			fileNaming,
			summary: '',
		};
	}

	const bc = formatFolderName(mod.bc || 'ordering', language);
	const usePortsDir = Boolean(mod.applicationPorts);
	const folderGlob = usePortsDir
		? buildLayerGlob(mod, language, ['application', 'ports'])
		: buildLayerGlob(mod, language, ['application']);

	return {
		inheritedFromModule: true,
		language,
		bcName: bc,
		applicationPorts: usePortsDir,
		folderGlob,
		fileNaming,
		summary: folderGlob.replace(/\/\*\*$/, '/'),
	};
}

export interface DerivedEventsReliabilityContext {
	inheritedFromModule: boolean;
	language: BlueprintLanguage;
	bcName: string | null;
	domainTypes: boolean;
	folderGlob: string;
	fileNaming: 'kebab' | 'pascal';
	summary: string;
}

export function deriveEventsReliabilityContext(bp: ArchitectureBlueprint): DerivedEventsReliabilityContext {
	const language: BlueprintLanguage = bp.language ?? 'ts';
	const mod = bp.module;
	const vo = bp.valueObject;
	const domainDir = formatFolderName('domain', language);
	const evtDir = formatFolderName('events', language);
	const fileNaming: 'kebab' | 'pascal' = vo?.fileNaming === 'pascal' ? 'pascal' : 'kebab';

	if (!mod) {
		return {
			inheritedFromModule: false,
			language,
			bcName: bp.boundedContext?.name ?? null,
			domainTypes: true,
			folderGlob: buildLayerGlob(undefined, language, ['domain', 'events']),
			fileNaming,
			summary: '',
		};
	}

	const bc = formatFolderName(mod.bc || 'ordering', language);
	const folderGlob = mod.domainTypes
		? buildLayerGlob(mod, language, ['domain', 'events'])
		: buildLayerGlob(mod, language, ['domain']);
	const scopeLabel = mod.scopeArchTestsToBc ? `${bc}/` : (mod.repoLayout === 'monorepo' ? 'packages/*/' : 'src/*');

	return {
		inheritedFromModule: true,
		language,
		bcName: bc,
		domainTypes: mod.domainTypes,
		folderGlob,
		fileNaming,
		summary: `${scopeLabel} · ${mod.domainTypes ? `${domainDir}/${evtDir}/` : `${domainDir}/ (flat)`}`,
	};
}

export interface DerivedErrorHandlingContext {
	inheritedFromModule: boolean;
	inheritedFromVo: boolean;
	language: BlueprintLanguage;
	bcName: string | null;
	domainTypes: boolean;
	folderGlob: string;
	domainErrorStyle: 'domain-error' | 'result';
	fileNaming: 'kebab' | 'pascal';
	summary: string;
}

export function deriveErrorHandlingContext(bp: ArchitectureBlueprint): DerivedErrorHandlingContext {
	const language: BlueprintLanguage = bp.language ?? 'ts';
	const mod = bp.module;
	const vo = bp.valueObject;
	const domainDir = formatFolderName('domain', language);
	const excDir = formatFolderName('exceptions', language);
	const fileNaming: 'kebab' | 'pascal' = vo?.fileNaming === 'pascal' ? 'pascal' : 'kebab';
	const domainErrorStyle: 'domain-error' | 'result' = vo?.errorHandling ?? 'domain-error';

	if (!mod) {
		return {
			inheritedFromModule: false,
			inheritedFromVo: Boolean(vo),
			language,
			bcName: bp.boundedContext?.name ?? null,
			domainTypes: true,
			folderGlob: buildLayerGlob(undefined, language, ['domain', 'exceptions']),
			domainErrorStyle,
			fileNaming,
			summary: vo ? `VO: ${domainErrorStyle}` : '',
		};
	}

	const bc = formatFolderName(mod.bc || 'ordering', language);
	const folderGlob = mod.domainTypes
		? buildLayerGlob(mod, language, ['domain', 'exceptions'])
		: buildLayerGlob(mod, language, ['domain']);
	const scopeLabel = mod.scopeArchTestsToBc ? `${bc}/` : (mod.repoLayout === 'monorepo' ? 'packages/*/' : 'src/*');

	return {
		inheritedFromModule: true,
		inheritedFromVo: Boolean(vo),
		language,
		bcName: bc,
		domainTypes: mod.domainTypes,
		folderGlob,
		domainErrorStyle,
		fileNaming,
		summary: [
			`${scopeLabel} · ${mod.domainTypes ? `${domainDir}/${excDir}/` : `${domainDir}/ (flat)`}`,
			vo ? `VO: ${domainErrorStyle}` : '',
		]
			.filter(Boolean)
			.join(' · '),
	};
}

export interface DerivedPersistenceContext {
	inheritedFromModule: boolean;
	language: BlueprintLanguage;
	bcName: string | null;
	outboundDir: string;
	repositoryPortLocation: 'domain-root' | 'domain-ports';
	folderGlob: string;
	fileNaming: 'kebab' | 'pascal';
	summary: string;
}

export function derivePersistenceContext(bp: ArchitectureBlueprint): DerivedPersistenceContext {
	const language: BlueprintLanguage = bp.language ?? 'ts';
	const mod = bp.module;
	const vo = bp.valueObject;
	const fileNaming: 'kebab' | 'pascal' = vo?.fileNaming === 'pascal' ? 'pascal' : 'kebab';
	const outboundKey =
		mod?.outerNaming === 'ddd-layers'
			? 'infrastructure'
			: mod?.outerNaming === 'driving-driven'
				? 'driven'
				: mod?.outerNaming === 'inbound-outbound'
					? 'outbound'
					: 'secondary-adapters';
	const outboundDir = formatFolderName(outboundKey, language);
	const repositoryPortLocation: 'domain-root' | 'domain-ports' = mod?.domainPorts
		? 'domain-ports'
		: 'domain-root';

	if (!mod) {
		return {
			inheritedFromModule: false,
			language,
			bcName: bp.boundedContext?.name ?? null,
			outboundDir,
			repositoryPortLocation,
			folderGlob: buildLayerGlob(undefined, language, ['secondary-adapters', 'persistence']),
			fileNaming,
			summary: '',
		};
	}

	const bc = formatFolderName(mod.bc || 'ordering', language);
	const folderGlob = buildLayerGlob(mod, language, [outboundKey, 'persistence']);

	return {
		inheritedFromModule: true,
		language,
		bcName: bc,
		outboundDir,
		repositoryPortLocation,
		folderGlob,
		fileNaming,
		summary: `${folderGlob.replace(/\/\*\*$/, '/')} · ${repositoryPortLocation === 'domain-ports' ? 'domain/ports/' : 'domain/'}`,
	};
}

export interface DerivedEntryPointsContext {
	inheritedFromModule: boolean;
	language: BlueprintLanguage;
	bcName: string | null;
	inboundDir: string;
	strictCqrsBoundary: boolean;
	folderGlob: string;
	fileNaming: 'kebab' | 'pascal';
	summary: string;
}

export function deriveEntryPointsContext(bp: ArchitectureBlueprint): DerivedEntryPointsContext {
	const language: BlueprintLanguage = bp.language ?? 'ts';
	const mod = bp.module;
	const vo = bp.valueObject;
	const fileNaming: 'kebab' | 'pascal' = vo?.fileNaming === 'pascal' ? 'pascal' : 'kebab';
	const inboundKey =
		mod?.outerNaming === 'ddd-layers'
			? 'ui'
			: mod?.outerNaming === 'driving-driven'
				? 'driving'
				: mod?.outerNaming === 'inbound-outbound'
					? 'inbound'
					: 'primary-adapters';
	const inboundDir = formatFolderName(inboundKey, language);
	const strictCqrsBoundary = Boolean(mod?.strictPrimaryAdapters);

	if (!mod) {
		return {
			inheritedFromModule: false,
			language,
			bcName: bp.boundedContext?.name ?? null,
			inboundDir,
			strictCqrsBoundary,
			folderGlob: buildLayerGlob(undefined, language, ['primary-adapters']),
			fileNaming,
			summary: '',
		};
	}

	const bc = formatFolderName(mod.bc || 'ordering', language);
	const folderGlob = buildLayerGlob(mod, language, [inboundKey]);

	return {
		inheritedFromModule: true,
		language,
		bcName: bc,
		inboundDir,
		strictCqrsBoundary,
		folderGlob,
		fileNaming,
		summary: `${folderGlob.replace(/\/\*\*$/, '/')}${strictCqrsBoundary ? ' · Strict CQRS' : ''}`,
	};
}

export type BlueprintStationKey =
	| 'valueObject'
	| 'entityAggregate'
	| 'domainService'
	| 'useCaseCqrs'
	| 'observability'
	| 'eventsReliability'
	| 'errorHandling'
	| 'persistence'
	| 'entryPoints';

export type ConsistencyIssueId =
	| 'vo-folder-drift'
	| 'ea-folder-drift'
	| 'ds-folder-drift'
	| 'uc-folder-drift'
	| 'obs-folder-drift'
	| 'evt-folder-drift'
	| 'err-folder-drift'
	| 'per-folder-drift'
	| 'per-port-drift'
	| 'ep-folder-drift'
	| 'ep-strict-drift'
	| 'ea-error-drift'
	| 'err-style-drift'
	| 'ea-construction-drift'
	| 'uc-error-drift'
	| 'uc-read-module-drift'
	| 'ea-ts-naming-drift'
	| 'ds-ts-naming-drift'
	| 'uc-ts-naming-drift'
	| 'obs-ts-naming-drift'
	| 'evt-ts-naming-drift'
	| 'err-ts-naming-drift'
	| 'per-ts-naming-drift'
	| 'ep-ts-naming-drift';

export interface BlueprintConsistencyIssue {
	id: ConsistencyIssueId;
	station: BlueprintStationKey;
	sourceStation: 'module' | 'valueObject';
	severity: 'warn' | 'info';
	title: string;
	detail: string;
	fixLabel: string;
	sourceHref?: string;
	sourceLinkLabel?: string;
}

function resolveIssueSourceLink(
	id: ConsistencyIssueId,
	sourceStation: 'module' | 'valueObject',
	lang: 'en' | 'es'
): { sourceHref: string; sourceLinkLabel: string } {
	const isEs = lang === 'es';
	const prefix = isEs ? '/es/07-ai-ddd/executable-specs' : '/07-ai-ddd/executable-specs';
	const modUrl = `${prefix}/01-module-structure/`;
	const voUrl = `${prefix}/02-value-objects/`;

	switch (id) {
		case 'ep-strict-drift':
			return {
				sourceHref: `${modUrl}#rule-strictPrimaryAdapters`,
				sourceLinkLabel: isEs ? 'Ver regla en 01 · Module →' : 'Inspect in 01 · Module →',
			};
		case 'uc-read-module-drift':
			return {
				sourceHref: `${modUrl}#rule-readModule`,
				sourceLinkLabel: isEs ? 'Ver regla en 01 · Module →' : 'Inspect in 01 · Module →',
			};
		case 'per-port-drift':
			return {
				sourceHref: `${modUrl}#rule-domainPorts`,
				sourceLinkLabel: isEs ? 'Ver regla en 01 · Module →' : 'Inspect in 01 · Module →',
			};
		case 'ea-error-drift':
		case 'uc-error-drift':
		case 'err-style-drift':
			return {
				sourceHref: `${voUrl}#rule-voErrorHandling`,
				sourceLinkLabel: isEs ? 'Ver regla en 02 · Value Objects →' : 'Inspect in 02 · Value Objects →',
			};
		case 'ea-construction-drift':
			return {
				sourceHref: `${voUrl}#rule-voConstruction`,
				sourceLinkLabel: isEs ? 'Ver regla en 02 · Value Objects →' : 'Inspect in 02 · Value Objects →',
			};
		case 'ea-ts-naming-drift':
		case 'ds-ts-naming-drift':
		case 'uc-ts-naming-drift':
		case 'obs-ts-naming-drift':
		case 'evt-ts-naming-drift':
		case 'err-ts-naming-drift':
		case 'per-ts-naming-drift':
		case 'ep-ts-naming-drift':
			return {
				sourceHref: `${voUrl}#rule-voFileNaming`,
				sourceLinkLabel: isEs ? 'Ver regla en 02 · Value Objects →' : 'Inspect in 02 · Value Objects →',
			};
		default:
			return sourceStation === 'valueObject'
				? {
						sourceHref: voUrl,
						sourceLinkLabel: isEs ? 'Ver en 02 · Value Objects →' : 'Inspect in 02 · Value Objects →',
					}
				: {
						sourceHref: `${modUrl}#rule-repoLayout`,
						sourceLinkLabel: isEs ? 'Ver ruta en 01 · Module →' : 'Inspect path in 01 · Module →',
					};
	}
}

export function auditBlueprintConsistency(
	bp: ArchitectureBlueprint,
	lang: 'en' | 'es' = 'en'
): BlueprintConsistencyIssue[] {
	const isEs = lang === 'es';
	const issues: BlueprintConsistencyIssue[] = [];
	const codeLang: BlueprintLanguage = bp.language ?? 'ts';

	// 1. Folder glob alignment against 01 · Module
	if (bp.module) {
		if (bp.valueObject) {
			const derived = deriveValueObjectContext(bp);
			if (bp.valueObject.folderGlob.trim() !== derived.folderGlob) {
				issues.push({
					id: 'vo-folder-drift',
					station: 'valueObject',
					sourceStation: 'module',
					severity: 'warn',
					title: isEs
						? '02 · Value Objects usa otra ruta distinta a 01 · Module'
						: '02 · Value Objects uses a different folder glob than 01 · Module',
					detail: isEs
						? `En 02 tienes "${bp.valueObject.folderGlob}", pero 01 · Module define "${derived.folderGlob}".`
						: `Station 02 uses "${bp.valueObject.folderGlob}", while 01 · Module defines "${derived.folderGlob}".`,
					fixLabel: isEs ? 'Usar ruta de 01 · Module' : 'Use 01 · Module path',
				});
			}
		}

		if (bp.entityAggregate) {
			const derived = deriveEntityAggregateContext(bp);
			if (bp.entityAggregate.folderGlob.trim() !== derived.folderGlob) {
				issues.push({
					id: 'ea-folder-drift',
					station: 'entityAggregate',
					sourceStation: 'module',
					severity: 'warn',
					title: isEs
						? '03 · Entities usa otra ruta distinta a 01 · Module'
						: '03 · Entities uses a different folder glob than 01 · Module',
					detail: isEs
						? `En 03 tienes "${bp.entityAggregate.folderGlob}", pero 01 · Module define "${derived.folderGlob}".`
						: `Station 03 uses "${bp.entityAggregate.folderGlob}", while 01 · Module defines "${derived.folderGlob}".`,
					fixLabel: isEs ? 'Usar ruta de 01 · Module' : 'Use 01 · Module path',
				});
			}
		}

		if (bp.domainService) {
			const derived = deriveDomainServiceContext(bp);
			if (bp.domainService.folderGlob.trim() !== derived.folderGlob) {
				issues.push({
					id: 'ds-folder-drift',
					station: 'domainService',
					sourceStation: 'module',
					severity: 'warn',
					title: isEs
						? '04 · Domain Services usa otra ruta distinta a 01 · Module'
						: '04 · Domain Services uses a different folder glob than 01 · Module',
					detail: isEs
						? `En 04 tienes "${bp.domainService.folderGlob}", pero 01 · Module define "${derived.folderGlob}".`
						: `Station 04 uses "${bp.domainService.folderGlob}", while 01 · Module defines "${derived.folderGlob}".`,
					fixLabel: isEs ? 'Usar ruta de 01 · Module' : 'Use 01 · Module path',
				});
			}
		}

		if (bp.useCaseCqrs) {
			const derived = deriveUseCaseCqrsContext(bp);
			if (bp.useCaseCqrs.folderGlob.trim() !== derived.folderGlob) {
				issues.push({
					id: 'uc-folder-drift',
					station: 'useCaseCqrs',
					sourceStation: 'module',
					severity: 'warn',
					title: isEs
						? '05 · Use Cases usa otra ruta distinta a 01 · Module'
						: '05 · Use Cases uses a different folder glob than 01 · Module',
					detail: isEs
						? `En 05 tienes "${bp.useCaseCqrs.folderGlob}", pero 01 · Module define "${derived.folderGlob}".`
						: `Station 05 uses "${bp.useCaseCqrs.folderGlob}", while 01 · Module defines "${derived.folderGlob}".`,
					fixLabel: isEs ? 'Usar ruta de 01 · Module' : 'Use 01 · Module path',
				});
			}

			// 2. Read Module enabled in 01 vs Queries going through write Repository in 05
			if (bp.module.readModule && bp.useCaseCqrs.queryReadStrategy === 'repository-port') {
				issues.push({
					id: 'uc-read-module-drift',
					station: 'useCaseCqrs',
					sourceStation: 'module',
					severity: 'warn',
					title: isEs
						? '01 · Module activa Read Module, pero 05 lee desde el Repository de escritura'
						: '01 · Module enables Read Module, but 05 queries the write Repository',
					detail: isEs
						? 'Activaste un Read Module separado en 01 · Module; para evitar acoplar Queries a Aggregates, conviene usar Direct Read Model / Query Port en 05.'
						: 'You enabled a dedicated Read Module in 01 · Module; to avoid hydrating Aggregates on reads, switch 05 to Direct Read Model / Query Port.',
					fixLabel: isEs ? 'Cambiar a Direct Read Model' : 'Switch to Direct Read Model',
				});
			}
		}

		if (bp.observability) {
			const derived = deriveObservabilityContext(bp);
			if (bp.observability.folderGlob.trim() !== derived.folderGlob) {
				issues.push({
					id: 'obs-folder-drift',
					station: 'observability',
					sourceStation: 'module',
					severity: 'warn',
					title: isEs
						? '06 · Observability usa otra ruta distinta a 01 · Module'
						: '06 · Observability uses a different folder glob than 01 · Module',
					detail: isEs
						? `En 06 tienes "${bp.observability.folderGlob}", pero 01 · Module define "${derived.folderGlob}".`
						: `Station 06 uses "${bp.observability.folderGlob}", while 01 · Module defines "${derived.folderGlob}".`,
					fixLabel: isEs ? 'Usar ruta de 01 · Module' : 'Use 01 · Module path',
				});
			}
		}

		if (bp.eventsReliability) {
			const derived = deriveEventsReliabilityContext(bp);
			if (bp.eventsReliability.folderGlob.trim() !== derived.folderGlob) {
				issues.push({
					id: 'evt-folder-drift',
					station: 'eventsReliability',
					sourceStation: 'module',
					severity: 'warn',
					title: isEs
						? '07 · Events usa otra ruta distinta a 01 · Module'
						: '07 · Events uses a different folder glob than 01 · Module',
					detail: isEs
						? `En 07 tienes "${bp.eventsReliability.folderGlob}", pero 01 · Module define "${derived.folderGlob}".`
						: `Station 07 uses "${bp.eventsReliability.folderGlob}", while 01 · Module defines "${derived.folderGlob}".`,
					fixLabel: isEs ? 'Usar ruta de 01 · Module' : 'Use 01 · Module path',
				});
			}
		}

		if (bp.errorHandling) {
			const derived = deriveErrorHandlingContext(bp);
			if (bp.errorHandling.folderGlob.trim() !== derived.folderGlob) {
				issues.push({
					id: 'err-folder-drift',
					station: 'errorHandling',
					sourceStation: 'module',
					severity: 'warn',
					title: isEs
						? '08 · Error Handling usa otra ruta distinta a 01 · Module'
						: '08 · Error Handling uses a different folder glob than 01 · Module',
					detail: isEs
						? `En 08 tienes "${bp.errorHandling.folderGlob}", pero 01 · Module define "${derived.folderGlob}".`
						: `Station 08 uses "${bp.errorHandling.folderGlob}", while 01 · Module defines "${derived.folderGlob}".`,
					fixLabel: isEs ? 'Usar ruta de 01 · Module' : 'Use 01 · Module path',
				});
			}
		}

		if (bp.persistence) {
			const derived = derivePersistenceContext(bp);
			if (bp.persistence.folderGlob.trim() !== derived.folderGlob) {
				issues.push({
					id: 'per-folder-drift',
					station: 'persistence',
					sourceStation: 'module',
					severity: 'warn',
					title: isEs
						? '09 · Persistence usa otra ruta distinta a 01 · Module'
						: '09 · Persistence uses a different folder glob than 01 · Module',
					detail: isEs
						? `En 09 tienes "${bp.persistence.folderGlob}", pero 01 · Module define "${derived.folderGlob}".`
						: `Station 09 uses "${bp.persistence.folderGlob}", while 01 · Module defines "${derived.folderGlob}".`,
					fixLabel: isEs ? 'Usar ruta de 01 · Module' : 'Use 01 · Module path',
				});
			}

			if (bp.persistence.repositoryPortLocation !== derived.repositoryPortLocation) {
				issues.push({
					id: 'per-port-drift',
					station: 'persistence',
					sourceStation: 'module',
					severity: 'info',
					title: isEs
						? 'Ubicación del puerto Repository distinta a 01 · Module'
						: 'Repository port location differs from 01 · Module',
					detail: isEs
						? `En 01 · Module tienes domain/ports/ ${bp.module.domainPorts ? 'activado' : 'desactivado'}, pero en 09 elegiste "${bp.persistence.repositoryPortLocation}".`
						: `In 01 · Module domain/ports/ is ${bp.module.domainPorts ? 'enabled' : 'disabled'}, while 09 uses "${bp.persistence.repositoryPortLocation}".`,
					fixLabel: isEs ? 'Alinear con 01 · Module' : 'Align with 01 · Module',
				});
			}
		}

		if (bp.entryPoints) {
			const derived = deriveEntryPointsContext(bp);
			if (bp.entryPoints.folderGlob.trim() !== derived.folderGlob) {
				issues.push({
					id: 'ep-folder-drift',
					station: 'entryPoints',
					sourceStation: 'module',
					severity: 'warn',
					title: isEs
						? '10 · Entry Points usa otra ruta distinta a 01 · Module'
						: '10 · Entry Points uses a different folder glob than 01 · Module',
					detail: isEs
						? `En 10 tienes "${bp.entryPoints.folderGlob}", pero 01 · Module define "${derived.folderGlob}".`
						: `Station 10 uses "${bp.entryPoints.folderGlob}", while 01 · Module defines "${derived.folderGlob}".`,
					fixLabel: isEs ? 'Usar ruta de 01 · Module' : 'Use 01 · Module path',
				});
			}

			if (bp.entryPoints.strictCqrsBoundary !== derived.strictCqrsBoundary) {
				issues.push({
					id: 'ep-strict-drift',
					station: 'entryPoints',
					sourceStation: 'module',
					severity: 'warn',
					title: isEs
						? 'Frontera estricta de Primary Adapters distinta a 01 · Module'
						: 'Strict Primary Adapter boundary differs from 01 · Module',
					detail: isEs
						? `En 01 · Module tienes entrada estricta ${derived.strictCqrsBoundary ? 'activada' : 'desactivada'}, pero en 10 está ${bp.entryPoints.strictCqrsBoundary ? 'activada' : 'desactivada'}.`
						: `In 01 · Module strict entry is ${derived.strictCqrsBoundary ? 'enabled' : 'disabled'}, while 10 has it ${bp.entryPoints.strictCqrsBoundary ? 'enabled' : 'disabled'}.`,
					fixLabel: isEs ? 'Alinear con 01 · Module' : 'Align with 01 · Module',
				});
			}
		}
	}

	// 3. Domain error handling & construction alignment (02 · VO vs 03 · Entities)
	if (bp.valueObject && bp.entityAggregate) {
		if (bp.valueObject.errorHandling !== bp.entityAggregate.errorHandling) {
			const targetLabel = bp.valueObject.errorHandling === 'result' ? 'Result<T, E>' : 'DomainError';
			issues.push({
				id: 'ea-error-drift',
				station: 'entityAggregate',
				sourceStation: 'valueObject',
				severity: 'warn',
				title: isEs
					? 'Manejo de errores distinto entre 02 · Value Objects y 03 · Entities'
					: 'Error handling differs between 02 · Value Objects and 03 · Entities',
				detail: isEs
					? `02 usa "${bp.valueObject.errorHandling}" mientras 03 usa "${bp.entityAggregate.errorHandling}". Mezclar excepciones y Result en domain/ confunde a los agentes.`
					: `Station 02 uses "${bp.valueObject.errorHandling}" while 03 uses "${bp.entityAggregate.errorHandling}". Mixing exceptions and Result in domain/ confuses AI agents.`,
				fixLabel: isEs ? `Alinear 03 a ${targetLabel}` : `Align 03 to ${targetLabel}`,
			});
		}

		if (bp.valueObject.construction !== bp.entityAggregate.construction) {
			issues.push({
				id: 'ea-construction-drift',
				station: 'entityAggregate',
				sourceStation: 'valueObject',
				severity: 'info',
				title: isEs
					? 'Patrón de construcción distinto entre 02 · Value Objects y 03 · Entities'
					: 'Construction pattern differs between 02 · Value Objects and 03 · Entities',
				detail: isEs
					? `02 usa "${bp.valueObject.construction}" mientras 03 usa "${bp.entityAggregate.construction}".`
					: `Station 02 uses "${bp.valueObject.construction}" while 03 uses "${bp.entityAggregate.construction}".`,
				fixLabel: isEs ? 'Alinear 03 con 02 · VO' : 'Align 03 to 02 · VO',
			});
		}
	}

	// 3b. Error style alignment between 02 · VO and 08 · Error Handling
	if (bp.valueObject && bp.errorHandling && bp.valueObject.errorHandling !== bp.errorHandling.domainErrorStyle) {
		const targetLabel = bp.valueObject.errorHandling === 'result' ? 'Result<T, E>' : 'DomainError';
		issues.push({
			id: 'err-style-drift',
			station: 'errorHandling',
			sourceStation: 'valueObject',
			severity: 'warn',
			title: isEs
				? 'Estilo de error distinto entre 02 · Value Objects y 08 · Error Handling'
				: 'Error style differs between 02 · Value Objects and 08 · Error Handling',
			detail: isEs
				? `02 usa "${bp.valueObject.errorHandling}" mientras 08 usa "${bp.errorHandling.domainErrorStyle}".`
				: `Station 02 uses "${bp.valueObject.errorHandling}" while 08 uses "${bp.errorHandling.domainErrorStyle}".`,
			fixLabel: isEs ? `Alinear 08 a ${targetLabel}` : `Align 08 to ${targetLabel}`,
		});
	}

	// 4. Result<T, E> in Domain vs Command return style in 05
	if (bp.useCaseCqrs) {
		const domainUsesResult =
			bp.valueObject?.errorHandling === 'result' || bp.entityAggregate?.errorHandling === 'result';
		if (domainUsesResult && bp.useCaseCqrs.commandReturnStyle !== 'result-wrapper') {
			issues.push({
				id: 'uc-error-drift',
				station: 'useCaseCqrs',
				sourceStation: 'valueObject',
				severity: 'warn',
				title: isEs
					? 'El dominio usa Result<T, E>, pero 05 · Commands no devuelve Result'
					: 'Domain uses Result<T, E>, but 05 · Commands does not return Result',
				detail: isEs
					? `En 02/03 elegiste Result<T, E>, pero en 05 los Commands devuelven "${bp.useCaseCqrs.commandReturnStyle}".`
					: `You chose Result<T, E> in 02/03, while 05 Commands return "${bp.useCaseCqrs.commandReturnStyle}".`,
				fixLabel: isEs ? 'Usar Result<T, E> en Commands' : 'Return Result<T, E> in Commands',
			});
		}
	}

	// 5. TypeScript file naming alignment (02 · VO vs 03 / 04 / 05)
	if (codeLang === 'ts' && bp.valueObject) {
		const voIsPascal = bp.valueObject.fileNaming === 'pascal';
		const expectedSimple: 'kebab' | 'pascal' = voIsPascal ? 'pascal' : 'kebab';

		if (bp.entityAggregate) {
			const eaIsPascal = bp.entityAggregate.fileNaming === 'pascal';
			if (voIsPascal !== eaIsPascal) {
				issues.push({
					id: 'ea-ts-naming-drift',
					station: 'entityAggregate',
					sourceStation: 'valueObject',
					severity: 'info',
					title: isEs
						? 'Naming de archivos .ts distinto entre 02 · VO y 03 · Entities'
						: 'TypeScript file naming differs between 02 · VO and 03 · Entities',
					detail: isEs
						? `02 usa "${bp.valueObject.fileNaming}" y 03 usa "${bp.entityAggregate.fileNaming}".`
						: `Station 02 uses "${bp.valueObject.fileNaming}" while 03 uses "${bp.entityAggregate.fileNaming}".`,
					fixLabel: isEs ? 'Alinear naming de 03 con 02' : 'Align 03 naming to 02',
				});
			}
		}

		if (bp.domainService && bp.domainService.fileNaming !== expectedSimple) {
			issues.push({
				id: 'ds-ts-naming-drift',
				station: 'domainService',
				sourceStation: 'valueObject',
				severity: 'info',
				title: isEs
					? 'Naming de archivos .ts distinto entre 02 · VO y 04 · Domain Services'
					: 'TypeScript file naming differs between 02 · VO and 04 · Domain Services',
				detail: isEs
					? `02 usa "${bp.valueObject.fileNaming}" y 04 usa "${bp.domainService.fileNaming}".`
					: `Station 02 uses "${bp.valueObject.fileNaming}" while 04 uses "${bp.domainService.fileNaming}".`,
				fixLabel: isEs ? `Cambiar 04 a ${expectedSimple}` : `Switch 04 to ${expectedSimple}`,
			});
		}

		if (bp.useCaseCqrs && bp.useCaseCqrs.fileNaming !== expectedSimple) {
			issues.push({
				id: 'uc-ts-naming-drift',
				station: 'useCaseCqrs',
				sourceStation: 'valueObject',
				severity: 'info',
				title: isEs
					? 'Naming de archivos .ts distinto entre 02 · VO y 05 · Use Cases'
					: 'TypeScript file naming differs between 02 · VO and 05 · Use Cases',
				detail: isEs
					? `02 usa "${bp.valueObject.fileNaming}" y 05 usa "${bp.useCaseCqrs.fileNaming}".`
					: `Station 02 uses "${bp.valueObject.fileNaming}" while 05 uses "${bp.useCaseCqrs.fileNaming}".`,
				fixLabel: isEs ? `Cambiar 05 a ${expectedSimple}` : `Switch 05 to ${expectedSimple}`,
			});
		}

		if (bp.observability && bp.observability.fileNaming !== expectedSimple) {
			issues.push({
				id: 'obs-ts-naming-drift',
				station: 'observability',
				sourceStation: 'valueObject',
				severity: 'info',
				title: isEs
					? 'Naming de archivos .ts distinto entre 02 · VO y 06 · Observability'
					: 'TypeScript file naming differs between 02 · VO and 06 · Observability',
				detail: isEs
					? `02 usa "${bp.valueObject.fileNaming}" y 06 usa "${bp.observability.fileNaming}".`
					: `Station 02 uses "${bp.valueObject.fileNaming}" while 06 uses "${bp.observability.fileNaming}".`,
				fixLabel: isEs ? `Cambiar 06 a ${expectedSimple}` : `Switch 06 to ${expectedSimple}`,
			});
		}

		if (bp.eventsReliability && bp.eventsReliability.fileNaming !== expectedSimple) {
			issues.push({
				id: 'evt-ts-naming-drift',
				station: 'eventsReliability',
				sourceStation: 'valueObject',
				severity: 'info',
				title: isEs
					? 'Naming de archivos .ts distinto entre 02 · VO y 07 · Events'
					: 'TypeScript file naming differs between 02 · VO and 07 · Events',
				detail: isEs
					? `02 usa "${bp.valueObject.fileNaming}" y 07 usa "${bp.eventsReliability.fileNaming}".`
					: `Station 02 uses "${bp.valueObject.fileNaming}" while 07 uses "${bp.eventsReliability.fileNaming}".`,
				fixLabel: isEs ? `Cambiar 07 a ${expectedSimple}` : `Switch 07 to ${expectedSimple}`,
			});
		}

		if (bp.errorHandling && bp.errorHandling.fileNaming !== expectedSimple) {
			issues.push({
				id: 'err-ts-naming-drift',
				station: 'errorHandling',
				sourceStation: 'valueObject',
				severity: 'info',
				title: isEs
					? 'Naming de archivos .ts distinto entre 02 · VO y 08 · Error Handling'
					: 'TypeScript file naming differs between 02 · VO and 08 · Error Handling',
				detail: isEs
					? `02 usa "${bp.valueObject.fileNaming}" y 08 usa "${bp.errorHandling.fileNaming}".`
					: `Station 02 uses "${bp.valueObject.fileNaming}" while 08 uses "${bp.errorHandling.fileNaming}".`,
				fixLabel: isEs ? `Cambiar 08 a ${expectedSimple}` : `Switch 08 to ${expectedSimple}`,
			});
		}

		if (bp.persistence && bp.persistence.fileNaming !== expectedSimple) {
			issues.push({
				id: 'per-ts-naming-drift',
				station: 'persistence',
				sourceStation: 'valueObject',
				severity: 'info',
				title: isEs
					? 'Naming de archivos .ts distinto entre 02 · VO y 09 · Persistence'
					: 'TypeScript file naming differs between 02 · VO and 09 · Persistence',
				detail: isEs
					? `02 usa "${bp.valueObject.fileNaming}" y 09 usa "${bp.persistence.fileNaming}".`
					: `Station 02 uses "${bp.valueObject.fileNaming}" while 09 uses "${bp.persistence.fileNaming}".`,
				fixLabel: isEs ? `Cambiar 09 a ${expectedSimple}` : `Switch 09 to ${expectedSimple}`,
			});
		}

		if (bp.entryPoints && bp.entryPoints.fileNaming !== expectedSimple) {
			issues.push({
				id: 'ep-ts-naming-drift',
				station: 'entryPoints',
				sourceStation: 'valueObject',
				severity: 'info',
				title: isEs
					? 'Naming de archivos .ts distinto entre 02 · VO y 10 · Entry Points'
					: 'TypeScript file naming differs between 02 · VO and 10 · Entry Points',
				detail: isEs
					? `02 usa "${bp.valueObject.fileNaming}" y 10 usa "${bp.entryPoints.fileNaming}".`
					: `Station 02 uses "${bp.valueObject.fileNaming}" while 10 uses "${bp.entryPoints.fileNaming}".`,
				fixLabel: isEs ? `Cambiar 10 a ${expectedSimple}` : `Switch 10 to ${expectedSimple}`,
			});
		}
	}

	return issues.map((issue) => ({
		...issue,
		...resolveIssueSourceLink(issue.id, issue.sourceStation, lang),
	}));
}

export function alignBlueprintIssues(
	options: { issueIds?: ConsistencyIssueId[]; station?: BlueprintStationKey } = {}
): ArchitectureBlueprint {
	const bp = readBlueprint();
	const allIssues = auditBlueprintConsistency(bp, 'en');
	const targetIssues = allIssues.filter((issue) => {
		if (options.issueIds && !options.issueIds.includes(issue.id)) return false;
		if (options.station && issue.station !== options.station) return false;
		return true;
	});

	if (targetIssues.length === 0) return bp;

	const next: ArchitectureBlueprint = { ...bp, version: 1 };
	const now = new Date().toISOString();
	const touchedStations = new Set<BlueprintStationKey>();

	for (const issue of targetIssues) {
		switch (issue.id) {
			case 'vo-folder-drift': {
				if (next.valueObject) {
					const derived = deriveValueObjectContext(next);
					next.valueObject = {
						...next.valueObject,
						folderGlob: derived.folderGlob,
						folderCustom: false,
						exceptionsFolder: derived.exceptionsFolder,
						updatedAt: now,
					};
					touchedStations.add('valueObject');
				}
				break;
			}
			case 'ea-folder-drift': {
				if (next.entityAggregate) {
					const derived = deriveEntityAggregateContext(next);
					next.entityAggregate = {
						...next.entityAggregate,
						folderGlob: derived.folderGlob,
						folderCustom: false,
						exceptionsFolder: derived.exceptionsFolder,
						eventsFolder: derived.eventsFolder,
						valueObjectsFolder: derived.valueObjectsFolder,
						updatedAt: now,
					};
					touchedStations.add('entityAggregate');
				}
				break;
			}
			case 'ds-folder-drift': {
				if (next.domainService) {
					const derived = deriveDomainServiceContext(next);
					next.domainService = {
						...next.domainService,
						folderGlob: derived.folderGlob,
						folderCustom: false,
						updatedAt: now,
					};
					touchedStations.add('domainService');
				}
				break;
			}
			case 'uc-folder-drift': {
				if (next.useCaseCqrs) {
					const derived = deriveUseCaseCqrsContext(next);
					next.useCaseCqrs = {
						...next.useCaseCqrs,
						folderGlob: derived.folderGlob,
						folderCustom: false,
						updatedAt: now,
					};
					touchedStations.add('useCaseCqrs');
				}
				break;
			}
			case 'uc-read-module-drift': {
				if (next.useCaseCqrs) {
					next.useCaseCqrs = {
						...next.useCaseCqrs,
						queryReadStrategy: 'direct-read-model',
						updatedAt: now,
					};
					touchedStations.add('useCaseCqrs');
				}
				break;
			}
			case 'ea-error-drift': {
				if (next.entityAggregate && next.valueObject) {
					next.entityAggregate = {
						...next.entityAggregate,
						errorHandling: next.valueObject.errorHandling,
						updatedAt: now,
					};
					touchedStations.add('entityAggregate');
				}
				break;
			}
			case 'ea-construction-drift': {
				if (next.entityAggregate && next.valueObject) {
					next.entityAggregate = {
						...next.entityAggregate,
						construction: next.valueObject.construction,
						updatedAt: now,
					};
					touchedStations.add('entityAggregate');
				}
				break;
			}
			case 'uc-error-drift': {
				if (next.useCaseCqrs) {
					next.useCaseCqrs = {
						...next.useCaseCqrs,
						commandReturnStyle: 'result-wrapper',
						updatedAt: now,
					};
					touchedStations.add('useCaseCqrs');
				}
				break;
			}
			case 'ea-ts-naming-drift': {
				if (next.entityAggregate && next.valueObject) {
					const mapped =
						next.valueObject.fileNaming === 'pascal'
							? 'pascal'
							: next.valueObject.fileNaming === 'kebab-vo'
								? 'kebab-entity'
								: 'kebab';
					next.entityAggregate = {
						...next.entityAggregate,
						fileNaming: mapped,
						updatedAt: now,
					};
					touchedStations.add('entityAggregate');
				}
				break;
			}
			case 'ds-ts-naming-drift': {
				if (next.domainService && next.valueObject) {
					next.domainService = {
						...next.domainService,
						fileNaming: next.valueObject.fileNaming === 'pascal' ? 'pascal' : 'kebab',
						updatedAt: now,
					};
					touchedStations.add('domainService');
				}
				break;
			}
			case 'uc-ts-naming-drift': {
				if (next.useCaseCqrs && next.valueObject) {
					next.useCaseCqrs = {
						...next.useCaseCqrs,
						fileNaming: next.valueObject.fileNaming === 'pascal' ? 'pascal' : 'kebab',
						updatedAt: now,
					};
					touchedStations.add('useCaseCqrs');
				}
				break;
			}
			case 'obs-folder-drift': {
				if (next.observability) {
					const derived = deriveObservabilityContext(next);
					next.observability = {
						...next.observability,
						folderGlob: derived.folderGlob,
						folderCustom: false,
						updatedAt: now,
					};
					touchedStations.add('observability');
				}
				break;
			}
			case 'obs-ts-naming-drift': {
				if (next.observability && next.valueObject) {
					next.observability = {
						...next.observability,
						fileNaming: next.valueObject.fileNaming === 'pascal' ? 'pascal' : 'kebab',
						updatedAt: now,
					};
					touchedStations.add('observability');
				}
				break;
			}
			case 'evt-folder-drift': {
				if (next.eventsReliability) {
					const derived = deriveEventsReliabilityContext(next);
					next.eventsReliability = {
						...next.eventsReliability,
						folderGlob: derived.folderGlob,
						folderCustom: false,
						updatedAt: now,
					};
					touchedStations.add('eventsReliability');
				}
				break;
			}
			case 'evt-ts-naming-drift': {
				if (next.eventsReliability && next.valueObject) {
					next.eventsReliability = {
						...next.eventsReliability,
						fileNaming: next.valueObject.fileNaming === 'pascal' ? 'pascal' : 'kebab',
						updatedAt: now,
					};
					touchedStations.add('eventsReliability');
				}
				break;
			}
			case 'err-folder-drift': {
				if (next.errorHandling) {
					const derived = deriveErrorHandlingContext(next);
					next.errorHandling = {
						...next.errorHandling,
						folderGlob: derived.folderGlob,
						folderCustom: false,
						updatedAt: now,
					};
					touchedStations.add('errorHandling');
				}
				break;
			}
			case 'err-style-drift': {
				if (next.errorHandling && next.valueObject) {
					next.errorHandling = {
						...next.errorHandling,
						domainErrorStyle: next.valueObject.errorHandling,
						updatedAt: now,
					};
					touchedStations.add('errorHandling');
				}
				break;
			}
			case 'err-ts-naming-drift': {
				if (next.errorHandling && next.valueObject) {
					next.errorHandling = {
						...next.errorHandling,
						fileNaming: next.valueObject.fileNaming === 'pascal' ? 'pascal' : 'kebab',
						updatedAt: now,
					};
					touchedStations.add('errorHandling');
				}
				break;
			}
			case 'per-folder-drift': {
				if (next.persistence) {
					const derived = derivePersistenceContext(next);
					next.persistence = {
						...next.persistence,
						folderGlob: derived.folderGlob,
						folderCustom: false,
						updatedAt: now,
					};
					touchedStations.add('persistence');
				}
				break;
			}
			case 'per-port-drift': {
				if (next.persistence) {
					const derived = derivePersistenceContext(next);
					next.persistence = {
						...next.persistence,
						repositoryPortLocation: derived.repositoryPortLocation,
						updatedAt: now,
					};
					touchedStations.add('persistence');
				}
				break;
			}
			case 'per-ts-naming-drift': {
				if (next.persistence && next.valueObject) {
					next.persistence = {
						...next.persistence,
						fileNaming: next.valueObject.fileNaming === 'pascal' ? 'pascal' : 'kebab',
						updatedAt: now,
					};
					touchedStations.add('persistence');
				}
				break;
			}
			case 'ep-folder-drift': {
				if (next.entryPoints) {
					const derived = deriveEntryPointsContext(next);
					next.entryPoints = {
						...next.entryPoints,
						folderGlob: derived.folderGlob,
						folderCustom: false,
						updatedAt: now,
					};
					touchedStations.add('entryPoints');
				}
				break;
			}
			case 'ep-strict-drift': {
				if (next.entryPoints) {
					const derived = deriveEntryPointsContext(next);
					next.entryPoints = {
						...next.entryPoints,
						strictCqrsBoundary: derived.strictCqrsBoundary,
						updatedAt: now,
					};
					touchedStations.add('entryPoints');
				}
				break;
			}
			case 'ep-ts-naming-drift': {
				if (next.entryPoints && next.valueObject) {
					next.entryPoints = {
						...next.entryPoints,
						fileNaming: next.valueObject.fileNaming === 'pascal' ? 'pascal' : 'kebab',
						updatedAt: now,
					};
					touchedStations.add('entryPoints');
				}
				break;
			}
		}
	}

	writeBlueprint(next);
	if (typeof window !== 'undefined') {
		window.dispatchEvent(
			new CustomEvent('dddu:blueprint-aligned', {
				detail: { stations: Array.from(touchedStations), blueprint: next },
			})
		);
	}
	return next;
}
