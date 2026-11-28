/**
 * Prefix a root-relative path (`/foo`) with Astro's configured `BASE_URL`.
 * Leaves external URLs, hash links, and already-prefixed paths untouched.
 */
export function withBase(path: string): string;
export function withBase(path: string | undefined): string | undefined;
export function withBase(path: string | undefined): string | undefined {
	if (!path) return path;
	const base = import.meta.env.BASE_URL.replace(/\/$/, '');
	if (!base || !path.startsWith('/') || path.startsWith('//')) return path;
	if (path === base || path.startsWith(`${base}/`)) return path;
	return `${base}${path}`;
}
