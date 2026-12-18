# Executable Specs Backlog (Studio 04 & 05)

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
  - If `read-ports-only`: classes in `domain/policies/` must remain `pure-no-repos`; classes in `domain/services/` may depend only on interfaces in `domain/` (never concrete classes in `secondary-adapters/` or `application/`), and must NOT invoke write/persistence/transaction/event-bus contracts.
- **DS-002 (Stateless):** every class in `domain/services/` and `domain/policies/` has only immutable/injected constructor dependencies (no `var` in Kotlin, no non-`readonly` properties in PHP/TS).
- **DS-003 (Zero infrastructure & no transactions):** no `@Transactional`, no `EventBus`, no framework/ORM imports.

### References to inherit & link
- Card: `reference/cards/primary/domain-service.mdx`
- Guides: `06-advanced/policy-specification-factory.mdx`, `06-advanced/state-machines.mdx`
- Literature: Evans (Ch. 5), Vernon (Ch. 7), Khorikov (*Unit Testing*, Ch. 7).

---

## 05 · Commands, Use Cases & Application Ports

**Target pages & files:**
- `src/content/docs/07-ai-ddd/executable-specs/05-use-cases-and-ports.mdx` (+ `es/` mirror)
- `src/components/UseCasePortsSpecBuilder.astro`
- `src/utils/useCasePortsSpecGenerator.ts`
- Blueprint slice in `src/utils/architectureBlueprint.ts`: `useCasePorts?: UseCasePortsBlueprint`

### Blueprint interface (`UseCasePortsBlueprint`)

```ts
export interface UseCasePortsBlueprint {
  inheritModuleLayout: boolean;                              // Inherits cqrs, useCaseFolders, applicationPorts, strictPrimaryAdapters
  commandReturnStyle: 'void' | 'id-only' | 'result-wrapper';
  sharedCollaborators: 'forbidden' | 'legacy-whitelist';     // Decision rule from territory/application-layer.mdx
  legacyWhitelistClasses: string[];                          // Explicit class names allowed during migration ratchet
  featureFlagsStyle: 'application-port' | 'edge-only';       // Forbid boolean flags in *Command
  metricsStyle: 'application-port-sync-and-events' | 'events-only' | 'none';
  traceEnvelope: 'message-envelope' | 'otel-only';           // correlationId + causationId outside domain/
  forbidSdksInCore: boolean;                                 // Block Unleash, LaunchDarkly, Datadog, Prometheus, OTel SDKs in domain/ & application/
  testMode: 'ts-archunit' | 'dataset-filter';
  updatedAt?: string;
}
```

### Questionnaire decisions to expose

1. **Application port placement** *(inherited from `ModuleBlueprint.applicationPorts`)*:
   - Root of `application/` (default — especially when `application/` uses Screaming Architecture intent folders that only admit `*Command`, `*Query`, `*UseCase`, `*Response`).
   - `application/ports/` (when a Module exceeds ~4–5 application ports: `Metrics`, `FeatureFlags`, `Notifier`, `EventBus`).
2. **Shared collaborators between Use Cases** *(decision rule from `territory/application-layer.mdx`)*:
   - **`forbidden` (Default):** no catch-all helper *Application Services* (`*Helper`, `*Manager`, `*ApplicationService`). Shared business rules → `DomainService`/`Policy`; shared external steps → `Ability` port; two-aggregate coordination → `DomainEvent` + `EventConsumer`.
   - **`legacy-whitelist` (Architectural Ratchet):** allows naming specific transitional classes (e.g. `LegacyOrderPromoter`) in CI tests with an ADR trigger and decommission checklist (`06-advanced/legacy-to-ddd-migration.mdx`).
3. **Feature Flags (`ability/feature-flags`):**
   - Edge/routing flags stay in `primary-adapters/`; workflow/business flags live behind a semantic `application/` port implemented in `secondary-adapters/feature-flags/`.
   - **Rule:** forbid `Boolean` flag fields in `*Command` classes (prevents leaking server config into actor intent and duplicating lookups across HTTP/CLI/Jobs/Consumers) and forbid raw `HttpRequest` / headers / SDKs (`Unleash`, `LaunchDarkly`, `Flagsmith`) in `domain/` and `application/`.
4. **Business Metrics (`ability/metrics`):**
   - Semantic *Domain Probe* port (`*Metrics`) in `application/`, implemented in `secondary-adapters/metrics/`.
   - Document *at-least-once* warning (Kafka / Transactional Outbox): pre-commit rejections/fallbacks must be recorded synchronously (best-effort) in the *Use case*; event-consumer metrics require `eventId` deduplication or directional acceptance.
   - Purely technical adapter metrics (batch duration, Kafka lag, DLQ) stay in framework interceptors/middlewares (`@Timed`, OTel), not in domain/application ports.
5. **Correlation & Causation IDs (`06-advanced/correlation-and-causation`):**
   - Propagated end to end across HTTP, CLI/Jobs, Commands, Domain/Integration Events, Consumers, and Outbound APIs via `MessageEnvelope` + ambient context (`MDC`/`CoroutineContext`/`AsyncLocalStorage`).
   - **Rule:** forbid `correlationId` / `causationId` fields inside `domain/` entities, value objects, or aggregate constructors.

### Executable Architecture Test rules to generate

- **APP-001 (No external SDKs in core):** `domain/` and `application/` never import Unleash, LaunchDarkly, Datadog, Micrometer, Prometheus, or HTTP/SQL drivers.
- **APP-002 (Intent folder hygiene):** when `useCaseFolders` is enabled, subfolders under `application/commands/` and `application/queries/` only contain `*Command`, `*Query`, `*UseCase`, and `*Response` (shared ports stay at `application/` root or `application/ports/`).
- **APP-003 (No catch-all helpers / Ratchet whitelist):** forbid `*Helper`, `*Manager`, `*ApplicationService` in `application/` (with optional explicit class-name whitelist for legacy migration).
- **APP-004 (No tracing metadata in Domain):** `domain/` classes must not declare properties named `correlationId` or `causationId`.
- **APP-005 (Pure Command contracts):** `*Command` classes do not depend on `HttpRequest`, flag SDKs, or infrastructure types.

### References to inherit & link
- Cards: `territory/application-layer.mdx`, `ability/feature-flags.mdx`, `ability/metrics.mdx`, `primary/command-use-case.mdx`
- Guides: `06-advanced/correlation-and-causation.mdx`, `06-advanced/legacy-to-ddd-migration.mdx`, `06-advanced/domain-vs-integration-events.mdx`
- Literature: Pete Hodgson (*Domain-Oriented Observability* & *Feature Toggles*), Vernon (Ch. 4, 8, 14), Seemann (*DI Principles*), Fowler (*Strangler Fig* & *Branch by Abstraction*).
