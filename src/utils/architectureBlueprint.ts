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

export interface BoundedContextBlueprint {
	name?: string;
	classification?: 'core' | 'supporting' | 'generic';
	updatedAt?: string;
}

export interface ModuleBlueprint {
	bc: string;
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

export interface ArchitectureBlueprint {
	version: 1;
	language?: BlueprintLanguage;
	boundedContext?: BoundedContextBlueprint;
	module?: ModuleBlueprint;
	valueObject?: ValueObjectBlueprint;
	entityAggregate?: EntityAggregateBlueprint;
	domainService?: DomainServiceBlueprint;
	useCaseCqrs?: UseCaseCqrsBlueprint;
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
	| 'useCaseCqrs';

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
			folderGlob: `**/${domainDir}/${voDir}/**`,
			exceptionsFolder: `../${excDir}/`,
			summary: '',
		};
	}

	const bc = formatFolderName(mod.bc || 'ordering', language);
	const folderGlob = mod.domainTypes
		? `**/${bc}/**/${domainDir}/${voDir}/**`
		: `**/${bc}/**/${domainDir}/**`;
	const exceptionsFolder = mod.domainTypes ? `../${excDir}/` : './';

	return {
		inheritedFromModule: true,
		language,
		bcName: bc,
		domainTypes: mod.domainTypes,
		folderGlob,
		exceptionsFolder,
		summary: `${bc}/ · ${mod.domainTypes ? `${domainDir}/${voDir}/` : `${domainDir}/ (flat)`}`,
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
			folderGlob: `**/${domainDir}/${entDir}/**`,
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
		? `**/${bc}/**/${domainDir}/${entDir}/**`
		: `**/${bc}/**/${domainDir}/**`;
	const exceptionsFolder = mod.domainTypes ? `../${excDir}/` : './';
	const eventsFolder = mod.domainTypes ? `../${evtDir}/` : './';
	const valueObjectsFolder = mod.domainTypes ? `../${voDir}/` : './';

	const summaryParts = [
		`${bc}/ · ${mod.domainTypes ? `${domainDir}/${entDir}/` : `${domainDir}/ (flat)`}`,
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
			folderGlob: `**/${domainDir}/${svcDir}/**`,
			fileNaming,
			summary: '',
		};
	}

	const bc = formatFolderName(mod.bc || 'ordering', language);
	const folderGlob = mod.domainTypes
		? `**/${bc}/**/${domainDir}/${svcDir}/**`
		: `**/${bc}/**/${domainDir}/**`;

	return {
		inheritedFromModule: true,
		language,
		bcName: bc,
		domainTypes: mod.domainTypes,
		folderGlob,
		fileNaming,
		summary: `${bc}/ · ${mod.domainTypes ? `${domainDir}/${svcDir}/` : `${domainDir}/ (flat)`}`,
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
			folderGlob: `**/${appDir}/**`,
			fileNaming,
			summary: '',
		};
	}

	const bc = formatFolderName(mod.bc || 'ordering', language);
	const folderGlob = `**/${bc}/**/${appDir}/**`;
	const extras = [mod.cqrs ? 'CQRS' : '', mod.useCaseFolders ? 'Screaming' : ''].filter(Boolean).join(' · ');

	return {
		inheritedFromModule: true,
		language,
		bcName: bc,
		cqrs: mod.cqrs,
		useCaseFolders: mod.useCaseFolders,
		folderGlob,
		fileNaming,
		summary: `${bc}/${appDir}/${extras ? ` · ${extras}` : ''}`,
	};
}
