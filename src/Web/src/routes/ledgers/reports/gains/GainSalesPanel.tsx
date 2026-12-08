import { Fragment, useMemo, type ReactNode } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';

import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/cn';
import { NO_RATE_LABEL } from '@/lib/conversion';
import { errorMessage } from '@/lib/errorMessage';
import { fetchAllGainSales, fetchGainSales, gainsDrillQuery } from '@/lib/api';
import { formatCurrency, formatShares, formatSignedChange } from '@/lib/money';
import type { RateUnavailable } from '@/lib/types';
import type { GainsFigures, ReportSpec } from '@/types/report';

import { NoRate } from '../../home/Money';
import { exportFileName } from '../reportExport';
import { ReportSidePanel } from '../ReportSidePanel';
import {
    GAINS_FIGURE_WORDS, gainSalesCsv, isGainColumn, lotTermWord, saleTermLabel, salesCount, type GainsFigureTarget,
} from './gainsModel';

/** A count as the reader's locale groups its thousands. */
const COUNT = new Intl.NumberFormat();

const HEAD = 'sticky top-0 z-10 border-b border-border bg-surface-muted px-1.5 py-1.5 text-left text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted';
const AMOUNT = 'whitespace-nowrap px-1.5 pt-2 pb-1 text-right align-top font-mono tabular-nums text-text';
const TOTAL = 'whitespace-nowrap border-t border-border-strong px-1.5 py-2 text-right font-mono font-semibold tabular-nums text-text';

/**
 * The sales behind a Capital gains figure (ADR-0118 D4): each sale, newest first, with its
 * security, brokerage, shares, proceeds, cost and gain, and its term; under it each
 * lot it sold from, when that lot was acquired, its shares, cost and term. Its own
 * read, `/reports/gains/sales`, computed by the code that computed the figure, so the
 * Total is the clicked row's figures. The panel adds nothing up. A page of 100 at a
 * time, "Load more" reading the next, as the income lines do; the count and Total are
 * every sale's, and Export CSV reads every page.
 *
 * Gains and losses are plain text, as in the table.
 */
export function GainSalesPanel({ ledgerId, spec, target, reportName, rangeWords, onClose }: {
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
    // A page at a time, as the income lines are; the count and total are every sale's.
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
        <ReportSidePanel
            title={title}
            openKey={`${drillKey}|${target.column}`}
            subtitle={result === undefined ? undefined : `${salesCount(result.count)} · ${clicked(result.total)}`}
            closeLabel="Close sales"
            onClose={onClose}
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
            {query.isError ? (
                <p role="alert" className="px-4 py-3 text-xs text-state-danger">
                    {errorMessage(query.error, 'Could not read the sales.')}
                </p>
            ) : result === undefined ? (
                <p className="px-4 py-3 text-xs text-text-muted">Reading the sales…</p>
            ) : result.sales.length === 0 ? (
                <p className="px-4 py-3 text-xs text-text-muted">No sales make up this figure.</p>
            ) : (
                <table aria-label="Sales" className="w-full table-fixed border-collapse text-xs">
                    <colgroup>
                        <col className="w-fixed-96px" />
                        <col />
                        <col className="w-fixed-80px" />
                        <col className="w-fixed-80px" />
                        <col className="w-fixed-96px" />
                    </colgroup>
                    <thead>
                        <tr>
                            <th scope="col" className={cn(HEAD, 'pl-4')}>Sold</th>
                            <th scope="col" className={HEAD}>Security</th>
                            <th scope="col" className={cn(HEAD, 'text-right')}>Proceeds</th>
                            <th scope="col" className={cn(HEAD, 'text-right')}>Cost</th>
                            <th scope="col" className={cn(HEAD, 'pr-4 text-right')}>Gain</th>
                        </tr>
                    </thead>
                    <tbody>
                        {result.sales.map((s) => {
                            const rates = s.rateUnavailable && s.rateUnavailable.length > 0 ? s.rateUnavailable : missing;
                            return (
                                <Fragment key={s.sellLegId}>
                                    <tr>
                                        <td className="whitespace-nowrap pt-2 pr-1.5 pb-1 pl-4 align-top font-mono text-[0.6875rem] tabular-nums text-text-muted">{s.soldOn}</td>
                                        <td className="min-w-0 px-1.5 pt-2 pb-1 align-top text-text">
                                            <span className="block truncate" title={s.securityName}>{s.securityName}</span>
                                            <span className="block truncate text-[0.6875rem] text-text-muted" title={s.accountName}>{s.accountName}</span>
                                            <span className="block text-[0.6875rem] text-text-muted">{formatShares(s.quantity)} shares</span>
                                        </td>
                                        <td className={AMOUNT}>{money(s.figures.proceeds, s.currencyCode, rates)}</td>
                                        <td className={AMOUNT}>{money(s.figures.cost, s.currencyCode, rates)}</td>
                                        <td className={cn(AMOUNT, 'pr-4')}>
                                            {gain(s.figures.gain, s.currencyCode, rates)}
                                            <span className="block font-sans text-[0.6875rem] text-text-subtle">{saleTermLabel(s.term)}</span>
                                        </td>
                                    </tr>
                                    {s.lots.map((lot, i) => (
                                        <tr key={`${lot.acquiredOn}:${i}`}>
                                            <td colSpan={5} className={cn(
                                                'px-4 pb-2 text-[0.6875rem] leading-[1rem] text-text-subtle',
                                                i === s.lots.length - 1 && 'border-b border-border',
                                            )}>
                                                Lot acquired {lot.acquiredOn} · {formatShares(lot.quantity)} shares · cost{' '}
                                                {lot.cost === null ? NO_RATE_LABEL : formatCurrency(lot.cost, s.currencyCode)} · {lotTermWord(lot.term)}
                                            </td>
                                        </tr>
                                    ))}
                                </Fragment>
                            );
                        })}
                        <tr>
                            <th scope="row" className="border-t border-border-strong py-2 pr-1.5 pl-4 text-left font-semibold text-text">Total</th>
                            <td className="border-t border-border-strong" />
                            <td className={TOTAL}>{money(result.total.proceeds, c, missing)}</td>
                            <td className={TOTAL}>{money(result.total.cost, c, missing)}</td>
                            <td className={cn(TOTAL, 'pr-4')}>{gain(result.total.gain, c, missing)}</td>
                        </tr>
                    </tbody>
                </table>
            )}
            {result !== undefined && !query.isError && query.hasNextPage ? (
                <div className="px-4 py-2" data-print="hide">
                    <Button
                        size="xs"
                        variant="secondary"
                        pending={query.isFetchingNextPage}
                        pendingLabel="Loading…"
                        onClick={() => void query.fetchNextPage()}
                    >
                        Load more
                    </Button>
                </div>
            ) : null}
        </ReportSidePanel>
    );
}
