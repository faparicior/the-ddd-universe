# Universe Architecture — Cards × DDD × AI × SDLC Skills × Fine-tuning

Companion to `MIGRATION-PLAN.md`. Defines **one canonical source (the card registry)**
and its four consumers, and the order in which to merge them.

**Related repo:** [faparicior/sdlc-skills](https://github.com/faparicior/sdlc-skills) —
spec-driven DDD/TDD agent skills (Discovery → Specification → Domain Modeling →
TDD Implementation → Evolution → Auditing).

---

## 1. Principle

> **The card is the interface.** Teach it (website), execute it (SDLC skills),
> audit it (drift checks), train on it (datasets → fine-tune).
> One canonical registry; everything else is a generated build target.

```
                ┌─────────────────────────────────┐
                │   CARD REGISTRY (canonical)     │
                │   cards/*.yaml                  │
                │   id · intent · rules[] ·       │
                │   misuse[] · tests[] ·          │
                │   promptTemplate · level        │
                └──────┬──────────┬──────────┬────┘
          teaches ◄────┘   enforces ◄───────┘   trains ◄─────┐
                       ▼              ▼                 ▼
               ddd-universe     sdlc-skills       datasets/*.jsonl
               website          (card IDs as      + evals/
               (lessons,         acceptance        → fine-tune
                PromptBoxes,      gates)            (LAST, always)
                export script)
```

## 2. The registry

Location: `cards/` in this repo (authored near the lessons that teach them).
Format: one YAML per card, ID = `category/slug` (matches the `cards:` frontmatter
field already used by lessons: `primary/value-object`, `territory/domain-layer`, …).

```yaml
# cards/primary/value-object.yaml
id: primary/value-object
category: primary
level: middle
intent: Model concepts defined entirely by their attributes.
rules:                        # ← the gold: machine-checkable strings
  - Immutable after construction.
  - Equality by all attributes, never by id.
  - Invariants enforced in the constructor/factory.
  - Self-validating; no partial states.
misuse:
  - Entities disguised as VOs (has a lifecycle → it is one).
  - VOs holding repository or framework references.
tests:                        # ← invariant → failing-test ideas
  - Two instances with equal attributes compare equal and hash equal.
  - Mutation attempts do not compile / throw.
promptTemplate: >
  Implement {concept} following exactly these card rules: {rules}.
  After the code, output a table: rule → how it is satisfied.
  If any rule cannot be satisfied, stop and explain why first.
related: [primary/aggregate, primary/entity]
```

Consumers read the **same strings**: the website renders them as lesson prose and
PromptBoxes; skills use `rules[]` as gate checklists; the exporter turns them into
training/eval pairs. No drift is possible because nothing else re-types rules.

## 3. Merge map — SDLC skills × universe modules × cards

| SDLC phase (skills) | Universe module | Cards enacted | Merge action |
|---|---|---|---|
| `/inception-workshop`, `/user-story-mapping`, `/prd-workshop` | 02 · Strategic Design | `transversal/domain`, `transversal/bounded-context`, `transversal/module` | Inception outputs (vision, journeys, MVP) feed **bounded-context candidates**; templates gain a `candidate contexts` section citing these cards |
| `/create-flow-documentation`, `/create-features` | 03 · Tactical | `primary/command`, `command-use-case`, `command-controller`, `response` | BR tags in flows ↔ card rules; feature specs reference card IDs |
| `/create-entity-lifecycle` | 03 · Tactical | `primary/entity`, `value-object`, `aggregate`, `aggregate-root` | `invariants.md` / `business-rules.md` / `value-object.md` templates are **validated against card rules**; outputs carry `card:` frontmatter |
| `/create-module`, `/implement-flow` | 04 · Architecture | territory layers, `primary/secondary-adapters`, `ability/persistence` | Each **approval gate = card rules as exit criteria**; domain layer gate rejects framework imports (card rule) |
| `/modify-flow`, `/reverse-engineer-domain` | 06 · Advanced | all brownfield-related | reverse-engineer-domain gains **card mining**: emit `cards/candidates/*.yaml` (draft → reviewed → published) |
| `/audit-docs`, `/explore-domain` | governance | all | audit gains a **card-compliance drift report** (code vs card rules) |
| `adr-*` | 04 · Architecture | architecture cards | ADRs link the cards they constrain/relax |

New skill to close the loop: **`/create-card`** — mint cards from a working project
(rules discovered in code + tests), submitted back to the registry.
Website = classroom for the skills; skills = production line for the cards.

## 4. AI layer placement (supersedes “AI as last chapter”)

1. **Dimension, not destination** — every lesson keeps `aiPractice: true` with
   **card-derived** prompts (generated from `rules[]` + `promptTemplate`, not hand-written).
2. **Method early** — glossary-as-prompt, cards-as-specs, guardrails move into (or
   cross-link from) modules 01–04.
3. **Capstone = data & model** — module 07 becomes *“Train your own DDD model”*:
   synthetic data from cards, validation gates, eval harness, fine-tune recipe.

## 5. Data engine & fine-tuning order

```
M1 (now)     registry + website consumption + export script (dormant)
M2 (next)    sdlc-skills bridge: card refs in SKILL.md files; sync-cards script
             vendors card-pack.json into skills/shared/cards/
M3 (≥30 cards) data engine:
             stream A  synthetic: rules → candidates → rules+tests verify → pair
             stream B  organic:   approved /implement-flow sessions (premium data)
             both land in datasets/ + evals/ (rubric = card rules)
M4 (evals exist) fine-tune small open model; knowledge stays in retrieval
                 (glossary + cards); fine-tune buys voice & consistency only
```

Rules of the loop:
- **Never** generate training data without its validation gate (the card's own rules/tests).
- **Evals before fine-tunes** — the eval suite outlives every model generation.
- Organic data only from **human-approved** skill sessions (approval gates are the labelers).

## 6. Repo layout after the merges

```
the-ddd-universe-website/          (this repo — hub)
├── cards/                          ★ canonical registry (YAML, versioned)
│   ├── primary/…  territory/…  transversal/…  ability/…
│   └── candidates/                 (mined via /reverse-engineer-domain, /create-card)
├── scripts/
│   ├── build-card-pack.mjs         → dist/card-pack.json (vendored by skills)
│   └── export-training-set.mjs     → datasets/*.jsonl + evals/*.json
├── src/content/docs/…              (learning path, lessons bind cards via cards:)
└── docs/UNIVERSE-ARCHITECTURE.md   (this file)

sdlc-skills/                        (spoke — generated vendoring, never hand-copy)
├── skills/shared/cards/card-pack.json   ← synced by scripts/sync-cards.mjs
└── skills/**/SKILL.md                   ← reference card IDs as gate criteria
```

## 7. What stays separate

- **Skills runtime** (SKILL.md authoring, agent packaging) lives in sdlc-skills —
  the registry never depends on it.
- **Datasets/fine-tune artifacts** live outside the website (this repo's `datasets/`
  is generated output, not authored source).
- The website never blocks on ML concerns; the exporter is a leaf script.
