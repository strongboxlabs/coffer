import { useId, useState, type ReactNode } from 'react';
import { ArrowDown } from 'lucide-react';

import { cn } from '@/lib/cn';
import { formatCurrency } from '@/lib/money';
import type { AllocationResult, AllocationRow, RateUnavailable } from '@/lib/types';

import { NoRate } from '../../home/Money';
import { GROUPING_LABELS } from '../describeSpec';
import { TouchFrame } from '../phone/PhoneDataTable';
import { TOUCH_FIGURE, TOUCH_FIRST_CELL, TOUCH_FIRST_HEAD, TOUCH_ROW } from '../phone/touchTable';
import { formatShare } from '../reportTableModel';
import { HOLDINGS_HINT } from './AllocationChart';
import { bucketKey } from './allocationModel';
import { bucketLabel, type AllocationGrouping } from './allocationLabels';

const HEAD = 'sticky top-0 z-10 border-b border-border bg-surface-muted px-2 py-1 text-right text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted';
const CELL = 'whitespace-nowrap border-b border-border px-2 py-1 text-right font-mono tabular-nums text-text';
const TOTAL = 'whitespace-nowrap border-t border-border-strong px-2 py-1 text-right font-mono font-semibold tabular-nums text-text';

/** A figure, or "no rate" naming the rate it needed. */
function figure(amount: number | null, currency: string, missing: readonly RateUnavailable[]): ReactNode {
    return amount === null ? <NoRate missing={missing} /> : formatCurrency(amount, currency);
}

/**
 * The allocation as a table (ADR-0118 D7): each bucket by value with its percent, then the
 * total of the securities. Under the chart it repeats the bars' figures with the
 * total; alone it is the Table view. Each bucket's value opens its holdings. Every
 * figure is the server's; an account bucket is in its brokerage's own currency.
 *
 * `touch` is the phone's drawing (ADR-0135 D2): 44px rows, the first column held at the left, the table
 * in a sideways scroller of its own (`PhoneDataTable`) and no hover hint. `scrollClassName` is the
 * desktop's scroll box and is not used with it.
 */
export function AllocationTable({ result, rows, grouping, label, drilled, onOpen, scrollClassName, touch = false }: {
    result: AllocationResult;
    /** The buckets, ranked (rankedBuckets). */
    rows: readonly AllocationRow[];
    grouping: AllocationGrouping;
    label: string;
    drilled: string | null;
    onOpen: (row: AllocationRow) => void;
    scrollClassName?: string;
    touch?: boolean;
}) {
    const hintId = useId();
    const [hinted, setHinted] = useState<string | null>(null);
    const missingOf = (row: AllocationRow) => (row.rateUnavailable.length > 0 ? row.rateUnavailable : result.rateUnavailable);

    return (
        <TouchFrame touch={touch} label={label} watch={rows.length}>
        <div className={cn('relative', touch ? undefined : scrollClassName)}>
            <table aria-label={label} className="w-full border-collapse text-xs">
                <thead>
                    <tr className={touch ? TOUCH_ROW : undefined}>
                        <th scope="col" className={cn(HEAD, 'w-full text-left', touch && TOUCH_FIRST_HEAD)}>{GROUPING_LABELS[grouping]}</th>
                        <th scope="col" aria-sort="descending" className={cn(HEAD, 'text-text')}>
                            <span className="inline-flex items-center gap-0.5">
                                Value
                                <ArrowDown aria-hidden className="size-icon-2xs" />
                            </span>
                        </th>
                        <th scope="col" className={HEAD}>%</th>
                    </tr>
                </thead>
                <tbody>
                    {rows.map((row) => {
                        const key = bucketKey(row);
                        const open = drilled === key;
                        return (
                            <tr key={key} className={touch ? TOUCH_ROW : undefined}>
                                <th scope="row" className={cn('border-b border-border py-1 pr-2 text-left font-normal text-text', touch && TOUCH_FIRST_CELL)}>
                                    {bucketLabel(grouping, row.bucket)}
                                </th>
                                <td className={cn(CELL, 'relative p-0')}>
                                    <button
                                        type="button"
                                        aria-describedby={hinted === key && !touch ? hintId : undefined}
                                        aria-current={open ? 'true' : undefined}
                                        className={cn(
                                            touch ? TOUCH_FIGURE : 'block w-full rounded-sm px-2 py-1 text-right',
                                            'hover:outline-2 hover:-outline-offset-2 hover:outline-accent',
                                            'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent',
                                            open && 'bg-accent-soft font-semibold text-accent-soft-text outline-2 -outline-offset-2 outline-accent',
                                        )}
                                        onClick={() => onOpen(row)}
                                        onFocus={() => setHinted(key)}
                                        onBlur={() => setHinted((h) => (h === key ? null : h))}
                                        onMouseEnter={() => setHinted(key)}
                                        onMouseLeave={() => setHinted((h) => (h === key ? null : h))}
                                    >
                                        {figure(row.marketValue, row.currencyCode, missingOf(row))}
                                    </button>
                                    {hinted === key && !touch ? (
                                        <span
                                            id={hintId}
                                            role="tooltip"
                                            className="pointer-events-none absolute top-full right-0 z-30 mt-1 whitespace-nowrap rounded border border-border bg-surface px-1.5 py-0.5 text-left font-sans text-[0.6875rem] font-normal leading-[1rem] text-text shadow-sm"
                                        >
                                            {HOLDINGS_HINT}
                                        </span>
                                    ) : null}
                                </td>
                                <td className={CELL}>
                                    {row.percent === null ? <NoRate missing={missingOf(row)} /> : formatShare(row.percent)}
                                </td>
                            </tr>
                        );
                    })}
                    <tr className={touch ? TOUCH_ROW : undefined}>
                        <th scope="row" className={cn('border-t border-border-strong py-1 pr-2 text-left font-semibold text-text', touch && TOUCH_FIRST_CELL)}>Total</th>
                        <td className={TOTAL}>{figure(result.totalMarketValue, result.currencyCode, result.rateUnavailable)}</td>
                        <td className={TOTAL}>{result.totalMarketValue === null ? null : formatShare(100)}</td>
                    </tr>
                </tbody>
            </table>
        </div>
        </TouchFrame>
    );
}
