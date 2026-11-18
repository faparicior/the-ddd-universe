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
				'Domain-driven design, one universe — strategy, tactics, and event modeling guides.',
			social: [{ icon: 'github', label: 'GitHub', href: 'https://github.com/' }],
			customCss: ['./src/styles/theme.css'],
			defaultLocale: 'root',
			lastUpdated: true,
			components: {
				// Keep the default Starlight header/search; the landing page
				// is rendered inside the docs content area.
			},
			sidebar: [
				{ label: 'Start Here', items: [{ label: 'Introduction', link: '/' }] },
				{
					label: 'Guides',
					items: [{ autogenerate: { directory: 'guides' } }],
				},
			],
		}),
	],
});
