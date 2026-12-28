/**
 * The pure half of CheckList: what a search leaves of the options, what Select all
 * and Clear do to a selection, the flat row model (headings and options) and the
 * window of it a scrolled list renders. Kept apart so each rule is testable without
 * a DOM, and so a host (the report filters now, the register's later) shares them.
 */

export interface CheckListOption {
    /** Stable id: what `selected` holds and `onChange` returns. */
    id: string;
    /** The row's name: what is shown, what the checkbox is called, what a search reads. */
    label: string;
    /** Right-aligned, muted text beside the name (an account's "Closed", a ticker, a count). */
    detail?: string;
    /** A heading the row is listed under. Rows of one group must be next to each other. */
    group?: string;
    /** More text a search reads besides the label (a ticker, a path). */
    searchText?: string;
}

/** What a list says when a search leaves nothing. */
export const CHECKLIST_EMPTY_TEXT = 'No matches';

/** The hint in a list's search box: "Search <what the list holds>…". */
export function checkListSearchPlaceholder(label: string): string {
    return `Search ${label.toLowerCase()}…`;
}

/** How many rows a list shows, said beside its Select all and Clear: "12 shown". */
export function shownCountLabel(shown: number): string {
    return `${shown.toLocaleString('en-US')} shown`;
}

/** The options a search leaves: those whose label or search text holds the query, case aside. */
export function matchOptions(
    options: readonly CheckListOption[],
    query: string,
): readonly CheckListOption[] {
    const q = query.trim().toLowerCase();
    if (q === '') return options;
    return options.filter((o) =>
        o.label.toLowerCase().includes(q) || (o.searchText?.toLowerCase().includes(q) ?? false));
}

/**
 * Select all: the selection plus every shown row. Ids already selected keep their
 * place (and any the options do not offer stay), new ones follow in list order. It is
 * an explicit list of ticked ids, never "no filter".
 */
export function selectShown(selected: readonly string[], shown: readonly CheckListOption[]): string[] {
    const have = new Set(selected);
    const out = [...selected];
    for (const o of shown) {
        if (!have.has(o.id)) {
            have.add(o.id);
            out.push(o.id);
        }
    }
    return out;
}

/** Clear: the selection without the shown rows; a ticked row the search hides stays ticked. */
export function clearShown(selected: readonly string[], shown: readonly CheckListOption[]): string[] {
    const gone = new Set(shown.map((o) => o.id));
    return selected.filter((id) => !gone.has(id));
}

/** One tick: the id added at the end, or taken out. */
export function toggleId(selected: readonly string[], id: string): string[] {
    return selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id];
}

export type FlatRow =
    | { kind: 'heading'; key: string; label: string }
    | { kind: 'option'; key: string; option: CheckListOption; itemIndex: number };

/** The shown options as rows, a heading ahead of each run of one group. */
export function flattenRows(shown: readonly CheckListOption[]): FlatRow[] {
    const rows: FlatRow[] = [];
    let group: string | undefined;
    shown.forEach((option, itemIndex) => {
        if (option.group !== undefined && option.group !== group) {
            rows.push({ kind: 'heading', key: `h:${option.group}`, label: option.group });
        }
        group = option.group;
        rows.push({ kind: 'option', key: `o:${option.id}`, option, itemIndex });
    });
    return rows;
}

/**
 * The rows of a scrolled list that are rendered: the ones in view and a few beyond
 * each edge, as [start, end). Every row has one height, so no row has to be measured
 * for the rest to be placed.
 */
export function visibleWindow(
    total: number,
    rowHeight: number,
    scrollTop: number,
    viewHeight: number,
    overscan: number,
): { start: number; end: number } {
    if (total === 0 || rowHeight <= 0) return { start: 0, end: Math.min(total, overscan * 2) };
    const first = Math.floor(scrollTop / rowHeight);
    const last = Math.ceil((scrollTop + viewHeight) / rowHeight);
    return {
        start: Math.max(0, Math.min(first - overscan, total)),
        end: Math.min(total, Math.max(last + overscan, 0)),
    };
}

/** The scrollTop that brings row `index` into view, or the current one when it already is. */
export function scrollToShow(
    index: number,
    rowHeight: number,
    scrollTop: number,
    viewHeight: number,
): number {
    const top = index * rowHeight;
    const bottom = top + rowHeight;
    if (top < scrollTop) return top;
    if (bottom > scrollTop + viewHeight) return bottom - viewHeight;
    return scrollTop;
}
