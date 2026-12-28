/**
 * Where sign-in sends the reader next: the `next` the lapse redirect carries, as a path on this
 * origin, or `/` when it is anything else.
 *
 * The value arrives in the address bar, so anyone can write it. It is accepted only as a path with
 * a single leading slash (no `//host`, no `/\host`, no scheme, no `javascript:`). A string-prefix
 * check alone passes `/<tab>/host`: the browser drops the tab when it parses the URL and lands on
 * `//host`. So the value is also parsed the way the browser will, and must still be this origin
 * (the same rule as `safeReturnUrl`, ADR-0105 D8). The result is the parsed path and search; the
 * hash is not carried. A path with no search comes back as it went in, so a plain `/launch`
 * round-trips unchanged.
 *
 * This narrows where the redirect may go; it removes no check.
 */
export function safeNextPath(raw: unknown, origin: string = window.location.origin): string {
    if (typeof raw !== 'string') return '/';
    if (!raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) return '/';
    let target: URL;
    try {
        target = new URL(raw, origin);
    } catch {
        return '/';
    }
    if (target.origin !== origin) return '/';
    return target.pathname + target.search;
}
