import { useQuery } from '@tanstack/react-query';

import { ExchangeRatesLink, MissingRateNote } from '@/components/ConversionNote';
import { Skeleton } from '@/components/ui/Skeleton';
import { fetchInvestmentIncome, specToQuery } from '@/lib/api';
import { cn } from '@/lib/cn';

import { Money } from '../../home/Money';
import { useHome } from '../../home/homeContext';
import type { TileReport } from '../../home/reportTiles';
import { OpenReportLink } from '../../home/widgets/OpenReportLink';
import { WidgetError, WidgetPanel } from '../../home/WidgetPanel';
import { kindSpecFromSearch } from '../kindSpecs';
import { rangeInSentence } from '../rangeWords';
import { ReportChart } from '../ReportChart';
import { crossCurrencyChartText, currencyRules } from '../reportCurrency';
import { periodsOf } from '../reportPeriods';
import { chartRowsOf, pivot } from '../reportPivot';
import { NO_SYSTEM_IDS, useChartSystemIds } from '../useChartSystemIds';
import { drawnSpec } from './incomeModel';

/**
 * The Investment income report on a home tile (ADR-0118, call 16): its chart, fitted
 * to the tile, for the report's own range, period and grouping: stacked bars over the
 * periods, or with no period a ranking with the server's total under it. A tile opens
 * nothing but its report (ADR-0117 D1), so no segment opens its lines here.
 */
export function IncomeTile({ report, height }: { report: TileReport; height: string }) {
    const home = useHome();
    const spec = kindSpecFromSearch(report.spec);
    const drawn = drawnSpec(spec);
    const query = useQuery({
        queryKey: ['home', home.ledgerId, 'investment-income-report', specToQuery(spec), home.today],
        queryFn: () => fetchInvestmentIncome(home.ledgerId, spec),
    });
    // A category chart waits for the ledger's Uncategorized, as Reports' does.
    const categoryChart = drawn.groupBy === 'Category';
    const systemIds = useChartSystemIds(home.ledgerId, categoryChart);
    const title = <>{report.name} <span className="font-normal text-text-muted">· {rangeInSentence(spec)}</span></>;
    const link = <OpenReportLink report={report} />;

    if (query.isError) {
        return <WidgetPanel title={title} link={link}><WidgetError what={report.name} error={query.error} onRetry={() => void query.refetch()} /></WidgetPanel>;
    }
    if (!query.data || (categoryChart && systemIds === null)) {
        return (
            <WidgetPanel title={title} link={link}>
                <div aria-busy="true" aria-label={`Loading ${report.name}`} className="p-4"><Skeleton className={height} /></div>
            </WidgetPanel>
        );
    }

    const result = query.data;
    const periods = periodsOf(result.rows, spec.bucket, result.fromUtc, result.toUtc);
    const rows = pivot(result.rows, result);
    const { missing, crossCurrency } = currencyRules(result, drawn);
    const chartRows = missing.length > 0 || crossCurrency !== null ? null : chartRowsOf(rows);
    const ranked = spec.bucket === 'None';

    let body;
    if (rows.length === 0) {
        body = <p className="text-sm text-text-muted">No investment income in this range.</p>;
    } else if (crossCurrency !== null) {
        body = <p className="text-xs text-text-muted">{crossCurrencyChartText(crossCurrency, result.currencyCode)}</p>;
    } else if (chartRows === null) {
        body = <MissingRateNote missing={missing} ratesLink={<ExchangeRatesLink ledgerId={home.ledgerId} />} />;
    } else {
        body = (
            <div className="flex h-full min-h-0 flex-col">
                <div className="min-h-0 flex-1">
                    <ReportChart
                        rows={chartRows}
                        periods={periods}
                        bucketed={!ranked}
                        stack="stacked"
                        currency={result.currencyCode}
                        groupBy={drawn.groupBy}
                        systemCategoryIds={systemIds ?? NO_SYSTEM_IDS}
                        periodTotals={result.periodTotals}
                        total={result.total}
                        fit
                    />
                </div>
                {ranked ? (
                    // A ranking names each group beside its bar; the server's total
                    // sits under them, never a sum of the bars.
                    <div className="mt-2 flex shrink-0 items-baseline justify-between gap-3 border-t border-border pt-2 text-xs">
                        <span className="text-text-muted">Total</span>
                        <Money amount={result.total} currency={result.currencyCode} tone="fixed" rateUnavailable={result.rateUnavailable} />
                    </div>
                ) : null}
            </div>
        );
    }
    return (
        <WidgetPanel title={title} link={link}>
            <div className="p-4">
                <div className={cn('flex flex-col', height)} data-report-tile-body>{body}</div>
            </div>
        </WidgetPanel>
    );
}
