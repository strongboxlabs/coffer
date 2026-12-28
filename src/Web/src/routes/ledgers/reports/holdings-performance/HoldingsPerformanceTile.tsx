import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import { ExchangeRatesLink, MissingRateNote } from '@/components/ConversionNote';
import { Skeleton } from '@/components/ui/Skeleton';
import { fetchHoldingsPerformance, specToQuery } from '@/lib/api';
import { cn } from '@/lib/cn';

import { useHome } from '../../home/homeContext';
import type { TileReport } from '../../home/reportTiles';
import { OpenReportLink } from '../../home/widgets/OpenReportLink';
import { WidgetError, WidgetPanel } from '../../home/WidgetPanel';
import { rangeInSentence } from '../rangeWords';
import { HoldingsPerformanceChart } from './HoldingsPerformanceChart';
import {
    drawnLines, hasNoDates, holdingsPerformanceSpecFromSearch, missingRates,
} from './holdingsPerformanceModel';

/**
 * The Holdings performance report on a home tile: the combined line of the holdings
 * together against the benchmark, for the report's own range, interval and filters,
 * fitted to the tile. No holding is ticked here (the ticks are a choice made in the
 * report, in the browser), so a tile draws those two lines. A tile opens nothing but
 * its report.
 */
export function HoldingsPerformanceTile({ report, height }: { report: TileReport; height: string }) {
    const home = useHome();
    const spec = holdingsPerformanceSpecFromSearch(report.spec);
    const query = useQuery({
        queryKey: ['home', home.ledgerId, 'holdings-performance', specToQuery(spec), home.today],
        queryFn: () => fetchHoldingsPerformance(home.ledgerId, spec),
    });
    const [lit, setLit] = useState<string | null>(null);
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
    const missing = missingRates(result);
    let body;
    if (hasNoDates(result)) {
        body = <p className="text-sm text-text-muted">Nothing in this range.</p>;
    } else if (result.holdings.length === 0) {
        body = <p className="text-sm text-text-muted">No holdings in this window.</p>;
    } else if (drawnLines(result, []).length === 0) {
        // Nothing to draw for a missing rate is not "nothing held": say which rate.
        body = missing.length > 0
            ? <MissingRateNote missing={missing} ratesLink={<ExchangeRatesLink ledgerId={home.ledgerId} />} />
            : <p className="text-sm text-text-muted">No holding has a value at a period end in this window.</p>;
    } else {
        body = <HoldingsPerformanceChart result={result} ticked={[]} lit={lit} onLit={setLit} fit />;
    }
    return (
        <WidgetPanel title={title} link={link}>
            <div className="p-4">
                <div className={cn('flex flex-col', height)} data-report-tile-body>{body}</div>
            </div>
        </WidgetPanel>
    );
}
