import { useMemo, type ReactNode } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';

import { NO_RATE_LABEL } from '@/lib/conversion';
import { fetchAllGainSales, fetchGainSales, gainsDrillQuery } from '@/lib/api';
import { formatCurrency, formatShares, formatSignedChange } from '@/lib/money';
import type { RateUnavailable } from '@/lib/types';
import type { GainsFigures, ReportSpec } from '@/types/report';

import { NoRate } from '../../home/Money';
import {
    GAINS_FIGURE_WORDS, gainSalesCsv, isGainColumn, lotTermWord, saleTermLabel, salesCount, type GainsFigureTarget,
} from '../gains/gainsModel';
import { exportFileName } from '../reportExport';
import { DRILL_DATE } from './drillCardText';
import { DrillLineCard } from './DrillLineCard';
import { DrillState, InvestmentDrillSheet } from './InvestmentDrillSheet';

/** A count as the reader's locale groups its thousands. */
const COUNT = new Intl.NumberFormat();

/**
 * The sales behind a Capital gains figure as a phone sheet (ADR-0135): the desktop panel's own read
 * (`/reports/gains/sales`, computed by the code that computed the figure, so the Total is the tapped figure),
 * a card per sale, newest first (sold on and term over the security, with the brokerage and shares under
 * it, then proceeds, cost and gain in one row, and the lots it sold from as a line each), a Total card, Load more a page of 100 at a time, and the count and
 * Export CSV in the footer. Export CSV reads every page. Gains and losses are plain text, as in the table.
 */
export function SalesDrillSheet({ ledgerId, spec, target, reportName, rangeWords, onClose }: {
    ledgerId: string;
    /** The report's spec: the drill's question is the report's. */
    spec: ReportSpec;
    target: GainsFigureTarget;
    /** The report's name, for the file's. */
    reportName: string;
    /** The report's range inside a sentence: "year to date". */
    rangeWords: string;
    onClose: () => void;
}) {
    const drillKey = gainsDrillQuery(spec, target.drill).toString();
    // A page at a time; the count and total are every sale's.
    const query = useInfiniteQuery({
        queryKey: ['gain-sales', ledgerId, drillKey],
        initialPageParam: 0,
        queryFn: ({ pageParam }) => fetchGainSales(ledgerId, spec, target.drill, pageParam),
        getNextPageParam: (last) => (last.hasMore ? last.offset + last.sales.length : undefined),
    });
    const first = query.data?.pages[0];
    const sales = useMemo(() => query.data?.pages.flatMap((p) => p.sales) ?? [], [query.data]);
    const result = first === undefined ? undefined : { ...first, sales };
    const figureWords = GAINS_FIGURE_WORDS[target.column];
    // A period's row names its period already: "2026-Q3 · proceeds".
    const title = target.drill.group.by === 'total' && target.drill.period !== null
        ? `${target.name} · ${figureWords}`
        : `${target.name} · ${figureWords}, ${target.drill.period ?? rangeWords}`;
    const c = result?.currencyCode ?? '';
    const missing: readonly RateUnavailable[] = result?.rateUnavailable ?? [];
    const money = (amount: number | null, currency: string, rates: readonly RateUnavailable[]): ReactNode =>
        (amount === null ? <NoRate missing={rates} /> : formatCurrency(amount, currency));
    const gain = (amount: number | null, currency: string, rates: readonly RateUnavailable[]): ReactNode =>
        (amount === null ? <NoRate missing={rates} /> : formatSignedChange(amount, currency));
    const clicked = (f: GainsFigures): string => {
        const amount = f[target.column];
        if (amount === null) return NO_RATE_LABEL;
        return isGainColumn(target.column) ? formatSignedChange(amount, c) : formatCurrency(amount, c);
    };

    return (
        <InvestmentDrillSheet
            title={title}
            subtitle={result === undefined ? undefined : `${salesCount(result.count)} · ${clicked(result.total)}`}
            onClose={onClose}
            more={query.hasNextPage ? { pending: query.isFetchingNextPage, onLoad: () => void query.fetchNextPage() } : undefined}
            count={result === undefined ? undefined
                : query.hasNextPage ? `Showing ${COUNT.format(result.sales.length)} of ${COUNT.format(result.count)}`
                    : `Showing all ${COUNT.format(result.sales.length)}`}
            exportCsv={result === undefined ? undefined : {
                fileName: exportFileName(reportName, `${target.name} ${target.drill.period ?? rangeWords}`, 'sales'),
                // Every sale, read page after page, not only the pages shown.
                build: async () => gainSalesCsv(await fetchAllGainSales(ledgerId, spec, target.drill)),
                failure: 'Could not export these sales.',
            }}
        >
            {query.isError || result === undefined ? (
                <DrillState failed={query.isError} error={query.error} fallback="Could not read the sales." waiting="Reading the sales…" />
            ) : result.sales.length === 0 ? (
                <p className="text-sm text-text-muted">No sales make up this figure.</p>
            ) : (
                <>
                    {result.sales.map((s) => {
                        const rates = s.rateUnavailable && s.rateUnavailable.length > 0 ? s.rateUnavailable : missing;
                        return (
                            <DrillLineCard
                                key={s.sellLegId}
                                heading={<><span className="text-text-muted">Sold </span><span className={DRILL_DATE}>{s.soldOn}</span></>}
                                aside={saleTermLabel(s.term)}
                                title={s.securityName}
                                detail={`${s.accountName} · ${formatShares(s.quantity)} shares`}
                                cells={[
                                    { label: 'Proceeds', value: money(s.figures.proceeds, s.currencyCode, rates) },
                                    { label: 'Cost', value: money(s.figures.cost, s.currencyCode, rates) },
                                    { label: 'Gain', value: gain(s.figures.gain, s.currencyCode, rates) },
                                ]}
                                footnote={s.lots.map((lot, i) => (
                                    <span key={`${lot.acquiredOn}:${i}`} className="block">
                                        Lot acquired {lot.acquiredOn} · {formatShares(lot.quantity)} shares · cost{' '}
                                        {lot.cost === null ? NO_RATE_LABEL : formatCurrency(lot.cost, s.currencyCode)} · {lotTermWord(lot.term)}
                                    </span>
                                ))}
                            />
                        );
                    })}
                    <DrillLineCard
                        total
                        heading="Total"
                        cells={[
                            { label: 'Proceeds', value: money(result.total.proceeds, c, missing) },
                            { label: 'Cost', value: money(result.total.cost, c, missing) },
                            { label: 'Gain', value: gain(result.total.gain, c, missing) },
                        ]}
                    />
                </>
            )}
        </InvestmentDrillSheet>
    );
}
