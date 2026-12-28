import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';

import { fetchGains } from '@/lib/api';
import type { RateUnavailable } from '@/lib/types';
import type { GainsResult, ReportGrouping } from '@/types/report';

import { GAINS_REPORT_NAME } from '../catalog';
import { kindSpecFromSearch } from '../kindSpecs';
import { describeRange } from '../rangeModel';
import { rangeInSentence } from '../rangeWords';
import { exportFileName } from '../reportExport';
import { useKindReportBase, useRequestDrill } from '../useKindReportBase';
import { gainsTableCsv, hasSales, type GainsFigureTarget } from './gainsModel';

/** Every rate a figure needed and the ledger lacks, each pair and day once. */
export function gainsMissingRates(result: GainsResult): RateUnavailable[] {
    const all = [
        ...(result.rateUnavailable ?? []),
        ...result.groupTotals.flatMap((g) => g.rateUnavailable ?? []),
        ...result.rows.flatMap((r) => r.rateUnavailable ?? []),
        ...result.periodTotals.flatMap((p) => p.rateUnavailable ?? []),
    ];
    const seen = new Set<string>();
    return all.filter((m) => {
        const key = `${m.fromCurrency}\u0000${m.toCurrency}\u0000${m.date}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}

/**
 * The Capital gains report's page model (ADR-0118 D8): its spec and controls' patch, the
 * answer to the question on screen, the figure whose sales are open, and the table as CSV.
 * The desktop view and the phone's page both draw from it.
 *
 * The figure whose sales are open belongs to the question that drew it: any change to
 * the report closes it.
 */
export function useGainsReport() {
    const base = useKindReportBase({
        kind: 'gains', readSpec: kindSpecFromSearch, defaultName: GAINS_REPORT_NAME, securities: true,
    });
    const { ledgerId, spec, title, requestKey, gone } = base;
    const queryClient = useQueryClient();
    const grouping: ReportGrouping = spec.grouping ?? 'Security';

    const gainsQuery = {
        queryKey: ['gains-report', ledgerId, requestKey],
        queryFn: () => fetchGains(ledgerId, spec),
    };
    const query = useQuery({ ...gainsQuery, placeholderData: keepPreviousData });

    const { drilled, open, close } = useRequestDrill<GainsFigureTarget>(requestKey);

    const result = query.data;

    return {
        ...base,
        grouping,
        query,
        result,
        running: query.isPending || query.isPlaceholderData,
        drilled,
        openDrill: open,
        closeDrill: close,
        /** The range in a sentence, for the sales panel's heading. */
        rangeWords: rangeInSentence(spec),
        empty: result === undefined || !hasSales(result),
        emptyText: gone ?? 'No sales in this range. Widen the range, or change the filters.',
        missing: result ? gainsMissingRates(result) : [],
        /** The table as CSV, built from the answer to the question on screen. */
        csv: {
            fileName: exportFileName(title, describeRange(spec)),
            build: async () => gainsTableCsv(await queryClient.ensureQueryData(gainsQuery), grouping),
        },
    };
}
