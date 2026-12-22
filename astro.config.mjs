// @ts-check
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';

const BASE_PATH =
	process.env.ASTRO_BASE_PATH ?? (process.env.GITHUB_ACTIONS === 'true' ? '/the-ddd-universe' : '');

/**
 * Post-build integration: prefix any remaining root-relative href="/..." or
 * src="/..." attributes in generated HTML (e.g. from Markdown/MDX prose) with BASE_PATH.
 */
function prefixBaseInDist() {
	return {
		name: 'prefix-base-in-dist',
		hooks: {
			/** @param {{ dir: URL }} ctx */
			'astro:build:done': ({ dir }) => {
				if (!BASE_PATH) return;
				const root = fileURLToPath(dir);
				const escapedBase = BASE_PATH.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
				const attrRe = new RegExp(`(href|src)=["']\\/(?!\\/|${escapedBase.slice(1)}(?:\\/|"|'))`, 'g');
				const walk = (/** @type {string} */ current) => {
					for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
						const full = path.join(current, entry.name);
						if (entry.isDirectory()) {
							walk(full);
						} else if (entry.name.endsWith('.html')) {
							const html = fs.readFileSync(full, 'utf8');
							const updated = html.replace(attrRe, (m, attr) => `${attr}=${m.slice(attr.length + 1, attr.length + 2)}${BASE_PATH}/`);
							if (updated !== html) fs.writeFileSync(full, updated);
						}
					}
				};
				walk(root);
			},
		},
	};
}

// https://astro.build/config
export default defineConfig({
	site: BASE_PATH ? 'https://faparicior.github.io' : 'https://theddduniverse.com',
	...(BASE_PATH ? { base: BASE_PATH } : {}),
	integrations: [
		prefixBaseInDist(),
		starlight({
			title: 'The DDD Universe',
			description:
				'Domain-driven design, one universe — a guided learning path from strategy to tactical patterns, architecture, and hands-on workshops.',
			customCss: ['./src/styles/theme.css'],
			head: [
				{
					tag: 'script',
					content: `document.addEventListener('DOMContentLoaded',()=>{document.querySelectorAll('.sl-markdown-content a[href^="http"]').forEach((a)=>{if(!/^https?:\\/\\/(www\\.)?theddduniverse\\.com(\\/|$)/i.test(a.href)){a.target='_blank';a.rel='noopener noreferrer';}});});`,
				},
			],
			defaultLocale: 'root',
			locales: {
				root: { label: 'English', lang: 'en' },
				es: { label: 'Español', lang: 'es', fallback: 'src/content/docs' },
			},
			lastUpdated: true,
			social: [{ icon: 'github', label: 'GitHub', href: 'https://github.com/' }],
			components: {
				Header: './src/overrides/Header.astro',
				PageTitle: './src/overrides/PageTitle.astro',
				// Learning-path prev/next footer (falls back to default footer).
				Footer: './src/components/PathProgress.astro',
			},
			sidebar: [
				{
					label: 'Start Here',
					translations: { es: 'Empieza aquí' },
					collapsed: true,
					items: [{ autogenerate: { directory: '00-start-here' } }],
				},
				{
					label: '01 · Foundations',
					translations: { es: '01 · Fundamentos' },
					collapsed: true,
					items: [{ autogenerate: { directory: '01-foundations' } }],
				},
				{
					label: '02 · Strategic Design',
					translations: { es: '02 · Diseño estratégico' },
					collapsed: true,
					items: [{ autogenerate: { directory: '02-strategic-design' } }],
				},
				{
					label: '03 · Tactical Patterns',
					translations: { es: '03 · Patrones tácticos' },
					collapsed: true,
					items: [{ autogenerate: { directory: '03-tactical-patterns' } }],
				},
				{
					label: '04 · Architecture',
					translations: { es: '04 · Arquitectura' },
					collapsed: true,
					items: [{ autogenerate: { directory: '04-architecture' } }],
				},
				{
					label: '05 · Workshops',
					translations: { es: '05 · Talleres' },
					collapsed: true,
					items: [{ autogenerate: { directory: '05-workshops' } }],
				},
				{
					label: '06 · Advanced',
					translations: { es: '06 · Avanzado' },
					collapsed: true,
					items: [{ autogenerate: { directory: '06-advanced' } }],
				},
				{
					label: '07 · AI + DDD',
					translations: { es: '07 · IA + DDD' },
					collapsed: true,
					items: [
						{ label: 'AI + DDD', translations: { es: 'IA + DDD' }, link: '/07-ai-ddd/' },
						{ label: 'Why DDD × AI', translations: { es: 'Por qué DDD × IA' }, link: '/07-ai-ddd/why-ddd-ai/' },
						{ label: 'Glossary as prompt', translations: { es: 'Glosario como prompt' }, link: '/07-ai-ddd/glossary-as-prompt/' },
						{ label: 'Event storming with AI', translations: { es: 'Event storming con IA' }, link: '/07-ai-ddd/event-storming-with-ai/' },
						{ label: 'Cards as specs', translations: { es: 'Cartas como especificaciones' }, link: '/07-ai-ddd/cards-as-specs/' },
						{ label: 'Guardrails & review', translations: { es: 'Barreras y revisión' }, link: '/07-ai-ddd/guardrails-review/' },
						{ label: 'The AI playbook', translations: { es: 'El playbook de IA' }, link: '/07-ai-ddd/ai-playbook/' },
						{
							label: 'Executable Specs',
							translations: { es: 'Specs Ejecutables' },
							badge: 'Studio',
							collapsed: true,
							items: [{ autogenerate: { directory: '07-ai-ddd/executable-specs' } }],
						},
						{
							label: 'Fine-Tuning & QLoRA',
							translations: { es: 'Fine-Tuning y QLoRA' },
							badge: 'Lab',
							collapsed: true,
							items: [{ autogenerate: { directory: '07-ai-ddd/fine-tuning' } }],
						},
						{
							label: 'SDLC Skills',
							translations: { es: 'SDLC Skills' },
							badge: 'Kit',
							collapsed: true,
							items: [{ autogenerate: { directory: '07-ai-ddd/sdlc-skills' } }],
						},
					],
				},
				{
					label: 'Reference',
					translations: { es: 'Referencia' },
					collapsed: true,
					items: [
						{ label: 'Overview', translations: { es: 'Vista general' }, link: '/reference/' },
						{ label: 'The Playbook', translations: { es: 'El Playbook' }, link: '/reference/playbook/' },
						{ label: 'Glossary', translations: { es: 'Glosario' }, link: '/reference/glossary/' },
					],
				},
				{
					label: 'Cards',
					translations: { es: 'Cartas' },
					badge: 'New',
					collapsed: true,
					items: [
						{ label: 'Catalog', translations: { es: 'Catálogo' }, link: '/reference/cards/' },
						{ label: 'Card anatomy', translations: { es: 'Anatomía de una carta' }, link: '/reference/card-anatomy/' },
						{
							label: 'Transversal',
							translations: { es: 'Transversales' },
							collapsed: true,
							items: [{ autogenerate: { directory: 'reference/cards/transversal' } }],
						},
						{
							label: 'Territory',
							translations: { es: 'Territorio' },
							collapsed: true,
							items: [{ autogenerate: { directory: 'reference/cards/territory' } }],
						},
						{
							label: 'Primary',
							translations: { es: 'Primarias' },
							collapsed: true,
							items: [{ autogenerate: { directory: 'reference/cards/primary' } }],
						},
						{
							label: 'Flow',
							translations: { es: 'Flujo' },
							collapsed: true,
							items: [{ autogenerate: { directory: 'reference/cards/flow' } }],
						},
						{
							label: 'Ability',
							translations: { es: 'Habilidad' },
							collapsed: true,
							items: [{ autogenerate: { directory: 'reference/cards/ability' } }],
						},
						{
							label: 'Strategy',
							translations: { es: 'Estrategia' },
							collapsed: true,
							items: [{ autogenerate: { directory: 'reference/cards/strategy' } }],
						},
						{
							label: 'Implementation',
							translations: { es: 'Implementación' },
							collapsed: true,
							items: [{ autogenerate: { directory: 'reference/cards/implementation' } }],
						},
					],
				},
				{
					label: 'About',
					translations: { es: 'Acerca de' },
					collapsed: true,
					items: [{ autogenerate: { directory: 'meta' } }],
				},
			],
		}),
	],
	vite: {
		server: {
			allowedHosts: ['citadel'],
		},
	},
});
