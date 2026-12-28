import { roundToMinorUnits } from '@/lib/money';
import type { ReportResult, ReportSortBy, ReportSortDir, ReportSpec, ReportTimeBucket } from '@/types/report';

import { partialPeriods } from './reportPeriods';
import type { PivotRow } from './reportPivot';

/**
 * What the report's table shows beside its periods and Total, the order of its
 * rows, and which of them are folded away: every rule here reads the server's
 * figures and never makes one (ADR-0109 D8).
 */

/** The figure columns after Total. */
export interface TableColumns {
    /** Per period. Only with periods and a range with both ends (`periodCount`). */
    average: boolean;
    /** Share of the total. Not under Both (Net), whose total can be near zero or negative. */
    percent: boolean;
    /** Previous, Change and Change %, when the server compared the window. */
    compare: boolean;
}

/**
 * Settled: with a comparison on, Average and % of total are hidden, so the three
 * comparison columns stay readable.
 */
export function tableColumns(spec: Pick<ReportSpec, 'measure'>, result: Pick<ReportResult, 'previous' | 'periodCount'>): TableColumns {
    const compare = result.previous !== null;
    return {
        compare,
        average: !compare && result.periodCount !== null,
        percent: !compare && spec.measure !== 'Net',
    };
}

/**
 * Whether the Total row's % of total reads 100%: the total is the whole, unless it
 * is nothing at the reporting currency's places (a converted residue that shows as
 * zero included). Then the server gives no group a share, and the Total row has
 * none either, as the table and the file both say.
 */
export function totalHasShare(total: number, currency: string): boolean {
    return roundToMinorUnits(total, currency) !== 0;
}

/**
 * The note under a Tag report, its table and its chart alike: a transaction counts
 * under every tag it carries, so the tags' figures can add up to more than the
 * transactions themselves. Said under whatever view shows those figures.
 */
export const TAG_COUNT_NOTE = 'A transaction tagged more than once is counted under each of its tags, '
    + 'so the tags\' figures and their total can add up to more than the transactions do.';

const PERIOD_WORD: Readonly<Record<Exclude<ReportTimeBucket, 'None'>, string>> = {
    Day: 'day', Month: 'month', Quarter: 'quarter', Year: 'year',
};

/** The Average column's header: "Avg / quarter". */
export function averageHeader(bucket: ReportTimeBucket): string {
    return bucket === 'None' ? 'Average' : `Avg / ${PERIOD_WORD[bucket]}`;
}

/**
 * The footnote under an Average: what it divides by, and which end of the range
 * is a part of its period (settled: a partial first or last period counts as one).
 * "Average divides by the 4 quarters in the range; 2026-Q4 is to date."
 *
 * A window that runs to today (a sliding one that is not of complete periods)
 * ends in a period "to date"; any other short period is "partial".
 */
export function averageNote(
    spec: Pick<ReportSpec, 'bucket' | 'dateMode' | 'windowComplete'>,
    result: Pick<ReportResult, 'periodCount' | 'fromUtc' | 'toUtc'>,
): string | null {
    const n = result.periodCount;
    if (n === null || spec.bucket === 'None') return null;
    const word = PERIOD_WORD[spec.bucket];
    const base = `Average divides by the ${n} ${word}${n === 1 ? '' : 's'} in the range`;
    const { first, last } = partialPeriods(result.fromUtc, result.toUtc, spec.bucket);
    const toDate = spec.dateMode === 'Sliding' && spec.windowComplete !== true;
    // One period cut at both ends is one period, named once.
    const partial = [first, toDate || last === first ? null : last].filter((p): p is string => p !== null);
    const parts: string[] = [];
    if (partial.length > 0) parts.push(`${partial.join(' and ')} ${partial.length === 1 ? 'is' : 'are'} partial`);
    if (toDate && last !== null && last !== first) parts.push(`${last} is to date`);
    return parts.length === 0 ? `${base}.` : `${base}; ${parts.join(' and ')}.`;
}

/** A sort the table applies: a column, largest first or smallest first. */
export interface TableSort {
    by: ReportSortBy;
    dir: ReportSortDir;
}

const SORTABLE: readonly ReportSortBy[] = ['Group', 'Total', 'Average', 'Percent', 'Change'];

/**
 * The spec's sort, when it is one the aggregation table has: `sortBy` also holds
 * the Transactions report's columns, which mean nothing here. Largest first when
 * no direction is stored.
 */
export function tableSortOf(spec: Pick<ReportSpec, 'sortBy' | 'sortDir'>): TableSort | null {
    const by = SORTABLE.find((s) => s === spec.sortBy);
    return by === undefined ? null : { by, dir: spec.sortDir ?? 'desc' };
}

/**
 * The sort after a click on `column`'s header: largest first, then smallest first,
 * then the default order (by name and path). A click on another column starts its
 * own cycle.
 */
export function nextSort(current: TableSort | null, column: ReportSortBy): TableSort | null {
    if (current === null || current.by !== column) return { by: column, dir: 'desc' };
    return current.dir === 'desc' ? { by: column, dir: 'asc' } : null;
}

/** Whether `sort` is by a column the table shows; a sort by a hidden one leaves the default order. */
export function sortShown(sort: TableSort | null, columns: TableColumns): sort is TableSort {
    if (sort === null) return false;
    switch (sort.by) {
        case 'Average': return columns.average;
        case 'Percent': return columns.percent;
        case 'Change': return columns.compare;
        case 'Group':
        case 'Total':
            return true;
    }
}

/** The figure a row sorts by in a value column; null where it has none. */
function valueOf(row: PivotRow, by: Exclude<ReportSortBy, 'Group'>): number | null {
    switch (by) {
        case 'Total': return row.total;
        case 'Average': return row.group?.average ?? null;
        case 'Percent': return row.group?.percent ?? null;
        case 'Change': return row.group?.change ?? null;
    }
}

/** Whether the rows' money is in more than one currency (accounts in their own). */
export function rowsInSeveralCurrencies(rows: readonly PivotRow[]): boolean {
    return new Set(rows.map((r) => r.currencyCode)).size > 1;
}

/** Whether sorting by `by` reads money, which is in each row's own currency. */
export const sortsMoney = (by: ReportSortBy): boolean => by === 'Total' || by === 'Average' || by === 'Change';

interface Node {
    row: PivotRow;
    order: number;
    children: Node[];
}

/**
 * The rows in `sort`'s order, every row still under its parent: siblings are
 * sorted among themselves, at every depth, and each carries its subtree with it.
 * `rows` is in the default order (`pivot`'s), which also breaks ties.
 *
 * A row with no figure in the column goes last either way. Where the rows' money
 * is in several currencies (accounts grouped by account), a money column sorts
 * within each currency, the reporting currency's rows first: a figure in one
 * currency is never ranked against another's. % of total is a share of converted
 * figures, so it ranks across them.
 */
export function sortRows(rows: readonly PivotRow[], sort: TableSort | null, reporting: string): PivotRow[] {
    if (sort === null) return [...rows];

    // The tree back from the preorder, by depth.
    const roots: Node[] = [];
    const stack: Node[] = [];
    rows.forEach((row, order) => {
        const node: Node = { row, order, children: [] };
        while (stack.length > 0 && stack[stack.length - 1]!.row.depth >= row.depth) stack.pop();
        if (stack.length === 0) roots.push(node);
        else stack[stack.length - 1]!.children.push(node);
        stack.push(node);
    });

    const sign = sort.dir === 'desc' ? -1 : 1;
    const byCurrency = sortsMoney(sort.by) && rowsInSeveralCurrencies(rows);
    const currencyRank = (code: string) => (code === reporting ? '' : code);
    const compare = (a: Node, b: Node): number => {
        if (sort.by === 'Group') return sign * (a.order - b.order);
        if (byCurrency) {
            const c = currencyRank(a.row.currencyCode).localeCompare(currencyRank(b.row.currencyCode));
            if (c !== 0) return c;
        }
        const va = valueOf(a.row, sort.by);
        const vb = valueOf(b.row, sort.by);
        if (va === null || vb === null) {
            if (va !== vb) return va === null ? 1 : -1;
        } else if (va !== vb) {
            return sign * (va - vb);
        }
        return a.order - b.order;
    };

    const out: PivotRow[] = [];
    const visit = (nodes: Node[]) => {
        for (const node of [...nodes].sort(compare)) {
            out.push(node.row);
            visit(node.children);
        }
    };
    visit(roots);
    return out;
}

/** The rows that have rows under them, by key: each gets a disclosure. */
export function parentKeys(rows: readonly PivotRow[]): Set<string> {
    const out = new Set<string>();
    rows.forEach((row, i) => {
        const next = rows[i + 1];
        if (next !== undefined && next.depth > row.depth) out.add(row.key);
    });
    return out;
}

/**
 * The keys of the rows that fold: those with rows under them, when the table discloses at all (a Category
 * roll-up on a collapsible table). Sorting keeps every row under its parent, so the set is the same in
 * whatever order the rows are in, and a page can compute it from the rows it hands the table.
 */
export function rollupParentKeys(spec: ReportSpec, rows: readonly PivotRow[], collapsible: boolean): ReadonlySet<string> {
    return collapsible && spec.rollup === true && spec.groupBy === 'Category' ? parentKeys(rows) : new Set<string>();
}

/** The rows a reader sees: every row but those under a collapsed one. */
export function visibleRows(rows: readonly PivotRow[], collapsed: ReadonlySet<string>): PivotRow[] {
    const out: PivotRow[] = [];
    let hiddenBelow: number | null = null;
    for (const row of rows) {
        if (hiddenBelow !== null) {
            if (row.depth > hiddenBelow) continue;
            hiddenBelow = null;
        }
        out.push(row);
        if (collapsed.has(row.key)) hiddenBelow = row.depth;
    }
    return out;
}

const SHARE = new Intl.NumberFormat(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const CHANGE = new Intl.NumberFormat(undefined, {
    minimumFractionDigits: 1, maximumFractionDigits: 1, signDisplay: 'exceptZero',
});

/** A share of the total, as the server rounded it: "54.4%". */
export function formatShare(percent: number): string {
    return `${SHARE.format(percent === 0 ? 0 : percent)}%`;
}

/** A change in percent, signed both ways and never coloured: "+0.8%", "0.0%", "-100.0%". */
export function formatChangePercent(percent: number): string {
    return `${CHANGE.format(percent === 0 ? 0 : percent)}%`;
}
