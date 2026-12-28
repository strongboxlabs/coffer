import { useMemo, useState } from 'react';
import { keepPreviousData, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';

import { fetchAccounts, fetchReportSummary, fetchTags, reportLinesQuery, specToQuery } from '@/lib/api';
import { useLedgerRole } from '@/lib/useLedgerRole';
import type { AccountSummary, RateUnavailable } from '@/lib/types';
import type { ReportResult, ReportSpec } from '@/types/report';

import { AGGREGATION_REPORT_NAME } from './catalog';
import { chartTopN } from './chartSeries';
import { describeRange } from './RangePicker';
import { currencyRules } from './reportCurrency';
import type { DrillTarget } from './reportDrill';
import { exportFileName, tableCsv } from './reportExport';
import {
    amountCurrencyOf, goneFilterMessage, ledgerHasSeveralCurrencies, type SpecNames,
} from './reportFilters';
import { periodsOf } from './reportPeriods';
import { chartRowsOf, pivot, type ChartRow, type PivotRow } from './reportPivot';
import type { ReportSearch } from './reportSpec';
import { useChartSystemIds } from './useChartSystemIds';
import { useReportSpec } from './useReportSpec';

export interface AggregationReport {
    ledgerId: string;
    search: ReportSearch;
    spec: ReportSpec;
    /** The report's own name, or the saved report's. NOT a preset name carried in the URL. */
    title: string;
    /** Change controls; replaces the history entry (Back leaves the report). */
    patch: (next: Partial<ReportSpec>) => void;
    /** Whether the report is drawn as a chart. */
    chart: boolean;
    /** What the server is asked: a chart's cut, or the table's own spec. */
    request: ReportSpec;
    requestKey: string;
    query: UseQueryResult<ReportResult, Error>;
    result: ReportResult | undefined;
    running: boolean;
    /** The result's own currency, or null before it arrives: no figure prints in a currency the report did not name. */
    currency: string | null;
    periods: string[];
    rows: PivotRow[];
    missing: RateUnavailable[];
    /** The currencies a chart would mix, when the rows are not all in the reporting currency. */
    crossCurrency: string[] | null;
    chartWithheld: boolean;
    chartRows: ChartRow[];
    /** The ledger's Uncategorized for a category chart's colours; null while it waits. */
    systemIds: ReadonlySet<string> | null;
    names: SpecNames;
    /** Every account and category, closed ones included; undefined until read. */
    accounts: readonly AccountSummary[] | undefined;
    reporting: string | undefined;
    severalCurrencies: boolean;
    /** Set when the filters name only what no longer exists. */
    gone: string | null;
    /** The figure whose transactions are open, or null. */
    drill: DrillTarget | null;
    openDrill: (target: DrillTarget) => void;
    closeDrill: () => void;
    /** The report this one is, for a drill's "Open as Transactions report" to come back to. */
    here: ReportSearch;
    /** The question on screen, as the Export menu follows it. */
    exportQuestion: string;
    /** The table as CSV and its file name; absent before there is an answer. */
    exportTable: { fileName: string; build: () => Promise<string> } | undefined;
    /** The lines behind the report: what the server writes as "Transactions as CSV". */
    exportTransactions: { fileName: string; spec: ReportSpec };
}

/**
 * The Income and Expenses report's view model (FU-008, ADR-0104 D4), for the layout that draws it:
 * the spec the URL holds, the request it makes, the answer, its rows and periods, the figure whose
 * transactions are open, and what Export needs.
 *
 * A chart always sends a cut (every group over All) so the server marks the rows it draws; the
 * table sends the spec's own cap, none over All. The colour count never lowers it. Two requests
 * for two views, never one result trimmed in the browser. Roll-up is a table's subtotals; a chart
 * draws groups side by side and would count a parent twice, so it is always flat there, and a
 * chart draws no comparison, so it asks for none.
 *
 * THE OPEN FIGURE belongs to the request that drew it: the drill reads its lines with that request
 * (a chart's cut is what Other means, a table's roll-up is what a parent's subtree means), so any
 * change to the request closes it. A sort or a fold changes no request and keeps it. Closed, not
 * hidden: it is let go in the render that sees the new request, so undoing the change does not
 * bring back a panel nobody opened.
 */
export function useAggregationReport(): AggregationReport {
    const { ledgerId, search, spec, title, patch } = useReportSpec(undefined, AGGREGATION_REPORT_NAME);

    const chart = spec.view === 'chart';
    const request = useMemo(
        () => (chart ? { ...spec, topN: chartTopN(spec), rollup: false, compare: undefined } : spec),
        [chart, spec],
    );
    const requestKey = specToQuery(request);
    const query = useQuery({
        queryKey: ['report-summary', ledgerId, requestKey],
        queryFn: () => fetchReportSummary(ledgerId, request),
        // Switching view can change the request. The previous result keeps the controls in place,
        // the View toggle the reader just pressed among them, while the body says Running.
        placeholderData: keepPreviousData,
    });

    const [drillState, setDrillState] = useState<{ request: string; target: DrillTarget } | null>(null);
    if (drillState !== null && drillState.request !== requestKey) setDrillState(null);
    const drill = drillState !== null && drillState.request === requestKey ? drillState.target : null;

    const queryClient = useQueryClient();

    // A category chart waits for the ledger's Uncategorized, and never recolours a series once
    // drawn (useChartSystemIds).
    const categoryChart = chart && spec.groupBy === 'Category';
    const systemIds = useChartSystemIds(ledgerId, categoryChart);
    // What the filters' ids are named by (the subtitle and the chips name them, and say when one no
    // longer exists): every account and category, closed ones included, under the key the ledger's
    // conversion note reads too; and the ledger's tags, under the key every tag list shares, only
    // when the spec filters on one. The ledger's currency and its accounts' say how an amount bound
    // reads.
    const accountsQuery = useQuery({
        queryKey: ['accounts', ledgerId, { includeInactive: true }],
        queryFn: () => fetchAccounts(ledgerId, { includeInactive: true }),
    });
    const tagsQuery = useQuery({
        queryKey: ['tags', ledgerId],
        queryFn: () => fetchTags(ledgerId),
        enabled: (spec.tagIds?.length ?? 0) > 0,
    });
    const reporting = useLedgerRole(ledgerId).ledger?.currencyCode;
    const names: SpecNames = {
        accounts: accountsQuery.data,
        tags: tagsQuery.data,
        amountCurrency: amountCurrencyOf(reporting, accountsQuery.data),
    };
    const gone = goneFilterMessage(spec, names);

    const result: ReportResult | undefined = query.data;
    const running = query.isPending || query.isPlaceholderData
        || (categoryChart && systemIds === null && !query.isError);
    const currency = result?.currencyCode ?? null;
    const periods = result
        ? periodsOf(result.rows, spec.bucket, result.fromUtc, result.toUtc)
        : [];
    // A rolled-up parent's own postings come as a row of their own under a cap; the table lists
    // groups, so it leaves them out.
    const rows = result ? pivot(result.rows.filter((r) => r.isDirect !== true), result) : [];
    // Rows in several currencies, or a figure with a missing rate (ADR-0114 D7, D9): currencyRules.
    const { missing, crossCurrency, chartWithheld } = currencyRules(result, spec);
    const chartRows = (result && chart && !chartWithheld ? chartRowsOf(pivot(result.rows, result)) : null) ?? [];

    // The table as CSV, as the table shows it, always the answer to the question on screen, never
    // older than what is drawn: on a table its own read (the one in flight while a changed question
    // runs, never the previous answer still drawn), on a chart the table's own question (a chart's
    // is cut to what it draws, and flat). On a chart nothing on screen holds that answer, so a
    // cached one is used only while it is fresh. One older than the client's stale time (30
    // seconds) is read again: a register edit marks no report read out of date, so this is what
    // catches one. So is one marked out of date by a rate entered or refreshed, or a change of
    // reporting currency (invalidateConvertedReads). On a table that read updates the answer drawn
    // too, so the screen and the file agree.
    const buildTableCsv = async () => {
        const table = await queryClient.fetchQuery({
            queryKey: ['report-summary', ledgerId, specToQuery(spec)],
            queryFn: () => fetchReportSummary(ledgerId, spec),
        });
        return tableCsv(
            spec,
            table,
            pivot(table.rows.filter((r) => r.isDirect !== true), table),
            periodsOf(table.rows, spec.bucket, table.fromUtc, table.toUtc),
        );
    };

    return {
        ledgerId,
        search,
        spec,
        title,
        patch,
        chart,
        request,
        requestKey,
        query,
        result,
        running,
        currency,
        periods,
        rows,
        missing,
        crossCurrency,
        chartWithheld,
        chartRows,
        systemIds,
        names,
        accounts: accountsQuery.data,
        reporting,
        severalCurrencies: ledgerHasSeveralCurrencies(reporting, accountsQuery.data),
        gone,
        drill,
        openDrill: (target) => setDrillState({ request: requestKey, target }),
        closeDrill: () => setDrillState(null),
        // Where a drill's "Open as Transactions report" comes back to: never one it was itself opened from.
        here: { ...search, back: undefined },
        exportQuestion: reportLinesQuery(spec, null).toString(),
        exportTable: result ? { fileName: exportFileName(title, describeRange(spec)), build: buildTableCsv } : undefined,
        exportTransactions: { fileName: exportFileName(title, describeRange(spec), 'transactions'), spec },
    };
}
