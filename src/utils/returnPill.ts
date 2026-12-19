/**
 * Contextual return navigation for bidirectional jumps between the
 * Official AST Rule Catalog (07-ai-ddd/executable-specs/) and individual
 * station form sections (#rule-*).
 *
 * Activated when a station page is opened with `?from=catalog&rule=MOD-001`.
 * Renders BOTH:
 * 1) An inline return strip right above the targeted `#rule-*` element (where the eye lands).
 * 2) A high-contrast floating return pill fixed at bottom-right (always reachable while scrolling).
 */

const RULE_ID_RE = /^[A-Z]{2,5}-\d{3}$/;

export function initReturnPill(): void {
	if (typeof window === 'undefined' || typeof document === 'undefined') return;

	document.getElementById('dddu-return-pill')?.remove();
	document.getElementById('dddu-return-inline')?.remove();

	const params = new URLSearchParams(window.location.search);
	const from = params.get('from');
	const ruleId = (params.get('rule') || '').toUpperCase().trim();

	if (from !== 'catalog' || !RULE_ID_RE.test(ruleId)) return;

	const isEs = window.location.pathname.startsWith('/es/');
	const catalogHref = `${isEs ? '/es' : ''}/07-ai-ddd/executable-specs/#catalog-${ruleId.toLowerCase()}`;
	const label = isEs ? `Volver al catálogo · ${ruleId}` : `Back to catalog · ${ruleId}`;
	const inlineHint = isEs
		? `Llegaste desde la regla ${ruleId} del catálogo AST`
		: `Jumped from AST catalog rule ${ruleId}`;
	const closeLabel = isEs ? 'Cerrar aviso' : 'Dismiss';

	// 1) Inline strip directly above the targeted #rule-* element
	const hashId = window.location.hash.replace(/^#/, '');
	const targetEl = hashId ? document.getElementById(hashId) : null;
	if (targetEl && targetEl.parentNode) {
		const inline = document.createElement('div');
		inline.id = 'dddu-return-inline';
		inline.className = 'dddu-return-inline not-content';

		const hint = document.createElement('span');
		hint.className = 'dddu-return-inline__hint';
		hint.textContent = inlineHint;

		const backLink = document.createElement('a');
		backLink.className = 'dddu-return-inline__link';
		backLink.href = catalogHref;
		backLink.textContent = `← ${label}`;

		inline.appendChild(hint);
		inline.appendChild(backLink);
		targetEl.parentNode.insertBefore(inline, targetEl);
	}

	// 2) High-contrast floating pill fixed at bottom-right
	const wrap = document.createElement('div');
	wrap.id = 'dddu-return-pill';
	wrap.className = 'dddu-return-pill not-content';
	wrap.setAttribute('role', 'region');
	wrap.setAttribute('aria-label', label);

	const link = document.createElement('a');
	link.className = 'dddu-return-pill__link';
	link.href = catalogHref;
	link.textContent = `← ${label}`;

	const closeBtn = document.createElement('button');
	closeBtn.type = 'button';
	closeBtn.className = 'dddu-return-pill__close';
	closeBtn.setAttribute('aria-label', closeLabel);
	closeBtn.textContent = '×';
	closeBtn.addEventListener('click', () => wrap.remove());

	wrap.appendChild(link);
	wrap.appendChild(closeBtn);
	document.body.appendChild(wrap);
}
