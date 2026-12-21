/**
 * Contextual return navigation for bidirectional jumps:
 * 1) Official AST Rule Catalog (07-ai-ddd/executable-specs/) -> station form sections (#rule-*)
 *    Activated via `?from=catalog&rule=MOD-001`.
 * 2) Blueprint station forms -> documentation sections (cards, architecture, tactical patterns, etc.)
 *    Activated via `?from=blueprint&back=/path/#rule-id&station=01+%C2%B7+Module`,
 *    or dynamically for same-page jumps via `showSamePageReturnPill(...)`.
 *
 * Renders BOTH:
 * 1) An inline return strip right above the targeted element (where the eye lands).
 * 2) A high-contrast floating return pill fixed at bottom-right (always reachable while scrolling).
 */

const RULE_ID_RE = /^[A-Z]{2,5}-\d{3}$/;

function isSafeRelativePath(value: string): boolean {
	return (
		value.startsWith('/') &&
		!value.startsWith('//') &&
		!/[\r\n\0]/.test(value)
	);
}

function mountReturnUI(opts: {
	href: string;
	label: string;
	inlineHint: string;
	closeLabel: string;
	inlineTarget?: HTMLElement | null;
}): void {
	document.getElementById('dddu-return-pill')?.remove();
	document.getElementById('dddu-return-inline')?.remove();

	// 1) Inline strip directly above the targeted element (or top of article content)
	const targetEl = opts.inlineTarget ?? null;
	if (targetEl && targetEl.parentNode) {
		const inline = document.createElement('div');
		inline.id = 'dddu-return-inline';
		inline.className = 'dddu-return-inline not-content';

		const hint = document.createElement('span');
		hint.className = 'dddu-return-inline__hint';
		hint.textContent = opts.inlineHint;

		const backLink = document.createElement('a');
		backLink.className = 'dddu-return-inline__link';
		backLink.href = opts.href;
		backLink.textContent = `← ${opts.label}`;

		inline.appendChild(hint);
		inline.appendChild(backLink);

		// If targeting a heading wrapped by Starlight's `.sl-heading-wrapper`, insert before the wrapper
		const anchorNode =
			targetEl.parentElement?.classList.contains('sl-heading-wrapper')
				? targetEl.parentElement
				: targetEl;
		anchorNode.parentNode?.insertBefore(inline, anchorNode);
	}

	// 2) High-contrast floating pill fixed at bottom-right
	const wrap = document.createElement('div');
	wrap.id = 'dddu-return-pill';
	wrap.className = 'dddu-return-pill not-content';
	wrap.setAttribute('role', 'region');
	wrap.setAttribute('aria-label', opts.label);

	const link = document.createElement('a');
	link.className = 'dddu-return-pill__link';
	link.href = opts.href;
	link.textContent = `← ${opts.label}`;

	const closeBtn = document.createElement('button');
	closeBtn.type = 'button';
	closeBtn.className = 'dddu-return-pill__close';
	closeBtn.setAttribute('aria-label', opts.closeLabel);
	closeBtn.textContent = '×';
	closeBtn.addEventListener('click', () => {
		wrap.remove();
		document.getElementById('dddu-return-inline')?.remove();
	});

	wrap.appendChild(link);
	wrap.appendChild(closeBtn);
	document.body.appendChild(wrap);
}

export function showSamePageReturnPill(returnAnchor: string, stationLabel?: string): void {
	if (typeof window === 'undefined' || typeof document === 'undefined') return;
	const isEs = window.location.pathname.includes('/es/');
	const cleanStation = (stationLabel || '').trim();
	const label = isEs
		? cleanStation
			? `Volver al formulario · ${cleanStation}`
			: 'Volver al formulario'
		: cleanStation
			? `Back to form · ${cleanStation}`
			: 'Back to form';
	const inlineHint = isEs
		? 'Consultando documentación desde el cuestionario'
		: 'Reading documentation from the questionnaire';
	const closeLabel = isEs ? 'Cerrar aviso' : 'Dismiss';

	const hashId = window.location.hash.replace(/^#/, '');
	const targetEl = hashId ? document.getElementById(decodeURIComponent(hashId)) : null;

	mountReturnUI({
		href: `#${returnAnchor}`,
		label,
		inlineHint,
		closeLabel,
		inlineTarget: targetEl,
	});
}

export function initReturnPill(): void {
	if (typeof window === 'undefined' || typeof document === 'undefined') return;

	document.getElementById('dddu-return-pill')?.remove();
	document.getElementById('dddu-return-inline')?.remove();

	const params = new URLSearchParams(window.location.search);
	const from = params.get('from');
	const isEs = window.location.pathname.startsWith('/es/') || window.location.pathname.includes('/es/');
	const closeLabel = isEs ? 'Cerrar aviso' : 'Dismiss';

	// Mode 1: AST Rule Catalog -> Blueprint station form
	if (from === 'catalog') {
		const ruleId = (params.get('rule') || '').toUpperCase().trim();
		if (!RULE_ID_RE.test(ruleId)) return;

		const basePrefix = window.location.pathname.match(/^(.*?)(?:\/es)?\/07-ai-ddd\//)?.[1] ?? '';
		const catalogHref = `${basePrefix}${isEs ? '/es' : ''}/07-ai-ddd/executable-specs/#catalog-${ruleId.toLowerCase()}`;
		const label = isEs ? `Volver al catálogo · ${ruleId}` : `Back to catalog · ${ruleId}`;
		const inlineHint = isEs
			? `Llegaste desde la regla ${ruleId} del catálogo AST`
			: `Jumped from AST catalog rule ${ruleId}`;

		const hashId = window.location.hash.replace(/^#/, '');
		const targetEl = hashId ? document.getElementById(decodeURIComponent(hashId)) : null;

		mountReturnUI({
			href: catalogHref,
			label,
			inlineHint,
			closeLabel,
			inlineTarget: targetEl,
		});
		return;
	}

	// Mode 2: Blueprint station form -> Documentation page
	if (from === 'blueprint') {
		const back = (params.get('back') || '').trim();
		if (!isSafeRelativePath(back)) return;

		const station = (params.get('station') || '').trim().slice(0, 60);
		const label = isEs
			? station
				? `Volver · ${station}`
				: 'Volver al Blueprint'
			: station
				? `Back · ${station}`
				: 'Back to Blueprint';
		const inlineHint = isEs
			? station
				? `Consultando documentación desde ${station}`
				: 'Consultando documentación desde el Blueprint'
			: station
				? `Reading documentation from ${station}`
				: 'Reading documentation from the Blueprint';

		const hashId = window.location.hash.replace(/^#/, '');
		let targetEl: HTMLElement | null = null;
		if (hashId) {
			try {
				targetEl = document.getElementById(decodeURIComponent(hashId));
			} catch {
				targetEl = document.getElementById(hashId);
			}
		}
		if (!targetEl) {
			targetEl = document.querySelector<HTMLElement>('.sl-markdown-content > :first-child');
		}

		mountReturnUI({
			href: back,
			label,
			inlineHint,
			closeLabel,
			inlineTarget: targetEl,
		});
	}
}
