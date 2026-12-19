# Executable Specs Backlog (Studio 04, 05 & 06)

Design blueprint and implementation instructions for the upcoming Executable Specs builders in `07-ai-ddd/executable-specs/`, preserving all architectural rules and edge cases refined across the cards and `06-advanced/` guides.

All builders must follow the established patterns in:
- `src/utils/architectureBlueprint.ts` (shared `dddu.blueprint.v1` `localStorage` store)
- `src/components/EntityAggregateSpecBuilder.astro` / `src/utils/entityAggregateSpecGenerator.ts`
- `src/utils/moduleArchTestGenerator.ts` (multi-language CI rules: TypeScript `@nielspeter/ts-archunit`, PHP `PHPat`, Kotlin `Konsist`)

---

## 04 · Domain Services & Policies

**Target pages & files:**
- `src/content/docs/07-ai-ddd/executable-specs/04-domain-services.mdx` (+ `es/` mirror)
- `src/components/DomainServiceSpecBuilder.astro` + `src/components/DomainServiceCardQuestionnaire.astro` (embedded in `primary/domain-service.mdx`)
- `src/utils/domainServiceSpecGenerator.ts`
- Blueprint slice in `src/utils/architectureBlueprint.ts`: `domainService?: DomainServiceBlueprint`

### Blueprint interface (`DomainServiceBlueprint`)

```ts
export interface DomainServiceBlueprint {
  folderLayout: 'services-only' | 'services-and-policies'; // domain/services/ vs domain/services/ + domain/policies/
  repositoryAccess: 'pure-no-repos' | 'read-ports-only';   // Functional Core (Khorikov) vs Evans/Vernon read ports
  requireStateless: boolean;                               // Only final/val/readonly fields; no mutable state
  forbidPersistenceAndBus: boolean;                        // Always true: never save(), @Transactional, or EventBus
  namingSuffixes: string[];                                // e.g. ['Service', 'Policy', 'Specification']
  fileNaming: 'kebab' | 'pascal';
  includeUnitTests: boolean;
  datasetSize: string;
  testMode: 'ts-archunit' | 'dataset-filter';
  updatedAt?: string;
}
```

### Questionnaire decisions to expose

1. **Repository access inside Domain services** *(Domain Model Purity vs. Completeness — Khorikov Ch. 7 vs. Evans/Vernon)*:
   - **`pure-no-repos` (Recommended / Default — *Functional Core*):** zero repositories or I/O in `domain/services/` or `domain/policies/`; the *Command use case* loads all facts beforehand and passes pure values. Instant, mock-free unit tests.
   - **`read-ports-only` (Legitimate exception — Evans / Vernon):** allowed to depend on **domain-defined read interfaces** (`find*`, `exists*`, `count*`) for conditional/chained lookups where pre-loading in `application/` would duplicate branching logic.
   - **Non-negotiable red line (always enforced):** never `save()`/`persist()`, never `@Transactional`, never `EventBus`, never concrete infrastructure (`SQL`, `ORM`, `HTTP`, `Kafka`).
2. **Folder layout inside `domain/`:**
   - `services-only`: all stateless domain operations in `domain/services/`.
   - `services-and-policies`: separate pure decision rules (`domain/policies/`, always `pure-no-repos`) from multi-concept domain operations (`domain/services/`).
3. **Anti-anemic guardrails:**
   - Enforce **statelessness** (all properties `readonly` / `val` / `final`, zero mutable fields).
   - Flag suspicious CRUD-style names (`*Updater`, `*Creator`, `*Manager`, `*Helper`) in AI prompts and naming rules.

### Executable Architecture Test rules to generate

- **DS-001 (Purity / Read-port rule):**
  - If `pure-no-repos`: classes in `domain/services/` and `domain/policies/` must NOT depend on `*Repository` or `domain/ports/`.
  - If `read-ports-only`: classes in `domain/policies/` must remain `pure-no-repos`; classes in `domain/services/` may depend only on read-only interfaces in `domain/` (`*Finder`, `*Checker`, `*QueryPort`, or `*Repository` interfaces verified via AST not to invoke `save`/`persist`/`delete`), never concrete classes in `secondary-adapters/` or `application/`.
- **DS-002 (Stateless):** every class in `domain/services/` and `domain/policies/` has only immutable/injected constructor dependencies (no `var` in Kotlin, no non-`readonly` properties in PHP/TS).
- **DS-003 (Zero infrastructure & no transactions):** no `@Transactional`, no `EventBus`, no framework/ORM imports.

### References to inherit & link
- Card: `reference/cards/primary/domain-service.mdx`
- Guides: `06-advanced/policy-specification-factory.mdx`, `06-advanced/state-machines.mdx`
- Literature: Evans (Ch. 5), Vernon (Ch. 7), Khorikov (*Unit Testing*, Ch. 7).

---

## 05 · Commands, Queries & Use Cases

**Target pages & files:**
- `src/content/docs/07-ai-ddd/executable-specs/05-use-cases-and-cqrs.mdx` (+ `es/` mirror)
- `src/components/UseCaseSpecBuilder.astro` + compact card questionnaires (`command-use-case.mdx`, `query-use-case.mdx`)
- `src/utils/useCaseSpecGenerator.ts`
- Blueprint slice in `src/utils/architectureBlueprint.ts`: `useCaseCqrs?: UseCaseCqrsBlueprint`

### Blueprint interface (`UseCaseCqrsBlueprint`)

```ts
export interface UseCaseCqrsBlueprint {
  inheritModuleLayout: boolean;                              // Inherits cqrs, useCaseFolders, applicationPorts
  entryMethodName: 'execute' | 'handle' | '__invoke';        // Single public entry method on *UseCase
  commandReturnStyle: 'void' | 'id-only' | 'result-wrapper';
  transactionBoundary: 'use-case' | 'bus-middleware' | 'unit-of-work';
  queryReadStrategy: 'direct-read-model' | 'repository-port'; // Bypass domain for reads vs go through domain repo
  sharedCollaborators: 'forbidden' | 'legacy-whitelist';     // Decision rule from territory/application-layer.mdx
  legacyWhitelistClasses: string[];                          // Explicit class names allowed during migration ratchet
  testMode: 'ts-archunit' | 'dataset-filter';
  updatedAt?: string;
}
```

### Executable Architecture Test rules to generate

- **APP-002 (Intent folder hygiene):** when `useCaseFolders` is enabled, subfolders under `application/commands/` and `application/queries/` only contain `*Command`, `*Query`, `*UseCase`, and `*Response` (shared ports stay at `application/` root or `application/ports/`).
- **APP-003 (No catch-all helpers / Ratchet whitelist):** forbid `*Helper`, `*Manager`, `*ApplicationService` in `application/` (with optional explicit class-name whitelist for legacy migration).
- **APP-005 (Pure Command contracts):** `*Command` classes do not depend on `HttpRequest`, flag SDKs, or infrastructure types, and forbid flag/toggle property names matching `/(flag|toggle|feature|experiment)/i` (without blocking legitimate business booleans like `isGift` or `acceptTerms`).

---

## 06 · Observability & Runtime Control (Feature Flags, Metrics, Tracing)

**Target pages & files:**
- `src/content/docs/07-ai-ddd/executable-specs/06-observability-and-flags.mdx` (+ `es/` mirror)
- `src/components/ObservabilitySpecBuilder.astro` + compact card questionnaires (`ability/feature-flags.mdx`, `ability/metrics.mdx`)
- `src/utils/observabilitySpecGenerator.ts`
- Blueprint slice in `src/utils/architectureBlueprint.ts`: `observability?: ObservabilityBlueprint`

### Blueprint interface (`ObservabilityBlueprint`)

```ts
export interface ObservabilityBlueprint {
  featureFlagsStyle: 'application-port' | 'edge-only';       // Semantic port in application/ vs edge-only in primary-adapters/
  metricsStyle: 'application-port-sync-and-events' | 'events-only' | 'none';
  traceEnvelope: 'message-envelope' | 'otel-only';           // correlationId + causationId outside domain/
  forbidSdksInCore: boolean;                                 // Block Unleash, LaunchDarkly, Datadog, Prometheus, OTel SDKs in domain/ & application/
  testMode: 'ts-archunit' | 'dataset-filter';
  updatedAt?: string;
}
```

### Executable Architecture Test rules to generate

- **APP-001 (No external SDKs in core):** `domain/` and `application/` never import Unleash, LaunchDarkly, Flagsmith, Datadog, Micrometer, Prometheus, or HTTP/SQL drivers.
- **APP-004 (No tracing metadata in Domain):** `domain/` classes must not declare properties named `correlationId` or `causationId`.

### References to inherit & link
- Cards: `territory/application-layer.mdx`, `ability/feature-flags.mdx`, `ability/metrics.mdx`, `primary/command-use-case.mdx`
- Guides: `06-advanced/correlation-and-causation.mdx`, `06-advanced/legacy-to-ddd-migration.mdx`, `06-advanced/domain-vs-integration-events.mdx`
- Literature: Pete Hodgson (*Domain-Oriented Observability* & *Feature Toggles*), Vernon (Ch. 4, 8, 14), Seemann (*DI Principles*), Fowler (*Strangler Fig* & *Branch by Abstraction*).

---

## Open Design Discussions

### Folder Glob Strategy (`**/ordering/**/application/**` vs repo-wide / per-BC globs)
- **Current behavior:** Stations `02`–`05` derive a glob from `01 · Module` using `**/${bc}/**/${layer}/**` (e.g. `**/ordering/**/application/**`).
- **Questions to revisit in detail:**
  1. Should generated architecture tests target **one specific Bounded Context** (`ordering`) or **all Bounded Contexts** (`**/application/**`, `src/*/application/**`, `packages/*/src/application/**`)?
  2. Why the double wildcard `**` before and after `${bc}` (handles both `src/ordering/application/` and `packages/ordering/src/application/` or `src/ordering/orders/application/`), and is it too permissive or confusing compared to explicit repo layouts?
  3. Should `01 · Module` explicitly model the **repo root style** (single-app `src/`, monorepo `packages/`, multi-module Gradle/Composer) so all downstream globs are exact instead of wildcard-padded?
