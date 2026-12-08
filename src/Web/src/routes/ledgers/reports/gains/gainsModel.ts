import type { RateUnavailable } from '@/lib/types';
import type {
    GainSalesResult,
    GainsDrill,
    GainsFigures,
    GainsGroupTotal,
    GainsResult,
    LotTerm,
    ReportGrouping,
} from '@/types/report';

import { GROUPING_LABELS } from '../describeSpec';
import { csvOf, csvText, moneyCell, quantityCell } from '../reportExport';
import { TAX_TREATMENT_LABELS } from '../reportFilters';

/**
 * The Capital gains report's rows as its table lists them, its words, and its files
 * (ADR-0118 D8). Every figure is the server's (ADR-0109 D8): a block's period
 * row is the server's period total, the Total row the server's total, never a sum of
 * the rows above them.
 */

/** A figure column of the table, in its order. */
export type GainsColumn = 'proceeds' | 'cost' | 'shortTerm' | 'longTerm' | 'gain';

export const GAINS_COLUMNS: readonly GainsColumn[] = ['proceeds', 'cost', 'shortTerm', 'longTerm', 'gain'];

/** Each column's header. */
export const GAINS_COLUMN_LABELS: Readonly<Record<GainsColumn, string>> = {
    proceeds: 'Proceeds',
    cost: 'Cost',
    shortTerm: 'Short-term',
    longTerm: 'Long-term',
    gain: 'Total gain',
};

/** Each column's figure as a panel's title names it: "Taxable · total gain, year to date". */
export const GAINS_FIGURE_WORDS: Readonly<Record<GainsColumn, string>> = {
    proceeds: 'proceeds',
    cost: 'cost',
    shortTerm: 'short-term gain',
    longTerm: 'long-term gain',
    gain: 'total gain',
};

/** Whether a column is a gain, signed both ways; proceeds and cost are amounts. */
export const isGainColumn = (c: GainsColumn): boolean => c !== 'proceeds' && c !== 'cost';

/** A clicked figure: the sales it opens, which column it was, and the row's name for the panel. */
export interface GainsFigureTarget {
    drill: GainsDrill;
    column: GainsColumn;
    /** The name a panel's title gives the row's sales: "Taxable", "2026-Q3", "All sales". */
    name: string;
    /** The row's key, so the open figure stays marked. */
    rowKey: string;
}

/** Whether two targets are the same figure. */
export const sameGainsFigure = (a: GainsFigureTarget | null, b: Pick<GainsFigureTarget, 'rowKey' | 'column'>): boolean =>
    a !== null && a.rowKey === b.rowKey && a.column === b.column;

/** The name the Total row's sales go by in a panel: every sale of the report. */
export const ALL_SALES = 'All sales';

/** One row of the table: a period heading its block, a group, or the Total. */
export interface GainsTableRow {
    key: string;
    kind: 'period' | 'group' | 'total';
    /** The name in the first column: the period's label, the group's, or "Total". */
    name: string;
    /** The block's period; null without a period and on the Total row. */
    period: string | null;
    figures: GainsFigures;
    currencyCode: string;
    rateUnavailable: readonly RateUnavailable[];
    /** What its figures open: null where nothing does (a period with no sales). */
    drill: GainsDrill | null;
    /** The name a panel's title gives the row's sales. */
    drillName: string;
}

/** A group's name as the table shows it: a tax treatment in the app's words, else the server's name. */
export function gainsGroupName(g: Pick<GainsGroupTotal, 'groupKey' | 'groupName'>): string {
    return g.groupKey !== null ? TAX_TREATMENT_LABELS[g.groupKey] : g.groupName;
}

/** The drill a group's figures open, or null for a group no parameter names. */
function groupDrill(g: GainsGroupTotal, period: string | null): GainsDrill | null {
    if (g.groupKey !== null) return { group: { by: 'treatment', treatment: g.groupKey }, period };
    if (g.groupId !== null) return { group: { by: 'group', groupId: g.groupId }, period };
    return null;
}

/** A group's identity across the rows and the totals. */
const groupKeyOf = (g: Pick<GainsGroupTotal, 'groupKey' | 'groupId' | 'groupName'>): string =>
    g.groupKey ?? g.groupId ?? `name:${g.groupName}`;

/**
 * The table's rows, in order. With no period: each group, in the server's order (by
 * gain, or the treatments' fixed order), then the Total. With a period: a block per
 * period of the window, its row first (the period's totals), then the groups that had
 * sales in it, in the same order as without a period; then the Total.
 */
export function gainsTableRows(result: GainsResult): GainsTableRow[] {
    const reporting = result.currencyCode;
    const out: GainsTableRow[] = [];
    const groupRow = (g: GainsGroupTotal, period: string | null, figures: GainsFigures, missing: readonly RateUnavailable[] | undefined): GainsTableRow => ({
        key: `${period ?? ''}|${groupKeyOf(g)}`,
        kind: 'group',
        name: gainsGroupName(g),
        period,
        figures,
        currencyCode: g.currencyCode,
        rateUnavailable: missing ?? [],
        drill: groupDrill(g, period),
        drillName: gainsGroupName(g),
    });

    if (result.periodTotals.length === 0) {
        for (const g of result.groupTotals) out.push(groupRow(g, null, g.figures, g.rateUnavailable));
    } else {
        const order = new Map(result.groupTotals.map((g, i) => [groupKeyOf(g), i]));
        const rank = (key: string) => order.get(key) ?? Number.MAX_SAFE_INTEGER;
        for (const p of result.periodTotals) {
            const inPeriod = result.rows
                .filter((r) => r.period === p.period)
                .sort((a, b) => rank(groupKeyOf(a)) - rank(groupKeyOf(b)));
            out.push({
                key: `${p.period}|`,
                kind: 'period',
                name: p.period,
                period: p.period,
                figures: p.figures,
                currencyCode: reporting,
                rateUnavailable: p.rateUnavailable ?? [],
                // A period with no sales has nothing to open.
                drill: inPeriod.length > 0 ? { group: { by: 'total' }, period: p.period } : null,
                drillName: p.period,
            });
            for (const r of inPeriod) out.push(groupRow(r, p.period, r.figures, r.rateUnavailable));
        }
    }
    out.push({
        key: 'total',
        kind: 'total',
        name: 'Total',
        period: null,
        figures: result.total,
        currencyCode: reporting,
        rateUnavailable: result.rateUnavailable ?? [],
        drill: result.groupTotals.length > 0 ? { group: { by: 'total' }, period: null } : null,
        drillName: ALL_SALES,
    });
    return out;
}

/** Whether the report found any sale. */
export const hasSales = (result: GainsResult): boolean => result.groupTotals.length > 0;

/** The first column's header: the grouping's name. */
export const gainsGroupHeader = (grouping: ReportGrouping): string => GROUPING_LABELS[grouping];

/** A sale's term under its gain: "Short-term", "Long-term", or both when its lots straddle the year. */
export function saleTermLabel(term: LotTerm | 'Mixed'): string {
    switch (term) {
        case 'Short': return 'Short-term';
        case 'Long': return 'Long-term';
        case 'Mixed': return 'Short- and long-term';
    }
}

/** A lot's term inside its line: "short-term". */
export const lotTermWord = (term: LotTerm): string => (term === 'Short' ? 'short-term' : 'long-term');

/** "2 sales", "1 sale". */
export const salesCount = (n: number): string => `${new Intl.NumberFormat().format(n)} ${n === 1 ? 'sale' : 'sales'}`;

/**
 * The table as CSV, as the table lists it: a row per group under its grouping's
 * header, with a Period column first when the report has periods (each block's
 * groups, then the period's Total), and the Total last. Each row names its currency.
 */
export function gainsTableCsv(result: GainsResult, grouping: ReportGrouping): string {
    const bucketed = result.periodTotals.length > 0;
    const figureCells = (f: GainsFigures, c: string) => GAINS_COLUMNS.map((col) => moneyCell(f[col], c));
    const lines: string[][] = [[
        ...(bucketed ? ['Period'] : []),
        gainsGroupHeader(grouping),
        ...GAINS_COLUMNS.map((c) => GAINS_COLUMN_LABELS[c]),
        'Currency',
    ].map(csvText)];
    const rows = gainsTableRows(result);
    if (!bucketed) {
        for (const r of rows) lines.push([csvText(r.name), ...figureCells(r.figures, r.currencyCode), csvText(r.currencyCode)]);
        return csvOf(lines);
    }
    // A file has no blocks: each group names its period, and each period's Total
    // follows its groups.
    let pending: GainsTableRow | null = null;
    const flush = () => {
        if (pending === null) return;
        lines.push([csvText(pending.name), 'Total', ...figureCells(pending.figures, pending.currencyCode), csvText(pending.currencyCode)]);
        pending = null;
    };
    for (const r of rows) {
        if (r.kind === 'period') {
            flush();
            pending = r;
        } else if (r.kind === 'group') {
            lines.push([csvText(r.period ?? ''), csvText(r.name), ...figureCells(r.figures, r.currencyCode), csvText(r.currencyCode)]);
        } else {
            flush();
            lines.push(['', 'Total', ...figureCells(r.figures, r.currencyCode), csvText(r.currencyCode)]);
        }
    }
    return csvOf(lines);
}

/**
 * A figure's sales as CSV: a row per sale (its figures and term), each followed by a
 * row per lot it sold from (when acquired, its shares, cost and term), then the
 * server's total. The Row column says which a row is, so a sum of a column over the
 * Sale rows is the total's.
 */
export function gainSalesCsv(result: GainSalesResult): string {
    const lines: string[][] = [[
        'Row', 'Sold', 'Account', 'Security', 'Ticker', 'Tax treatment', 'Acquired', 'Shares',
        'Proceeds', 'Cost', 'Short-term', 'Long-term', 'Gain', 'Term', 'Currency',
    ]];
    for (const s of result.sales) {
        const c = s.currencyCode;
        const who = [s.soldOn, csvText(s.accountName), csvText(s.securityName), csvText(s.ticker ?? ''), csvText(TAX_TREATMENT_LABELS[s.taxTreatment])];
        lines.push([
            'Sale', ...who, '', quantityCell(s.quantity),
            moneyCell(s.figures.proceeds, c), moneyCell(s.figures.cost, c), moneyCell(s.figures.shortTerm, c),
            moneyCell(s.figures.longTerm, c), moneyCell(s.figures.gain, c), s.term, csvText(c),
        ]);
        for (const lot of s.lots) {
            lines.push(['Lot', ...who, lot.acquiredOn, quantityCell(lot.quantity), '', moneyCell(lot.cost, c), '', '', '', lot.term, csvText(c)]);
        }
    }
    const c = result.currencyCode;
    const t = result.total;
    lines.push([
        'Total', '', '', '', '', '', '', '',
        moneyCell(t.proceeds, c), moneyCell(t.cost, c), moneyCell(t.shortTerm, c), moneyCell(t.longTerm, c), moneyCell(t.gain, c),
        '', csvText(c),
    ]);
    return csvOf(lines);
}
