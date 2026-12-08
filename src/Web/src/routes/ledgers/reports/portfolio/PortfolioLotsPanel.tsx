import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';

import { cn } from '@/lib/cn';
import { NO_RATE_LABEL } from '@/lib/conversion';
import { errorMessage } from '@/lib/errorMessage';
import { fetchPortfolioLots, specToQuery } from '@/lib/api';
import { atDisplayPrecision, formatCurrency, formatShares, formatSignedChange } from '@/lib/money';
import type { RateUnavailable } from '@/lib/types';
import type { PortfolioLotsDrill, ReportSpec } from '@/types/report';

import { NoRate } from '../../home/Money';
import { exportFileName } from '../reportExport';
import { ReportSidePanel } from '../ReportSidePanel';
import { portfolioLotsCsv } from './portfolioModel';

const HEAD = 'sticky top-0 z-10 border-b border-border bg-surface-muted px-0.5 py-1.5 text-right text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted';
const CELL = 'whitespace-nowrap border-b border-border px-0.5 py-2 text-right font-mono tabular-nums text-text';
const TOTAL = 'whitespace-nowrap border-t border-border-strong px-0.5 py-2 text-right font-mono font-semibold tabular-nums text-text';

/**
 * A holding's lots on the report's date (ADR-0118 D4): which brokerage holds each, when it
 * was bought, its shares, cost, value and unrealized gain, and whether it is short or
 * long term on that date (ADR-0118, call 9). Its own read, `/reports/portfolio/lots`,
 * valued by the code that valued the holding, so the total is the clicked holding's
 * shares, cost basis and value.
 */
export function PortfolioLotsPanel({ ledgerId, spec, drill, name, asOf, onClose }: {
    ledgerId: string;
    /** The report's spec: the drill's question is the report's. */
    spec: ReportSpec;
    drill: PortfolioLotsDrill;
    /** The holding's name, for the title while the lots are read. */
    name: string;
    /** The report's day, `yyyy-MM-dd`. */
    asOf: string;
    onClose: () => void;
}) {
    const query = useQuery({
        queryKey: ['portfolio-lots', ledgerId, specToQuery(spec), drill.securityId, drill.accountId],
        queryFn: () => fetchPortfolioLots(ledgerId, spec, drill),
    });
    const result = query.data;
    const title = `${result?.name ?? name} · lots on ${result?.asOf ?? asOf}`;
    const c = result?.currencyCode ?? '';
    const missing: readonly RateUnavailable[] = result?.rateUnavailable ?? [];
    const money = (amount: number | null): ReactNode =>
        (amount === null ? <NoRate missing={missing} /> : formatCurrency(amount, c));
    const gain = (amount: number | null): ReactNode =>
        (amount === null ? <NoRate missing={missing} />
            : <span className={cn(atDisplayPrecision(amount, c) < 0 && 'text-state-danger')}>{formatSignedChange(amount, c)}</span>);

    return (
        <ReportSidePanel
            title={title}
            openKey={`${drill.accountId ?? ''}:${drill.securityId}`}
            subtitle={result === undefined ? undefined
                : `${formatShares(result.quantity)} shares · value ${result.total.value === null ? NO_RATE_LABEL : formatCurrency(result.total.value, c)}`}
            closeLabel="Close lots"
            onClose={onClose}
            count={result === undefined ? undefined : `Showing all ${result.lots.length}`}
            exportCsv={result === undefined ? undefined : {
                fileName: exportFileName(`${result.name} lots`, result.asOf),
                build: () => portfolioLotsCsv(result),
            }}
        >
            {query.isError ? (
                <p role="alert" className="px-4 py-3 text-xs text-state-danger">
                    {errorMessage(query.error, 'Could not read the lots.')}
                </p>
            ) : result === undefined ? (
                <p className="px-4 py-3 text-xs text-text-muted">Reading the lots…</p>
            ) : (
                <>
                    {/* Seven columns at the panel's width: set small, 10px at the edges and
                        2px a side between, so it fits the panel beside its scroll bar. */}
                    <table aria-label="Lots" className="w-full border-collapse text-[0.6875rem]">
                        <thead>
                            <tr>
                                <th scope="col" className={cn(HEAD, 'pl-2.5 text-left')}>Account</th>
                                <th scope="col" className={cn(HEAD, 'text-left')}>Acquired</th>
                                <th scope="col" className={HEAD}>Shares</th>
                                <th scope="col" className={HEAD}>Cost</th>
                                <th scope="col" className={HEAD}>Value</th>
                                <th scope="col" className={HEAD}>Unrealized</th>
                                <th scope="col" className={cn(HEAD, 'pr-2.5 text-left')}>Term</th>
                            </tr>
                        </thead>
                        <tbody>
                            {result.lots.map((lot, i) => (
                                <tr key={`${lot.accountId}:${lot.acquiredOn}:${i}`}>
                                    <th scope="row" className="border-b border-border py-2 pr-1 pl-2.5 text-left font-normal text-text">{lot.accountName}</th>
                                    <td className={cn(CELL, 'text-left')}>{lot.acquiredOn}</td>
                                    <td className={CELL}>{formatShares(lot.quantity)}</td>
                                    <td className={CELL}>{money(lot.cost)}</td>
                                    <td className={CELL}>{money(lot.value)}</td>
                                    <td className={CELL}>{gain(lot.unrealizedGain)}</td>
                                    <td className="border-b border-border py-2 pr-2.5 pl-1 text-left text-text">{lot.term}</td>
                                </tr>
                            ))}
                            <tr>
                                <th scope="row" className="border-t border-border-strong py-2 pr-1 pl-2.5 text-left font-semibold text-text">Total</th>
                                <td className={TOTAL} />
                                <td className={TOTAL}>{formatShares(result.total.quantity)}</td>
                                <td className={TOTAL}>{money(result.total.cost)}</td>
                                <td className={TOTAL}>{money(result.total.value)}</td>
                                <td className={TOTAL}>{gain(result.total.unrealizedGain)}</td>
                                <td className={cn(TOTAL, 'pr-2.5')} />
                            </tr>
                        </tbody>
                    </table>
                    <p className="mx-4 mt-2.5 mb-3 text-[0.6875rem] leading-[1.4] text-text-muted">
                        Term is as of {result.asOf}: long after more than a year held.
                    </p>
                </>
            )}
        </ReportSidePanel>
    );
}
