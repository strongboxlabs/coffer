/**
 * Sorting for a table that holds all its rows: the one rule every such table follows
 * (the security page's tables, the Securities catalog). A click on a column's header
 * sorts by it; a second click reverses it; a click on another column starts that column
 * in the direction its kind reads first (text A to Z, figures and dates largest or
 * newest first). A row with no value for the column stands last in either direction.
 */
export type SortDir = 'asc' | 'desc';

export interface SortState<K extends string> {
    key: K;
    dir: SortDir;
}

/** A sortable value: text, a figure or a date's ISO text; null when the row has none. */
export type SortValue = string | number | null;

/** The sort a click on `key` makes, from the one in force (null: the table's own order). */
export function nextSort<K extends string>(
    current: SortState<K> | null,
    key: K,
    firstDir: SortDir,
): SortState<K> {
    if (current?.key === key) return { key, dir: current.dir === 'asc' ? 'desc' : 'asc' };
    return { key, dir: firstDir };
}

function compareValues(a: SortValue, b: SortValue): number {
    if (typeof a === 'number' && typeof b === 'number') return a - b;
    return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
}

/**
 * `rows` ordered by `sort`; the same array of rows when there is none. Equal rows keep
 * the order they came in, and a row with no value stands last whichever way it sorts.
 */
export function sortRows<T, K extends string>(
    rows: readonly T[],
    sort: SortState<K> | null,
    valueOf: (row: T, key: K) => SortValue,
): readonly T[] {
    if (sort === null) return rows;
    const sign = sort.dir === 'asc' ? 1 : -1;
    return rows
        .map((row, index) => ({ row, index, value: valueOf(row, sort.key) }))
        .sort((x, y) => {
            if (x.value === null || y.value === null) {
                if (x.value === y.value) return x.index - y.index;
                return x.value === null ? 1 : -1;
            }
            return sign * compareValues(x.value, y.value) || x.index - y.index;
        })
        .map((x) => x.row);
}
