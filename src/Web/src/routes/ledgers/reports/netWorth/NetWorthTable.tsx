import { useId, useState, type ReactNode } from 'react';
import { ArrowDown } from 'lucide-react';

import { cn } from '@/lib/cn';
import { atDisplayPrecision, formatCurrency, formatSignedChange } from '@/lib/money';
import type { NetWorthHistoryPoint } from '@/lib/types';

import { NoRate } from '../../home/Money';
import { pointDay } from './netWorthModel';

const HEAD = 'sticky top-0 z-10 border-b border-border bg-surface-muted px-2 py-1 text-right text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted';
const CELL = 'whitespace-nowrap border-b border-border px-2 py-1 text-right font-mono tabular-nums text-text';
const NIL = 'whitespace-nowrap border-b border-border px-2 py-1 text-right font-mono tabular-nums text-text-subtle';

/** What a point's figure opens, said beside it while pointed at or focused. */
export const BALANCES_HINT = 'Click for balances';

/**
 * Net worth at each point as a table: newest first, a row per point with its
 * assets, liabilities, net worth and the change from the point before, today's point
 * marked "today". A point before the ledger began reads "—" throughout; a figure that
 * needed a missing rate reads "no rate". Each point's net worth opens the balances
 * behind it. Every figure is the server's.
 */
export function NetWorthTable({ points, currency, today, drilled, onOpen, scrollClassName }: {
    points: readonly NetWorthHistoryPoint[];
    currency: string;
    /** The user's today, `yyyy-MM-dd`: its point is marked. */
    today: string;
    /** The day whose balances are open. */
    drilled: string | null;
    onOpen: (day: string) => void;
    scrollClassName?: string;
}) {
    const hintId = useId();
    const [hinted, setHinted] = useState<string | null>(null);
    const figure = (amount: number | null, p: NetWorthHistoryPoint): ReactNode =>
        (amount === null ? <NoRate missing={p.rateUnavailable} /> : formatCurrency(amount, currency));

    return (
        // Relative, so the hint beside a figure is placed within the scroll box.
        <div className={cn('relative', scrollClassName)}>
            <table aria-label="Net worth at each date" className="w-full border-collapse text-xs">
                <thead>
                    <tr>
                        <th scope="col" aria-sort="descending" className={cn(HEAD, 'text-left text-text')}>
                            <span className="inline-flex items-center gap-0.5">
                                Date
                                <ArrowDown aria-hidden className="size-icon-2xs" />
                            </span>
                        </th>
                        <th scope="col" className={HEAD}>Assets</th>
                        <th scope="col" className={HEAD}>Liabilities</th>
                        <th scope="col" className={HEAD}>Net worth</th>
                        <th scope="col" className={cn(HEAD, 'w-full')}>Change</th>
                    </tr>
                </thead>
                <tbody>
                    {[...points].reverse().map((p) => {
                        const day = pointDay(p);
                        const open = drilled === day;
                        const change = p.change;
                        return (
                            <tr key={p.asOf}>
                                {/* The date heads its row, so each figure is read with it. */}
                                <th scope="row" className="whitespace-nowrap border-b border-border py-1 pr-2 text-left font-mono font-normal tabular-nums text-text">
                                    {day}
                                    {day === today ? <span className="ml-1.5 font-sans text-[0.625rem] text-text-subtle">today</span> : null}
                                </th>
                                {p.noHistory ? (
                                    // Before the ledger's first dated fact: not a net worth, and nothing to open.
                                    <>
                                        <td className={NIL} title="Before the ledger's first transaction">—</td>
                                        <td className={NIL}>—</td>
                                        <td className={NIL}>—</td>
                                        <td className={NIL}>—</td>
                                    </>
                                ) : (
                                    <>
                                        <td className={CELL}>{figure(p.assets, p)}</td>
                                        <td className={CELL}>{figure(p.liabilities, p)}</td>
                                        <td className={cn(CELL, 'relative p-0')}>
                                            <button
                                                type="button"
                                                aria-describedby={hinted === day ? hintId : undefined}
                                                aria-current={open ? 'true' : undefined}
                                                className={cn(
                                                    'block w-full rounded-sm px-2 py-1 text-right',
                                                    'hover:outline-2 hover:-outline-offset-2 hover:outline-accent',
                                                    'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent',
                                                    open && 'bg-accent-soft font-semibold text-accent-soft-text outline-2 -outline-offset-2 outline-accent',
                                                )}
                                                onClick={() => onOpen(day)}
                                                onFocus={() => setHinted(day)}
                                                onBlur={() => setHinted((h) => (h === day ? null : h))}
                                                onMouseEnter={() => setHinted(day)}
                                                onMouseLeave={() => setHinted((h) => (h === day ? null : h))}
                                            >
                                                {figure(p.netWorth, p)}
                                            </button>
                                            {hinted === day ? (
                                                <span
                                                    id={hintId}
                                                    role="tooltip"
                                                    className="pointer-events-none absolute top-full right-0 z-30 mt-1 whitespace-nowrap rounded border border-border bg-surface px-1.5 py-0.5 text-left font-sans text-[0.6875rem] font-normal leading-[1rem] text-text shadow-sm"
                                                >
                                                    {BALANCES_HINT}
                                                </span>
                                            ) : null}
                                        </td>
                                        {change === null ? (
                                            <td className={NIL}>—</td>
                                        ) : (
                                            <td className={cn(CELL, atDisplayPrecision(change, currency) < 0 && 'text-state-danger')}>
                                                {formatSignedChange(change, currency)}
                                            </td>
                                        )}
                                    </>
                                )}
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </div>
    );
}
