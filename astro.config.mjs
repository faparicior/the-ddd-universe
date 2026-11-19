// @ts-check
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';

// https://astro.build/config
export default defineConfig({
	site: 'https://theddduniverse.com',
	integrations: [
		starlight({
			title: 'The DDD universe',
			description:
				'Domain-driven design, one universe — a guided learning path from strategy to tactical patterns, architecture, and hands-on workshops.',
			customCss: ['./src/styles/theme.css'],
			defaultLocale: 'root',
			locales: {
				root: { label: 'English', lang: 'en' },
				es: { label: 'Español', lang: 'es', fallback: 'src/content/docs' },
			},
			lastUpdated: true,
			social: [{ icon: 'github', label: 'GitHub', href: 'https://github.com/' }],
			components: {
				PageTitle: './src/overrides/PageTitle.astro',
				// Learning-path prev/next footer (falls back to default footer).
				Footer: './src/components/PathProgress.astro',
			},
			sidebar: [
				{
					label: 'Start Here',
					translations: { es: 'Empieza aquí' },
					items: [{ autogenerate: { directory: '00-start-here' } }],
				},
				{
					label: '01 · Foundations',
					translations: { es: '01 · Fundamentos' },
					collapsed: false,
					items: [{ autogenerate: { directory: '01-foundations' } }],
				},
				{
					label: '02 · Strategic Design',
					translations: { es: '02 · Diseño estratégico' },
					items: [{ autogenerate: { directory: '02-strategic-design' } }],
				},
				{
					label: '03 · Tactical Patterns',
					translations: { es: '03 · Patrones tácticos' },
					items: [{ autogenerate: { directory: '03-tactical-patterns' } }],
				},
				{
					label: '04 · Architecture',
					translations: { es: '04 · Arquitectura' },
					items: [{ autogenerate: { directory: '04-architecture' } }],
				},
				{
					label: '05 · Workshops',
					translations: { es: '05 · Talleres' },
					items: [{ autogenerate: { directory: '05-workshops' } }],
				},
				{
					label: '06 · Advanced',
					translations: { es: '06 · Avanzado' },
					items: [{ autogenerate: { directory: '06-advanced' } }],
				},
				{
					label: '07 · AI + DDD',
					translations: { es: '07 · IA + DDD' },
					items: [{ autogenerate: { directory: '07-ai-ddd' } }],
				},
				{
					label: 'Reference',
					translations: { es: 'Referencia' },
					items: [
						{ label: 'Overview', translations: { es: 'Vista general' }, link: '/reference/' },
						{ label: 'Card anatomy', translations: { es: 'Anatomía de una carta' }, link: '/reference/card-anatomy/' },
						{ label: 'The Playbook', translations: { es: 'El Playbook' }, link: '/reference/playbook/' },
						{ label: 'Glossary', translations: { es: 'Glosario' }, link: '/reference/glossary/' },
						{
							label: 'Cards',
							translations: { es: 'Cartas' },
							badge: 'New',
							items: [
								{ label: 'Catalog', translations: { es: 'Catálogo' }, link: '/reference/cards/' },
								{
									label: 'Primary',
									translations: { es: 'Primarias' },
									items: [{ autogenerate: { directory: 'reference/cards/primary' } }],
								},
								{
									label: 'Flow',
									translations: { es: 'Flujo' },
									items: [{ autogenerate: { directory: 'reference/cards/flow' } }],
								},
								{
									label: 'Transversal',
									translations: { es: 'Transversales' },
									items: [{ autogenerate: { directory: 'reference/cards/transversal' } }],
								},
								{
									label: 'Territory',
									translations: { es: 'Territorio' },
									items: [{ autogenerate: { directory: 'reference/cards/territory' } }],
								},
								{
									label: 'Support',
									translations: { es: 'Soporte' },
									items: [{ autogenerate: { directory: 'reference/cards/support' } }],
								},
								{
									label: 'Ability',
									translations: { es: 'Habilidad' },
									items: [{ autogenerate: { directory: 'reference/cards/ability' } }],
								},
								{
									label: 'Strategy',
									translations: { es: 'Estrategia' },
									items: [{ autogenerate: { directory: 'reference/cards/strategy' } }],
								},
								{
									label: 'Implementation',
									translations: { es: 'Implementación' },
									items: [{ autogenerate: { directory: 'reference/cards/implementation' } }],
								},
							],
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
});
