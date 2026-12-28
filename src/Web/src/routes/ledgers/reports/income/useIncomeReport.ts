import { useMemo } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';

import { fetchInvestmentIncome, fetchInvestmentIncomeLinesCsv } from '@/lib/api';
import type { ReportGrouping } from '@/types/report';

import { INCOME_REPORT_NAME } from '../catalog';
import { kindSpecFromSearch } from '../kindSpecs';
import { describeRange } from '../rangeModel';
import { currencyRules } from '../reportCurrency';
import type { DrillTarget } from '../reportDrill';
import { exportFileName } from '../reportExport';
import { activeFilterCount } from '../reportFilters';
import { periodsOf } from '../reportPeriods';
import { chartRowsOf, pivot } from '../reportPivot';
import { useChartSystemIds } from '../useChartSystemIds';
import { useKindReportBase, useRequestDrill } from '../useKindReportBase';
import { drawnSpec, incomeTableCsv, periodsNote } from './incomeModel';

/**
 * The Investment income report's page model (ADR-0118 D9): its spec and controls' patch,
 * the answer to the question on screen drawn in the aggregation's shape (table rows,
 * periods, stacked-bar rows), the figure whose lines are open, the currency rules that
 * withhold the chart, and the two CSV exports. The desktop view and the phone's page both
 * draw from it.
 *
 * The figure whose lines are open belongs to the question that drew it: any change to
 * the report closes it; Table or Chart keeps it.
 */
export function useIncomeReport() {
    const base = useKindReportBase({
        kind: 'investment-income', readSpec: kindSpecFromSearch, defaultName: INCOME_REPORT_NAME, securities: true,
    });
    const { ledgerId, spec, title, requestKey, gone } = base;
    const queryClient = useQueryClient();
    const drawn = useMemo(() => drawnSpec(spec), [spec]);
    const grouping: ReportGrouping = spec.grouping ?? 'Category';
    const chart = spec.view === 'chart';

    const incomeQuery = {
        queryKey: ['investment-income-report', ledgerId, requestKey],
        queryFn: () => fetchInvestmentIncome(ledgerId, spec),
    };
    const query = useQuery({ ...incomeQuery, placeholderData: keepPreviousData });
    // A category chart waits for the ledger's Uncategorized, and never recolours a
    // series once drawn (useChartSystemIds), as the aggregation's does.
    const categoryChart = chart && grouping === 'Category';
    const systemIds = useChartSystemIds(ledgerId, categoryChart);

    const { drilled, open, close } = useRequestDrill<DrillTarget>(requestKey);

    const result = query.data;
    const running = query.isPending || query.isPlaceholderData
        || (categoryChart && systemIds === null && !query.isError);
    const currency = result?.currencyCode ?? null;
    const periods = result ? periodsOf(result.rows, spec.bucket, result.fromUtc, result.toUtc) : [];
    const rows = result ? pivot(result.rows, result) : [];
    // Brokerages in their own currencies, or a figure with a missing rate: no chart
    // (ADR-0114 D7, D9), as the aggregation's.
    const { missing, crossCurrency, chartWithheld } = currencyRules(result, drawn);
    const chartRows = (result && chart && !chartWithheld ? chartRowsOf(rows) : null) ?? [];
    const linesFile = exportFileName(title, describeRange(spec), 'transactions');

    return {
        ...base,
        /** The spec as the aggregation's table and chart draw it. */
        drawn,
        grouping,
        chart,
        query,
        systemIds,
        result,
        running,
        currency,
        periods,
        rows,
        missing,
        crossCurrency,
        chartWithheld,
        chartRows,
        /** What the table says under it about its periods, or null. */
        note: result ? periodsNote(spec, result) : null,
        drilled,
        openDrill: open,
        closeDrill: close,
        empty: result === undefined || rows.length === 0,
        emptyText: gone ?? (activeFilterCount(spec) > 0
            ? 'No investment income in this range matches the filters. Widen the range, or change the filters.'
            : 'No investment income in this range. Widen the range.'),
        /** The table as CSV, built from the answer to the question on screen. */
        csv: {
            fileName: exportFileName(title, describeRange(spec)),
            build: async () => {
                const answer = await queryClient.ensureQueryData(incomeQuery);
                return incomeTableCsv(answer, grouping, periodsOf(answer.rows, spec.bucket, answer.fromUtc, answer.toUtc));
            },
        },
        /** Every income line of the report as the server's file (ADR-0118, call 17). */
        serverCsv: {
            label: 'Transactions as CSV',
            fileName: linesFile,
            fetch: () => fetchInvestmentIncomeLinesCsv(ledgerId, spec, null, linesFile),
        },
    };
}
