import { useQuery } from '@tanstack/react-query';

import { Skeleton } from '@/components/ui/Skeleton';
import { fetchGains, specToQuery } from '@/lib/api';
import { cn } from '@/lib/cn';
import { NO_RATE_LABEL } from '@/lib/conversion';
import { formatSignedChange } from '@/lib/money';

import { NoRate } from '../../home/Money';
import { useHome } from '../../home/homeContext';
import type { TileReport } from '../../home/reportTiles';
import { OpenReportLink } from '../../home/widgets/OpenReportLink';
import { WidgetError, WidgetPanel } from '../../home/WidgetPanel';
import { kindSpecFromSearch } from '../kindSpecs';
import { rangeInSentence } from '../rangeWords';

/**
 * The Capital gains report on a home tile (ADR-0118, call 16): its total gain over its
 * range, and the short- and long-term parts of it, the server's figures. Gains and
 * losses are plain text, as on the report. A tile opens nothing but its report
 * (ADR-0117 D1).
 */
export function GainsTile({ report, height }: { report: TileReport; height: string }) {
    const home = useHome();
    const spec = kindSpecFromSearch(report.spec);
    const query = useQuery({
        queryKey: ['home', home.ledgerId, 'gains-report', specToQuery(spec), home.today],
        queryFn: () => fetchGains(home.ledgerId, spec),
    });
    const title = <>{report.name} <span className="font-normal text-text-muted">· {rangeInSentence(spec)}</span></>;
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
    const c = result.currencyCode;
    const missing = result.rateUnavailable ?? [];
    const { gain, shortTerm, longTerm } = result.total;
    const signed = (amount: number | null) => (amount === null ? NO_RATE_LABEL : formatSignedChange(amount, c));
    return (
        <WidgetPanel title={title} link={link}>
            <div className="p-4">
                <div className={cn('flex flex-col gap-1', height)} data-report-tile-body>
                    {result.groupTotals.length === 0 ? (
                        <p className="text-sm text-text-muted">No sales in this range.</p>
                    ) : (
                        <>
                            <span className="text-xs text-text-muted">Total gain</span>
                            {gain === null ? (
                                <NoRate missing={missing} className="block text-xl" />
                            ) : (
                                <span className="block font-mono text-xl font-semibold tabular-nums text-text">{formatSignedChange(gain, c)}</span>
                            )}
                            <span className="mt-1 text-xs text-text-muted">
                                {`Short-term ${signed(shortTerm)} · long-term ${signed(longTerm)}`}
                            </span>
                        </>
                    )}
                </div>
            </div>
        </WidgetPanel>
    );
}
