import { useId, useState } from 'react';

import { cn } from '@/lib/cn';
import { NO_RATE_LABEL } from '@/lib/conversion';
import { formatCurrency } from '@/lib/money';
import type { AllocationRow, RateUnavailable } from '@/lib/types';

import { NoRate } from '../../home/Money';
import { formatShare } from '../reportTableModel';
import { bucketKey, largestPercent } from './allocationModel';
import { bucketLabel, type AllocationGrouping } from './allocationLabels';

/** What a bar opens, said beside it while pointed at or focused. */
export const HOLDINGS_HINT = 'Click for holdings';

/**
 * The allocation as ranked horizontal bars (ADR-0118 D7): the home Investments tile's bars at
 * report size. Each bar is its bucket's percent over the largest bucket's, with the
 * bucket's value and percent beside it; a bucket whose figures need a missing rate
 * draws no bar and reads "no rate" (ADR-0114 D9). Every figure is the server's.
 *
 * With `onOpen` each bar opens its bucket's holdings: pointing at one picks it out
 * and steps the others back. A tile passes none (ADR-0117 D1) and draws them small.
 */
export function AllocationChart({ rows, grouping, missing, label, drilled, onOpen, fit }: {
    /** The buckets, ranked (rankedBuckets). */
    rows: readonly AllocationRow[];
    grouping: AllocationGrouping;
    /** The result's missing rates, named by a bucket that has none of its own. */
    missing: readonly RateUnavailable[];
    /** The list's name. */
    label: string;
    /** The open bucket's key (bucketKey). */
    drilled?: string | null;
    onOpen?: (row: AllocationRow) => void;
    /** The tile's size. */
    fit?: boolean;
}) {
    const hintId = useId();
    const [pointed, setPointed] = useState<string | null>(null);
    // Measured against the largest share, not the first row's: the rows are in the server's
    // order, and the largest share is what a full bar means.
    const top = largestPercent(rows);
    const lead = pointed ?? drilled ?? null;

    return (
        <ul aria-label={label} className={cn('flex flex-col', fit ? 'gap-1 text-xs' : 'max-w-3xl gap-3 text-sm')}>
            {rows.map((row) => {
                const key = bucketKey(row);
                const name = bucketLabel(grouping, row.bucket);
                const value = row.marketValue === null ? NO_RATE_LABEL : formatCurrency(row.marketValue, row.currencyCode);
                const percent = row.percent === null ? NO_RATE_LABEL : formatShare(row.percent);
                const width = row.percent !== null && top !== null && top > 0 ? (row.percent / top) * 100 : null;
                const stepBack = lead !== null && lead !== key;
                const picked = onOpen !== undefined && lead === key;
                const body = (
                    <>
                        <span className={cn('shrink-0 truncate text-left', fit ? 'w-fixed-96px' : 'w-fixed-128px', picked && 'font-medium')}>{name}</span>
                        <span aria-hidden className={cn('relative min-w-0 flex-1 rounded-sm bg-surface-hover', fit ? 'h-fixed-8px' : 'h-fixed-12px')}>
                            {width === null ? null : (
                                <span
                                    data-bar-fill
                                    className={cn(
                                        'absolute inset-y-0 left-0 rounded-sm bg-accent transition-opacity',
                                        stepBack && 'opacity-40',
                                        picked && 'outline-2 outline-offset-2 outline-accent',
                                    )}
                                    style={{ width: `${width}%` }}
                                />
                            )}
                        </span>
                        {fit ? null : (
                            <span className="w-fixed-96px shrink-0 text-right font-mono tabular-nums">
                                {row.marketValue === null ? <NoRate missing={row.rateUnavailable.length > 0 ? row.rateUnavailable : missing} /> : value}
                            </span>
                        )}
                        <span className="w-fixed-48px shrink-0 text-right font-mono tabular-nums">
                            {row.percent === null ? <NoRate missing={row.rateUnavailable.length > 0 ? row.rateUnavailable : missing} /> : percent}
                        </span>
                    </>
                );
                if (onOpen === undefined) {
                    return (
                        <li key={key} className="flex items-center gap-2" title={row.marketValue === null ? undefined : value}>
                            {body}
                        </li>
                    );
                }
                return (
                    <li key={key} className="relative">
                        <button
                            type="button"
                            aria-label={`${name} · ${value} · ${percent}`}
                            aria-describedby={pointed === key ? hintId : undefined}
                            aria-current={drilled === key ? 'true' : undefined}
                            className="flex w-full items-center gap-3 rounded-sm text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                            onClick={() => onOpen(row)}
                            onMouseEnter={() => setPointed(key)}
                            onMouseLeave={() => setPointed((p) => (p === key ? null : p))}
                            onFocus={() => setPointed(key)}
                            onBlur={() => setPointed((p) => (p === key ? null : p))}
                        >
                            {body}
                        </button>
                        {pointed === key ? (
                            <span
                                id={hintId}
                                role="tooltip"
                                className="pointer-events-none absolute bottom-full left-1/2 z-30 mb-1 whitespace-nowrap rounded border border-border bg-surface px-1.5 py-0.5 text-[0.6875rem] leading-[1rem] text-text shadow-sm"
                            >
                                {HOLDINGS_HINT}
                            </span>
                        ) : null}
                    </li>
                );
            })}
        </ul>
    );
}
