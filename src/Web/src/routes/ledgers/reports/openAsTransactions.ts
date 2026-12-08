import type { AccountSummary } from '@/lib/types';
import type { ReportLine, ReportResult, ReportSpec, ReportTransactionKind } from '@/types/report';

import { countsPerTag, type DrillTarget } from './reportDrill';
import { periodWithin } from './reportPeriods';
import type { ReportSearch } from './reportSpec';

/**
 * "Open as Transactions report" (ADR-0117 D6): the lines behind a figure as
 * an unsaved Transactions report, carrying the figure's question as that report's
 * own filters, so it can be sorted, exported or saved.
 *
 * ONLY WHERE THE FILTERS SAY IT EXACTLY. A filter is what the reader sees, edits and
 * saves, so the report it opens must list exactly the figure's lines, or the link
 * is not offered (null):
 *  - Other: everything a cut did not draw is a complement, which no filter states.
 *  - A category's own postings while it has subcategories: without roll-up a
 *    category's figure leaves its children out, and a category filter always takes
 *    the whole subtree. A category with no subcategory is its own subtree, so it opens.
 *  - An account group that is a category: the posting is between two categories,
 *    and the Transactions report lists real accounts' lines only. So is any figure
 *    one of whose lines is between two categories (its status is null): the
 *    loaded lines are checked.
 *  - Adjustments: the Kinds filter has no word for them.
 *  - A Tag report's Total: it counts a transaction once for each tag it carries,
 *    and a Transactions report lists it once, so its totals could not be the figure.
 *  - A tag outside the report's own tag filter. A transaction the filter kept counts
 *    under every tag it carries, so that tag's figure is "this tag AND one of the
 *    filter's", and one tag filter matches any of its tags, never two at once. Nor
 *    the untagged group under a tag filter that leaves untagged transactions out.
 * Every other figure opens. The group becomes the filter that names it, intersected
 * with the report's own (a category within a category filter is the narrower of
 * the two; a tag the filter holds is itself), the period becomes a fixed range of
 * the part of it the window covers, and the measure becomes the kinds it counts.
 */

/** The kinds each measure counts: a category posting of an expense or an income category. */
const MEASURE_KINDS: Readonly<Record<ReportSpec['measure'], ReportTransactionKind[]>> = {
    Spending: ['Expense'],
    Income: ['Income'],
    Net: ['Expense', 'Income'],
};

/**
 * The search of the Transactions report a figure opens as, or null where its
 * filters cannot express the figure exactly. `request` is the request that drew
 * the figure (a chart's is always flat); `lines` the figure's lines read so far.
 */
export function openAsTransactions({
    request, target, result, accounts, lines, name, back,
}: {
    request: ReportSpec;
    target: DrillTarget;
    result: Pick<ReportResult, 'fromUtc' | 'toUtc' | 'previous'>;
    /** Every account and category, closed ones included; undefined until read. */
    accounts: readonly AccountSummary[] | undefined;
    lines: readonly ReportLine[];
    /** What the new report calls itself: what was clicked. */
    name: string;
    /** The report the figure is on, for "Back to". */
    back: ReportSearch;
}): ReportSearch | null {
    // A posting between two categories is in the figure and in no Transactions report.
    if (lines.some((l) => l.status === null)) return null;

    let kinds = MEASURE_KINDS[request.measure];
    const filters: Partial<ReportSpec> = {
        accountIds: request.accountIds,
        categoryIds: request.categoryIds,
        payees: request.payees,
        noPayee: request.noPayee,
        tagIds: request.tagIds,
        untagged: request.untagged,
        minAmount: request.minAmount,
        maxAmount: request.maxAmount,
        text: request.text,
        cleared: request.cleared,
    };

    const g = target.group;
    if (countsPerTag(request.groupBy, g)) return null;
    // A tag filter is any of its tags, or untagged too: a group it holds is the group.
    const tagFiltered = (request.tagIds?.length ?? 0) > 0 || request.untagged === true;
    switch (g.by) {
        case 'rest':
            return null;
        case 'total':
            break;
        case 'kind':
            if (g.kind === 'Adjustment' || !kinds.includes(g.kind)) return null;
            kinds = [g.kind];
            break;
        case 'payee':
            filters.payees = [g.payee];
            filters.noPayee = undefined;
            break;
        case 'noPayee':
            filters.payees = undefined;
            filters.noPayee = true;
            break;
        case 'untagged':
            if (tagFiltered && request.untagged !== true) return null;
            filters.tagIds = undefined;
            filters.untagged = true;
            break;
        case 'group': {
            if (accounts === undefined) return null;
            if (request.groupBy === 'Tag') {
                if (tagFiltered && !(request.tagIds ?? []).includes(g.groupId)) return null;
                filters.tagIds = [g.groupId];
                filters.untagged = undefined;
            } else if (request.groupBy === 'Account') {
                const account = accounts.find((a) => a.id === g.groupId);
                if (account === undefined || account.accountType === 'category') return null;
                filters.accountIds = [g.groupId];
            } else {
                const categories = within(g.groupId, request, accounts);
                if (categories === null) return null;
                filters.categoryIds = categories;
            }
            break;
        }
    }

    const window = windowOf(target, result);
    if (window === null) return null;

    return {
        kind: 'transactions',
        dateMode: 'Static',
        from: window.from,
        to: window.to,
        dateBasis: request.dateBasis === 'Tax' ? 'Tax' : undefined,
        ...withoutUndefined(filters),
        kinds,
        name,
        back,
    };
}

/**
 * The categories a category group's figure is, as a filter: its subtree under
 * roll-up, or the category alone when it has no subcategory; intersected with the
 * report's own category filter. Subtrees are nested or apart, so the intersection
 * is the group itself when a filtered category holds it, else the filtered
 * categories it holds. Null for a category's own postings apart from its children.
 */
function within(groupId: string, request: ReportSpec, accounts: readonly AccountSummary[]): string[] | null {
    const children = new Map<string, string[]>();
    for (const a of accounts) {
        if (a.accountType !== 'category' || a.parentId === null) continue;
        children.set(a.parentId, [...(children.get(a.parentId) ?? []), a.id]);
    }
    if (request.rollup !== true && (children.get(groupId)?.length ?? 0) > 0) return null;

    const filter = request.categoryIds ?? [];
    if (filter.length === 0) return [groupId];
    const subtree = (root: string): Set<string> => {
        const out = new Set<string>();
        const walk = (id: string) => {
            if (out.has(id)) return;
            out.add(id);
            for (const c of children.get(id) ?? []) walk(c);
        };
        walk(root);
        return out;
    };
    if (filter.some((f) => subtree(f).has(groupId))) return [groupId];
    const held = subtree(groupId);
    const inside = filter.filter((f) => held.has(f));
    return inside.length > 0 ? inside : null;
}

/**
 * The fixed range a figure covers: its period, cut to the window; the window
 * itself for a Total; the compared window for a Previous figure. Its open ends
 * stay open (All time). Null when a Previous figure has no compared window.
 */
function windowOf(
    target: DrillTarget,
    result: Pick<ReportResult, 'fromUtc' | 'toUtc' | 'previous'>,
): { from: string | undefined; to: string | undefined } | null {
    if (target.window === 'previous') {
        return result.previous === null ? null : { from: result.previous.fromUtc, to: result.previous.toUtc };
    }
    if (target.period !== null) {
        const cut = periodWithin(target.period, result.fromUtc, result.toUtc);
        return cut === null ? null : { from: cut.fromUtc, to: cut.toUtc };
    }
    return { from: result.fromUtc ?? undefined, to: result.toUtc ?? undefined };
}

function withoutUndefined<T extends object>(o: T): Partial<T> {
    return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}
