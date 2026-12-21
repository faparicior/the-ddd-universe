## Development

When starting the dev server, use background mode:

```
astro dev --background
```

Manage the background server with `astro dev stop`, `astro dev status`, and `astro dev logs`.

## Executable Specs & Questionnaires

Before modifying or adding any Executable Spec station (`01`–`10`), questionnaire, or AST generator, read and follow [docs/EXECUTABLE-SPECS-CONVENTIONS.md](docs/EXECUTABLE-SPECS-CONVENTIONS.md) (3-tab output layout, dual Assistant/Dataset prompts, dual CI/Standalone AST validators with TS/PHP/Kotlin parity, mandatory option-by-option form↔AST audit before closing, and contextual `Ver doc` + return-pill navigation). Always run `npm run audit:specs && npm run build` (and extend `scripts/audit-executable-specs.ts` for any newly converged station) before committing.

## Documentation

Full documentation: https://docs.astro.build

Consult these guides before working on related tasks:

- [Adding pages, dynamic routes, or middleware](https://docs.astro.build/en/guides/routing/)
- [Working with Astro components](https://docs.astro.build/en/basics/astro-components/)
- [Using React, Vue, Svelte, or other framework components](https://docs.astro.build/en/guides/framework-components/)
- [Adding or managing content](https://docs.astro.build/en/guides/content-collections/)
- [Adding styles or using Tailwind](https://docs.astro.build/en/guides/styling/)
- [Supporting multiple languages](https://docs.astro.build/en/guides/internationalization/)
