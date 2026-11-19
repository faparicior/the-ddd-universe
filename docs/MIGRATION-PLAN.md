# The DDD Universe — Migration & Structure Plan

**Assessment for migrating** `theddduniverse.com` (Hugo + Stack theme) **to the new
Astro + Starlight site**, reorganized around a **learning path**.

> Date: 2026-11-18 · Target repo: `the-ddd-universe-website` (Astro 7.4.13, Starlight 0.43.1)

---

## 1. Assessment of the current website

### 1.1 Technical state

| Aspect | Current (Hugo) | New (Astro + Starlight) |
|---|---|---|
| Generator | Hugo **0.109** (2022, EOL-ish) | Astro 7.4.x, maintained |
| Theme | Stack 3.11 (blog-style, sidebar widgets) | Starlight docs theme + custom dark theme |
| Language | Spanish (es) | i18n-ready (`root` + `es`) |
| Search | Fuse.js page widget | Pagefind (already built in) |
| Taxonomy | Hugo categories/tags | Content collections + frontmatter schema |
| Learning path | ❌ None — flat card list + level categories | ✅ First-class concept (modules, order, prerequisites) |

### 1.2 Content inventory (from live sitemap, ~35 content pages)

**A. Game cards** — `/game-cards/` (the core asset; the "universe" metaphor)

- `card-structure` — card anatomy (how to read a card)
- **5 card categories** (landing pages): territory, primary, ability, strategy, implementation
- **~19 individual cards**:
  - *Primary (8):* user, command, command-use-case, command-controller, response, value-object, aggregate, aggregate-root
  - *Territory (7):* application-layer, domain-layer, domain-model, infrastructure-layer, primary-adapters, secondary-adapters, user-interface
  - *Transversal territory (3):* bounded-context, module, domain
  - *Ability (1):* persistence
- Tags: `game`, `rules`, `card-categories`, per-category tags

**B. Workshops** — `/resources/workshops/` (6 practical exercises)

1. `refactor-to-hexagonal-architecture`
2. `the-power-of-value-objects`
3. `exceptions-and-alternatives`
4. `modeling-domain-entities`
5. `use-case-responsibilities`
6. `domain-events`

**C. Single pages:** `playbook` (game rules / how to play), `resources`, `about` (author), `changelog`, `search`, `privacy`.

**D. Level system:** categories `level/beginner` (5), `level/middle` (20), `level/advanced` (20) — levels exist but are **disconnected from navigation**: a learner can't tell what to read next.

### 1.3 Core problems with the current organization

1. **No learning path.** Content is organized by *card type* (territory/primary/ability…), which is a **game-design taxonomy**, not a pedagogy taxonomy. A beginner doesn't need "all primary cards" — they need "what to learn first".
2. **Levels are dead-end tags.** `level/beginner` pages exist but nothing orders content within a level or shows progression.
3. **Workshops are hidden** under *Resources* → *downloads*, disconnected from the theory that feeds them.
4. **The playbook** (the actual "how this works") is a single unlinked-from-path page.
5. Hugo taxonomies (tags/categories URLs) produce many low-value archive pages.

### 1.4 What is worth keeping (transfer as-is, lightly adapted)

- ✅ All ~19 game cards + card anatomy (unique visual identity, strong assets in `/img/cards/...`)
- ✅ All 6 workshops (these are the practice layer of the path)
- ✅ The playbook (repositioned as "the game / how to learn")
- ✅ The level system — **promoted from tag to frontmatter field** that drives the path
- ✅ Author/social links, changelog habit

---

## 2. Proposed information architecture

Two complementary axes — this is the key design decision:

```
LEARNING PATH (linear, pedagogical)      REFERENCE (browse, the game assets)
─────────────────────────────────        ──────────────────────────────────
00 Start Here                            Reference
  └ Orientation, how to learn, tracks      ├ Card catalog (all game cards)
01 Foundations (beginner)                  ├ Card anatomy
02 Strategic Design (beginner→middle)      ├ Playbook & game rules
03 Tactical Patterns (middle)              └ Glossary (ubiquitous language)
04 Architecture (middle→advanced)
05 Workshops (practice)                    About / Changelog
06 Advanced Topics (advanced)
07 AI + DDD (capstone)
```

### 2.0 The AI + DDD fusion (product objective)

The site's stated objective is **teaching DDD *with* AI** — three principles the whole
structure encodes:

1. **Cards are machine-readable specs.** Each card encodes intent, rules, and typical
   misuse — paste them into prompts as acceptance criteria. The schema's `cards:` field
   makes every lesson's card set explicit and prompt-ready.
2. **The ubiquitous language is the system prompt.** The glossary and per-context
   glossaries are the highest-leverage AI asset; lessons teach attaching them to every
   session (project rules files, context attachments).
3. **AI proposes, the model disposes.** Every AI-assisted exercise is paired with a
   review discipline: invariants first, card-rule compliance tables, tests before trust.

Implemented as: module **07 · AI + DDD** (capstone), `aiPractice: true` lessons with
`PromptBox` prompt panels across strategy/tactical/architecture lessons, and an
"AI-assisted modeling" entry on the landing. (Scaffolded in this repo — see commits.)

- **The path** teaches DDD in dependency order; every page belongs to exactly one module and has an `order`.
- **The reference** keeps the game-card universe intact — cards stay grouped by category for game use and get *linked from* the path lessons that teach them (a lesson "uses" cards, it isn't a card).
- Each workshop is both **in-path** (at its teaching point, e.g. Value Objects → workshop) and listed in the **Workshops index** for standalone use.

### 2.1 Learning-path outline (content mapping)

| Module | Level gate | Lessons | Source (old site) |
|---|---|---|---|
| **00 Start Here** | — | What is the DDD universe · How to use this site · Choose your track | new |
| **01 Foundations** | beginner | What is DDD · Ubiquitous language · Domain vs subdomain · Model vs implementation | new + cards `domain`, `domain-model` |
| **02 Strategic Design** | beginner → middle | Bounded context · Module · Context maps · Strategic vs tactical | cards `bounded-context`, `module`, `domain` |
| **03 Tactical Patterns** | middle | Entities · Value objects · Aggregates & aggregate root · Commands & use cases · Responses · Domain events | cards `value-object`, `aggregate`, `aggregate-root`, `command`, `command-use-case`, `command-controller`, `response`, `user` + workshops `modeling-domain-entities`, `the-power-of-value-objects`, `use-case-responsibilities`, `domain-events` |
| **04 Architecture** | middle → advanced | Layers (domain/application/infrastructure) · Primary & secondary adapters · Hexagonal refactor · Persistence | cards 7 territory cards + workshop `refactor-to-hexagonal-architecture`, card `persistence` |
| **05 Workshops** | mixed | All 6 workshops, each with prerequisites + the cards it exercises | `/resources/workshops/*` |
| **06 Advanced Topics** | advanced | Exceptions & alternatives · Event sourcing (optional) · Further reading | workshop `exceptions-and-alternatives`, old `resources` |

---

## 3. Proposed folder structure (new Astro repo)

```
the-ddd-universe-website/
├── astro.config.mjs
├── src/
│   ├── content.config.ts              # docs + glossary collections, level schema
│   ├── components/
│   │   ├── landing/Landing.astro      # (exists) branded dark homepage
│   │   ├── PathProgress.astro         # prev/next + module progress footer
│   │   ├── CardEmbed.astro            # renders a game card inside a lesson
│   │   ├── LevelBadge.astro           # beginner / middle / advanced badge
│   │   └── WorkshopCallout.astro      # "practice this now" box
│   ├── styles/theme.css               # (exists)
│   └── content/docs/
│       ├── index.mdx                  # landing (splash template)
│       │
│       ├── 00-start-here/
│       │   ├── index.mdx              # "Choose your track" hub
│       │   ├── what-is-ddd-universe.mdx
│       │   ├── how-to-learn.mdx       # how the cards + workshops fit
│       │   └── tracks.mdx             # express (2 h) / full (3 weeks) / practitioner
│       │
│       ├── 01-foundations/
│       │   ├── index.mdx
│       │   ├── what-is-ddd.mdx
│       │   ├── ubiquitous-language.mdx
│       │   └── domain-and-subdomains.mdx
│       │
│       ├── 02-strategic-design/
│       │   ├── index.mdx
│       │   ├── bounded-context.mdx    # ← uses card: bounded-context
│       │   ├── module.mdx             # ← uses card: module
│       │   ├── domain.mdx             # ← uses card: domain
│       │   └── context-maps.mdx
│       │
│       ├── 03-tactical-patterns/
│       │   ├── index.mdx
│       │   ├── entities.mdx           # → workshop: modeling-domain-entities
│       │   ├── value-objects.mdx      # → workshop: the-power-of-value-objects
│       │   ├── aggregates.mdx
│       │   ├── commands-and-use-cases.mdx   # cards: command/use-case/controller/user
│       │   ├── responses.mdx
│       │   └── domain-events.mdx      # → workshop: domain-events
│       │
│       ├── 04-architecture/
│       │   ├── index.mdx
│       │   ├── layers.mdx             # cards: domain/application/infrastructure layer
│       │   ├── adapters.mdx           # cards: primary/secondary adapters, user-interface
│       │   ├── hexagonal-architecture.mdx   # → workshop: refactor-to-hexagonal
│       │   └── persistence.mdx        # card: persistence
│       │
│       ├── 05-workshops/
│       │   ├── index.mdx              # practice hub (grid of 6)
│       │   ├── modeling-domain-entities.mdx
│       │   ├── the-power-of-value-objects.mdx
│       │   ├── use-case-responsibilities.mdx
│       │   ├── domain-events.mdx
│       │   ├── refactor-to-hexagonal-architecture.mdx
│       │   └── exceptions-and-alternatives.mdx
│       │
│       ├── 06-advanced/
│       │   ├── index.mdx
│       │   └── further-reading.mdx    # old /resources links (books, videos)
│       │
│       ├── reference/
│       │   ├── index.mdx              # card catalog home
│       │   ├── card-anatomy.mdx       # ← /game-cards/cards/card-structure/
│       │   ├── playbook.mdx           # ← /playbook/ (game rules)
│       │   ├── glossary.mdx           # ubiquitous-language dictionary
│       │   └── cards/
│       │       ├── territory/         # 7 cards + index
│       │       ├── primary/           # 8 cards + index
│       │       ├── transversal/       # 3 cards + index
│       │       ├── ability/           # 1 card + index
│       │       ├── strategy/          # category page (cards TBD)
│       │       └── implementation/    # category page (cards TBD)
│       │
│       └── meta/
│           ├── about.mdx
│           └── changelog.mdx
└── public/
    ├── img/
    │   └── cards/                     # migrate ALL assets: /img/cards/** (~30 PNGs)
    └── favicon.*
```

**Naming rules**

- Numeric prefixes (`00-`, `01-`, …) fix module order in `autogenerate` — no brittle manual sidebar edits.
- URLs drop the prefix noise via Starlight `trailingSlash: 'ignore'` + clean slugs; if you want URLs without numbers, set explicit `slug` in frontmatter (e.g. `/fundamentals/entities/`).
- Old card slugs are preserved **inside** `reference/cards/<category>/<slug>.mdx` so the game grouping survives.

---

## 4. Frontmatter schema (the learning path engine)

`src/content.config.ts` — extend the Starlight docs schema with zod:

```ts
import { defineCollection } from 'astro:content';
import { docsLoader } from '@astrojs/starlight/loaders';
import { docsSchema } from '@astrojs/starlight/schema';
import { z } from 'astro/zod';

export const collections = {
  docs: defineCollection({
    loader: docsLoader(),
    schema: docsSchema({
      extend: z.object({
        level: z.enum(['beginner', 'middle', 'advanced']).default('beginner'),
        module: z.string().optional(),          // e.g. "03-tactical-patterns"
        order: z.number().int().optional(),     // position inside module
        estMinutes: z.number().int().default(10),
        prerequisites: z.array(z.string()).default([]),  // slugs
        cards: z.array(z.string()).default([]),          // e.g. ["primary/value-object"]
        workshop: z.string().optional(),                 // link lesson → workshop
        videoUrl: z.string().url().optional(),           // YouTube (channel exists)
      }),
    }),
  }),
};
```

This single schema delivers the whole "learning path" feature set:

- `level` → sidebar **badges** + filter views (`LevelBadge` component)
- `module` + `order` → deterministic sequence; `PathProgress` computes **Previous / Next lesson** across the whole path
- `prerequisites` → "Before you start" box; a lesson can refuse to look complete until parents are read (later: localStorage progress)
- `cards` → `CardEmbed` pulls the game card into the lesson (theory ↔ game stay connected)
- `estMinutes` → "This module ≈ 45 min" on module indexes

### Sidebar strategy (astro.config.mjs)

- Modules 00–06: explicit groups with `badge` per level and `autogenerate` per module directory.
- `reference/`: one group with `autogenerate: { directory: 'reference' }` — the catalog self-maintains.
- Homepage stays the splash landing; hero CTA changes from "Start Reading" → **"Start the learning path → /00-start-here/"**.

---

## 5. URL migration & redirects

Keep the old site alive during transition; ship 301s from day one.

| Old URL | New URL |
|---|---|
| `/` | `/` (new landing) |
| `/game-cards/` | `/reference/` |
| `/game-cards/cards/card-structure/` | `/reference/card-anatomy/` |
| `/game-cards/cards/card-categories/<cat>/` | `/reference/cards/<cat>/` |
| `/game-cards/cards/primary/<slug>/` | `/reference/cards/primary/<slug>/` |
| `/game-cards/cards/territory/<slug>/` | `/reference/cards/territory/<slug>/` |
| `/game-cards/cards/transversal/territory/<slug>/` | `/reference/cards/transversal/<slug>/` |
| `/game-cards/cards/ability/<slug>/` | `/reference/cards/ability/<slug>/` |
| `/resources/workshops/<slug>/` | `/05-workshops/<slug>/` (or `/workshops/<slug>/` with explicit slug) |
| `/playbook/` | `/reference/playbook/` |
| `/resources/` | `/06-advanced/further-reading/` |
| `/about/` | `/meta/about/` (or keep `/about/` via slug) |
| `/changelog/` | `/meta/changelog/` |
| `/categories/level-*/`, `/tags/*`, `/search/` | **drop** (Starlight search + level badges replace them) |

Implementation: host-level redirects (Netlify `_redirects` / Vercel `vercel.json`) — one file, ~25 lines, generated from the table above. Old Hugo URLs end with trailing slashes; match both.

### Asset migration

```bash
# from the old Hugo repo (or a crawl of the live site):
cp -r old-hugo/static/img public/img
cp -r old-hugo/static/img/cards public/img/cards
```
Priority assets: `img/cards/**` (card headers + anatomy), `logo-universe*.png`, `gamecards.png`, `playbook.png`, `resources.png`, favicon.

### Content migration mechanics (Hugo → MDX)

1. Hugo posts already are Markdown with YAML frontmatter → mostly copy/paste.
2. Strip Hugo extras (`categories: [level-middle]` → `level: middle`; `tags:` → delete or map to `cards:`).
3. Hugo shortcodes (`<figure>`, custom tabs) → Starlight components (`Tabs`/`TabItem`, plain `<img>`).
4. Fix relative image paths to `/img/cards/...`.
5. Language: content is Spanish. Decide **es-first** (`i18n` with `es` as the root locale) and add `en` later — the current new-repo landing copy is English; align it with the chosen root language.

---

## 6. Phased plan

| Phase | Work | Exit criteria |
|---|---|---|
| **P1 — Skeleton** (½ day) | Create the folder tree, module index stubs, `content.config.ts` schema, sidebar; move `playbook` + card anatomy | `pnpm build` green; sidebar shows 7 modules |
| **P2 — Cards → reference** (1 day) | Migrate 19 cards + 6 category pages to `reference/cards/**` with frontmatter (`cards`, `level`); migrate all images | Catalog browsable; card images render |
| **P3 — Path** (1–2 days) | Write `00-start-here` + 4 module indexes; wrap card content into lessons (`entities`, `value-objects`, …) linking cards via `CardEmbed` | A beginner can go Start Here → module 01 → next → next with no dead ends |
| **P4 — Workshops** (½ day) | Migrate 6 workshops; wire lesson `workshop:` links + `WorkshopCallout` | Every tactical lesson shows its practice step |
| **P5 — Path UX** (1 day) | `PathProgress` (prev/next by `module`+`order`), `LevelBadge` in sidebar badges, "estMinutes" on module headers | Progress footer on every path page |
| **P6 — Cutover** (½ day) | 301 redirects file, sitemap, GA/Plausible, deploy; 301s from old Hugo kept ≥ 12 months | Old URLs 301; no 404s in Search Console |
| **P7 — AI layer** (done as scaffold) | Module 07 · AI + DDD (EN/ES), `PromptBox` component, `aiPractice` prompts wired into 9 core lessons × 2 locales | Every module has at least one AI-practice exercise with its card spec |

---

## 7. Decisions needed (from you)

1. **Language root:** Spanish (matches existing audience/content) or English (broader reach)? Affects config and landing copy.
2. **Cards as separate collection?** Keep cards inside `docs` (simple, recommended) or a second `cards` collection (cleaner API for `CardEmbed` reuse, +some complexity).
3. **Playbook positioning:** learning *method* page (how to study with cards) or literal *board-game rules* page — or both, split.
4. **Progress tracking:** v1 none, or localStorage "mark as done" checkboxes (cheap) vs real auth/account (out of scope).
5. **Old Hugo repo:** do you have access to the source? Migrating from the Git repo is 10× faster than scraping the live site.
```

---

## 8. Parked items

- **English redraws for text-bearing diagrams.** All annotated diagrams ship with Spanish labels on both locales until redrawn. Mechanism is ready (`LocalizedImg` — pass `srcEn` once the `.en.png` exists; see `src/components/LocalizedImg.astro`). Redraw scope so far: the 6 card-anatomy diagrams (annotation labels only — the printed card itself stays Spanish, it is the physical artifact). Suggested approach: PIL script re-compositing translated overlay labels on the originals; build it once enough diagrams have accumulated to justify the pipeline. Track TODOs via `altEn="... (English redraw pending)"` in each page.

---

## 9. Card migration progress (canonical registry)

| Batch | Cards | Status |
| --- | --- | --- |
| meta | card-anatomy | done |
| primary | value-object, entity, aggregate, aggregate-root | done |
| flow | domain-event, domain-exception, application-exception, infrastructure-exception | done (first publication — Hugo drafts) |
| transversal | domain, bounded-context, module | done |
| territory | application-layer, domain-layer, domain-model, infrastructure-layer, primary-adapters, secondary-adapters, user-interface | done (2026-11-19) |
| support | domain-services, application-services | done (first publication — Hugo drafts) |
| primary (rest) | 15 cards: user, system-process, external-system, http-message, http1, http2, query-controller, command-controller, console-command, command, query, response, read-model, command-use-case, query-use-case | done (11 were Hugo drafts; thin stubs written from printed card) |
| ability | persistence, search, notifications, api-connection, command-query-bus, event-bus | done (5 of 6 were Hugo drafts; 4 stubs written from printed card) |
| strategy | category page (EN+ES) + `persistence-sql` card page (written from printed card); ORM/NoSQL/Key shown with baked COMING SOON stamps | done (2026-11-19 — Hugo had only the category page) |
| implementation | category page (EN+ES): persistence ×10, search ×2, notifications ×2, bus framework ×2 + external ×4, api-connection ×1 — all printed cards, no per-card pages (same as original) | done (2026-11-19) |

Remaining:

- **primary protocol trio without sources**: rest, graphql, grpc — no `.md` in Hugo; gallery remains stamped until designed (content to be written)
- **domain-model-kit**: `ubiquitous-language.md` is an empty stub in Hugo (one stray copy-pasted line from the flow card, wrong header image). **Parked**: content must be written from scratch, not migrated. Card art lives in `public/img/cards/domain-modeling-kit/`.
- **joker**: no `.md` sources exist in the Hugo repo at all. Parked until designed. (Strategy cards: category + the published SQL card are live; ORM/NoSQL/Key stay stamped.)
