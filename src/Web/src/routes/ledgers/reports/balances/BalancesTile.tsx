import { useQuery } from '@tanstack/react-query';

import { Skeleton } from '@/components/ui/Skeleton';
import { fetchBalances, specToQuery } from '@/lib/api';
import { cn } from '@/lib/cn';

import { Money } from '../../home/Money';
import { useHome } from '../../home/homeContext';
import type { TileReport } from '../../home/reportTiles';
import { OpenReportLink } from '../../home/widgets/OpenReportLink';
import { WidgetError, WidgetPanel } from '../../home/WidgetPanel';
import { asOfPhrase } from '../asOf';
import { kindSpecFromSearch } from '../kindSpecs';
import { notCountedSentence } from './balancesModel';

/**
 * The Account balances report on a home tile (ADR-0118, call 16): its net worth on
 * its date, the server's figure, and which accounts that leaves out. A tile opens
 * nothing but its report (ADR-0117 D1).
 */
export function BalancesTile({ report, height }: { report: TileReport; height: string }) {
    const home = useHome();
    const spec = kindSpecFromSearch(report.spec);
    const query = useQuery({
        queryKey: ['home', home.ledgerId, 'balances-report', specToQuery(spec), home.today],
        queryFn: () => fetchBalances(home.ledgerId, spec),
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
    const left = notCountedSentence(result.excludedAccounts);
    return (
        <WidgetPanel title={title} link={link}>
            <div className="p-4">
                <div className={cn('flex flex-col gap-1', height)} data-report-tile-body>
                    <span className="text-xs text-text-muted">Net worth on {result.asOf}</span>
                    <Money amount={result.netWorth} currency={result.currencyCode} tone="fixed" rateUnavailable={result.rateUnavailable} className="block text-xl" />
                    {left !== null ? <p className="text-xs text-text-muted">{left}</p> : null}
                </div>
            </div>
        </WidgetPanel>
    );
}
