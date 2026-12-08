import { useQuery } from '@tanstack/react-query';

import { Skeleton } from '@/components/ui/Skeleton';
import { fetchPortfolio, specToQuery } from '@/lib/api';
import { cn } from '@/lib/cn';
import { atDisplayPrecision, formatSignedChange } from '@/lib/money';

import { Money, NoRate } from '../../home/Money';
import { useHome } from '../../home/homeContext';
import type { TileReport } from '../../home/reportTiles';
import { OpenReportLink } from '../../home/widgets/OpenReportLink';
import { WidgetError, WidgetPanel } from '../../home/WidgetPanel';
import { asOfPhrase } from '../asOf';
import { kindSpecFromSearch } from '../kindSpecs';
import { formatChangePercent } from '../reportTableModel';

/**
 * The Portfolio report on a home tile (ADR-0118, call 16): its total value on its
 * date and the unrealized gain with its percent of cost, the server's figures. A tile
 * opens nothing but its report (ADR-0117 D1).
 */
export function PortfolioTile({ report, height }: { report: TileReport; height: string }) {
    const home = useHome();
    const spec = kindSpecFromSearch(report.spec);
    const query = useQuery({
        queryKey: ['home', home.ledgerId, 'portfolio-report', specToQuery(spec), home.today],
        queryFn: () => fetchPortfolio(home.ledgerId, spec),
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
    const c = result.currencyCode;
    const missing = result.rateUnavailable ?? [];
    const gain = result.total.unrealizedGain;
    const percent = result.total.gainPercent;
    return (
        <WidgetPanel title={title} link={link}>
            <div className="p-4">
                <div className={cn('flex flex-col gap-1', height)} data-report-tile-body>
                    <span className="text-xs text-text-muted">Value on {result.asOf}</span>
                    <Money amount={result.total.value} currency={c} tone="fixed" rateUnavailable={missing} className="block text-xl" />
                    <span className="mt-2 text-xs text-text-muted">Unrealized gain</span>
                    <span className="flex items-baseline gap-2">
                        {gain === null ? (
                            <NoRate missing={missing} className="text-base" />
                        ) : (
                            <span className={cn('font-mono text-base font-semibold tabular-nums', atDisplayPrecision(gain, c) < 0 ? 'text-state-danger' : 'text-text')}>
                                {formatSignedChange(gain, c)}
                            </span>
                        )}
                        {percent === null ? null : (
                            <span className={cn('font-mono text-xs tabular-nums', percent < 0 ? 'text-state-danger' : 'text-text-muted')}>
                                {formatChangePercent(percent)}
                            </span>
                        )}
                    </span>
                </div>
            </div>
        </WidgetPanel>
    );
}
