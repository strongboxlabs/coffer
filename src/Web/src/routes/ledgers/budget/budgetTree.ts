import type { BudgetCategoryRow } from '@/lib/types';

import { rootRows, targetConflict } from './cumulative';

// The target conflict (ADR-0099 D1a) and the roots are asked of the same module that orders
// the tree, so a layout reads one place for its rows.
export { rootRows, targetConflict };

export interface BudgetTree {
    /** Depth 0: the rows with no parent in this result, in the API's order. */
    roots: BudgetCategoryRow[];
    /** Each row's children, by spend, largest first; a row whose spend needs a missing rate last. */
    childrenOf: ReadonlyMap<string, BudgetCategoryRow[]>;
    /** One scale for every bar at every depth, with the headroom that keeps a tick inside its track. */
    scaleMax: number;
}

/**
 * The month's rows as the table draws them: a TREE, one row per category at any depth.
 *
 * Roots still govern the arithmetic (`rootRows`: a parent's number already contains its
 * children), so the scale is taken over the roots only. It reads both sides, spend and
 * mark, so a category far under its mark still shows the tick inside the track.
 */
export function budgetTree(rows: readonly BudgetCategoryRow[]): BudgetTree {
    const roots = rootRows(rows);

    const childrenOf = new Map<string, BudgetCategoryRow[]>();
    for (const r of rows) {
        if (r.parentId === null) continue;
        const list = childrenOf.get(r.parentId);
        if (list === undefined) childrenOf.set(r.parentId, [r]);
        else list.push(r);
    }
    // By spend, largest first; a row whose spend needs a missing rate goes last.
    for (const list of childrenOf.values()) {
        list.sort((a, b) => (a.actual === null ? (b.actual === null ? 0 : 1)
            : b.actual === null ? -1 : b.actual - a.actual));
    }

    const scaleMax = Math.max(...roots.map((r) => Math.max(r.actual ?? 0, r.mark ?? 0)), 1) * 1.05;
    return { roots, childrenOf, scaleMax };
}
