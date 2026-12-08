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

export interface BoundedContextBlueprint {
	name?: string;
	classification?: 'core' | 'supporting' | 'generic';
	updatedAt?: string;
}

export interface ModuleBlueprint {
	bc: string;
	model: 'aggregate' | 'capability';
	packaging: 'feature' | 'component' | 'hexagonal';
	traffic: 'events' | 'interface';
	enforcement: 'archtests' | 'build';
	cqrs: boolean;
	useCaseFolders: boolean;
	domainTypes: boolean;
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
	boundedContext?: BoundedContextBlueprint;
	module?: ModuleBlueprint;
	valueObject?: ValueObjectBlueprint;
}

function emptyBlueprint(): ArchitectureBlueprint {
	return { version: 1 };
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
	bcName: string | null;
	domainTypes: boolean;
	folderGlob: string;
	exceptionsFolder: string;
	summary: string;
}

export function deriveValueObjectContext(bp: ArchitectureBlueprint): DerivedValueObjectContext {
	const mod = bp.module;
	if (!mod) {
		return {
			inheritedFromModule: false,
			bcName: bp.boundedContext?.name ?? null,
			domainTypes: true,
			folderGlob: '**/domain/value-objects/**',
			exceptionsFolder: '../exceptions/',
			summary: '',
		};
	}

	const bc = mod.bc || 'ordering';
	const folderGlob = mod.domainTypes
		? `**/${bc}/**/domain/value-objects/**`
		: `**/${bc}/**/domain/**`;
	const exceptionsFolder = mod.domainTypes ? '../exceptions/' : './';

	return {
		inheritedFromModule: true,
		bcName: bc,
		domainTypes: mod.domainTypes,
		folderGlob,
		exceptionsFolder,
		summary: `${bc}/ · ${mod.domainTypes ? 'domain/value-objects/' : 'domain/ (flat)'}`,
	};
}
