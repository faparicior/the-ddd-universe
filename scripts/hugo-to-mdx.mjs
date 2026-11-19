#!/usr/bin/env node
/**
 * hugo-to-mdx.mjs — convert Hugo game-card markdown to Starlight MDX (ES).
 *
 * Usage: node scripts/hugo-to-mdx.mjs <src.md> <out.mdx> <title> [slugForCards]
 *
 * Transforms (mechanical only — translations/edits happen by hand later):
 *  - drops TOML frontmatter, emits Starlight frontmatter
 *  - reference-style images (![a][k] + [k]: url) -> ![a](url)
 *  - Hugo tabs shortcodes -> Starlight <Tabs>/<TabItem>
 *  - <details> blocks: insert blank lines so MDX parses markdown inside
 *  - warns on any unrecognized shortcode
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const [src, out, title, cardsSlug] = process.argv.slice(2);
if (!src || !out || !title) {
	console.error('usage: hugo-to-mdx.mjs <src.md> <out.mdx> <title> [cards-slug]');
	process.exit(1);
}

const raw = readFileSync(src, 'utf8');
const warnings = [];

// --- 1. frontmatter -------------------------------------------------------
let body = raw;
let description = '';
const fm = body.match(/^\+\+\+\n([\s\S]*?)\n\+\+\+\n/);
if (fm) {
	const desc = fm[1].match(/^description\s*=\s*"([^"]*)"/m);
	description = desc ? desc[1] : '';
	body = body.slice(fm[0].length);
}

// --- 2. reference-style images -------------------------------------------
const refs = new Map();
body = body.replace(/^\[([^\]]+)\]:\s*(\S+)\s*$/gm, (_, k, url) => {
	refs.set(k, url);
	return '';
});
body = body.replace(/!\[([^\]]*)\]\[([^\]]+)\]/g, (m, alt, k) =>
	refs.has(k) ? `![${alt}](${refs.get(k)})` : m,
);

// --- 3. Hugo tabs shortcodes -> Starlight Tabs ---------------------------
let usedTabs = false;
// opening: {{< tabs "id" "label1" "label2" ... >}}
body = body.replace(/\{\{<\s*tabs\s+([^>]+?)\s*>}\}/g, (m, argstr) => {
	usedTabs = true;
	return '\n<Tabs>\n';
});
// tab open: {{% tab-code "id" "label" [display] %}}
body = body.replace(/\{\{%\s*tab-code\s+([^%]+?)\s*%}\}/g, (m, argstr) => {
	const args = [...argstr.matchAll(/"([^"]*)"/g)].map((m) => m[1].trim());
	const label = args.length >= 2 ? args[1] : (args[0] ?? 'Tab');
	return `\n<TabItem label="${label}">\n\n`;
});
// tab close: {{% /tab-code %}}
body = body.replace(/\{\{%\s*\/tab-code\s*%}\}/g, '\n\n</TabItem>\n');
// tabs close: {{< /tabs >}}
body = body.replace(/\{\{<\s*\/tabs\s*>}\}/g, '\n</Tabs>\n');

if (/\{\{[<%]/.test(body)) {
	for (const left of body.match(/\{\{[<%][^}]*%?\}>}/g) ?? []) warnings.push(`leftover shortcode: ${left}`);
}

// --- 4. details blocks: blank lines around markdown inside ---------------
body = body.replace(/(<\/summary>)(?=\s*\n\s*-)/g, '$1\n');
body = body.replace(/(\n\s*<\/details>)/g, '\n$1');

// --- 4b. balance unclosed <Tabs> (Hugo auto-closes tabs shortcodes) ------
if (usedTabs) {
	const lines2 = body.split('\n');
	const out2 = [];
	let depth = 0;
	for (const ln of lines2) {
		if (depth > 0 && /^#{1,6}\s/.test(ln)) {
			// close any open Tabs before a markdown heading
			while (depth > 0) {
				out2.push('</Tabs>');
				depth--;
			}
		}
		if (/^<Tabs>\s*$/.test(ln)) depth++;
		if (/^<\/Tabs>\s*$/.test(ln)) depth = Math.max(0, depth - 1);
		out2.push(ln);
	}
	while (depth > 0) {
		out2.push('</Tabs>');
		depth--;
	}
	body = out2.join('\n');
}

// --- 5. compose ------------------------------------------------------------
const lines = [];
lines.push('---');
lines.push(`title: "${title}"`);
if (description) lines.push(`description: "${description.replace(/"/g, "'")}"`);
if (cardsSlug) lines.push('cards:', `  - ${cardsSlug}`);
lines.push('---', '');
if (usedTabs) lines.push("import { Tabs, TabItem } from '@astrojs/starlight/components';", '');

// collapse 3+ blank lines
body = body.replace(/\n{3,}/g, '\n\n').trim();
lines.push(body, '');

mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, lines.join('\n'), 'utf8');
console.log(`wrote ${out} (${lines.length} pre-lines + body)`);
for (const w of warnings) console.warn(`WARN ${w}`);
