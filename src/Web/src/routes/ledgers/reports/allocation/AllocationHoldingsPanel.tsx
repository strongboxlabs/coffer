import { useQuery } from '@tanstack/react-query';

import { cn } from '@/lib/cn';
import { NO_RATE_LABEL } from '@/lib/conversion';
import { errorMessage } from '@/lib/errorMessage';
import { fetchAllocationHoldings, specToQuery } from '@/lib/api';
import { formatCurrency } from '@/lib/money';
import type { AllocationRow, RateUnavailable } from '@/lib/types';
import type { ReportSpec } from '@/types/report';

import { NoRate } from '../../home/Money';
import { exportFileName } from '../reportExport';
import { ReportSidePanel } from '../ReportSidePanel';
import { formatShare } from '../reportTableModel';
import { allocationHoldingsCsv, drillOf, hasPartialHoldings } from './allocationModel';
import { bucketLabel, bucketNoun, type AllocationGrouping } from './allocationLabels';

const HEAD = 'sticky top-0 z-10 border-b border-border bg-surface-muted px-2 py-1.5 text-right text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted';
const CELL = 'whitespace-nowrap border-b border-border px-2 py-2 text-right font-mono tabular-nums text-text';
const TOTAL = 'whitespace-nowrap border-t border-border-strong px-2 py-2 text-right font-mono font-semibold tabular-nums text-text';

/**
 * The holdings behind an allocation bucket (ADR-0118 D4, "Click for holdings"): each
 * security's part in the bucket and its share of it, then the bucket's total. Its own
 * read, `/reports/allocation/holdings`, computed from the same per-position parts as
 * the bucket, so the total is the bucket's value. A fund look-through
 * splits counts only its part here, and the panel says how much.
 */
export function AllocationHoldingsPanel({ ledgerId, spec, grouping, row, asOf, onClose }: {
    ledgerId: string;
    /** The report's spec: the drill's question is the report's. */
    spec: ReportSpec;
    grouping: AllocationGrouping;
    /** The bucket opened. */
    row: AllocationRow;
    /** The report's day, `yyyy-MM-dd`. */
    asOf: string;
    onClose: () => void;
}) {
    const drill = drillOf(row);
    const query = useQuery({
        queryKey: ['allocation-holdings', ledgerId, specToQuery(spec), drill],
        queryFn: () => fetchAllocationHoldings(ledgerId, spec, drill),
    });
    const result = query.data;
    const name = bucketLabel(grouping, row.bucket);
    const title = `${name} · holdings on ${asOf}`;
    const partial = result !== undefined && hasPartialHoldings(result);
    const share = grouping === 'Security' || grouping === 'Account' ? '%' : `% of ${bucketNoun(grouping)}`;
    const missingOf = (own: readonly RateUnavailable[] | undefined) =>
        (own !== undefined && own.length > 0 ? own : result?.rateUnavailable ?? []);

    const subtitle = result === undefined ? undefined : (
        <>
            {row.percent === null ? null : `${formatShare(row.percent)} of the total · `}
            value {result.total === null ? NO_RATE_LABEL : formatCurrency(result.total, result.currencyCode)}
        </>
    );

    return (
        <ReportSidePanel
            title={title}
            openKey={row.bucketId ?? row.bucket}
            subtitle={subtitle}
            closeLabel="Close holdings"
            onClose={onClose}
            count={result === undefined ? undefined : `Showing all ${result.holdings.length}`}
            exportCsv={result === undefined ? undefined : {
                fileName: exportFileName(`${name} holdings`, asOf),
                build: () => allocationHoldingsCsv(result),
            }}
        >
            {query.isError ? (
                <p role="alert" className="px-4 py-3 text-xs text-state-danger">
                    {errorMessage(query.error, 'Could not read the holdings.')}
                </p>
            ) : result === undefined ? (
                <p className="px-4 py-3 text-xs text-text-muted">Reading the holdings…</p>
            ) : (
                <>
                    <table aria-label="Holdings" className="w-full border-collapse text-xs">
                        <thead>
                            <tr>
                                <th scope="col" className={cn(HEAD, 'w-full pl-4 text-left')}>Security</th>
                                {partial ? <th scope="col" className={HEAD}>Of position</th> : null}
                                <th scope="col" className={HEAD}>Value</th>
                                <th scope="col" className={cn(HEAD, 'pr-4')}>{share}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {result.holdings.map((h) => (
                                <tr key={`${h.securityId}:${h.accountId ?? ''}`}>
                                    <th scope="row" className="border-b border-border py-2 pr-2 pl-4 text-left font-normal text-text">
                                        {h.name}
                                    </th>
                                    {partial ? (
                                        <td className={CELL}>{h.share === null ? null : formatShare(h.share * 100)}</td>
                                    ) : null}
                                    <td className={CELL}>
                                        {h.value === null ? <NoRate missing={missingOf(h.rateUnavailable)} /> : formatCurrency(h.value, h.currencyCode)}
                                    </td>
                                    <td className={cn(CELL, 'pr-4')}>
                                        {h.percentOfBucket === null ? <NoRate missing={missingOf(h.rateUnavailable)} /> : formatShare(h.percentOfBucket)}
                                    </td>
                                </tr>
                            ))}
                            <tr>
                                <th scope="row" className="border-t border-border-strong py-2 pr-2 pl-4 text-left font-semibold text-text">Total</th>
                                {partial ? <td className={TOTAL} /> : null}
                                <td className={TOTAL}>
                                    {result.total === null ? <NoRate missing={result.rateUnavailable ?? []} /> : formatCurrency(result.total, result.currencyCode)}
                                </td>
                                <td className={cn(TOTAL, 'pr-4')}>{result.total === null ? null : formatShare(100)}</td>
                            </tr>
                        </tbody>
                    </table>
                    {partial ? (
                        <p className="mx-4 mt-2.5 mb-3 text-[0.6875rem] leading-[1.4] text-text-muted">
                            Of position: the part of a fund&apos;s value its components put in this {bucketNoun(grouping)}.
                        </p>
                    ) : null}
                </>
            )}
        </ReportSidePanel>
    );
}
