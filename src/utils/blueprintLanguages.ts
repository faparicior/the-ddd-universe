import type { BlueprintLanguage } from './architectureBlueprint';

export interface LanguageProfile {
	id: BlueprintLanguage;
	shortLabel: string;
	label: string;
	ext: string;
	fence: string;
	unitTestRunner: string;
	archTestTool: string;
	archTestExt: string;
	forbiddenOrms: string;
	defaultNaming: 'kebab' | 'pascal';
}

export const LANG_PROFILES: Record<BlueprintLanguage, LanguageProfile> = {
	ts: {
		id: 'ts',
		shortLabel: 'TypeScript',
		label: 'TypeScript',
		ext: '.ts',
		fence: 'ts',
		unitTestRunner: 'Vitest',
		archTestTool: '@nielspeter/ts-archunit + Vitest',
		archTestExt: '.arch.test.ts',
		forbiddenOrms: 'TypeORM, Prisma, MikroORM, Mongoose',
		defaultNaming: 'kebab',
	},
	php: {
		id: 'php',
		shortLabel: 'PHP',
		label: 'PHP 8.3+ (PSR-4)',
		ext: '.php',
		fence: 'php',
		unitTestRunner: 'PHPUnit',
		archTestTool: 'PHPat (PHPStan)',
		archTestExt: 'ArchTest.php',
		forbiddenOrms: 'Doctrine ORM attributes/annotations, Eloquent Model',
		defaultNaming: 'pascal',
	},
	kotlin: {
		id: 'kotlin',
		shortLabel: 'Kotlin',
		label: 'Kotlin / JVM',
		ext: '.kt',
		fence: 'kotlin',
		unitTestRunner: 'JUnit 5 + Kotest',
		archTestTool: 'Konsist + JUnit 5',
		archTestExt: 'ArchTest.kt',
		forbiddenOrms: 'JPA (@Entity, @Column), Hibernate, Spring Data, Exposed',
		defaultNaming: 'pascal',
	},
};

export function getLanguageProfile(lang?: BlueprintLanguage): LanguageProfile {
	return LANG_PROFILES[lang ?? 'ts'] ?? LANG_PROFILES.ts;
}
