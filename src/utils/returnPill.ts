/**
 * Contextual return pill for bidirectional navigation between the
 * Official AST Rule Catalog (07-ai-ddd/executable-specs/) and individual
 * station form sections (#rule-*).
 *
 * Activated when a station page is opened with `?from=catalog&rule=MOD-001`.
 */

const RULE_ID_RE = /^[A-Z]{2,5}-\d{3}$/;

export function initReturnPill(): void {
	if (typeof window === 'undefined' || typeof document === 'undefined') return;

	const existing = document.getElementById('dddu-return-pill');
	if (existing) existing.remove();

	const params = new URLSearchParams(window.location.search);
	const from = params.get('from');
	const ruleId = (params.get('rule') || '').toUpperCase().trim();

	if (from !== 'catalog' || !RULE_ID_RE.test(ruleId)) return;

	const isEs = window.location.pathname.startsWith('/es/');
	const catalogHref = `${isEs ? '/es' : ''}/07-ai-ddd/executable-specs/#catalog-${ruleId.toLowerCase()}`;
	const label = isEs ? `Volver al catálogo · ${ruleId}` : `Back to catalog · ${ruleId}`;
	const closeLabel = isEs ? 'Cerrar aviso' : 'Dismiss';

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
