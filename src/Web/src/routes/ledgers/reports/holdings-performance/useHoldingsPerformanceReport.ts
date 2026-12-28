import { useState } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';

import { fetchHoldingsPerformance } from '@/lib/api';
import { useLedgerRole } from '@/lib/useLedgerRole';
import type { HoldingsPerformanceResult } from '@/types/report';

import { HOLDINGS_PERFORMANCE_REPORT_NAME } from '../catalog';
import { describeRange } from '../rangeModel';
import { exportFileName } from '../reportExport';
import { activeFilterCount } from '../reportFilters';
import { useKindReportBase } from '../useKindReportBase';
import {
    benchmarkFootnote, drawnLines, hasNoDates, holdingsPerformanceCsv, holdingsPerformanceSpecFromSearch, missingRates,
    plottableIds, tickedIn,
} from './holdingsPerformanceModel';

/** What the server's count of hidden securities (ADR-0127 D13) says when no holding is left. */
export function hiddenInactiveMessage(count: number): string {
    return `${count === 1 ? '1 inactive security is' : `${count} inactive securities are`} hidden. `
        + 'Tick Show inactive securities to list them.';
}

/**
 * The lines a result draws for the holdings ticked (none by default): the combined line,
 * each ticked holding that has a value, and the benchmark while it is the ledger's. With
 * nothing ticked, which is all the phone ever has (plot ticks are desktop-only), it is the
 * combined line and the benchmark: the desktop's own default drawing.
 */
export function plottedLines(result: HoldingsPerformanceResult, ticked: ReadonlySet<string> = new Set()) {
    const plotted = tickedIn(result, ticked);
    return { plotted, lines: drawnLines(result, plotted) };
}

/**
 * The Holdings performance report's page model: its spec and controls' patch, the answer
 * to the question on screen, which holdings the chart plots, the lines it then draws, the
 * notes under the table, and the table as CSV. The desktop view and the phone's page both
 * draw from it.
 *
 * WHICH HOLDINGS THE CHART DRAWS IS NOT IN THE SPEC: the server returns every holding's
 * line on every request, and the row checkboxes only choose among them, in the browser
 * (nothing ticked by default; not saved, not in the URL, not sent). A reader who never
 * ticks (the phone's) gets the combined line and the benchmark, as the desktop draws
 * them with nothing ticked.
 *
 * Every figure comes from the server. The browser draws, formats and labels them; it
 * sums, chains and annualises nothing.
 */
export function useHoldingsPerformanceReport() {
    const base = useKindReportBase({
        kind: 'holdings-performance',
        readSpec: holdingsPerformanceSpecFromSearch,
        defaultName: HOLDINGS_PERFORMANCE_REPORT_NAME,
        securities: true,
    });
    const { ledgerId, spec, title, requestKey, gone, accountsQuery } = base;
    const queryClient = useQueryClient();

    const reportQuery = {
        queryKey: ['holdings-performance', ledgerId, requestKey],
        queryFn: () => fetchHoldingsPerformance(ledgerId, spec),
    };
    const query = useQuery({
        ...reportQuery,
        // Changing a control keeps the bar in place while the body says Running.
        placeholderData: keepPreviousData,
    });
    const { ledger, canEdit } = useLedgerRole(ledgerId);

    // The holdings whose lines the chart draws: the reader's, in this browser only.
    const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set());

    const result = query.data;
    const running = query.isPending || query.isPlaceholderData;
    const brokerages = (accountsQuery.data ?? []).filter((a) => a.accountType === 'investment');
    // The currency the picker's benchmark must convert into: the result's, else, before
    // this spec answers, the one account's the report names or the reporting currency.
    // The previous spec's result, kept on screen while this one runs, is not it.
    const seriesCurrency = (query.isPlaceholderData ? undefined : result?.currencyCode)
        ?? (spec.accountIds?.length === 1 ? brokerages.find((a) => a.id === spec.accountIds![0])?.currencyCode : ledger?.currencyCode);

    const plottable = result ? plottableIds(result) : [];
    const { plotted, lines } = result ? plottedLines(result, ticked) : { plotted: [], lines: [] };
    const toggle = (securityId: string) => setTicked((prev) => {
        const next = new Set(prev);
        if (!next.delete(securityId)) next.add(securityId);
        return next;
    });
    const toggleAll = () => setTicked(plotted.length === plottable.length ? new Set() : new Set(plottable));
    const clearTicks = () => setTicked(new Set());

    const un = result?.unattributed;
    // The server says what the box hid when it left no holding (hiddenInactive, absent
    // otherwise); the browser guesses nothing.
    const hidden = result?.hiddenInactive ?? 0;

    return {
        ...base,
        showInactive: spec.showInactive !== false,
        canEdit,
        query,
        result,
        running,
        seriesCurrency,
        ticked,
        plottable,
        plotted,
        toggle,
        toggleAll,
        clearTicks,
        /** The lines the chart draws, for the holdings ticked: none ticked is the combined line and the benchmark. */
        lines,
        anyLine: lines.length > 0,
        benchmark: result?.benchmark ?? null,
        missing: result ? missingRates(result) : [],
        unattributed: un,
        unattributedShown: un !== undefined && ((un.income ?? 0) !== 0 || (un.fees ?? 0) !== 0 || un.rateUnavailable.length > 0),
        benchNote: result ? benchmarkFootnote(result.benchmark ?? null, result.currencyCode) : null,
        hidden,
        /** The range holds no period end at all. */
        noDates: result === undefined || hasNoDates(result),
        /** The window holds no holding, and the sentence that says why. */
        noHoldings: result !== undefined && result.holdings.length === 0,
        noHoldingsText: gone ?? (hidden > 0
            ? hiddenInactiveMessage(hidden)
            : activeFilterCount(spec) > 0
                ? 'No holding in this window matches the filters. Widen the window, or change the filters.'
                : 'Holdings performance needs shares held in an investment account. Widen the window, or choose Since inception.'),
        /**
         * Its table as CSV, built from the answer to the question on screen (the read in flight
         * while a changed one runs), never the previous answer still drawn. The ticks are no part of it.
         */
        csv: {
            fileName: exportFileName(title, describeRange(spec)),
            build: async () => holdingsPerformanceCsv(await queryClient.ensureQueryData(reportQuery)),
        },
    };
}
