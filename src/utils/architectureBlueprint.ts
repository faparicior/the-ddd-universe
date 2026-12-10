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

export interface ArchitectureBlueprint {
	version: 1;
	language?: BlueprintLanguage;
	boundedContext?: BoundedContextBlueprint;
	module?: ModuleBlueprint;
	valueObject?: ValueObjectBlueprint;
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

export function updateBlueprintSlice<K extends 'boundedContext' | 'module' | 'valueObject'>(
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

export function clearBlueprintSlice<K extends 'boundedContext' | 'module' | 'valueObject'>(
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
