/**
 * The matching rules behind a suggestion list: a case-insensitive substring
 * filter, an optional "these first" partition with a divider after it, and the
 * gate for a trailing "create" row. Pure and framework-free, so the desktop
 * Typeahead and a phone sheet that lists the same items cannot disagree.
 */

export interface RankedItems<T> {
    /** The rows to show, in order. */
    items: readonly T[];
    /** Index of the first non-priority row, where a divider is drawn above it.
     *  -1 when no divider is needed (no priority rows, or only priority rows). */
    dividerIndex: number;
}

export interface RankItemsArgs<T> {
    items: readonly T[];
    query: string;
    getSearchableText: (item: T) => string;
    /** Most rows to return; applied AFTER the priority partition. */
    limit: number;
    /** Items for which this returns true sort first, original order kept
     *  within each group. */
    prioritize?: (item: T) => boolean;
}

/** Substring match without a row limit. */
function matchAll<T>(
    items: readonly T[],
    query: string,
    getSearchableText: (item: T) => string,
): readonly T[] {
    const trimmed = query.trim();
    if (trimmed.length === 0) return items;
    const needle = trimmed.toLowerCase();
    const matches: T[] = [];
    for (const item of items) {
        if (getSearchableText(item).toLowerCase().includes(needle)) {
            matches.push(item);
        }
    }
    return matches;
}

/** Substring match that stops at `limit`. */
function matchFirst<T>(
    items: readonly T[],
    query: string,
    getSearchableText: (item: T) => string,
    limit: number,
): T[] {
    const trimmed = query.trim();
    if (trimmed.length === 0) return items.slice(0, limit);
    const needle = trimmed.toLowerCase();
    const matches: T[] = [];
    for (const item of items) {
        if (getSearchableText(item).toLowerCase().includes(needle)) {
            matches.push(item);
            if (matches.length >= limit) break;
        }
    }
    return matches;
}

/**
 * Filter by `query`, put priority items first, apply the limit, and say where
 * the divider goes.
 *
 * With a priority function the limit must apply AFTER the partition: slicing
 * first would cut the first N input items (typically alphabetical) before the
 * priority ones got a chance to rise, and a "holdings first" list would
 * silently degrade to alphabetical-first whenever nothing is typed.
 */
export function rankItems<T>({
    items,
    query,
    getSearchableText,
    limit,
    prioritize,
}: RankItemsArgs<T>): RankedItems<T> {
    if (!prioritize) {
        return { items: matchFirst(items, query, getSearchableText, limit), dividerIndex: -1 };
    }
    const priority: T[] = [];
    const rest: T[] = [];
    for (const item of matchAll(items, query, getSearchableText)) {
        (prioritize(item) ? priority : rest).push(item);
    }
    const ranked = [...priority, ...rest].slice(0, limit);
    const firstNonPriority = ranked.findIndex((item) => !prioritize(item));
    return {
        items: ranked,
        // No priority items, or all items are priority: no divider.
        dividerIndex: firstNonPriority <= 0 ? -1 : firstNonPriority,
    };
}

/**
 * Whether the trailing "create" row shows: only for a non-empty query, and
 * only when the caller's own gate (an exact match hides it, say) agrees.
 */
export function creationRowShown(
    query: string,
    hasMatches: boolean,
    show?: (query: string, hasMatches: boolean) => boolean,
): boolean {
    const trimmed = query.trim();
    return trimmed.length > 0 && (show?.(trimmed, hasMatches) ?? true);
}
