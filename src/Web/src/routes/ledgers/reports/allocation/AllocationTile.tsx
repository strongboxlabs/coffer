import { useQuery } from '@tanstack/react-query';

import { Skeleton } from '@/components/ui/Skeleton';
import { fetchAllocationReport, specToQuery } from '@/lib/api';
import { cn } from '@/lib/cn';

import { useHome } from '../../home/homeContext';
import type { TileReport } from '../../home/reportTiles';
import { OpenReportLink } from '../../home/widgets/OpenReportLink';
import { WidgetError, WidgetPanel } from '../../home/WidgetPanel';
import { asOfPhrase } from '../asOf';
import { kindSpecFromSearch } from '../kindSpecs';
import { AllocationChart } from './AllocationChart';
import { allocationGrouping, chartLabel } from './allocationLabels';
import { rankedBuckets } from './allocationModel';
import { AllocationNotes } from './AllocationNotes';

/**
 * The Asset allocation report on a home tile (ADR-0118, call 16): its bars, fitted to
 * the tile, on the report's own date and grouping, with the cash note. A tile opens
 * nothing but its report (ADR-0117 D1), so no bar opens its holdings here.
 */
export function AllocationTile({ report, height }: { report: TileReport; height: string }) {
    const home = useHome();
    const spec = kindSpecFromSearch(report.spec);
    const grouping = allocationGrouping(spec.grouping);
    const query = useQuery({
        queryKey: ['home', home.ledgerId, 'allocation-report', specToQuery(spec), home.today],
        queryFn: () => fetchAllocationReport(home.ledgerId, spec),
    });
    const title = <>{report.name} <span className="font-normal text-text-muted">· {asOfPhrase(spec.asOf, home.today)}</span></>;
    const link = <OpenReportLink report={report} />;

    if (query.isError) {
        return <WidgetPanel title={title} link={link}><WidgetError what={report.name} error={query.error} onRetry={() => void query.refetch()} /></WidgetPanel>;
    }
    if (!query.data) {
        return (
            <WidgetPanel title={title} link={link}>
                <div aria-busy="true" aria-label={`Loading ${report.name}`} className="p-4"><Skeleton className={height} /></div>
            </WidgetPanel>
        );
    }
    const result = query.data;
    const rows = rankedBuckets(result);
    return (
        <WidgetPanel title={title} link={link}>
            <div className="p-4">
                <div className={cn('flex flex-col gap-2 overflow-hidden', height)} data-report-tile-body>
                    {rows.length === 0 ? (
                        <p className="text-sm text-text-muted">Nothing was held on {result.asOf.slice(0, 10)}.</p>
                    ) : (
                        <>
                            <AllocationChart rows={rows} grouping={grouping} missing={result.rateUnavailable} label={chartLabel(grouping)} fit />
                            <AllocationNotes ledgerId={home.ledgerId} result={result} grouping={grouping} />
                        </>
                    )}
                </div>
            </div>
        </WidgetPanel>
    );
}
