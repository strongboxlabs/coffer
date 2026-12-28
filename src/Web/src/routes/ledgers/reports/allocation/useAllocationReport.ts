import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';

import { fetchAllocationReport } from '@/lib/api';
import type { AllocationRow } from '@/lib/types';

import { resolveAsOf } from '../asOf';
import { ALLOCATION_REPORT_NAME } from '../catalog';
import { kindSpecFromSearch } from '../kindSpecs';
import { exportFileName } from '../reportExport';
import { useKindReportBase, useRequestDrill } from '../useKindReportBase';
import { allocationGrouping } from './allocationLabels';
import { allocationTableCsv, bucketKey, rankedBuckets } from './allocationModel';

/**
 * The Asset allocation report's page model (ADR-0118 D7): its spec and controls' patch,
 * the answer to the question on screen, the ranked buckets, the bucket whose holdings are
 * open, and the table as CSV. The desktop view and the phone's page both draw from it.
 *
 * The bucket whose holdings are open belongs to the question that drew it: a change of
 * date, grouping or accounts closes it; Table or Chart keeps it.
 */
export function useAllocationReport() {
    const base = useKindReportBase({
        kind: 'allocation', readSpec: kindSpecFromSearch, defaultName: ALLOCATION_REPORT_NAME,
    });
    const { ledgerId, spec, title, today, requestKey, gone } = base;
    const queryClient = useQueryClient();
    const grouping = allocationGrouping(spec.grouping);

    const allocationQuery = {
        queryKey: ['allocation-report', ledgerId, requestKey],
        queryFn: () => fetchAllocationReport(ledgerId, spec),
    };
    const query = useQuery({ ...allocationQuery, placeholderData: keepPreviousData });

    const { drilled, open, close } = useRequestDrill<AllocationRow>(requestKey);

    const result = query.data;
    const asOfDay = resolveAsOf(spec.asOf, today);
    const rows = result ? rankedBuckets(result) : [];

    return {
        ...base,
        grouping,
        /** Chart over the table, or the table alone. */
        chart: spec.view === 'chart',
        query,
        result,
        running: query.isPending || query.isPlaceholderData,
        asOfDay,
        rows,
        drilled,
        /** The key the chart and the table mark the open bucket by. */
        drilledKey: drilled === null ? null : bucketKey(drilled),
        openDrill: open,
        closeDrill: close,
        /** The day the open bucket's holdings are read for: the server's, else the spec's. */
        holdingsAsOf: result?.asOf.slice(0, 10) ?? asOfDay,
        empty: result === undefined || rows.length === 0,
        emptyText: gone ?? `Nothing was held on ${asOfDay}.`,
        /** The table as CSV whichever view is on screen, built from the answer to the question on screen. */
        csv: {
            fileName: exportFileName(title, asOfDay),
            build: async () => allocationTableCsv(await queryClient.ensureQueryData(allocationQuery), grouping),
        },
    };
}
