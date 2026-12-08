import type { RateUnavailable } from '@/lib/types';
import type { ReportCategoryKind, ReportGroupTotal, ReportResult, ReportRow } from '@/types/report';

import { groupKey } from './chartSeries';

/**
 * A report's cells as one row per group, ordered as a tree: what the table lists
 * and the chart draws.
 */

export interface PivotRow {
    key: string;
    name: string;
    /** The server's `groupPath`: the group's full name, top-level category first. */
    path: readonly string[];
    /** The group's id: null for the payee dimension, the untagged bucket and a category kind. */
    groupId: string | null;
    parentId: string | null;
    /** 0 = top level. Carried so ordering and indentation cannot disagree. */
    depth: number;
    /** The currency the row's figures are in: an account's own, else the reporting one. */
    currencyCode: string;
    /** Null where a posting of the period needs a missing rate (ADR-0114 D9). */
    byPeriod: Map<string, number | null>;
    /**
     * The group's figure across the window: the server's group total, never the
     * row's cells added up in the browser (ADR-0109 D8). Each cell is rounded once
     * on its own, so their sum can be a minor unit away from the group's own figure.
     * Null when it needs a missing rate, or when the server sent no total for the
     * group.
     */
    total: number | null;
    /** Every missing rate the row's cells needed. */
    rateUnavailable: RateUnavailable[];
    /** Whether a chart draws it; undefined when the server did not say (no `topN`). */
    drawn?: boolean;
    /** The "(no payee)" group: transactions with no payee, not a payee of that name. */
    noPayee?: boolean;
    /** A category kind's group (grouped by Income vs expense). */
    kind?: ReportCategoryKind;
    /** The server's figures for the group: its total, average, share and comparison. */
    group?: ReportGroupTotal;
    /**
     * The group had money only in the compared window, so it has no cell in this
     * one: the table lists it with no figure for this window, beside its previous one.
     */
    previousOnly?: boolean;
}

/** A row a chart can draw: every figure present. */
export type ChartRow = Omit<PivotRow, 'byPeriod' | 'total'> & {
    byPeriod: Map<string, number>;
    total: number;
};

/** The rows, when every figure is present; null when one needs a missing rate. */
export function chartRowsOf(rows: readonly PivotRow[]): ChartRow[] | null {
    const out: ChartRow[] = [];
    for (const r of rows) {
        if (r.total === null || [...r.byPeriod.values()].some((v) => v === null)) return null;
        out.push(r as ChartRow);
    }
    return out;
}

/** Part by part, so a longer path sorts after its own prefix and the separator never competes with letters. */
export function byPath(a: PivotRow, b: PivotRow): number {
    const n = Math.min(a.path.length, b.path.length);
    for (let i = 0; i < n; i++) {
        const c = a.path[i]!.localeCompare(b.path[i]!);
        if (c !== 0) return c;
    }
    return a.path.length - b.path.length || a.name.localeCompare(b.name);
}

/** A sum that is null when either side is: a missing rate is never added as zero. */
function plus(a: number | null, b: number | null): number | null {
    return a === null || b === null ? null : a + b;
}

/** A path as one key; the separator is a character no name holds. */
const pathKey = (path: readonly string[]) => path.join('\u0000');

/**
 * Collapse cells into one row per group, ordered as a tree.
 *
 * ARBITRARY DEPTH. This walked exactly two levels — roots, then their direct
 * children — and everything deeper fell through to a catch-all that appended
 * it at the END, styled as a child. That put every deeper category under
 * whichever parent happened to be last, which is
 * what it looked like: one category with a run of categories from entirely
 * different branches beneath it. The server rolls up the whole ancestor chain,
 * so the client has no business assuming two levels.
 *
 * DEPTH IS COMPUTED HERE AND ONLY HERE. Two definitions of "top level" — this
 * function treating a row whose parent is absent as a root, a renderer checking
 * `parentId === null` — would order a category whose parent has no postings at
 * the top and draw it as a child. One number on the row makes that impossible.
 *
 * EACH ROW'S TOTAL IS THE SERVER'S. The cells give the periods; the group's
 * total, and every figure beside it, come from `groupTotals`.
 *
 * A GROUP WITH NO CELL. With a comparison on, a group that had money only in the
 * compared window is in `groupTotals`, marked `previousOnly`, and has no cell. It is a
 * row, with no figure in this window beside its previous one, cut or no cut: a cap with
 * room keeps it, and the server sends what it keeps, so the rows' previous figures come
 * to what the Total row's does as far as anything was listed. A group a cut folded is
 * in the totals too, with no cell and no mark, and is no row, even when its money in
 * this window nets to nothing: only the server's mark says which is which, never the
 * figures. A previous-only group carries no parent id; a category's parent is the row
 * whose path is its own less the last name.
 */
export function pivot(
    rows: readonly ReportRow[],
    result: Pick<ReportResult, 'groupTotals'>,
): PivotRow[] {
    const totals = new Map(result.groupTotals.map((t) => [groupKey(t.groupId, t.groupName, t.noPayee), t]));
    const byKey = new Map<string, PivotRow>();
    for (const r of rows) {
        const key = groupKey(r.groupId, r.groupName, r.noPayee);
        let row = byKey.get(key);
        if (!row) {
            const group = totals.get(key);
            const kind = r.kind ?? group?.kind;
            row = {
                key, name: r.groupName, path: r.groupPath, groupId: r.groupId, parentId: r.parentId,
                depth: 0, currencyCode: r.currencyCode, byPeriod: new Map(),
                total: group ? group.amount : null, rateUnavailable: [],
                ...(r.noPayee ? { noPayee: true } : {}),
                ...(kind ? { kind } : {}),
                ...(group ? { group } : {}),
            };
            byKey.set(key, row);
        }
        if (typeof r.drawn === 'boolean') row.drawn = (row.drawn ?? false) || r.drawn;
        if (r.period) row.byPeriod.set(r.period, plus(row.byPeriod.has(r.period) ? row.byPeriod.get(r.period)! : 0, r.amount));
        if (r.rateUnavailable) row.rateUnavailable.push(...r.rateUnavailable);
    }

    const previousOnly: PivotRow[] = [];
    for (const [key, group] of totals) {
        if (byKey.has(key) || group.previousOnly !== true) continue;
        const row: PivotRow = {
            key, name: group.groupName, path: group.groupPath, groupId: group.groupId, parentId: null,
            depth: 0, currencyCode: group.currencyCode, byPeriod: new Map(), total: group.amount,
            rateUnavailable: [], group, previousOnly: true,
            ...(group.noPayee ? { noPayee: true } : {}),
            ...(group.kind ? { kind: group.kind } : {}),
        };
        byKey.set(key, row);
        previousOnly.push(row);
    }
    const idByPath = new Map<string, string>();
    for (const row of byKey.values()) if (row.groupId !== null) idByPath.set(pathKey(row.path), row.groupId);
    for (const row of previousOnly) {
        if (row.path.length > 1) row.parentId = idByPath.get(pathKey(row.path.slice(0, -1))) ?? null;
    }

    // A parent outside the result set is not a parent HERE: its child is the
    // shallowest thing shown, so it is drawn at the top level.
    const children = new Map<string | null, PivotRow[]>();
    for (const row of byKey.values()) {
        const parent = row.parentId !== null && byKey.has(row.parentId) ? row.parentId : null;
        const bucket = children.get(parent);
        if (bucket) bucket.push(row);
        else children.set(parent, [row]);
    }
    // By the whole path, which is what a top-level subcategory shows: by its own
    // name it would sort among the roots by a word the reader does not see first.
    // Siblings under one parent share every part but the last, so for them this is
    // their own names' order.
    for (const bucket of children.values()) bucket.sort(byPath);

    const ordered: PivotRow[] = [];
    const seen = new Set<string>();
    const walk = (parentKey: string | null, depth: number) => {
        for (const row of children.get(parentKey) ?? []) {
            // A cycle in the category graph would otherwise recurse forever.
            // The server guards its own walk at 100; this guards the render.
            if (seen.has(row.key)) continue;
            seen.add(row.key);
            row.depth = depth;
            ordered.push(row);
            walk(row.key, depth + 1);
        }
    };
    walk(null, 0);

    // Anything a cycle kept out still gets shown, at the top level, rather
    // than vanishing from a report whose total already counts it.
    for (const row of byKey.values()) {
        if (!seen.has(row.key)) {
            row.depth = 0;
            ordered.push(row);
        }
    }
    return ordered;
}
