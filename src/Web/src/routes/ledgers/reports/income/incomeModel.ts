import type { IncomeDrill, ReportGroupBy, ReportGrouping, ReportResult, ReportSpec } from '@/types/report';

import { formatInvestmentAction } from '../../register/strategies/investmentStrategy';
import { GROUPING_LABELS } from '../describeSpec';
import { fullGroupName, groupNameParts } from '../groupLabel';
import { csvOf, csvText, moneyCell } from '../reportExport';
import type { DrillGroup, DrillTarget } from '../reportDrill';
import { partialPeriods } from '../reportPeriods';
import { pivot, type PivotRow } from '../reportPivot';
import { sortRows, type TableSort } from '../reportTableModel';

/**
 * The Investment income report's words, its drill and its table file (ADR-0118 D9).
 *
 * The report answers in the summary's own shape (ADR-0118 D9), so it is
 * drawn by the aggregation's table and chart. Those know the aggregation's groupings;
 * this module says how income's map onto them: a category is a category (its chip's
 * colour, its parents named), a security or a brokerage is drawn as the aggregation
 * draws an account (one name, colours by rank).
 */

/** The table's order: by each group's total, largest first (ADR-0118, "Investment income"). */
export const INCOME_SORT: TableSort = { by: 'Total', dir: 'desc' };

/** How the aggregation's table and chart draw income's grouping. */
export const drawnGroupBy = (grouping: ReportGrouping): ReportGroupBy =>
    (grouping === 'Category' ? 'Category' : 'Account');

/**
 * The spec the aggregation's table and chart read: income's period and range, drawn
 * as `drawnGroupBy`, in the table's order, with none of the aggregation's own extras (no
 * roll-up, cap or comparison). Never sent: the report's request is `specToQuery` of
 * the report's own spec.
 */
export function drawnSpec(spec: ReportSpec): ReportSpec {
    return {
        ...spec,
        groupBy: drawnGroupBy(spec.grouping ?? 'Category'),
        rollup: false,
        topN: undefined,
        compare: undefined,
        sortBy: INCOME_SORT.by,
        sortDir: INCOME_SORT.dir,
    };
}

/**
 * The lines parameter that names the "(no security)" / "(no account)" group, which
 * has no id: the drill group the aggregation names its own no-group bucket by (Tag's
 * untagged). It never leaves this report: `incomeDrillOf` reads it as `drillNoGroup`.
 */
const NO_GROUP: DrillGroup = { by: 'untagged' };

/** What a row's figures open: its group by id, or the group of payments with none. */
export const incomeGroupDrill = (row: Pick<PivotRow, 'groupId'>): DrillGroup =>
    (row.groupId === null ? NO_GROUP : { by: 'group', groupId: row.groupId });

/** A clicked figure as the lines endpoint is asked for it. */
export function incomeDrillOf(target: Pick<DrillTarget, 'group' | 'period'>): IncomeDrill {
    const g = target.group;
    const group: IncomeDrill['group'] = g.by === 'group' ? { by: 'group', groupId: g.groupId }
        : g.by === 'total' ? { by: 'total' }
            : { by: 'noGroup' };
    return { group, period: target.period };
}

/**
 * A line's investment action as the panel's Kind column says it: the four kinds
 * income is booked as in the report's own words, any other in the register's.
 */
export function incomeKindWord(action: string | null): string {
    switch (action) {
        case null: return '';
        case 'dividend_cash': return 'Dividend';
        case 'dividend_reinvest': return 'Reinvested dividend';
        case 'divx': return 'Dividend, transferred out';
        case 'misc': return 'Miscellaneous income';
        default: return formatInvestmentAction(action);
    }
}

/** "5 lines", "1 line". */
export const linesCount = (n: number): string => `${new Intl.NumberFormat().format(n)} ${n === 1 ? 'line' : 'lines'}`;

/**
 * The note under the table on the periods the range cuts short ("2026-Q4 is to
 * date."): a sliding range's last period is to date; a fixed range's first or last is
 * partial when it starts or ends inside it. Null with no period, or none cut.
 */
export function periodsNote(
    spec: Pick<ReportSpec, 'bucket' | 'dateMode' | 'windowComplete'>,
    result: Pick<ReportResult, 'fromUtc' | 'toUtc'>,
): string | null {
    if (spec.bucket === 'None') return null;
    const { first, last } = partialPeriods(result.fromUtc, result.toUtc, spec.bucket);
    const toDate = spec.dateMode === 'Sliding' && spec.windowComplete !== true;
    // One period cut at both ends is one period, named once.
    const partial = [first, toDate || last === first ? null : last].filter((p): p is string => p !== null);
    const parts: string[] = [];
    if (partial.length > 0) parts.push(`${partial.join(' and ')} ${partial.length === 1 ? 'is' : 'are'} partial`);
    if (toDate && last !== null && last !== first) parts.push(`${last} is to date`);
    return parts.length === 0 ? null : `${parts.join(' and ')}.`;
}

/** The rows as the table lists them: a group per row, by its total, largest first. */
export function incomeRows(result: ReportResult): PivotRow[] {
    return sortRows(pivot(result.rows, result), INCOME_SORT, result.currencyCode);
}

/**
 * The table as CSV, as the table lists it: a row per group by its total, a column per
 * period, the group's total, and the server's Total row last. When every row is in the
 * report's currency the Total header names it; when a row is in another (a brokerage
 * in its own currency) a Currency column says each row's.
 */
export function incomeTableCsv(result: ReportResult, grouping: ReportGrouping, periods: readonly string[]): string {
    const reporting = result.currencyCode;
    const rows = incomeRows(result);
    const severalCurrencies = rows.some((r) => r.currencyCode !== reporting);
    const groupBy = drawnGroupBy(grouping);
    const lines: string[][] = [[
        GROUPING_LABELS[grouping],
        ...(severalCurrencies ? ['Currency'] : []),
        ...periods,
        severalCurrencies ? 'Total' : `Total (${reporting})`,
    ].map(csvText)];
    for (const row of rows) {
        lines.push([
            csvText(fullGroupName(groupNameParts(groupBy, row.name, row.path))),
            ...(severalCurrencies ? [csvText(row.currencyCode)] : []),
            ...periods.map((p) => (row.byPeriod.has(p) ? moneyCell(row.byPeriod.get(p)!, row.currencyCode) : '')),
            row.group === undefined ? '' : moneyCell(row.total, row.currencyCode),
        ]);
    }
    const periodTotals = new Map(result.periodTotals.map((t) => [t.period, t.amount]));
    lines.push([
        'Total',
        ...(severalCurrencies ? [csvText(reporting)] : []),
        ...periods.map((p) => (periodTotals.has(p) ? moneyCell(periodTotals.get(p)!, reporting) : '')),
        moneyCell(result.total, reporting),
    ]);
    return csvOf(lines);
}
