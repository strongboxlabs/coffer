import { useMemo } from 'react';
import { useInfiniteQuery, type InfiniteData, type UseInfiniteQueryResult } from '@tanstack/react-query';

import { fetchReportLines, fetchReportLinesCsv, reportLinesQuery } from '@/lib/api';
import { buildAccountNameMap, buildAccountPathMap } from '@/lib/accountPath';
import { systemCategoryIds } from '@/lib/categoryChip';
import { formatCurrency } from '@/lib/money';
import type { AccountSummary, RateUnavailable } from '@/lib/types';
import type { ReportDrill, ReportLine, ReportLinesResult, ReportResult, ReportSpec } from '@/types/report';

import { fullGroupName } from './groupLabel';
import { openAsTransactions } from './openAsTransactions';
import { describeRange } from './RangePicker';
import { countsPerTag, type DrillTarget } from './reportDrill';
import { exportFileName } from './reportExport';
import { filterChips, type SpecNames } from './reportFilters';
import { windowLabel } from './reportPeriods';
import type { ReportSearch } from './reportSpec';
import { useCsvExport } from './useCsvExport';

const COUNT = new Intl.NumberFormat();

/** "12 transactions", or "lines" for a figure counted once per tag. */
export const countLabel = (n: number, perTag: boolean) =>
    `${COUNT.format(n)} ${perTag ? 'line' : 'transaction'}${n === 1 ? '' : 's'}`;

/** The figure a drill opens on: an amount as printed, or withheld for want of a rate. */
export type DrillFigure =
    | { kind: 'amount'; text: string }
    | { kind: 'withheld'; missing: RateUnavailable[] };

export interface DrillLines {
    drill: ReportDrill;
    drillKey: string;
    linesQuery: UseInfiniteQueryResult<InfiniteData<ReportLinesResult, unknown>, Error>;
    /** The first page, which carries the server's figure and count. */
    first: ReportLinesResult | undefined;
    lines: ReportLine[];
    /** The currency the figure is in: an account's own when grouped by account. */
    countedIn: string;
    paths: ReadonlyMap<string, string> | undefined;
    ownNames: ReadonlyMap<string, string> | undefined;
    systemIds: ReadonlySet<string>;
    /** What was clicked, whole: the group's name. */
    what: string;
    /** When: the period, the compared window, or the range. */
    when: string;
    /** "<what> · <when>". */
    title: string;
    /** The report's filters, in words, or empty. */
    filtersLine: string;
    /** Whether the figure counts a transaction once for each tag it carries. */
    perTag: boolean;
    figure: DrillFigure;
    /** "Loading…", then "<n> transactions"; null when the read failed. */
    status: string | null;
    /** "Showing 100 of 412" / "Showing all 12"; null until the first page. */
    shown: string | null;
    /** The search "Open as Transactions report" opens, or null where no report can say the figure. */
    openAs: ReportSearch | null;
    exporting: boolean;
    exportError: string | null;
    /** The figure's transactions as the server writes them, saved as CSV. */
    exportCsv: () => Promise<void>;
}

/**
 * The transactions behind one figure of a report (ADR-0117 D1), for the layout that shows them:
 * the desktop's panel at the right of the report, the phone's sheet.
 *
 * THE FIGURE IS THE SERVER'S. The lines are read with the request that drew the figure, and the
 * server returns their total computed by the same code that computed the cell, so it is the
 * cell's figure, never a sum the browser made (ADR-0109 D8). Until it arrives the cell's own
 * figure is the one given.
 *
 * One row per posting that makes up the figure, a split's postings each on its own row, in the
 * report's sign. A hundred lines at a time. A Tag report's Total and Other count a transaction
 * once for each tag it carries, so they list it once under each, every line naming its tag, and
 * the count is of lines (countsPerTag).
 */
export function useDrillLines({
    ledgerId, request, target, result, names, accounts, back, reportName,
}: {
    ledgerId: string;
    /** The request that drew the figure: a chart's cut is what Other means, a table's roll-up what a parent's figure holds. */
    request: ReportSpec;
    target: DrillTarget;
    /** The report the figure is on: its window, and the compared one's. */
    result: ReportResult;
    names: SpecNames;
    /** Every account and category, closed ones included; undefined until read. */
    accounts: readonly AccountSummary[] | undefined;
    /** The report's own search, for the Transactions report's "Back to". */
    back: ReportSearch;
    /** What the report is called, for the file's name. */
    reportName: string;
}): DrillLines {
    const drill: ReportDrill = { group: target.group, period: target.period, window: target.window };
    const drillKey = reportLinesQuery(request, drill).toString();
    const linesQuery = useInfiniteQuery({
        queryKey: ['report-lines', ledgerId, drillKey],
        initialPageParam: 0,
        queryFn: ({ pageParam }) => fetchReportLines(ledgerId, request, drill, pageParam),
        getNextPageParam: (last) => (last.hasMore ? last.offset + last.limit : undefined),
    });
    const first = linesQuery.data?.pages[0];
    const lines = useMemo(() => linesQuery.data?.pages.flatMap((p) => p.lines) ?? [], [linesQuery.data]);
    // The currency the figure is in: an account's own when grouped by account.
    const countedIn = first?.currencyCode ?? target.currencyCode;
    const paths = useMemo(() => (accounts ? buildAccountPathMap(accounts) : undefined), [accounts]);
    const ownNames = useMemo(() => (accounts ? buildAccountNameMap(accounts) : undefined), [accounts]);
    const systemIds = useMemo(() => systemCategoryIds(accounts), [accounts]);

    // What was clicked: the group, then its period, the compared window, or the range.
    const what = fullGroupName(target.name);
    const when = target.period
        ?? (target.window === 'previous'
            ? (result.previous ? `Previous (${windowLabel(result.previous.fromUtc, result.previous.toUtc)})` : 'Previous')
            : describeRange(request));
    const title = `${what} · ${when}`;
    const filtersLine = filterChips(request, names).map((c) => c.label).join(' · ');
    const perTag = countsPerTag(request.groupBy, target.group);

    const figure: DrillFigure = first !== undefined
        ? (first.total === null
            ? { kind: 'withheld', missing: first.rateUnavailable ?? [] }
            : { kind: 'amount', text: formatCurrency(first.total, first.currencyCode) })
        : (target.amount === null
            ? { kind: 'withheld', missing: result.rateUnavailable ?? [] }
            : { kind: 'amount', text: formatCurrency(target.amount, target.currencyCode) });

    const openAs = first === undefined ? null : openAsTransactions({
        request, target, result, accounts, lines, name: title, back,
    });

    // The failure of an export stays until the next press: the panel has no question that changes
    // under it (a change to the request closes the figure).
    const exporter = useCsvExport();
    const exportCsv = () => {
        const fileName = exportFileName(reportName, `${what} ${when}`, 'transactions');
        return exporter.run('Could not export these transactions.', async () => ({
            content: await fetchReportLinesCsv(ledgerId, request, drill, fileName),
            fileName,
        }));
    };

    return {
        drill,
        drillKey,
        linesQuery,
        first,
        lines,
        countedIn,
        paths,
        ownNames,
        systemIds,
        what,
        when,
        title,
        filtersLine,
        perTag,
        figure,
        status: first !== undefined ? countLabel(first.count, perTag) : linesQuery.isError ? null : 'Loading…',
        shown: first === undefined ? null
            : linesQuery.hasNextPage ? `Showing ${COUNT.format(lines.length)} of ${COUNT.format(first.count)}`
                : `Showing all ${COUNT.format(lines.length)}`,
        openAs,
        exporting: exporter.busy,
        exportError: exporter.failure,
        exportCsv,
    };
}
