import { useQuery } from '@tanstack/react-query';

import { ExchangeRatesLink, MissingRateNote } from '@/components/ConversionNote';
import { Skeleton } from '@/components/ui/Skeleton';
import { fetchNetWorthReport, specToQuery } from '@/lib/api';
import { cn } from '@/lib/cn';

import { useHome } from '../../home/homeContext';
import type { TileReport } from '../../home/reportTiles';
import { OpenReportLink } from '../../home/widgets/OpenReportLink';
import { WidgetError, WidgetPanel } from '../../home/WidgetPanel';
import { kindSpecFromSearch } from '../kindSpecs';
import { rangeInSentence } from '../rangeWords';
import { rangeHasStart } from '../reportSpec';
import { NetWorthChart } from './NetWorthChart';

/**
 * The Net worth report on a home tile (ADR-0118, call 16): its chart, fitted to the
 * tile, for the report's own range and period. A tile opens nothing but its report
 * (ADR-0117 D1), so no point opens its balances here.
 */
export function NetWorthTile({ report, height }: { report: TileReport; height: string }) {
    const home = useHome();
    const spec = kindSpecFromSearch(report.spec);
    const hasStart = rangeHasStart(spec);
    const query = useQuery({
        queryKey: ['home', home.ledgerId, 'net-worth-report', specToQuery(spec), home.today],
        queryFn: () => fetchNetWorthReport(home.ledgerId, spec),
        enabled: hasStart,
    });
    const title = <>{report.name} <span className="font-normal text-text-muted">· {rangeInSentence(spec)}</span></>;
    const link = <OpenReportLink report={report} />;

    if (query.isError) {
        return <WidgetPanel title={title} link={link}><WidgetError what={report.name} error={query.error} onRetry={() => void query.refetch()} /></WidgetPanel>;
    }
    if (hasStart && !query.data) {
        return (
            <WidgetPanel title={title} link={link}>
                <div aria-busy="true" aria-label={`Loading ${report.name}`} className="p-4"><Skeleton className={height} /></div>
            </WidgetPanel>
        );
    }
    const result = query.data;
    const points = result?.points ?? [];
    const drawable = points.some((p) => !p.noHistory && p.netWorth !== null);
    const missing = points.flatMap((p) => (p.netWorth === null ? p.rateUnavailable : []));
    let body;
    if (!hasStart) {
        body = <p className="text-sm text-text-muted">Net worth needs a range with a start.</p>;
    } else if (!drawable && missing.length > 0) {
        body = <MissingRateNote missing={missing} ratesLink={<ExchangeRatesLink ledgerId={home.ledgerId} />} />;
    } else if (!drawable || result === undefined) {
        body = <p className="text-sm text-text-muted">Nothing in this range.</p>;
    } else {
        body = <NetWorthChart points={points} currency={result.currencyCode} today={home.today} bucket={spec.bucket} fit />;
    }
    return (
        <WidgetPanel title={title} link={link}>
            <div className="p-4">
                <div className={cn('flex flex-col', height)} data-report-tile-body>{body}</div>
            </div>
        </WidgetPanel>
    );
}
