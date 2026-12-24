export type PrimitiveType =
	| 'string'
	| 'number'
	| 'boolean'
	| 'date'
	| 'enum'
	| 'uuid'
	| 'composite'
	| 'collection';

export type PromptStyle =
	| 'implicit-no-ddd'
	| 'direct-short'
	| 'refactor-from-primitive'
	| 'ticket-spec'
	| 'direct-detailed'
	| 'evolve-existing';

export type ComplexityTier = 'single-invariant' | 'multi-invariant' | 'rich-behavior';
export type PromptLanguage = 'es' | 'en';
export type VerbosityTier = 'terse' | 'normal' | 'contextual';

export interface DomainEntry {
	domain: string;
	contexts: string[];
}

export interface VoSeedConfig {
	station: string;
	language: 'ts' | 'php' | 'kotlin';
	version: number;
	rngSeed: number;
	counts: {
		train: number;
		evalOod: number;
		expectedPassRate: number;
		recommendedReplayRatio: number;
	};
	domains: {
		train: DomainEntry[];
		evalOod: DomainEntry[];
	};
	primitiveWeights: Record<PrimitiveType, number>;
	archetypesByPrimitive: Record<PrimitiveType, string[]>;
	promptStyleWeights: Record<PromptStyle, number>;
	complexityWeights: Record<ComplexityTier, number>;
	promptLanguageWeights: Record<PromptLanguage, number>;
	verbosityWeights: Record<VerbosityTier, number>;
	includeUnitTestsRatio: number;
}

export interface SeedSpec {
	seedId: string;
	split: 'train' | 'eval_ood';
	domain: string;
	boundedContext: string;
	primitiveType: PrimitiveType;
	archetype: string;
	promptStyle: PromptStyle;
	complexity: ComplexityTier;
	promptLanguage: PromptLanguage;
	verbosity: VerbosityTier;
	includeUnitTests: boolean;
}

const STYLE_INSTRUCTIONS: Record<PromptStyle, { es: string; en: string }> = {
	'implicit-no-ddd': {
		es: 'Petición natural de desarrollador SIN usar las palabras "Value Object", "DDD", "invariante" ni "factory estático". Describe únicamente el problema de negocio y las validaciones deseadas.',
		en: 'Natural developer request WITHOUT using the words "Value Object", "DDD", "invariant", or "static factory". Describe only the business need and desired validation rules.',
	},
	'direct-short': {
		es: 'Petición directa y breve (1-2 frases) solicitando la creación del tipo de dominio.',
		en: 'Direct, brief request (1-2 sentences) asking to create the domain type.',
	},
	'refactor-from-primitive': {
		es: 'Incluye un pequeño snippet TypeScript con primitivos sueltos (p. ej. una clase o interfaz usando string/number/Date sin validar) y pide encapsular ese campo en un tipo seguro.',
		en: 'Include a short TypeScript snippet with raw primitives (e.g. a class or interface using unvalidated string/number/Date) and ask to encapsulate that field into a safe type.',
	},
	'ticket-spec': {
		es: 'Redacta la petición como un ticket de Jira/Linear con un título breve y 2-4 criterios de aceptación en bullets.',
		en: 'Write the request like a Jira/Linear ticket with a short title and 2-4 acceptance criteria bullets.',
	},
	'direct-detailed': {
		es: 'Petición detallada con nombre sugerido de concepto, reglas concretas y casos límite esperados.',
		en: 'Detailed request with suggested concept name, concrete rules, and expected edge cases.',
	},
	'evolve-existing': {
		es: 'Incluye un pequeño snippet de un Value Object TypeScript ya existente y pide añadir una nueva validación o método de comportamiento sin romper la inmutabilidad. Si el snippet referencia tipos o interfaces auxiliares, inclúyelos dentro del mismo archivo (nunca asumas clases hermanas externas).',
		en: 'Include a short snippet of an existing TypeScript Value Object and ask to add a new validation or behavior method without breaking immutability. If the snippet references helper types or interfaces, define them in the same file (never assume external sibling classes exist).',
	},
};

/**
 * Step 2A (Prompt-Gen): builds the meta-prompt that asks a teacher LLM to produce
 * ONLY a realistic developer user prompt for a single SeedSpec (never leaking AST rules).
 */
export function buildPromptGenInstruction(seed: SeedSpec): string {
	const isEs = seed.promptLanguage === 'es';
	const styleNote = STYLE_INSTRUCTIONS[seed.promptStyle][seed.promptLanguage];
	const booleanNote =
		seed.primitiveType === 'boolean'
			? isEs
				? '\n- Restricción boolean: el tipo de dominio debe envolver **un único flag booleano semántico** (1 sola propiedad; NO inventes fechas, saldos, motivos ni campos extra no relacionados).'
				: '\n- Boolean constraint: the domain type must wrap **a single semantic boolean flag** (1 field only; do NOT invent extra unrelated fields such as dates, balances, or reason codes).'
			: '';

	if (isEs) {
		return `Genera UNA ÚNICA petición realista de un desarrollador en español para el siguiente caso de negocio en TypeScript.
No escribas código de solución ni menciones reglas de arquitectura AST ni nombres de tests.

Semilla:
- Dominio: ${seed.domain} (Bounded context: ${seed.boundedContext})
- Tipo interno: ${seed.primitiveType} (arquetipo: ${seed.archetype})
- Complejidad: ${seed.complexity}
- Verbosidad: ${seed.verbosity}
- ¿Pide tests unitarios?: ${seed.includeUnitTests ? 'sí (menciónalo de forma natural o implícita)' : 'no (pide solo la implementación)'}
- Estilo obligatorio (${seed.promptStyle}): ${styleNote}${booleanNote}

Evita ejemplos sobreexplotados (Email, PhoneNumber, OrderId, generic Money) salvo que el dominio y arquetipo los hagan genuinamente específicos.
Nunca menciones terminología interna de la semilla (\`archetype\`, \`arquetipo\`, \`primitiveType\`, \`complexity\`) en la petición del desarrollador.
Nunca asumas que existen clases hermanas externas en otros archivos; mantén la petición autocontenida en un solo archivo.
Si defines una regla estricta de formato/regex/longitud e incluyes valores de ejemplo, comprueba que cada ejemplo válido cumpla literalmente la regla (misma longitud exacta, prefijos y sin ceros a la izquierda prohibidos).
Nunca menciones ni pidas "branded types" ni \`unique symbol\`; pide un tipo de dominio propio que encapsule el estado y la validación.
Nunca pidas tipos de retorno Result/Either ni wrappers \`tryParse\`/\`tryCreate\` con uniones de resultado; asume que las entradas inválidas fallan lanzando un error descriptivo.
Devuelve únicamente un objeto JSON válido con el formato {"prompt": "<petición del desarrollador>"}.`;
	}

	return `Generate ONE realistic developer request in English for the following TypeScript business case.
Do not write solution code, AST architecture rules, or test suite names.

Seed:
- Domain: ${seed.domain} (Bounded context: ${seed.boundedContext})
- Internal type: ${seed.primitiveType} (archetype: ${seed.archetype})
- Complexity: ${seed.complexity}
- Verbosity: ${seed.verbosity}
- Ask for unit tests?: ${seed.includeUnitTests ? 'yes (mention naturally or implicitly)' : 'no (ask only for the implementation)'}
- Mandatory style (${seed.promptStyle}): ${styleNote}${booleanNote}

Avoid overused clichés (Email, PhoneNumber, OrderId, generic Money) unless genuinely specialized to the domain and archetype.
Never mention internal seed metadata terms (\`archetype\`, \`primitiveType\`, \`complexity\`) in the generated developer request.
Never assume external sibling domain classes exist in other files; keep everything self-contained in a single file.
Whenever you specify a concrete format/regex/length rule AND include example values, ensure every valid example literally satisfies the rule (exact character counts, prefixes, no forbidden leading zeros).
Never mention or ask for "branded types" or \`unique symbol\` in the request; ask for a self-contained domain type that encapsulates state and validation.
Never ask for Result/Either return unions or \`tryParse\`/\`tryCreate\` result wrappers; assume invalid inputs fail by throwing a descriptive error.
Return ONLY a valid JSON object {"prompt": "<developer request>"}.`;
}
