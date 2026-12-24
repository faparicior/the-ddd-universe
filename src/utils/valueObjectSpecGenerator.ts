import type { BlueprintLanguage, ValueObjectBlueprint } from './architectureBlueprint';
import { getLanguageProfile } from './blueprintLanguages';

export type ValueObjectSpecConfig = Omit<ValueObjectBlueprint, 'updatedAt'>;

export const DEFAULT_VO_SPEC: ValueObjectSpecConfig = {
	folderGlob: '**/domain/value-objects/**',
	folderCustom: false,
	fileNaming: 'kebab',
	blockEntitiesRepos: true,
	enforceErrorSuffix: true,
	exceptionsFolder: '../exceptions/',
	construction: 'private-factory',
	factories: ['create', 'fromData'],
	objectFreeze: false,
	stateAccess: 'value-or-semantic',
	requireEquals: true,
	errorHandling: 'domain-error',
	inheritance: 'standalone',
	primitives: ['string', 'number', 'boolean', 'date', 'enum', 'uuid', 'composite', 'collection'],
	promptStyles: ['direct', 'spec', 'refactor'],
	includeUnitTests: true,
	datasetSize: '500',
	testMode: 'ts-archunit',
};

const FILE_NAMING_EXAMPLE: Record<ValueObjectSpecConfig['fileNaming'], string> = {
	kebab: 'conference-name.ts',
	'kebab-vo': 'conference-name.vo.ts',
	pascal: 'ConferenceName.ts',
};

const FILE_NAMING_REGEX_SRC: Record<ValueObjectSpecConfig['fileNaming'], string> = {
	kebab: '^[a-z][a-z0-9]*(?:-[a-z0-9]+)*\\.ts$',
	'kebab-vo': '^[a-z][a-z0-9]*(?:-[a-z0-9]+)*\\.vo\\.ts$',
	pascal: '^[A-Z][A-Za-z0-9]*\\.ts$',
};

export function sampleFilePath(cfg: ValueObjectSpecConfig): string {
	const dir = cfg.folderGlob
		.replace(/^\*\*\//, 'src/')
		.replace(/\/\*\*$/, '')
		.replace(/\*+/g, 'conference');
	return `${dir}/${FILE_NAMING_EXAMPLE[cfg.fileNaming]}`;
}

export function generateSignaturePreview(cfg: ValueObjectSpecConfig, lang: string): string {
	const es = lang === 'es';
	const pathHeader = `// ${sampleFilePath(cfg)}`;
	const factories = cfg.factories.length > 0 ? cfg.factories : ['create'];
	const excBase = cfg.exceptionsFolder.endsWith('/') ? cfg.exceptionsFolder : `${cfg.exceptionsFolder}/`;

	const imports: string[] = [];
	if (cfg.inheritance === 'base-class') {
		imports.push(`import { ValueObject } from '../value-object.js';`);
	} else if (cfg.inheritance === 'primitive-base-classes') {
		imports.push(`import { StringValueObject } from '../../shared/domain/value-objects/string-value-object.js';`);
	}
	if (cfg.errorHandling === 'result') {
		imports.push(`import { Result } from '../result.js';`);
	}
	const errClass = cfg.enforceErrorSuffix ? 'ConferenceNameTooShortError' : 'InvalidConferenceName';
	const errFile = cfg.enforceErrorSuffix ? 'conference-name-too-short-error.js' : 'invalid-conference-name.js';
	imports.push(`import { ${errClass} } from '${excBase}${errFile}';`);

	const classDecl =
		cfg.inheritance === 'base-class'
			? 'export class ConferenceName extends ValueObject<string> {'
			: cfg.inheritance === 'primitive-base-classes'
				? 'export class ConferenceName extends StringValueObject {'
				: 'export class ConferenceName {';

	const ctorScope = cfg.construction === 'private-factory' ? 'private' : 'public';
	const freezeLine = cfg.objectFreeze ? '\n    Object.freeze(this);' : '';
	const superLine = cfg.inheritance !== 'standalone' ? '\n    super(_value);' : '';

	let ctorBlock = '';
	if (cfg.construction === 'private-factory') {
		ctorBlock =
			superLine || freezeLine
				? `  ${ctorScope} constructor(private readonly _value: string) {${superLine}${freezeLine}\n  }`
				: `  ${ctorScope} constructor(private readonly _value: string) {}`;
	} else {
		const guardBody =
			cfg.errorHandling === 'domain-error'
				? `    if (_value.trim().length < 3) {\n      throw new ${errClass}();\n    }`
				: `    // ${es ? 'Con constructor público se recomienda validar en una factoría Result' : 'With public constructor, prefer a static Result factory for non-throwing errors'}`;
		ctorBlock = `  ${ctorScope} constructor(private readonly _value: string) {${superLine}\n${guardBody}${freezeLine}\n  }`;
	}

	const factoryBlocks: string[] = [];
	if (cfg.construction === 'private-factory') {
		if (factories.includes('create')) {
			if (cfg.errorHandling === 'result') {
				factoryBlocks.push(`  public static create(raw: string): Result<ConferenceName, ${errClass}> {
    const trimmed = raw.trim();
    if (trimmed.length < 3) {
      return Result.fail(new ${errClass}());
    }
    return Result.ok(new ConferenceName(trimmed));
  }`);
			} else {
				factoryBlocks.push(`  public static create(raw: string): ConferenceName {
    const trimmed = raw.trim();
    if (trimmed.length < 3) {
      throw new ${errClass}();
    }
    return new ConferenceName(trimmed);
  }`);
			}
		}
		if (factories.includes('fromData')) {
			factoryBlocks.push(`  public static fromData(raw: string): ConferenceName {
    return ConferenceName.create(raw)${cfg.errorHandling === 'result' ? '.getValue()' : ''};
  }`);
		}
		if (factories.includes('fromString')) {
			factoryBlocks.push(`  public static fromString(raw: string): ConferenceName {
    return ConferenceName.create(raw)${cfg.errorHandling === 'result' ? '.getValue()' : ''};
  }`);
		}
		if (factories.includes('of')) {
			factoryBlocks.push(`  public static of(raw: string): ConferenceName {
    return ConferenceName.create(raw)${cfg.errorHandling === 'result' ? '.getValue()' : ''};
  }`);
		}
	}

	const getterBlock = `  public get value(): string {
    return this._value;
  }`;

	const primitivesBlock =
		cfg.stateAccess === 'primitives-too'
			? `  public toPrimitives(): string {
    return this._value;
  }`
			: '';

	const equalsBlock = cfg.requireEquals
		? `  public equals(other: ConferenceName): boolean {
    return other instanceof ConferenceName && this._value === other._value;
  }`
		: '';

	const parts = [
		pathHeader,
		imports.join('\n'),
		'',
		classDecl,
		ctorBlock,
		...factoryBlocks,
		getterBlock,
		primitivesBlock,
		equalsBlock,
		'}',
	].filter((p, idx, arr) => !(p === '' && idx > 2 && arr[idx - 1] === ''));

	return parts.join('\n\n').replace(`${pathHeader}\n\n`, `${pathHeader}\n`);
}

export function generateDatasetPrompt(cfg: ValueObjectSpecConfig, lang: string): string {
	const es = lang === 'es';
	const factories = cfg.factories.length > 0 ? cfg.factories : ['create'];

	const primitiveCatalog: Record<string, { en: string; es: string }> = {
		string: {
			en: 'string (non-empty, min/max length, regex format like Email/IBAN/Slug, trim/lowercase normalization)',
			es: 'string (no vacío, longitud mín/máx, formato regex tipo Email/IBAN/Slug, normalización trim/lowercase)',
		},
		number: {
			en: 'number (integers, non-negative quantities, bounded ranges, percentages, decimal precision)',
			es: 'number (enteros, cantidades no negativas, rangos acotados, porcentajes, precisión decimal)',
		},
		boolean: {
			en: 'boolean (domain flags with explicit business semantics)',
			es: 'boolean (flags de dominio con semántica de negocio explícita)',
		},
		date: {
			en: 'Date (past-only, future-only, UTC calendar dates, bounded windows)',
			es: 'Date (solo pasado, solo futuro, fechas UTC, ventanas temporales acotadas)',
		},
		enum: {
			en: 'enum / string literal union (closed sets: status, currency ISO-4217, country code, role)',
			es: 'enum / string literal union (conjuntos cerrados: estado, divisa ISO-4217, código de país, rol)',
		},
		uuid: {
			en: 'UUID / typed identifier (RFC-4122 validation, strong ID wrapping)',
			es: 'UUID / identificador tipado (validación RFC-4122, envoltorio de IDs)',
		},
		composite: {
			en: 'composite Value Objects (multiple readonly properties with cross-field invariants: Money, DateRange, Coordinates, Address)',
			es: 'Value Objects compuestos (múltiples propiedades readonly con invariantes cruzadas: Money, DateRange, Coordinates, Address)',
		},
		collection: {
			en: 'immutable collections (readonly array of Value Objects, deduplication, min/max item counts)',
			es: 'colecciones inmutables (array readonly de Value Objects, deduplicación, mínimo/máximo de elementos)',
		},
	};

	const promptStyleCatalog: Record<string, { en: string; es: string }> = {
		direct: {
			en: 'Short direct request (e.g. "Create a Value Object for a Spanish postal code")',
			es: 'Petición directa corta (ej. "Crea un Value Object para un código postal español")',
		},
		spec: {
			en: 'Structured business-rule / ADR spec (with BR-XXX invariants and edge cases)',
			es: 'Especificación estructurada tipo BR/ADR (con invariantes BR-XXX y casos límite)',
		},
		refactor: {
			en: 'Refactor from primitive obsession (given a class with raw primitives, extract a compliant Value Object)',
			es: 'Refactor desde primitive obsession (dada una clase con primitivos crudos, extraer el Value Object)',
		},
	};

	const selectedPrimitives = (cfg.primitives.length ? cfg.primitives : ['string'])
		.map((k) => `- ${primitiveCatalog[k]?.[es ? 'es' : 'en'] ?? k}`)
		.join('\n');

	const selectedStyles = (cfg.promptStyles.length ? cfg.promptStyles : ['direct'])
		.map((k) => `- ${promptStyleCatalog[k]?.[es ? 'es' : 'en'] ?? k}`)
		.join('\n');

	const forbiddenLayers = [
		'infrastructure',
		'application',
		'interfaces',
		...(cfg.blockEntitiesRepos ? ['domain/entities', 'domain/repositories'] : []),
	].join(', ');

	const namingRule =
		cfg.fileNaming === 'kebab'
			? `kebab-case (${FILE_NAMING_EXAMPLE.kebab})`
			: cfg.fileNaming === 'kebab-vo'
				? `kebab-case + .vo.ts (${FILE_NAMING_EXAMPLE['kebab-vo']})`
				: `PascalCase (${FILE_NAMING_EXAMPLE.pascal})`;

	const constructionRule =
		cfg.construction === 'private-factory'
			? es
				? `Constructor \`private\` + factoría estática pública (${factories.map((f) => `\`${f}()\``).join(', ')}). Todas las factorías validan siempre las invariantes (*Always-Valid*); las secundarias como \`fromData({ ... })\` en compuestos delegan en \`create()\`.`
				: `\`private\` constructor + public static factory (${factories.map((f) => `\`${f}()\``).join(', ')}). All factories always validate invariants (*Always-Valid*); secondary factories such as \`fromData({ ... })\` on composites delegate to \`create()\`.`
			: es
				? 'Constructor `public` que valida todas las invariantes antes de asignar.'
				: '`public` constructor that validates all invariants before assigning.';

	const excBase = cfg.exceptionsFolder.endsWith('/') ? cfg.exceptionsFolder : `${cfg.exceptionsFolder}/`;
	const requireExternalExceptions = excBase !== './' && excBase !== '.';

	const errorRule =
		cfg.errorHandling === 'result'
			? es
				? 'Gestión de errores con patrón `Result<T, E>` (sin lanzar `throw` en validaciones de negocio).'
				: 'Error handling via `Result<T, E>` pattern (no `throw` for domain invariant failures).'
			: es
				? `Lanzar excepciones de dominio específicas desde \`${excBase}\`${cfg.enforceErrorSuffix ? ' terminadas en `Error`' : ''}. Prohibido lanzar errores genéricos (\`Error\`, \`RangeError\`, \`TypeError\`, etc.)${requireExternalExceptions ? ` ni declarar clases \`*Error\` inline dentro del Value Object` : ''}. Prohibido definir, importar o devolver wrappers \`Result<T, E>\`; mantén la clase concisa y enfocada.`
				: `Throw specific domain exceptions imported from \`${excBase}\`${cfg.enforceErrorSuffix ? ' ending with `Error`' : ''}. Never throw generic built-in errors (\`Error\`, \`RangeError\`, \`TypeError\`, etc.)${requireExternalExceptions ? ` or declare \`*Error\` classes inline inside the Value Object file` : ''}. Do NOT define, import, or return \`Result<T, E>\` wrappers; keep the class focused and concise.`;

	const stateRule =
		cfg.stateAccess === 'primitives-too'
			? es
				? 'Exponer `get value()` en VOs escalares de una propiedad, getters semánticos en VOs compuestos y de colección (`readonly T[]`, `ReadonlyArray<T>`, `ReadonlySet`, `ReadonlyMap`), y además `toPrimitives()`. Nunca uses el mismo nombre en un campo `private readonly` y en su `get` (usa prefijo `_`, p. ej. `private readonly _value` + `get value()`, `private readonly _amount` + `get amount()`, para evitar `TS2300`).'
				: 'Expose `get value()` on single-scalar VOs, semantic getters on composite and collection VOs (`readonly T[]`, `ReadonlyArray<T>`, `ReadonlySet`, `ReadonlyMap`), plus `toPrimitives()`. Never give a `private readonly` field the same name as its `get` accessor (prefix backing fields with `_`, e.g. `private readonly _value` + `get value()`, `private readonly _amount` + `get amount()`, to avoid `TS2300`).'
			: es
				? 'Exponer `get value()` en VOs escalares de una sola propiedad y getters públicos semánticos en VOs compuestos y de colección (`readonly T[]`, `ReadonlyArray<T>`, `ReadonlySet`, `ReadonlyMap`). Nunca uses el mismo nombre en un campo `private readonly` y en su `get` (usa prefijo `_`, p. ej. `private readonly _value` + `get value()`, `private readonly _amount` + `get amount()`, para evitar `TS2300`).'
				: 'Expose `get value()` on single-scalar VOs and semantic public getters on composite and collection VOs (`readonly T[]`, `ReadonlyArray<T>`, `ReadonlySet`, `ReadonlyMap`). Never give a `private readonly` field the same name as its `get` accessor (prefix backing fields with `_`, e.g. `private readonly _value` + `get value()`, `private readonly _amount` + `get amount()`, to avoid `TS2300`).';

	const inheritanceRule =
		cfg.inheritance === 'base-class'
			? es
				? 'Extender de `ValueObject<T>`.'
				: 'Extend `ValueObject<T>`.'
			: cfg.inheritance === 'primitive-base-classes'
				? es
					? 'VOs escalares extienden de clases base por primitivo (`StringValueObject`, `IntValueObject`/`NumberValueObject`, `UuidValueObject`, `BooleanValueObject`); los VOs compuestos (`Money`, `DateRange`) son clases independientes.'
					: 'Scalar VOs extend primitive base classes (`StringValueObject`, `IntValueObject`/`NumberValueObject`, `UuidValueObject`, `BooleanValueObject`); composite VOs (`Money`, `DateRange`) remain standalone classes.'
				: es
					? 'Clase independiente (*standalone*). Prohibido el antipatrón `implements Self`.'
					: 'Standalone class. Do NOT use the redundant `implements Self` anti-pattern.';

	const testsLine = cfg.includeUnitTests
		? es
			? '- Incluye en el campo `"tests"` tests unitarios en Vitest cubriendo: happy path, casos límite de invariantes, igualdad por valor e inmutabilidad.'
			: '- Include Vitest unit tests in the `"tests"` field covering: happy path, boundary invariants, value equality, and immutability.'
		: es
			? '- Deja `"tests": ""` (solo necesitamos el código del Value Object).'
			: '- Leave `"tests": ""` (only the Value Object implementation is needed).';

	if (es) {
		return `Actúa como un generador de datasets sintéticos de alta precisión para fine-tuning de modelos pequeños en TypeScript + DDD.

Objetivo: generar ${cfg.datasetSize} ejemplos diversos y 100% conformes en formato JSONL (una línea JSON válida por ejemplo) para Value Objects en TypeScript (strict mode). Cada ejemplo será validado automáticamente contra un script de tests de arquitectura AST y \`tsc --noEmit\`; cualquier violación descarta el ejemplo.

## 1. Ubicación y colaboradores (reglas de arquitectura)
- Carpeta destino: \`${cfg.folderGlob}\`
- Naming de archivo: ${namingRule}
- Imports prohibidos: nunca importar desde ${forbiddenLayers}, ni librerías de infraestructura/framework.
- Excepciones colaboradoras: ubicadas en \`${cfg.exceptionsFolder}\`${cfg.enforceErrorSuffix ? ' con sufijo `Error`' : ''}.

## 2. Contrato interno obligatorio de la clase (AST)
- Exportar la clase con \`export class\` (sin type aliases ni branded types).
- Construcción: ${constructionRule}
- Inmutabilidad: todas las propiedades (tanto de clase como *parameter properties*) deben ser \`private readonly\`. Prohibidos los \`set\` accessors y la mutación de estado.${cfg.objectFreeze ? ' Llamar a `Object.freeze(this)` en el constructor.' : ''}
- Acceso al estado: ${stateRule}
- Igualdad: ${cfg.requireEquals ? 'Implementar método de instancia público `equals(other: ClassName): boolean` comparando por valor.' : 'Opcional.'}
- Invariantes inválidas: ${errorRule}
- Herencia: ${inheritanceRule}
- Tipado estricto: prohibido \`any\`, tipos de retorno explícitos en métodos públicos.

## 3. Matriz de cobertura (repartir de forma equilibrada entre múltiples dominios: fintech, e-commerce, salud, logística, SaaS, educación)
${selectedPrimitives}

## 4. Diversidad de prompts de entrada (para evitar sobreajuste del modelo pequeño)
${selectedStyles}

## 5. Formato de salida estricto (JSONL)
Devuelve únicamente líneas JSON válidas sin texto adicional ni bloques markdown:
{"prompt":"<instrucción realista del desarrollador>","filePath":"<ruta cumpliendo el glob y naming>","code":"<código TypeScript completo del Value Object>","tests":"<unit tests Vitest o vacío>","metadata":{"primitiveType":"string|number|boolean|date|enum|uuid|composite|collection","promptStyle":"direct|spec|refactor","domain":"<nombre del dominio>"}}
${testsLine}`;
	}

	return `Act as a high-precision synthetic dataset generator for fine-tuning small code models on TypeScript + DDD.

Goal: generate ${cfg.datasetSize} diverse, 100% compliant examples in JSONL format (one valid JSON object per line) for TypeScript Value Objects (strict mode). Every sample will be automatically filtered by an AST architecture test suite and \`tsc --noEmit\`; any violation discards the sample.

## 1. File placement & collaborators (architecture rules)
- Target folder: \`${cfg.folderGlob}\`
- File naming: ${namingRule}
- Forbidden imports: never import from ${forbiddenLayers}, or infrastructure/framework libraries.
- Collaborating domain exceptions: located in \`${cfg.exceptionsFolder}\`${cfg.enforceErrorSuffix ? ' ending with `Error`' : ''}.

## 2. Mandatory internal class contract (AST)
- Export the class with \`export class\` (no branded type aliases).
- Construction: ${constructionRule}
- Immutability: all properties (both class fields and constructor parameter properties) must be \`private readonly\`. No \`set\` accessors or state mutation.${cfg.objectFreeze ? ' Call `Object.freeze(this)` in the constructor.' : ''}
- State access: ${stateRule}
- Equality: ${cfg.requireEquals ? 'Implement public instance method `equals(other: ClassName): boolean` comparing by value.' : 'Optional.'}
- Invalid invariants: ${errorRule}
- Inheritance: ${inheritanceRule}
- Strict typing: no \`any\`, explicit return types on public methods.

## 3. Coverage matrix (distribute evenly across domains: fintech, e-commerce, healthcare, logistics, SaaS, education)
${selectedPrimitives}

## 4. Input prompt diversity (to prevent student-model overfitting)
${selectedStyles}

## 5. Strict output format (JSONL)
Output only valid JSON lines with no extra prose or markdown fences:
{"prompt":"<realistic developer instruction>","filePath":"<path matching glob and naming>","code":"<complete TypeScript Value Object code>","tests":"<Vitest unit tests or empty>","metadata":{"primitiveType":"string|number|boolean|date|enum|uuid|composite|collection","promptStyle":"direct|spec|refactor","domain":"<domain name>"}}
${testsLine}`;
}

export function generateArchTestTsArchUnit(cfg: ValueObjectSpecConfig): string {
	const factories = cfg.factories.length > 0 ? cfg.factories : ['create'];
	const factoriesLiteral = JSON.stringify(factories);
	const fileRegexSrc = FILE_NAMING_REGEX_SRC[cfg.fileNaming];
	const excBase = cfg.exceptionsFolder.endsWith('/') ? cfg.exceptionsFolder : `${cfg.exceptionsFolder}/`;
	const requireExternalExceptions = excBase !== './' && excBase !== '.';

	const extraForbiddenImports = cfg.blockEntitiesRepos
		? `\n        .and()\n        .notImportFrom('**/domain/entities/**')\n        .and()\n        .notImportFrom('**/domain/repositories/**')`
		: '';

	const ctorCheck =
		cfg.construction === 'private-factory'
			? `      // VO-001: Private constructor + public static factory
      const privateCtor = cls.getConstructors().find((c: any) => c.getScope?.() === 'private');
      if (!privateCtor) {
        add('VO-001', \`Value Object "\${name}" must have a private constructor.\`);
      }

      const allowedFactories = ${factoriesLiteral};
      const hasFactory = cls
        .getMethods()
        .some((m: any) => m.isStatic() && m.getScope?.() !== 'private' && allowedFactories.includes(m.getName()));
      if (!hasFactory) {
        add('VO-002', \`Value Object "\${name}" must expose a public static factory (\${allowedFactories.join(', ')}).\`);
      }`
			: `      // VO-001: Public constructor
      const publicCtor = cls.getConstructors().find((c: any) => c.getScope?.() !== 'private');
      if (!publicCtor) {
        add('VO-001', \`Value Object "\${name}" must declare a public constructor.\`);
      }`;

	const freezeCheck = cfg.objectFreeze
		? `\n      // VO-004b: Runtime immutability via Object.freeze(this)
      const ctorBody = cls.getConstructors()[0]?.getBodyText?.() ?? '';
      if (!/Object\\.freeze\\s*\\(\\s*this\\s*\\)/.test(ctorBody)) {
        add('VO-004b', \`Value Object "\${name}" must call Object.freeze(this) in its constructor.\`);
      }`
		: '';

	const primitivesCheck =
		cfg.stateAccess === 'primitives-too'
			? `\n      // VO-005b: toPrimitives() serialization method
      const toPrimitives = cls.getMethod('toPrimitives');
      if (!toPrimitives || toPrimitives.isStatic() || toPrimitives.getScope?.() === 'private') {
        add('VO-005b', \`Value Object "\${name}" must expose a public toPrimitives() method.\`);
      }`
			: '';

	const equalsCheck = cfg.requireEquals
		? `\n      // VO-006: Value equality
      const equalsMethod = cls.getMethod('equals');
      if (!equalsMethod || equalsMethod.isStatic() || equalsMethod.getScope?.() === 'private') {
        add('VO-006', \`Value Object "\${name}" must implement a public instance equals(other) method.\`);
      }`
		: '';

	const errorCheck =
		cfg.errorHandling === 'result'
			? `\n      // VO-007: Result<T, E> pattern (no throw statements in class)
      if (/\\bthrow\\s+new\\b/.test(cls.getText())) {
        add('VO-007', \`Value Object "\${name}" must return Result<T, E> instead of throwing exceptions.\`);
      }`
			: `\n      // VO-007: Domain exception contract (no Result wrappers, no generic built-ins${cfg.enforceErrorSuffix ? ', *Error suffix' : ''}${requireExternalExceptions ? `, imported from ${excBase}` : ''})
      const fileSourceText = cls.getSourceFile?.()?.getText?.() ?? cls.getText();
      if (RESULT_WRAPPER_RE.test(fileSourceText)) {
        add('VO-007', \`Value Object "\${name}" must throw typed domain exceptions, not define or return Result<T, E>.\`);
      }
      const importedFrom = new Map<string, string>();
      for (const imp of cls.getSourceFile?.()?.getImportDeclarations?.() ?? []) {
        const modSpec = imp.getModuleSpecifierValue?.() ?? '';
        for (const named of imp.getNamedImports?.() ?? []) {
          const localName = named.getAliasNode?.()?.getText?.() ?? named.getName();
          importedFrom.set(localName, modSpec);
        }
      }
      const thrownErrors = [...cls.getText().matchAll(/throw\\s+new\\s+([A-Za-z0-9_]+)/g)].map((m) => m[1]);
      for (const errName of thrownErrors) {
        if (GENERIC_JS_ERRORS.has(errName)) {
          add('VO-007', \`Generic built-in "\${errName}" is forbidden in "\${name}"; throw a specific domain exception instead.\`);
        }${
					cfg.enforceErrorSuffix
						? ` else if (!errName.endsWith('Error')) {
          add('VO-007', \`Thrown exception "\${errName}" in "\${name}" must end with "Error".\`);
        }`
						: ''
				}${
					requireExternalExceptions
						? ` else {
          const fromPath = importedFrom.get(errName);
          const exceptionsBarrel = EXCEPTIONS_FOLDER.replace(/\\/+$/, '');
          if (!fromPath || (fromPath !== exceptionsBarrel && !fromPath.startsWith(EXCEPTIONS_FOLDER))) {
            add('VO-007', \`Domain exception "\${errName}" in "\${name}" must use a named import ({ \${errName} }) from "\${EXCEPTIONS_FOLDER}<file>" (or "\${exceptionsBarrel}").\`);
          }
        }`
						: ''
				}
      }`;

	const inheritanceCheck =
		cfg.inheritance === 'base-class' || cfg.inheritance === 'primitive-base-classes'
			? `\n      // VO-008: Base class contract (${cfg.inheritance === 'primitive-base-classes' ? 'StringValueObject / NumberValueObject / UuidValueObject / ValueObject<T>' : 'ValueObject<T>'})
      const baseClass = cls.getExtends()?.getText?.() ?? '';
      if (!/^[A-Za-z0-9_]*ValueObject(<.*>)?$/.test(baseClass)) {
        add('VO-008', \`Value Object "\${name}" must extend ${cfg.inheritance === 'primitive-base-classes' ? 'a *ValueObject base class (e.g. StringValueObject, UuidValueObject)' : 'ValueObject<T>'}.\`);
      }`
			: `\n      // VO-008: No redundant "implements Self" anti-pattern
      const implementsSelf = cls.getImplements().some((i: any) => i.getText().trim() === name);
      if (implementsSelf) {
        add('VO-008', \`Value Object "\${name}" has redundant "implements \${name}".\`);
      }`;

	return `/**
 * Executable Architecture ADR — Value Object Conventions
 * Generated by The DDD Universe (AI + DDD Spec Builder)
 *
 * Uses @nielspeter/ts-archunit (ts-morph AST) + Vitest.
 * Returns ALL violations per class via flatMap for fast CI & AI-agent feedback.
 */
import { describe, it } from 'vitest';
import { project, modules, classes, defineCondition, getElementFile } from '@nielspeter/ts-archunit';

const targetModule = process.env.TARGET_MODULE;
const tsconfigPath = targetModule
  ? \`packages/modules/\${targetModule}/tsconfig.json\`
  : 'tsconfig.json';

const p = project(tsconfigPath);
const VO_GLOB = '${cfg.folderGlob}';
const FILE_NAME_RE = new RegExp('${fileRegexSrc}');
const EXCEPTIONS_FOLDER = '${excBase}';
const GENERIC_JS_ERRORS = new Set(['Error', 'TypeError', 'RangeError', 'SyntaxError', 'ReferenceError', 'URIError', 'EvalError', 'AggregateError']);
const RESULT_WRAPPER_RE = /\\b(?:type|interface|class)\\s+Result\\b|\\bResult\\.(?:ok|fail|success|failure)\\s*\\(|:\\s*Result\\s*</;

function valueObjectAstConventions() {
  return defineCondition('valueObjectAstConventions', (matchedClasses: any[]) => {
    return matchedClasses.flatMap((cls: any) => {
      const relPath = getElementFile(cls);
      const fileName = relPath.split('/').at(-1) ?? '';
      const name = cls.getName() ?? '<anonymous>';
      if (name.endsWith('Error')) {${
				cfg.errorHandling !== 'result' && requireExternalExceptions
					? `\n        return [{ rule: 'VO-007', element: name, file: relPath, line: cls.getStartLineNumber?.() ?? 0, message: \`Domain exception "\${name}" must live in "\${EXCEPTIONS_FOLDER}", not inside the Value Objects folder.\` }];`
					: `\n        return [];`
			}
      }

      const violations: any[] = [];
      const add = (rule: string, message: string, line = cls.getStartLineNumber?.() ?? 0) =>
        violations.push({ rule, element: name, file: relPath, line, message });

      // VO-000: File naming convention
      if (!FILE_NAME_RE.test(fileName)) {
        add('VO-000', \`File "\${fileName}" does not match naming rule ${fileRegexSrc}.\`);
      }

${ctorCheck}

      // VO-003: Immutability — no setters
      const setters = cls.getSetAccessors();
      if (setters.length > 0) {
        add('VO-003', \`Value Object "\${name}" must not define setters: \${setters.map((s: any) => s.getName()).join(', ')}.\`);
      }

      // VO-004: Immutability — all class & constructor parameter properties must be private readonly
      const ctor = cls.getConstructors()[0];
      const classProps = cls.getProperties().filter((prop: any) => !prop.isStatic());
      const paramProps = (ctor?.getParameters() ?? []).filter((param: any) => param.isParameterProperty());

      for (const prop of [...classProps, ...paramProps]) {
        if (!prop.isReadonly()) {
          add('VO-004', \`Property "\${prop.getName()}" in "\${name}" must be readonly.\`, prop.getStartLineNumber?.() ?? 0);
        }
        if (prop.getScope?.() !== 'private') {
          add('VO-004', \`Property "\${prop.getName()}" in "\${name}" must be private readonly.\`, prop.getStartLineNumber?.() ?? 0);
        }
      }${freezeCheck}

      // VO-005: State access — get value() on single-scalar VOs, public semantic getters on composite/collection VOs
      const allProps = [...classProps, ...paramProps];
      const totalProps = allProps.length;
      const singlePropTypeText = totalProps === 1 ? (allProps[0].getTypeNode?.()?.getText?.() ?? allProps[0].getText?.() ?? '') : '';
      const isSingleCollection = totalProps === 1 && /(\\[\\]|Array<|ReadonlyArray<|Set<|ReadonlySet<|Map<|ReadonlyMap<)/.test(singlePropTypeText);
      const publicGetters = cls.getGetAccessors().filter((g: any) => g.getScope?.() !== 'private');
      if (totalProps <= 1 && !isSingleCollection) {
        if (!publicGetters.some((g: any) => g.getName() === 'value')) {
          add('VO-005', \`Single-property Value Object "\${name}" must expose a public "get value()" getter.\`);
        }
      } else if (publicGetters.length === 0) {
        add('VO-005', \`Composite or collection Value Object "\${name}" must expose public getters for its state.\`);
      }${primitivesCheck}${equalsCheck}${errorCheck}${inheritanceCheck}

      return violations;
    });
  });
}

describe('Value Object Architecture ADR', () => {
  it('enforces Value Object internal AST contract and file naming', () => {
    classes(p)
      .that()
      .resideInFolder(VO_GLOB)
      .should()
      .satisfy(valueObjectAstConventions())
      .because('Value Objects must enforce immutability, valid construction, and value semantics')
      .check();
  });

  it('keeps Value Objects isolated from outer layers and forbidden domain collaborators', () => {
    modules(p)
      .that()
      .resideInFolder(VO_GLOB)
      .should()
      .notImportFrom('**/infrastructure/**')
      .and()
      .notImportFrom('**/application/**')
      .and()
      .notImportFrom('**/interfaces/**')
      .and()
      .notImportFrom('**/ui/**')
      .and()
      .notImportFrom('**/primary-adapters/**')
      .and()
      .notImportFrom('**/secondary-adapters/**')
      .and()
      .notImportFrom('**/driving/**')
      .and()
      .notImportFrom('**/driven/**')
      .and()
      .notImportFrom('**/inbound/**')
      .and()
      .notImportFrom('**/outbound/**')${extraForbiddenImports}
      .because('Value Objects are pure domain building blocks')
      .check();
  });
});
`;
}

export function generateDatasetFilterScript(cfg: ValueObjectSpecConfig): string {
	const factories = cfg.factories.length > 0 ? cfg.factories : ['create'];
	const factoriesLiteral = JSON.stringify(factories);
	const fileRegexSrc = FILE_NAMING_REGEX_SRC[cfg.fileNaming];
	const excBase = cfg.exceptionsFolder.endsWith('/') ? cfg.exceptionsFolder : `${cfg.exceptionsFolder}/`;
	const requireExternalExceptions = excBase !== './' && excBase !== '.';
	const forbiddenImportTokens = [
		'/infrastructure/',
		'/application/',
		'/interfaces/',
		'/ui/',
		'/primary-adapters/',
		'/secondary-adapters/',
		'/driving/',
		'/driven/',
		'/inbound/',
		'/outbound/',
		...(cfg.blockEntitiesRepos ? ['/entities/', '/repositories/'] : []),
	];

	return `/**
 * Standalone Value Object Dataset Filter (Zero extra AST dependencies — uses TypeScript Compiler API)
 * Generated by The DDD Universe (AI + DDD Spec Builder)
 *
 * Usage:
 *   npx tsx validate-vo-dataset.ts raw-dataset.jsonl verified.jsonl rejected.jsonl
 *
 * Also exports \`validateValueObjectSource(code, filePath)\` so you can reuse the exact same
 * rules inside unit/architecture tests or a rejection-sampling loop.
 */
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

export interface Violation {
  rule: string;
  message: string;
  line: number;
}

const FILE_NAME_RE = new RegExp('${fileRegexSrc}');
const FORBIDDEN_IMPORTS = ${JSON.stringify(forbiddenImportTokens)};
const ALLOWED_FACTORIES = ${factoriesLiteral};
const EXCEPTIONS_FOLDER = '${excBase}';
const GENERIC_JS_ERRORS = new Set(['Error', 'TypeError', 'RangeError', 'SyntaxError', 'ReferenceError', 'URIError', 'EvalError', 'AggregateError']);
const RESULT_WRAPPER_RE = /\\b(?:type|interface|class)\\s+Result\\b|\\bResult\\.(?:ok|fail|success|failure)\\s*\\(|:\\s*Result\\s*</;

function hasModifier(node: ts.HasModifiers, kind: ts.SyntaxKind): boolean {
  return Boolean(ts.getModifiers(node)?.some((m) => m.kind === kind));
}

export function validateValueObjectSource(sourceCode: string, filePath = '${sampleFilePath(cfg)}'): Violation[] {
  const violations: Violation[] = [];
  const sf = ts.createSourceFile(filePath, sourceCode, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);

  const add = (rule: string, message: string, node?: ts.Node) => {
    const line = node ? sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1 : 0;
    violations.push({ rule, message, line });
  };

  // 1. Syntax diagnostics check
  const parseDiagnostics = (sf as ts.SourceFile & { parseDiagnostics?: ts.Diagnostic[] }).parseDiagnostics ?? [];
  for (const diag of parseDiagnostics) {
    add('TS-SYNTAX', ts.flattenDiagnosticMessageText(diag.messageText, ' '));
  }

  // 2. File naming check
  const baseName = path.basename(filePath);
  if (!FILE_NAME_RE.test(baseName)) {
    add('VO-000', \`File "\${baseName}" does not match naming pattern ${fileRegexSrc}.\`);
  }

  // 3. Import boundary check + map named imports for VO-007 source check
  const importedFrom = new Map<string, string>();
  for (const stmt of sf.statements) {
    if (ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier)) {
      const spec = stmt.moduleSpecifier.text;
      if (FORBIDDEN_IMPORTS.some((bad) => spec.includes(bad))) {
        add('VO-BOUNDARY', \`Forbidden import "\${spec}" inside Value Object.\`, stmt);
      }
      const namedBindings = stmt.importClause?.namedBindings;
      if (namedBindings && ts.isNamedImports(namedBindings)) {
        for (const el of namedBindings.elements) {
          importedFrom.set(el.name.text, spec);
        }
      }
    }
  }
${
	cfg.errorHandling !== 'result' && requireExternalExceptions
		? `\n  // 3b. VO-007: Forbid inline *Error classes inside Value Object files
  for (const stmt of sf.statements) {
    if (ts.isClassDeclaration(stmt) && (stmt.name?.text ?? '').endsWith('Error')) {
      add('VO-007', \`Domain exception "\${stmt.name?.text}" must live in "\${EXCEPTIONS_FOLDER}", not inline inside the Value Object file.\`, stmt);
    }
  }\n`
		: ''
}

  // 4. Inspect exported Value Object class(es)
  const classes = sf.statements.filter(
    (s): s is ts.ClassDeclaration =>
      ts.isClassDeclaration(s) && hasModifier(s, ts.SyntaxKind.ExportKeyword) && !(s.name?.text ?? '').endsWith('Error'),
  );

  if (classes.length === 0) {
    add('VO-CLASS', 'No exported Value Object class found.');
    return violations;
  }

  for (const cls of classes) {
    const name = cls.name?.text ?? '<anonymous>';
    const ctors = cls.members.filter(ts.isConstructorDeclaration);
    const ctor = ctors[0];

    // Construction rule
    ${
			cfg.construction === 'private-factory'
				? `if (!ctor || !hasModifier(ctor, ts.SyntaxKind.PrivateKeyword)) {
      add('VO-001', \`"\${name}" must declare a private constructor.\`, ctor ?? cls);
    }
    const hasFactory = cls.members.some(
      (m) =>
        ts.isMethodDeclaration(m) &&
        hasModifier(m, ts.SyntaxKind.StaticKeyword) &&
        !hasModifier(m, ts.SyntaxKind.PrivateKeyword) &&
        ts.isIdentifier(m.name) &&
        ALLOWED_FACTORIES.includes(m.name.text),
    );
    if (!hasFactory) {
      add('VO-002', \`"\${name}" must expose a public static factory (\${ALLOWED_FACTORIES.join(', ')}).\`, cls);
    }`
				: `if (!ctor || hasModifier(ctor, ts.SyntaxKind.PrivateKeyword)) {
      add('VO-001', \`"\${name}" must declare a public constructor.\`, ctor ?? cls);
    }`
		}

    // Immutability: no setters, all class & parameter properties readonly
    for (const member of cls.members) {
      if (ts.isSetAccessorDeclaration(member)) {
        add('VO-003', \`"\${name}" must not define setter "\${member.name.getText(sf)}".\`, member);
      }
      if (ts.isPropertyDeclaration(member) && !hasModifier(member, ts.SyntaxKind.StaticKeyword)) {
        if (!hasModifier(member, ts.SyntaxKind.ReadonlyKeyword)) {
          add('VO-004', \`Property "\${member.name.getText(sf)}" in "\${name}" must be readonly.\`, member);
        }
        if (!hasModifier(member, ts.SyntaxKind.PrivateKeyword)) {
          add('VO-004', \`Property "\${member.name.getText(sf)}" in "\${name}" must be private readonly.\`, member);
        }
      }
    }

    const paramProps = (ctor?.parameters ?? []).filter(
      (p) =>
        hasModifier(p, ts.SyntaxKind.PrivateKeyword) ||
        hasModifier(p, ts.SyntaxKind.PublicKeyword) ||
        hasModifier(p, ts.SyntaxKind.ProtectedKeyword) ||
        hasModifier(p, ts.SyntaxKind.ReadonlyKeyword),
    );
    for (const param of paramProps) {
      if (!hasModifier(param, ts.SyntaxKind.ReadonlyKeyword)) {
        add('VO-004', \`Parameter property "\${param.name.getText(sf)}" in "\${name}" must be readonly.\`, param);
      }
      if (!hasModifier(param, ts.SyntaxKind.PrivateKeyword)) {
        add('VO-004', \`Parameter property "\${param.name.getText(sf)}" in "\${name}" must be private readonly.\`, param);
      }
    }

    ${
			cfg.objectFreeze
				? `if (!ctor?.body || !/Object\\.freeze\\s*\\(\\s*this\\s*\\)/.test(ctor.body.getText(sf))) {
      add('VO-004b', \`"\${name}" must call Object.freeze(this) in its constructor.\`, ctor ?? cls);
    }`
				: ''
		}

    // State access: get value() on single-scalar VOs, public semantic getters on composite/collection VOs
    const classPropsList = cls.members.filter(
      (m): m is ts.PropertyDeclaration => ts.isPropertyDeclaration(m) && !hasModifier(m, ts.SyntaxKind.StaticKeyword),
    );
    const allProps = [...classPropsList, ...paramProps];
    const totalProps = allProps.length;
    const singlePropTypeText = totalProps === 1 ? (allProps[0].type ? allProps[0].type.getText(sf) : allProps[0].getText(sf)) : '';
    const isSingleCollection = totalProps === 1 && /(\\[\\]|Array<|ReadonlyArray<|Set<|ReadonlySet<|Map<|ReadonlyMap<)/.test(singlePropTypeText);
    const publicGetters = cls.members.filter(
      (m): m is ts.GetAccessorDeclaration =>
        ts.isGetAccessorDeclaration(m) && !hasModifier(m, ts.SyntaxKind.PrivateKeyword),
    );

    if (totalProps <= 1 && !isSingleCollection) {
      if (!publicGetters.some((g) => g.name.getText(sf) === 'value')) {
        add('VO-005', \`Single-property Value Object "\${name}" must expose "get value()".\`, cls);
      }
    } else if (publicGetters.length === 0) {
      add('VO-005', \`Composite or collection Value Object "\${name}" must expose public getters.\`, cls);
    }

    ${
			cfg.stateAccess === 'primitives-too'
				? `const hasToPrimitives = cls.members.some(
      (m) => ts.isMethodDeclaration(m) && !hasModifier(m, ts.SyntaxKind.StaticKeyword) && m.name.getText(sf) === 'toPrimitives',
    );
    if (!hasToPrimitives) {
      add('VO-005b', \`"\${name}" must expose a public toPrimitives() method.\`, cls);
    }`
				: ''
		}

    ${
			cfg.requireEquals
				? `const hasEquals = cls.members.some(
      (m) =>
        ts.isMethodDeclaration(m) &&
        !hasModifier(m, ts.SyntaxKind.StaticKeyword) &&
        !hasModifier(m, ts.SyntaxKind.PrivateKeyword) &&
        m.name.getText(sf) === 'equals',
    );
    if (!hasEquals) {
      add('VO-006', \`"\${name}" must implement public instance equals(other).\`, cls);
    }`
				: ''
		}

    // VO-007: Error handling contract
    ${
			cfg.errorHandling === 'result'
				? `const clsText = cls.getText(sf);
    if (/\\bthrow\\s+new\\b/.test(clsText)) {
      add('VO-007', \`"\${name}" must return Result<T, E> instead of throwing exceptions.\`, cls);
    }`
				: `const clsText = cls.getText(sf);
    if (RESULT_WRAPPER_RE.test(sf.getText())) {
      add('VO-007', \`Value Object "\${name}" must throw typed domain exceptions, not define or return Result<T, E>.\`, cls);
    }
    for (const match of clsText.matchAll(/throw\\s+new\\s+([A-Za-z0-9_]+)/g)) {
      const errName = match[1];
      if (GENERIC_JS_ERRORS.has(errName)) {
        add('VO-007', \`Generic built-in "\${errName}" is forbidden in "\${name}"; throw a specific domain exception instead.\`, cls);
      }${
				cfg.enforceErrorSuffix
					? ` else if (!errName.endsWith('Error')) {
        add('VO-007', \`Thrown exception "\${errName}" in "\${name}" must end with "Error".\`, cls);
      }`
					: ''
			}${
				requireExternalExceptions
					? ` else {
        const fromPath = importedFrom.get(errName);
        const exceptionsBarrel = EXCEPTIONS_FOLDER.replace(/\\/+$/, '');
        if (!fromPath || (fromPath !== exceptionsBarrel && !fromPath.startsWith(EXCEPTIONS_FOLDER))) {
          add('VO-007', \`Domain exception "\${errName}" in "\${name}" must use a named import ({ \${errName} }) from "\${EXCEPTIONS_FOLDER}<file>" (or "\${exceptionsBarrel}").\`, cls);
        }
      }`
					: ''
			}
    }`
		}

    // VO-008: Inheritance contract
    ${
			cfg.inheritance === 'base-class' || cfg.inheritance === 'primitive-base-classes'
				? `const extendsVo = (cls.heritageClauses ?? []).some(
      (h) => h.token === ts.SyntaxKind.ExtendsKeyword && h.types.some((t) => /^[A-Za-z0-9_]*ValueObject$/.test(t.expression.getText(sf))),
    );
    if (!extendsVo) {
      add('VO-008', \`"\${name}" must extend ${cfg.inheritance === 'primitive-base-classes' ? 'a *ValueObject base class (StringValueObject, UuidValueObject, etc.)' : 'ValueObject<T>'}.\`, cls);
    }`
				: `const implementsSelf = (cls.heritageClauses ?? []).some(
      (h) => h.token === ts.SyntaxKind.ImplementsKeyword && h.types.some((t) => t.expression.getText(sf).trim() === name),
    );
    if (implementsSelf) {
      add('VO-008', \`"\${name}" has redundant "implements \${name}".\`, cls);
    }`
		}

    // Strict typing: no explicit \`any\`
    const checkAny = (node: ts.Node) => {
      if (node.kind === ts.SyntaxKind.AnyKeyword) {
        add('VO-STRICT', \`Disallowed "any" type in "\${name}".\`, node);
      }
      ts.forEachChild(node, checkAny);
    };
    checkAny(cls);
  }

  return violations;
}

// CLI mode: filter a JSONL synthetic dataset
if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  const [inputPath, verifiedPath = 'verified.jsonl', rejectedPath = 'rejected.jsonl'] = process.argv.slice(2);
  if (!inputPath) {
    console.error('Usage: npx tsx validate-vo-dataset.ts <input.jsonl> [verified.jsonl] [rejected.jsonl]');
    process.exit(1);
  }

  const lines = fs.readFileSync(inputPath, 'utf8').split(/\\r?\\n/).filter(Boolean);
  const verified: string[] = [];
  const rejected: string[] = [];

  for (const line of lines) {
    try {
      const row = JSON.parse(line) as { prompt: string; filePath?: string; code: string; tests?: string };
      const violations = validateValueObjectSource(row.code, row.filePath);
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
  console.log(\`Verified: \${verified.length}/\${lines.length} (\${rate}%) → \${verifiedPath}\`);
  console.log(\`Rejected: \${rejected.length} → \${rejectedPath}\`);
}
`;
}

export function voSampleFilePath(cfg: ValueObjectSpecConfig, codeLang: BlueprintLanguage = 'ts'): string {
	if (codeLang === 'ts') return sampleFilePath(cfg);
	const dir = cfg.folderGlob
		.replace(/^\*\*\//, codeLang === 'kotlin' ? 'src/main/kotlin/com/acme/' : 'src/')
		.replace(/\/\*\*$/, '')
		.replace(/\*+/g, codeLang === 'php' ? 'Conference' : 'conference');
	return `${dir}/${codeLang === 'php' ? 'ConferenceName.php' : 'ConferenceName.kt'}`;
}

export function voArchFilename(
	testMode: ValueObjectSpecConfig['testMode'],
	codeLang: BlueprintLanguage = 'ts'
): string {
	if (codeLang === 'php') {
		return testMode === 'ts-archunit' ? 'ValueObjectsArchTest.php' : 'validate-vo-dataset.php';
	}
	if (codeLang === 'kotlin') {
		return testMode === 'ts-archunit' ? 'ValueObjectsArchTest.kt' : 'ValidateVoDataset.kt';
	}
	return testMode === 'ts-archunit' ? 'value-object.arch.test.ts' : 'validate-vo-dataset.ts';
}

export function generateVoSignaturePreview(
	cfg: ValueObjectSpecConfig,
	lang: string,
	codeLang: BlueprintLanguage = 'ts'
): string {
	if (codeLang === 'ts') return generateSignaturePreview(cfg, lang);
	const errClass = cfg.enforceErrorSuffix ? 'ConferenceNameTooShortError' : 'InvalidConferenceName';

	if (codeLang === 'php') {
		const pathHeader = `// ${voSampleFilePath(cfg, 'php')}`;
		const ctorScope = cfg.construction === 'private-factory' ? 'private' : 'public';
		const classDecl =
			cfg.inheritance === 'base-class'
				? 'final readonly class ConferenceName extends ValueObject'
				: cfg.inheritance === 'primitive-base-classes'
					? 'final readonly class ConferenceName extends StringValueObject'
					: 'final readonly class ConferenceName';
		const factoryBlock =
			cfg.construction === 'private-factory'
				? `    public static function create(string $raw): ${cfg.errorHandling === 'result' ? 'Result' : 'self'}
    {
        $trimmed = trim($raw);
        if (mb_strlen($trimmed) < 3) {
            ${cfg.errorHandling === 'result' ? `return Result::fail(new ${errClass}());` : `throw new ${errClass}();`}
        }
        return ${cfg.errorHandling === 'result' ? 'Result::ok(new self($trimmed))' : 'new self($trimmed)'};
    }

    public static function fromData(string $raw): self
    {
        return ${cfg.errorHandling === 'result' ? 'self::create($raw)->getValue()' : 'self::create($raw)'};
    }`
				: '';
		const equalsBlock = cfg.requireEquals
			? `    public function equals(self $other): bool
    {
        return $this->value === $other->value;
    }`
			: '';
		const primBlock =
			cfg.stateAccess === 'primitives-too'
				? `    public function toPrimitives(): string
    {
        return $this->value;
    }`
				: '';

		return [
			pathHeader,
			`<?php\n\ndeclare(strict_types=1);\n\nnamespace App\\Conference\\Domain\\ValueObjects;\n\nuse App\\Conference\\Domain\\Exceptions\\${errClass};`,
			`${classDecl}\n{\n    ${ctorScope} function __construct(\n        private string $value,\n    ) {}`,
			factoryBlock,
			`    public function value(): string\n    {\n        return $this->value;\n    }`,
			primBlock,
			equalsBlock,
			'}',
		]
			.filter(Boolean)
			.join('\n\n')
			.replace(`${pathHeader}\n\n`, `${pathHeader}\n`);
	}

	// Kotlin
	const pathHeader = `// ${voSampleFilePath(cfg, 'kotlin')}`;
	const ctorMod = cfg.construction === 'private-factory' ? 'private constructor' : 'constructor';
	const useInline = cfg.inheritance === 'standalone' && cfg.construction === 'private-factory';
	const classDecl = useInline
		? `@JvmInline\nvalue class ConferenceName ${ctorMod}(val value: String)`
		: `data class ConferenceName ${ctorMod}(val value: String)${cfg.inheritance === 'base-class' ? ' : ValueObject<String>()' : cfg.inheritance === 'primitive-base-classes' ? ' : StringValueObject(value) // Note: @JvmInline value class cannot extend a base class in Kotlin' : ''}`;
	const factoryBlock =
		cfg.construction === 'private-factory'
			? `    companion object {
        fun create(raw: String): ${cfg.errorHandling === 'result' ? 'Result<ConferenceName>' : 'ConferenceName'} {
            val trimmed = raw.trim()
            if (trimmed.length < 3) ${cfg.errorHandling === 'result' ? `return Result.failure(${errClass}())` : `throw ${errClass}()`}
            return ${cfg.errorHandling === 'result' ? 'Result.success(ConferenceName(trimmed))' : 'ConferenceName(trimmed)'}
        }

        fun fromData(raw: String): ConferenceName = ${cfg.errorHandling === 'result' ? 'create(raw).getOrThrow()' : 'create(raw)'}
    }`
			: '';
	const primBlock = cfg.stateAccess === 'primitives-too' ? '    fun toPrimitives(): String = value' : '';

	return [
		pathHeader,
		`package com.acme.conference.domain.valueobjects\n\nimport com.acme.conference.domain.exceptions.${errClass}`,
		`${classDecl} {`,
		factoryBlock,
		primBlock,
		'}',
	]
		.filter(Boolean)
		.join('\n\n')
		.replace(`${pathHeader}\n\n`, `${pathHeader}\n`);
}

export function generateVoDatasetPrompt(
	cfg: ValueObjectSpecConfig,
	lang: string,
	codeLang: BlueprintLanguage = 'ts'
): string {
	if (codeLang === 'ts') return generateDatasetPrompt(cfg, lang);
	const profile = getLanguageProfile(codeLang);
	const samplePath = voSampleFilePath(cfg, codeLang);
	const es = lang === 'es';

	const excBase = cfg.exceptionsFolder.endsWith('/') ? cfg.exceptionsFolder : `${cfg.exceptionsFolder}/`;
	const requireExternalExceptions = excBase !== './' && excBase !== '.';
	const phpForbiddenExcPrompt =
		cfg.errorHandling === 'result'
			? ''
			: es
				? ' Prohibido lanzar excepciones genéricas (`Exception`, `RuntimeException`, `InvalidArgumentException`, `LogicException`, `Error`) o usar wrappers `Result`.'
				: ' Never throw generic built-in exceptions (`Exception`, `RuntimeException`, `InvalidArgumentException`, `LogicException`, `Error`) or `Result` wrappers.';
	const ktForbiddenExcPrompt =
		cfg.errorHandling === 'result'
			? ''
			: es
				? ' Prohibido lanzar excepciones genéricas (`Exception`, `RuntimeException`, `IllegalArgumentException`, `IllegalStateException`, `Error`, `Throwable`) o usar wrappers `Result`.'
				: ' Never throw generic built-in exceptions (`Exception`, `RuntimeException`, `IllegalArgumentException`, `IllegalStateException`, `Error`, `Throwable`) or `Result` wrappers.';
	const nonTsForbiddenExcPrompt = codeLang === 'php' ? phpForbiddenExcPrompt : ktForbiddenExcPrompt;

	if (es) {
		return `Eres un arquitecto DDD experto en **${profile.label}**. Genera un dataset sintético en formato JSONL (${cfg.datasetSize} ejemplos) para hacer fine-tuning de un modelo local especializado en **Value Objects**.

## Contrato arquitectónico obligatorio (verificado con ${profile.archTestTool})
- **Lenguaje y ubicación:** ${profile.label} en \`${cfg.folderGlob}\` (ej. \`${samplePath}\`).
- **Inmutabilidad estricta:** ${codeLang === 'php' ? '`final readonly class` sin setters ni mutación.' : '`@JvmInline value class` / `data class` con propiedades `val`.'}
- **Construcción:** ${cfg.construction === 'private-factory' ? '`private constructor` + factorías estáticas (`create`, `fromData`), siempre validando invariantes (`fromData` delega en `create`).' : '`public constructor` con validación de invariantes.'}
- **Errores:** ${cfg.errorHandling === 'result' ? 'Devolver `Result` sin lanzar excepciones.' : `Lanzar excepciones de dominio tipadas${cfg.enforceErrorSuffix ? ' terminadas en `Error`' : ''}.${nonTsForbiddenExcPrompt}${requireExternalExceptions ? ' No declarar clases `*Error` inline en el archivo del Value Object.' : ''}`}
- **Fronteras:** CERO imports hacia infraestructura, aplicación, UI ni ORMs (${profile.forbiddenOrms}).${cfg.requireEquals ? '\n- **Igualdad:** Igualdad estructural por valor (`equals`).' : ''}${cfg.stateAccess === 'primitives-too' ? '\n- **Serialización:** Incluir `toPrimitives()`.' : ''}

## Formato de salida (JSONL — 1 objeto JSON por línea)
\`\`\`json
{"messages":[{"role":"system","content":"..."},{"role":"user","content":"..."},{"role":"assistant","content":"\`\`\`${profile.fence}\\n// ${samplePath}\\n...\\n\`\`\`"}]${cfg.includeUnitTests ? `,"tests":"...${profile.unitTestRunner}..."` : ''}}
\`\`\``;
	}

	return `You are a senior DDD **${profile.label}** architect. Generate a synthetic JSONL dataset (${cfg.datasetSize} examples) to fine-tune a local model specialized in **Value Objects**.

## Mandatory Architectural Contract (verified with ${profile.archTestTool})
- **Language & location:** ${profile.label} in \`${cfg.folderGlob}\` (e.g. \`${samplePath}\`).
- **Strict immutability:** ${codeLang === 'php' ? '`final readonly class` with zero setters.' : '`@JvmInline value class` / `data class` with `val` properties only.'}
- **Construction:** ${cfg.construction === 'private-factory' ? '`private constructor` + static factories (`create`, `fromData`), always validating invariants (`fromData` delegates to `create`).' : '`public constructor` validating invariants.'}
- **Errors:** ${cfg.errorHandling === 'result' ? 'Return `Result` without throwing.' : `Throw typed Domain Errors${cfg.enforceErrorSuffix ? ' ending with `Error`' : ''}.${nonTsForbiddenExcPrompt}${requireExternalExceptions ? ' Do not declare `*Error` classes inline in the Value Object file.' : ''}`}
- **Boundaries:** ZERO imports from infrastructure, application, UI, or ORMs (${profile.forbiddenOrms}).${cfg.requireEquals ? '\n- **Equality:** Value-based structural equality (`equals`).' : ''}${cfg.stateAccess === 'primitives-too' ? '\n- **Serialization:** Include `toPrimitives()`.' : ''}

## Output format (JSONL — 1 JSON object per line)
\`\`\`json
{"messages":[{"role":"system","content":"..."},{"role":"user","content":"..."},{"role":"assistant","content":"\`\`\`${profile.fence}\\n// ${samplePath}\\n...\\n\`\`\`"}]${cfg.includeUnitTests ? `,"tests":"...${profile.unitTestRunner}..."` : ''}}
\`\`\``;
}

export function generateVoArchTest(
	cfg: ValueObjectSpecConfig,
	testMode: ValueObjectSpecConfig['testMode'],
	codeLang: BlueprintLanguage = 'ts'
): string {
	if (codeLang === 'ts') {
		return testMode === 'ts-archunit' ? generateArchTestTsArchUnit(cfg) : generateDatasetFilterScript(cfg);
	}

	const factories = cfg.factories.length > 0 ? cfg.factories : ['create'];
	const excBase = cfg.exceptionsFolder.endsWith('/') ? cfg.exceptionsFolder : `${cfg.exceptionsFolder}/`;
	const requireExternalExceptions = excBase !== './' && excBase !== '.';

	if (codeLang === 'php') {
		if (testMode === 'ts-archunit') {
			const inheritanceRule =
				cfg.inheritance === 'base-class' || cfg.inheritance === 'primitive-base-classes'
					? `
    public function testValueObjectsExtendBaseClass(): Rule
    {
        return PHPat::rule()
            ->classes(Selector::inNamespace('/\\\\Domain\\\\ValueObjects\\\\/'))
            ->shouldExtend()
            ->classes(Selector::classname('/ValueObject$/', true))
            ->because('VO-008: Value objects must extend ${cfg.inheritance === 'primitive-base-classes' ? 'a primitive *ValueObject base class (StringValueObject, IntValueObject, UuidValueObject)' : 'the shared ValueObject base class'}.');
    }`
					: '';

			return `<?php
// tests/Architecture/ValueObjectsArchTest.php (PHPat / PHPStan)
declare(strict_types=1);

namespace Tests\\Architecture;

use PHPat\\Selector\\Selector;
use PHPat\\Test\\Builder\\Rule;
use PHPat\\Test\\PHPat;

final class ValueObjectsArchTest
{
    public function testValueObjectsAreFinalAndReadonly(): Rule
    {
        return PHPat::rule()
            ->classes(Selector::inNamespace('/\\\\Domain\\\\ValueObjects\\\\/'))
            ->shouldBeFinal()
            ->andClasses(Selector::inNamespace('/\\\\Domain\\\\ValueObjects\\\\/'))
            ->shouldBeReadonly()
            ->because('VO-003/004: Value objects must be final readonly and strictly immutable.');
    }

    public function testValueObjectsDoNotDependOnOuterLayers(): Rule
    {
        return PHPat::rule()
            ->classes(Selector::inNamespace('/\\\\Domain\\\\ValueObjects\\\\/'))
            ->shouldNotDependOn()
            ->classes(
                Selector::inNamespace('/\\\\(Infrastructure|Application|Ui|Interfaces|PrimaryAdapters|SecondaryAdapters|Driving|Driven|Inbound|Outbound)\\\\/'),
                ${cfg.blockEntitiesRepos ? `Selector::inNamespace('/\\\\Domain\\\\(Entities|Repositories)\\\\/'),` : ''}
            )
            ->because('VO-001: Value objects must remain pure domain leaves.');
    }${inheritanceRule}
}

// Companion PHPUnit Reflection/AST contract (covers method-level rules PHPat cannot inspect):
// VO-001/002 (${cfg.construction}): ${cfg.construction === 'private-factory' ? `private __construct + public static factory (${factories.join(', ')})` : 'public __construct'}
${cfg.stateAccess === 'primitives-too' ? '// VO-005b: public toPrimitives() required on every Value Object\n' : ''}${cfg.requireEquals ? '// VO-006: public equals(self $other): bool required on every Value Object\n' : ''}${cfg.errorHandling === 'result' ? '// VO-007: Result<T, E> pattern — zero throw statements inside Value Objects\n' : `// VO-007: Generic PHP exceptions (Exception, RuntimeException, InvalidArgumentException, LogicException, Error) are forbidden; throw typed domain exceptions${cfg.enforceErrorSuffix ? ' ending with *Error' : ''} (no Result wrappers)\n`}
`;
		}

		const phpFactories = factories.map((f) => `'${f}'`).join(', ');
		const phpForbiddenNs = [
			'Infrastructure',
			'Application',
			'Ui',
			'Interfaces',
			'PrimaryAdapters',
			'SecondaryAdapters',
			'Driving',
			'Driven',
			'Inbound',
			'Outbound',
			...(cfg.blockEntitiesRepos ? ['Entities', 'Repositories'] : []),
		].join('|');

		return `<?php
// scripts/validate-vo-dataset.php (nikic/php-parser standalone JSONL filter)
// Usage: php scripts/validate-vo-dataset.php raw.jsonl verified.jsonl rejected.jsonl
declare(strict_types=1);
require __DIR__ . '/../vendor/autoload.php';

use PhpParser\\Node\\Expr\\Throw_;
use PhpParser\\Node\\Stmt\\Class_;
use PhpParser\\Node\\Stmt\\Use_;
use PhpParser\\NodeFinder;
use PhpParser\\ParserFactory;

$input = $argv[1] ?? 'php://stdin';
$verifiedPath = $argv[2] ?? 'verified.jsonl';
$rejectedPath = $argv[3] ?? 'rejected.jsonl';

$parser = (new ParserFactory())->createForNewestSupportedVersion();
$finder = new NodeFinder();
$allowedFactories = [${phpFactories}];
$verified = [];
$rejected = [];

foreach (file($input, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) as $line) {
    $row = json_decode($line, true);
    $code = $row['messages'][2]['content'] ?? ($row['code'] ?? '');
    if (preg_match('/\`\`\`php\\n([\\s\\S]*?)\`\`\`/', $code, $m)) {
        $code = $m[1];
    }

    $violations = [];
    try {
        $ast = $parser->parse($code) ?? [];
    } catch (\\Throwable $e) {
        $rejected[] = json_encode([...$row, 'violations' => ['PHP-SYNTAX: ' . $e->getMessage()]]);
        continue;
    }

    // VO-BOUNDARY: Forbidden outer or domain collaborator imports
    foreach ($finder->findInstanceOf($ast, Use_::class) as $use) {
        foreach ($use->uses as $u) {
            $fqn = $u->name->toString();
            if (preg_match('/\\\\(${phpForbiddenNs})\\\\/', '\\\\' . $fqn . '\\\\')) {
                $violations[] = "VO-BOUNDARY: Forbidden import {$fqn}";
            }
        }
    }

    /** @var Class_|null $cls */
    $cls = $finder->findFirstInstanceOf($ast, Class_::class);
    if (!$cls) {
        $violations[] = 'VO-CLASS: Missing Value Object class';
    } else {
        // VO-003/004: Final + readonly
        if (!$cls->isFinal() || !$cls->isReadonly()) {
            $violations[] = 'VO-004: Class must be final readonly';
        }

        // VO-001/002: Construction & factories
        $ctor = $cls->getMethod('__construct');
        ${
					cfg.construction === 'private-factory'
						? `if (!$ctor || !$ctor->isPrivate()) {
            $violations[] = 'VO-001: Constructor must be private';
        }
        $hasFactory = false;
        foreach ($cls->getMethods() as $method) {
            if ($method->isStatic() && $method->isPublic() && in_array($method->name->toString(), $allowedFactories, true)) {
                $hasFactory = true;
                break;
            }
        }
        if (!$hasFactory) {
            $violations[] = 'VO-002: Missing public static factory (' . implode(', ', $allowedFactories) . ')';
        }`
						: `if (!$ctor || !$ctor->isPublic()) {
            $violations[] = 'VO-001: Constructor must be public';
        }`
				}

        ${
					cfg.stateAccess === 'primitives-too'
						? `if (!$cls->getMethod('toPrimitives')?->isPublic()) {
            $violations[] = 'VO-005b: Missing public toPrimitives() method';
        }`
						: ''
				}

        ${
					cfg.requireEquals
						? `if (!$cls->getMethod('equals')?->isPublic()) {
            $violations[] = 'VO-006: Missing public equals() method';
        }`
						: ''
				}

        ${
					cfg.errorHandling === 'result'
						? `if ($finder->findFirstInstanceOf([$cls], Throw_::class) !== null) {
            $violations[] = 'VO-007: Must return Result instead of throwing exceptions';
        }`
						: `if (preg_match('/\\bResult::(ok|fail|success|failure)\\s*\\(|:\\s*\\\\?Result\\b/', $code)) {
            $violations[] = 'VO-007: Must throw typed domain exceptions, not return Result';
        }
        $genericExceptions = ['Exception', 'RuntimeException', 'InvalidArgumentException', 'LogicException', 'Error', 'TypeError', 'ValueError'];
        if (preg_match_all('/throw\\s+new\\s+\\\\?([A-Za-z0-9_\\\\]+)/', $code, $tm)) {
            foreach ($tm[1] as $rawErr) {
                $parts = explode('\\\\', $rawErr);
                $errName = end($parts);
                if (in_array($errName, $genericExceptions, true)) {
                    $violations[] = "VO-007: Generic exception {$errName} is forbidden; throw a specific domain exception";
                }${
									cfg.enforceErrorSuffix
										? ` elseif (!str_ends_with($errName, 'Error')) {
                    $violations[] = "VO-007: Thrown exception {$errName} must end with Error";
                }`
										: ''
								}
            }
        }${
					requireExternalExceptions
						? `\n        foreach ($finder->findInstanceOf($ast, Class_::class) as $otherCls) {
            $otherName = $otherCls->name?->toString() ?? '';
            if ($otherName !== '' && str_ends_with($otherName, 'Error')) {
                $violations[] = "VO-007: Domain exception {$otherName} must live in ${excBase}, not inline inside the Value Object file";
            }
        }`
						: ''
				}`
				}

        ${
					cfg.inheritance === 'base-class' || cfg.inheritance === 'primitive-base-classes'
						? `if (!str_ends_with($cls->extends?->toString() ?? '', 'ValueObject')) {
            $violations[] = 'VO-008: Must extend a *ValueObject base class (e.g. ValueObject, StringValueObject, UuidValueObject)';
        }`
						: ''
				}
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

	// Kotlin (Konsist + JUnit 5)
	const ktFactories = factories.map((f) => `"${f}"`).join(', ');
	const ktForbiddenImports = [
		'.infrastructure.',
		'.application.',
		'.ui.',
		'.interfaces.',
		'.primaryadapters.',
		'.secondaryadapters.',
		'.driving.',
		'.driven.',
		'.inbound.',
		'.outbound.',
		...(cfg.blockEntitiesRepos ? ['.entities.', '.repositories.'] : []),
	]
		.map((t) => `"${t}"`)
		.join(', ');

	if (testMode === 'ts-archunit') {
		const extraKtTests: string[] = [];

		if (cfg.construction === 'private-factory') {
			extraKtTests.push(`    @Test
    fun \`VO-001/002 value objects use private constructor + companion factory\`() {
        val allowedFactories = setOf(${ktFactories})
        valueObjects.assertTrue { cls ->
            val hasPrivateCtor = cls.primaryConstructor?.hasPrivateModifier == true
            val hasFactory = cls.objects().any { obj ->
                obj.hasCompanionModifier && obj.functions().any { fn -> !fn.hasPrivateModifier && fn.name in allowedFactories }
            }
            hasPrivateCtor && hasFactory
        }
    }`);
		} else {
			extraKtTests.push(`    @Test
    fun \`VO-001 value objects expose a public constructor\`() {
        valueObjects.assertTrue { cls ->
            cls.primaryConstructor?.hasPrivateModifier != true
        }
    }`);
		}

		if (cfg.stateAccess === 'primitives-too') {
			extraKtTests.push(`    @Test
    fun \`VO-005b value objects expose toPrimitives()\`() {
        valueObjects.assertTrue { cls ->
            cls.functions().any { it.name == "toPrimitives" && !it.hasPrivateModifier }
        }
    }`);
		}

		if (cfg.requireEquals) {
			extraKtTests.push(`    @Test
    fun \`VO-006 value objects implement value-based equality (data/value class or equals)\`() {
        valueObjects.assertTrue { cls ->
            cls.hasDataModifier || cls.hasValueModifier || cls.functions().any { it.name == "equals" }
        }
    }`);
		}

		if (cfg.errorHandling === 'result') {
			extraKtTests.push(`    @Test
    fun \`VO-007 value objects return Result instead of throwing\`() {
        valueObjects.assertFalse { cls ->
            cls.text.contains(Regex("""\\bthrow\\s+"""))
        }
    }`);
		} else {
			extraKtTests.push(`    @Test
    fun \`VO-007 thrown domain exceptions are specific and not generic built-ins or Result wrappers\`() {
        val genericExceptions = setOf("Exception", "RuntimeException", "IllegalArgumentException", "IllegalStateException", "Error", "Throwable")
        val resultPattern = Regex("""\\bResult\\.(?:success|failure)\\s*\\(|:\\s*Result\\s*<""")
        valueObjects.assertTrue { cls ->
            !resultPattern.containsMatchIn(cls.text) &&
                Regex("""throw\\s+([A-Za-z0-9_]+)""").findAll(cls.text).all { m ->
                    val errName = m.groupValues[1]
                    errName !in genericExceptions${cfg.enforceErrorSuffix ? ' && errName.endsWith("Error")' : ''}
                }
        }
    }`);
		}

		if (cfg.inheritance === 'base-class' || cfg.inheritance === 'primitive-base-classes') {
			extraKtTests.push(`    @Test
    fun \`VO-008 value objects extend *ValueObject\`() {
        valueObjects.assertTrue { cls ->
            cls.parents().any { it.name.endsWith("ValueObject") }
        }
    }`);
		}

		return `// src/test/kotlin/com/acme/architecture/ValueObjectsArchTest.kt (Konsist + JUnit 5)
package com.acme.architecture

import com.lemonappdev.konsist.api.Konsist
import com.lemonappdev.konsist.api.ext.list.withPackage
import com.lemonappdev.konsist.api.verify.assertFalse
import com.lemonappdev.konsist.api.verify.assertTrue
import org.junit.jupiter.api.Test

class ValueObjectsArchTest {
    private val valueObjects = Konsist.scopeFromProduction()
        .classes()
        .withPackage("..domain.valueobjects..")

    @Test
    fun \`VO-001 value objects have zero outer-layer or forbidden collaborator imports\`() {
        val forbidden = listOf(${ktForbiddenImports})
        valueObjects.assertFalse { cls ->
            cls.containingFile.imports.any { imp -> forbidden.any { imp.name.contains(it) } }
        }
    }

    @Test
    fun \`VO-003/004 value objects are strictly immutable (val only)\`() {
        valueObjects.assertTrue { cls ->
            cls.properties().none { it.hasVarModifier }
        }
    }

${extraKtTests.join('\n\n')}
}
`;
	}

	return `// scripts/ValidateVoDataset.kt (Konsist standalone dataset filter)
import com.lemonappdev.konsist.api.Konsist
import java.io.File

fun verifyKotlinValueObject(code: String): List<String> {
    val tmp = File.createTempFile("vo-sample-", ".kt")
    tmp.writeText(code)
    val violations = mutableListOf<String>()
    val forbiddenImports = listOf(${ktForbiddenImports})
    val allowedFactories = setOf(${ktFactories})
    try {
        val scope = Konsist.scopeFromFile(tmp.absolutePath)
        val cls = scope.classes().firstOrNull()
            ?: return listOf("VO-CLASS: Missing Value Object class")

        if (cls.containingFile.imports.any { imp -> forbiddenImports.any { imp.name.contains(it) } }) {
            violations += "VO-BOUNDARY: Forbidden outer-layer or collaborator import"
        }
        if (cls.properties().any { it.hasVarModifier }) {
            violations += "VO-003/004: Mutable var detected"
        }
        ${
					cfg.construction === 'private-factory'
						? `if (cls.primaryConstructor?.hasPrivateModifier != true) {
            violations += "VO-001: Constructor must be private"
        }
        val hasFactory = cls.objects().any { obj ->
            obj.hasCompanionModifier && obj.functions().any { fn -> !fn.hasPrivateModifier && fn.name in allowedFactories }
        }
        if (!hasFactory) {
            violations += "VO-002: Missing public companion factory (\${allowedFactories.joinToString(", ")})"
        }`
						: `if (cls.primaryConstructor?.hasPrivateModifier == true) {
            violations += "VO-001: Constructor must be public"
        }`
				}
        ${
					cfg.stateAccess === 'primitives-too'
						? `if (cls.functions().none { it.name == "toPrimitives" && !it.hasPrivateModifier }) {
            violations += "VO-005b: Missing public toPrimitives() method"
        }`
						: ''
				}
        ${
					cfg.requireEquals
						? `if (!cls.hasDataModifier && !cls.hasValueModifier && cls.functions().none { it.name == "equals" }) {
            violations += "VO-006: Must be data/value class or implement equals()"
        }`
						: ''
				}
        ${
					cfg.errorHandling === 'result'
						? `if (cls.text.contains(Regex("""\\bthrow\\s+"""))) {
            violations += "VO-007: Must return Result instead of throwing"
        }`
						: `if (Regex("""\\bResult\\.(?:success|failure)\\s*\\(|:\\s*Result\\s*<""").containsMatchIn(cls.text)) {
            violations += "VO-007: Must throw typed domain exceptions, not return Result"
        }
        val genericExceptions = setOf("Exception", "RuntimeException", "IllegalArgumentException", "IllegalStateException", "Error", "Throwable")
        Regex("""throw\\s+([A-Za-z0-9_]+)""").findAll(cls.text).forEach { m ->
            val errName = m.groupValues[1]
            if (errName in genericExceptions) {
                violations += "VO-007: Generic exception $errName is forbidden; throw a specific domain exception"
            }${
							cfg.enforceErrorSuffix
								? ` else if (!errName.endsWith("Error")) {
                violations += "VO-007: Thrown exception $errName must end with Error"
            }`
								: ''
						}
        }${
					requireExternalExceptions
						? `\n        scope.classes().filter { it.name.endsWith("Error") }.forEach { errCls ->
            violations += "VO-007: Domain exception \${errCls.name} must live in ${excBase}, not inline inside the Value Object file"
        }`
						: ''
				}`
				}
        ${
					cfg.inheritance === 'base-class' || cfg.inheritance === 'primitive-base-classes'
						? `if (cls.parents().none { it.name.endsWith("ValueObject") }) {
            violations += "VO-008: Must extend *ValueObject"
        }`
						: ''
				}
    } finally {
        tmp.delete()
    }
    return violations
}
`;
}

export type VoPromptMode = 'assistant' | 'dataset';

export function voPromptFilename(promptMode: VoPromptMode = 'dataset'): string {
	return promptMode === 'assistant' ? 'value-object-assistant-prompt.txt' : 'value-object-dataset-prompt.txt';
}

export function generateVoAssistantPrompt(
	cfg: ValueObjectSpecConfig,
	lang: string,
	codeLang: BlueprintLanguage = 'ts'
): string {
	const es = lang === 'es';
	const profile = getLanguageProfile(codeLang);
	const samplePath = voSampleFilePath(cfg, codeLang);
	const factories = cfg.factories.length > 0 ? cfg.factories : ['create'];

	const constructionLine =
		cfg.construction === 'private-factory'
			? es
				? `Constructor \`private\` + factoría estática pública (${factories.map((f) => `\`${f}()\``).join(', ')}). Todas las factorías validan siempre las invariantes (*Always-Valid*); \`fromData\` en compuestos delega en \`create()\`.`
				: `\`private\` constructor + public static factory (${factories.map((f) => `\`${f}()\``).join(', ')}). All factories always validate invariants (*Always-Valid*); \`fromData\` on composites delegates to \`create()\`.`
			: es
				? 'Constructor `public` validando todas las invariantes antes de asignar.'
				: '`public` constructor validating all invariants before assignment.';

	const immutabilityLine =
		codeLang === 'php'
			? es
				? '`final readonly class` sin setters ni mutación.'
				: '`final readonly class` with zero setters or mutation.'
			: codeLang === 'kotlin'
				? es
					? '`@JvmInline value class` (1 propiedad) o `data class` con propiedades `val` únicamente (cero `var`).'
					: '`@JvmInline value class` (single property) or `data class` with `val` properties only (zero `var`).'
				: es
					? `Todas las propiedades (de clase y *parameter properties*) \`private readonly\`, cero setters${cfg.objectFreeze ? ' y `Object.freeze(this)` en el constructor' : ''}.`
					: `All properties (class fields and parameter properties) \`private readonly\`, zero setters${cfg.objectFreeze ? ', and `Object.freeze(this)` in the constructor' : ''}.`;

	const excBase = cfg.exceptionsFolder.endsWith('/') ? cfg.exceptionsFolder : `${cfg.exceptionsFolder}/`;
	const requireExternalExceptions = excBase !== './' && excBase !== '.';
	const forbiddenBuiltins =
		codeLang === 'php'
			? '`Exception`, `RuntimeException`, `InvalidArgumentException`, `LogicException`, `Error`'
			: codeLang === 'kotlin'
				? '`Exception`, `RuntimeException`, `IllegalArgumentException`, `IllegalStateException`, `Error`, `Throwable`'
				: '`Error`, `RangeError`, `TypeError`, etc.';
	const inlineNote =
		codeLang === 'ts' && requireExternalExceptions
			? es
				? ' No declarar clases `*Error` inline dentro del Value Object.'
				: ' Do not declare `*Error` classes inline inside the Value Object file.'
			: '';

	const errorLine =
		cfg.errorHandling === 'result'
			? es
				? 'Devolver `Result<T, E>` (prohibido `throw` para invariantes de dominio).'
				: 'Return `Result<T, E>` (no `throw` for domain invariant failures).'
			: es
				? `Lanzar excepciones de dominio específicas desde \`${excBase}\`${cfg.enforceErrorSuffix ? ' terminadas en `Error`' : ''}. Prohibido lanzar genéricas (${forbiddenBuiltins}) y prohibido definir, importar o devolver wrappers \`Result<T, E>\`.${inlineNote}`
				: `Throw typed domain exceptions imported from \`${excBase}\`${cfg.enforceErrorSuffix ? ' ending with `Error`' : ''}. Never throw generic built-ins (${forbiddenBuiltins}) and do NOT define, import, or return \`Result<T, E>\` wrappers.${inlineNote}`;

	const tsBackingFieldNote =
		codeLang === 'ts'
			? es
				? ' Nunca uses el mismo nombre en un campo `private readonly` y en su `get` (prefija el campo con `_`, p. ej. `private readonly _amount` + `get amount()`, para evitar `TS2300`).'
				: ' Never give a `private readonly` field the same name as its `get` accessor (prefix backing fields with `_`, e.g. `private readonly _amount` + `get amount()`, to avoid `TS2300`).'
			: '';

	const stateLine =
		cfg.stateAccess === 'primitives-too'
			? (es
					? '`get value()` en VOs escalares simples, getters semánticos en compuestos y colecciones (`get items()`), y método `toPrimitives()`.'
					: '`get value()` on single-scalar VOs, semantic getters on composites and collections (`get items()`), plus `toPrimitives()`.') +
				tsBackingFieldNote
			: (es
					? '`get value()` en VOs escalares simples y getters públicos semánticos en compuestos y colecciones (`get items()`).'
					: '`get value()` on single-scalar VOs and semantic public getters on composites and collections (`get items()`).') +
				tsBackingFieldNote;

	const inheritanceLine =
		cfg.inheritance === 'base-class'
			? es
				? 'Extender la clase base `ValueObject`.'
				: 'Extend the shared `ValueObject` base class.'
			: cfg.inheritance === 'primitive-base-classes'
				? es
					? 'VOs escalares extienden de clases base por primitivo (`StringValueObject`, `IntValueObject`/`NumberValueObject`, `UuidValueObject`, `BooleanValueObject`); los VOs compuestos son clases independientes.'
					: 'Scalar VOs extend primitive base classes (`StringValueObject`, `IntValueObject`/`NumberValueObject`, `UuidValueObject`, `BooleanValueObject`); composite VOs remain standalone.'
				: es
					? 'Clase independiente (*standalone*, sin `implements Self`).'
					: 'Standalone class (no redundant `implements Self`).';

	if (es) {
		return `Actúa como un arquitecto DDD senior en ${profile.label}. Cuando crees o refactorices cualquier **Value Object** en este repositorio, cumple estrictamente este contrato (verificado automáticamente en CI con ${profile.archTestTool}):

## Ubicación y fronteras
- **Carpeta:** \`${cfg.folderGlob}\` (ejemplo: \`${samplePath}\`).${codeLang === 'ts' ? `\n- **Naming de archivo:** \`${cfg.fileNaming}\` (\`${FILE_NAMING_EXAMPLE[cfg.fileNaming]}\`).` : ''}
- **Imports prohibidos:** nunca importar desde capas exteriores (\`application/\`, \`infrastructure/\`, \`ui/\`, \`primary-adapters/\`, \`secondary-adapters/\`, \`driving/\`, \`driven/\`, \`inbound/\`, \`outbound/\`), frameworks ni ORMs (${profile.forbiddenOrms})${cfg.blockEntitiesRepos ? ', ni desde `domain/entities/` o `domain/repositories/`' : ''}.

## Contrato interno obligatorio
- **Construcción:** ${constructionLine}
- **Inmutabilidad:** ${immutabilityLine}
- **Acceso al estado:** ${stateLine}${cfg.requireEquals ? '\n- **Igualdad:** Implementar igualdad estructural por valor (`equals`).' : ''}
- **Errores de invariantes:** ${errorLine}
- **Herencia:** ${inheritanceLine}${cfg.includeUnitTests ? `\n- **Tests unitarios (${profile.unitTestRunner}):** incluir happy path, límites de invariantes, igualdad por valor e inmutabilidad.` : ''}

## Tarea
[Describe aquí el Value Object que necesitas crear o el primitivo/clase que quieres refactorizar]`;
	}

	return `Act as a senior DDD architect in ${profile.label}. Whenever you create or refactor a **Value Object** in this repository, strictly follow this contract (automatically enforced in CI by ${profile.archTestTool}):

## Placement & boundaries
- **Folder:** \`${cfg.folderGlob}\` (example: \`${samplePath}\`).${codeLang === 'ts' ? `\n- **File naming:** \`${cfg.fileNaming}\` (\`${FILE_NAMING_EXAMPLE[cfg.fileNaming]}\`).` : ''}
- **Forbidden imports:** never import from outer layers (\`application/\`, \`infrastructure/\`, \`ui/\`, \`primary-adapters/\`, \`secondary-adapters/\`, \`driving/\`, \`driven/\`, \`inbound/\`, \`outbound/\`), frameworks, or ORMs (${profile.forbiddenOrms})${cfg.blockEntitiesRepos ? ', nor from `domain/entities/` or `domain/repositories/`' : ''}.

## Mandatory internal contract
- **Construction:** ${constructionLine}
- **Immutability:** ${immutabilityLine}
- **State access:** ${stateLine}${cfg.requireEquals ? '\n- **Equality:** Implement value-based structural equality (`equals`).' : ''}
- **Invariant errors:** ${errorLine}
- **Inheritance:** ${inheritanceLine}${cfg.includeUnitTests ? `\n- **Unit tests (${profile.unitTestRunner}):** cover happy path, boundary invariants, value equality, and immutability.` : ''}

## Task
[Describe here the Value Object to create or the primitive/class to refactor]`;
}
