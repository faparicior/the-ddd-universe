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
			lastUpdated: true,
			social: [{ icon: 'github', label: 'GitHub', href: 'https://github.com/' }],
			components: {
				// Learning-path prev/next footer (falls back to default footer).
				Footer: './src/components/PathProgress.astro',
			},
			sidebar: [
				{
					label: 'Start Here',
					badge: { text: 'Start', variant: 'success' },
					items: [{ autogenerate: { directory: '00-start-here' } }],
				},
				{
					label: '01 · Foundations',
					collapsed: false,
					items: [{ autogenerate: { directory: '01-foundations' } }],
				},
				{
					label: '02 · Strategic Design',
					items: [{ autogenerate: { directory: '02-strategic-design' } }],
				},
				{
					label: '03 · Tactical Patterns',
					items: [{ autogenerate: { directory: '03-tactical-patterns' } }],
				},
				{
					label: '04 · Architecture',
					items: [{ autogenerate: { directory: '04-architecture' } }],
				},
				{
					label: '05 · Workshops',
					badge: { text: 'Practice', variant: 'default' },
					items: [{ autogenerate: { directory: '05-workshops' } }],
				},
				{
					label: '06 · Advanced',
					badge: { text: 'Advanced', variant: 'caution' },
					items: [{ autogenerate: { directory: '06-advanced' } }],
				},
				{
					label: 'Reference',
					badge: { text: 'Cards', variant: 'note' },
					items: [{ autogenerate: { directory: 'reference' } }],
				},
				{
					label: 'About',
					collapsed: true,
					items: [{ autogenerate: { directory: 'meta' } }],
				},
			],
		}),
	],
});
