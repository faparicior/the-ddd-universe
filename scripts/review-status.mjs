#!/usr/bin/env node
/**
 * Editorial review status report for src/content/docs/ (ES & EN).
 *
 * Usage:
 *   pnpm review:status                          # Summary by section + all tagged pages
 *   pnpm review:status --all                    # Show every page (including unreviewed)
 *   pnpm review:status --status=reviewed        # Filter: reviewed | in-progress | needs-en-sync | draft | deprecated | unreviewed
 *   pnpm review:status --questionnaire=pending  # Filter: done | pending | na
 *   pnpm review:status --section=cards/primary  # Filter by path substring
 *   pnpm review:status --lang=es                # Show single locale (es | en) instead of paired view
 */

import fs from 'node:fs';
import path from 'node:path';

const DOCS_ROOT = path.resolve(process.cwd(), 'src/content/docs');

const args = process.argv.slice(2);
const showAll = args.includes('--all');
const statusFilter = args.find((a) => a.startsWith('--status='))?.split('=')[1];
const questionnaireFilter = args.find((a) => a.startsWith('--questionnaire='))?.split('=')[1];
const sectionFilter = args.find((a) => a.startsWith('--section='))?.split('=')[1];
const langFilter = args.find((a) => a.startsWith('--lang='))?.split('=')[1];

const ICONS = {
	reviewed: '✅',
	'in-progress': '🚧',
	'needs-en-sync': '🌐',
	draft: '📝',
	deprecated: '🗄️',
	unreviewed: '⬜',
};

const Q_ICONS = {
	done: '🧭✅',
	pending: '🧭⏳',
	na: '🧭—',
};

function walk(dir) {
	const files = [];
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			files.push(...walk(full));
		} else if (entry.name.endsWith('.mdx') || entry.name.endsWith('.md')) {
			files.push(full);
		}
	}
	return files;
}

function parseFrontmatter(content) {
	const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
	if (!match) return {};
	const fm = {};
	for (const line of match[1].split(/\r?\n/)) {
		const kv = line.match(/^([a-zA-Z0-9_-]+):\s*(.*)$/);
		if (!kv) continue;
		const [, key, rawVal] = kv;
		if (['title', 'reviewStatus', 'reviewedAt', 'questionnaire', 'reviewNotes'].includes(key)) {
			fm[key] = rawVal.replace(/^["']|["']$/g, '').trim();
		}
	}
	return fm;
}

function sectionOf(slug) {
	const parts = slug.split('/');
	if (parts[0] === 'reference' && parts[1] === 'cards' && parts.length >= 3) {
		return `reference/cards/${parts[2]}`;
	}
	return parts[0] || 'root';
}

const allFiles = walk(DOCS_ROOT);
const bySlug = new Map();

for (const file of allFiles) {
	const rel = path.relative(DOCS_ROOT, file).replace(/\\/g, '/');
	const isEs = rel.startsWith('es/');
	const lang = isEs ? 'es' : 'en';
	const slug = (isEs ? rel.slice(3) : rel).replace(/\.(mdx|md)$/, '');

	const content = fs.readFileSync(file, 'utf8');
	const fm = parseFrontmatter(content);
	const isScaffold = /:::caution\[(Borrador|Draft)\]/i.test(content);

	const entry = {
		rel,
		lang,
		slug,
		section: sectionOf(slug),
		title: fm.title || slug,
		status: fm.reviewStatus || (isScaffold ? 'draft' : 'unreviewed'),
		reviewedAt: fm.reviewedAt || '',
		questionnaire: fm.questionnaire || '',
		notes: fm.reviewNotes || '',
		explicit: Boolean(fm.reviewStatus || fm.questionnaire),
	};

	if (!bySlug.has(slug)) bySlug.set(slug, { slug, section: entry.section, es: null, en: null });
	bySlug.get(slug)[lang] = entry;
}

const rows = [...bySlug.values()]
	.filter((r) => !sectionFilter || r.slug.includes(sectionFilter))
	.sort((a, b) => a.slug.localeCompare(b.slug));

// Section summary
const sections = new Map();
for (const r of rows) {
	if (!sections.has(r.section)) {
		sections.set(r.section, {
			total: 0,
			reviewed: 0,
			'in-progress': 0,
			'needs-en-sync': 0,
			draft: 0,
			deprecated: 0,
			unreviewed: 0,
			qPending: 0,
		});
	}
	const s = sections.get(r.section);
	const primary = langFilter ? r[langFilter] : r.es || r.en;
	if (!primary) continue;
	s.total++;
	s[primary.status] = (s[primary.status] || 0) + 1;
	if (primary.questionnaire === 'pending') s.qPending++;
}

console.log('\n📚 The DDD Universe — Estado de revisión editorial\n');
console.log('Sección'.padEnd(32) + 'Total  ✅Rev  🚧Prog  🌐Sync  📝Draft  🗄️Depr  ⬜Pend  🧭CuestPend');
console.log('─'.repeat(100));

let grand = { total: 0, reviewed: 0, 'in-progress': 0, 'needs-en-sync': 0, draft: 0, deprecated: 0, unreviewed: 0, qPending: 0 };
for (const [sec, s] of [...sections.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
	for (const k of Object.keys(grand)) grand[k] += s[k];
	console.log(
		sec.padEnd(32) +
			String(s.total).padStart(5) +
			String(s.reviewed).padStart(7) +
			String(s['in-progress']).padStart(8) +
			String(s['needs-en-sync']).padStart(8) +
			String(s.draft).padStart(9) +
			String(s.deprecated).padStart(8) +
			String(s.unreviewed).padStart(8) +
			String(s.qPending).padStart(12),
	);
}
console.log('─'.repeat(100));
const activeTotal = grand.total - grand.deprecated;
const pct = activeTotal ? Math.round((grand.reviewed / activeTotal) * 100) : 0;
console.log(
	`TOTAL (${pct}% revisado)`.padEnd(32) +
		String(grand.total).padStart(5) +
		String(grand.reviewed).padStart(7) +
		String(grand['in-progress']).padStart(8) +
		String(grand['needs-en-sync']).padStart(8) +
		String(grand.draft).padStart(9) +
		String(grand.deprecated).padStart(8) +
		String(grand.unreviewed).padStart(8) +
		String(grand.qPending).padStart(12),
);

// Detailed list
const matching = rows.filter((r) => {
	const es = r.es;
	const en = r.en;
	const targets = langFilter ? [r[langFilter]].filter(Boolean) : [es, en].filter(Boolean);
	if (statusFilter && !targets.some((t) => t.status === statusFilter)) {
		return false;
	}
	if (questionnaireFilter && !targets.some((t) => t.questionnaire === questionnaireFilter)) {
		return false;
	}
	if (statusFilter || questionnaireFilter) return true;
	if (showAll) return true;
	return targets.some((t) => t.explicit);
});

const heading = questionnaireFilter
	? `\nPáginas con cuestionario "${questionnaireFilter}" (${matching.length}):\n`
	: statusFilter
		? `\nPáginas con estado "${statusFilter}" (${matching.length}):\n`
		: showAll
			? `\nTodas las páginas (${matching.length}):\n`
			: `\nPáginas etiquetadas (${matching.length}):\n`;

console.log(heading);

for (const r of matching) {
	const esStatus = r.es ? `${ICONS[r.es.status]} ${r.es.status}` : '—';
	const enStatus = r.en ? `${ICONS[r.en.status]} ${r.en.status}` : '—';
	const date = r.es?.reviewedAt || r.en?.reviewedAt || '';
	const qVal = (langFilter ? r[langFilter]?.questionnaire : r.es?.questionnaire || r.en?.questionnaire) || '';
	const qBadge = qVal ? ` ${Q_ICONS[qVal] || qVal} ${qVal}` : '';
	const notes = r.es?.notes || r.en?.notes || '';
	const syncWarn =
		!langFilter && r.es && r.en && r.es.status !== r.en.status ? ' ⚠️ ES≠EN' : '';

	if (langFilter) {
		const t = r[langFilter];
		console.log(`  ${ICONS[t.status]} ${r.slug.padEnd(48)} ${t.status.padEnd(14)} ${date.padEnd(11)}${qBadge} ${notes}`);
	} else {
		console.log(
			`  ${r.slug.padEnd(46)} ES:${esStatus.padEnd(15)} EN:${enStatus.padEnd(15)} ${date.padEnd(11)}${qBadge}${syncWarn}`,
		);
		if (notes) {
			console.log(`      └─ ${notes}`);
		}
	}
}

console.log(
	'\nFiltros: --all | --status=<reviewed|in-progress|needs-en-sync|draft|deprecated|unreviewed> | --questionnaire=<done|pending|na> | --section=<ruta> | --lang=<es|en>\n',
);
