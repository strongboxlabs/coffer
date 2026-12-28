import { useMemo } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';

import { fetchReturnsSeries, specToQuery } from '@/lib/api';
import { useLedgerRole } from '@/lib/useLedgerRole';
import type { ReturnsSeriesResult } from '@/types/report';

import { RETURNS_REPORT_NAME } from './catalog';
import { describeSpec } from './describeSpec';
import { describeRange } from './rangeModel';
import { exportFileName, returnsTableCsv } from './reportExport';
import {
    benchmarkAnchor, benchmarkHistoryNote, drawableBenchmark, hasValues, isSinceInception, missingRates,
    nameGroupLines, returnsSpecFromSearch,
} from './returnsModel';
import { useKindReportBase } from './useKindReportBase';

/**
 * The Returns report's page model (ADR-0104 D6, ADR-0118 D10): its spec and controls'
 * patch, the series named as the subtitle names them, the summary, what the chart and
 * the table say of a benchmark and of missing rates, the currency a benchmark is drawn
 * against, and the table as CSV. The desktop view and the phone's page both draw from it.
 *
 * Every figure comes from the server. The browser draws, formats and labels them; it
 * sums, chains and annualises nothing.
 */
export function useReturnsReport() {
    const base = useKindReportBase({
        kind: 'returns', readSpec: returnsSpecFromSearch, defaultName: RETURNS_REPORT_NAME,
    });
    const { ledgerId, spec, title, names, accountsQuery } = base;
    const queryClient = useQueryClient();

    const seriesQuery = {
        queryKey: ['returns-series', ledgerId, specToQuery(spec)],
        queryFn: () => fetchReturnsSeries(ledgerId, spec),
    };
    const query = useQuery({
        ...seriesQuery,
        // Changing a control keeps the bar in place while the body says Running.
        placeholderData: keepPreviousData,
    });
    // What the Filter and the combined line name: every account, closed ones included,
    // so a closed brokerage a saved report names is still named.
    const brokerages = (accountsQuery.data ?? []).filter((a) => a.accountType === 'investment');
    const { ledger, canEdit } = useLedgerRole(ledgerId);

    const result: ReturnsSeriesResult | undefined = query.data;
    const running = query.isPending || query.isPlaceholderData;
    // A group's combined line is named by its accounts, as the subtitle names them.
    const series = useMemo(() => nameGroupLines(result?.series ?? [], accountsQuery.data), [result, accountsQuery.data]);
    const summary = result?.summary ?? null;
    const sinceInception = isSinceInception(spec);
    const interval = result?.interval ?? (spec.bucket === 'Year' ? 'year' : spec.bucket === 'Quarter' ? 'quarter' : 'month');
    const anyValues = series.some((s) => hasValues(s, 'index'));
    // No period end at all: a range that opens after today, which values nothing (ADR-0118 D2).
    const noPoints = series.length > 0 && series.every((s) => s.points.length === 0);
    const show = spec.returnsShow ?? 'index';
    const chart = spec.view !== 'table';
    const gainChart = chart && show === 'gain';
    const benchmark = result?.benchmark ?? null;
    // The benchmark shows on the Index chart and in the table, never on Gain.
    const benchmarkShown = !gainChart && drawableBenchmark(benchmark);
    // The chart names the rates a line it draws is missing; the table, every rate a cell
    // needs, the money-weighted one's from the year before the range included.
    const missing = missingRates(series, benchmarkShown, chart ? 'drawn' : 'all');
    const seriesMissing = missingRates(series, false, 'drawn');
    // The line the chart draws the benchmark against.
    const anchor = benchmarkAnchor(series);
    // Its currency, for the picker: the drawn line's, else, before this spec's series
    // answers, the account's the report names or the reporting currency. The previous
    // spec's series, kept on screen while this one runs, is not the line to be drawn.
    const seriesCurrency = (query.isPlaceholderData ? undefined : anchor?.currencyCode)
        ?? (spec.accountIds?.length === 1 ? brokerages.find((a) => a.id === spec.accountIds![0])?.currencyCode : ledger?.currencyCode);

    return {
        ...base,
        canEdit,
        query,
        result,
        running,
        series,
        summary,
        sinceInception,
        interval,
        anyValues,
        noPoints,
        show,
        chart,
        gainChart,
        benchmark,
        benchmarkShown,
        missing,
        seriesMissing,
        anchor,
        seriesCurrency,
        /** What the chart says of a benchmark's history under it, or null. */
        historyNote: show === 'index' && benchmarkShown ? benchmarkHistoryNote(anchor, benchmark.symbol) : null,
        /** As its saved card says it (describeSpec, ADR-0118): its accounts, interval, range and benchmark. */
        subtitle: describeSpec(spec, names),
        /**
         * Its table as CSV, whichever view is on screen; a returns series has no transactions
         * behind it to list. Built from the answer to the range on screen (the read in flight
         * while a changed one runs), never the previous answer still drawn.
         */
        csv: {
            fileName: exportFileName(title, describeRange(spec)),
            build: async () => {
                const current = await queryClient.ensureQueryData(seriesQuery);
                return returnsTableCsv(nameGroupLines(current.series, accountsQuery.data), current.benchmark, sinceInception);
            },
        },
    };
}
