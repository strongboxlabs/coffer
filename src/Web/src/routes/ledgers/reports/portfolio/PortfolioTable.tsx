import { Fragment, useId, useState, type ReactNode } from 'react';
import { ArrowDown } from 'lucide-react';

import { cn } from '@/lib/cn';
import { atDisplayPrecision, formatCurrency, formatPrice, formatShares, formatSignedChange } from '@/lib/money';
import type { RateUnavailable } from '@/lib/types';
import type { PortfolioFigures, PortfolioGroup, PortfolioResult, PortfolioRow } from '@/types/report';

import { NoRate } from '../../home/Money';
import { TouchFrame } from '../phone/PhoneDataTable';
import { TOUCH_FIGURE, TOUCH_FIRST_CELL, TOUCH_FIRST_HEAD, TOUCH_ROW } from '../phone/touchTable';
import { formatChangePercent, formatShare } from '../reportTableModel';
import { holdingKey, priceMark, rowLabel } from './portfolioModel';

// A header stays on one line: the figures under it are wider than its words.
const HEAD = 'sticky top-0 z-10 whitespace-nowrap border-b border-border bg-surface-muted px-2 py-1 text-right text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted';
const CELL = 'whitespace-nowrap border-b border-border px-2 py-1 text-right font-mono tabular-nums text-text';
const TOTAL = 'whitespace-nowrap border-t border-border-strong px-2 py-1 text-right font-mono font-semibold tabular-nums text-text';

/** What a holding's value opens, said beside it while pointed at or focused. */
export const LOTS_HINT = 'Click for lots';

const missingOf = (own: readonly RateUnavailable[] | undefined, fallback: readonly RateUnavailable[]) =>
    (own !== undefined && own.length > 0 ? own : fallback);

/** A money figure, or "no rate" naming the rate it needed. */
function money(amount: number | null, currency: string, missing: readonly RateUnavailable[]): ReactNode {
    return amount === null ? <NoRate missing={missing} /> : formatCurrency(amount, currency);
}

/** A gain: signed both ways, red only when it is a loss as printed. */
function gain(amount: number | null, currency: string, missing: readonly RateUnavailable[]): ReactNode {
    if (amount === null) return <NoRate missing={missing} />;
    return <span className={cn(atDisplayPrecision(amount, currency) < 0 && 'text-state-danger')}>{formatSignedChange(amount, currency)}</span>;
}

/** A gain in percent of cost: signed, red only when below zero. Null with a figure is no percent (no cost). */
function gainPercent(f: PortfolioFigures, missing: readonly RateUnavailable[]): ReactNode {
    if (f.gainPercent === null) return f.unrealizedGain === null ? <NoRate missing={missing} /> : null;
    return <span className={cn(f.gainPercent < 0 && 'text-state-danger')}>{formatChangePercent(f.gainPercent)}</span>;
}

/** A share of the portfolio's value. */
function share(f: PortfolioFigures, missing: readonly RateUnavailable[]): ReactNode {
    if (f.percentOfPortfolio === null) return f.value === null ? <NoRate missing={missing} /> : null;
    return formatShare(f.percentOfPortfolio);
}

/**
 * The Portfolio report's table (ADR-0118 D7): each holding by value with its shares, price,
 * value, cost basis, unrealized gain, gain as a percent of cost and share of the
 * portfolio; each brokerage's cash on a row of its own, filled in only where a figure
 * applies to cash; the total last, its gain % the whole portfolio's gain over its
 * whole cost. Under Account grouping each brokerage heads its rows with its subtotal,
 * in its own currency.
 *
 * A price that is not the day's close is marked "last trade" or "at cost". A holding's
 * value opens its lots (ADR-0118 D4). Every figure is the server's.
 *
 * `touch` is the phone's drawing (ADR-0135 D2): 44px rows, the Security column held at the left, the
 * table in a sideways scroller of its own (`PhoneDataTable`) and no hover hint. `scrollClassName` is
 * the desktop's scroll box and is not used with it.
 */
export function PortfolioTable({ result, label, drilled, onOpen, scrollClassName, touch = false }: {
    result: PortfolioResult;
    label: string;
    /** The open holding's key (holdingKey). */
    drilled: string | null;
    onOpen: (group: PortfolioGroup, row: PortfolioRow) => void;
    scrollClassName?: string;
    touch?: boolean;
}) {
    const hintId = useId();
    const [hinted, setHinted] = useState<string | null>(null);
    const byAccount = result.grouping === 'Account';
    const resultMissing = result.rateUnavailable ?? [];

    const holdingRow = (group: PortfolioGroup, row: PortfolioRow) => {
        const c = row.currencyCode;
        const missing = missingOf(row.rateUnavailable, missingOf(group.rateUnavailable, resultMissing));
        const f = row.figures;
        const cash = row.kind === 'cash';
        const key = holdingKey(group, row);
        const open = drilled === key;
        const mark = priceMark(row.pricedFrom, result.asOf);
        const value = money(f.value, c, missing);
        // Shares and the price print as the Holdings view prints them; the price is in the
        // row's currency, the value's (value / shares).
        return (
            <tr key={`${row.kind}:${key}`} className={touch ? TOUCH_ROW : undefined}>
                <th scope="row" className={cn('whitespace-nowrap border-b border-border py-1 pr-2 text-left font-normal text-text', touch && TOUCH_FIRST_CELL, byAccount && 'pl-4')}>
                    {rowLabel(row, result.grouping)}
                </th>
                <td className={CELL}>{formatShares(row.quantity)}</td>
                <td className={CELL}>
                    {mark !== null ? (
                        <span title={mark.title} className="mr-1.5 font-sans text-[0.625rem] text-text-subtle">{mark.text}</span>
                    ) : null}
                    {row.price === null ? null : formatPrice(row.price, c)}
                </td>
                {cash || row.securityId === null ? (
                    <td className={CELL}>{value}</td>
                ) : (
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
                            onClick={() => onOpen(group, row)}
                            onFocus={() => setHinted(key)}
                            onBlur={() => setHinted((h) => (h === key ? null : h))}
                            onMouseEnter={() => setHinted(key)}
                            onMouseLeave={() => setHinted((h) => (h === key ? null : h))}
                        >
                            {value}
                        </button>
                        {hinted === key && !touch ? (
                            <span
                                id={hintId}
                                role="tooltip"
                                className="pointer-events-none absolute top-full right-0 z-30 mt-1 whitespace-nowrap rounded border border-border bg-surface px-1.5 py-0.5 text-left font-sans text-[0.6875rem] font-normal leading-[1rem] text-text shadow-sm"
                            >
                                {LOTS_HINT}
                            </span>
                        ) : null}
                    </td>
                )}
                <td className={CELL}>{cash ? null : money(f.costBasis, c, missing)}</td>
                <td className={CELL}>{cash ? null : gain(f.unrealizedGain, c, missing)}</td>
                <td className={CELL}>{cash ? null : gainPercent(f, missing)}</td>
                <td className={CELL}>{share(f, missing)}</td>
            </tr>
        );
    };

    return (
        <TouchFrame touch={touch} label={label} watch={result.groups.length + result.groups.reduce((n, g) => n + g.rows.length, 0)}>
        <div className={cn('relative', touch ? undefined : scrollClassName)}>
            <table aria-label={label} className="w-full border-collapse text-xs">
                <thead>
                    <tr className={touch ? TOUCH_ROW : undefined}>
                        <th scope="col" className={cn(HEAD, 'w-full text-left', touch && TOUCH_FIRST_HEAD)}>Security</th>
                        <th scope="col" className={HEAD}>Shares</th>
                        <th scope="col" className={HEAD}>Price</th>
                        <th scope="col" aria-sort="descending" className={cn(HEAD, 'text-text')}>
                            <span className="inline-flex items-center gap-0.5">
                                Value
                                <ArrowDown aria-hidden className="size-icon-2xs" />
                            </span>
                        </th>
                        <th scope="col" className={HEAD}>Cost basis</th>
                        <th scope="col" className={HEAD}>Unrealized</th>
                        <th scope="col" className={HEAD}>Gain %</th>
                        <th scope="col" className={HEAD}>% of portfolio</th>
                    </tr>
                </thead>
                <tbody>
                    {result.groups.map((group) => (
                        <Fragment key={group.groupId ?? 'all'}>
                            {byAccount ? (
                                <tr className={touch ? TOUCH_ROW : undefined}>
                                    <th scope="row" className={cn('whitespace-nowrap border-b border-border py-1 pr-2 text-left font-semibold text-text', touch && TOUCH_FIRST_CELL)}>
                                        {group.groupName}
                                    </th>
                                    <td className={CELL} />
                                    <td className={CELL} />
                                    {group.subtotal === null ? (
                                        <>
                                            <td className={CELL} />
                                            <td className={CELL} />
                                            <td className={CELL} />
                                            <td className={CELL} />
                                            <td className={CELL} />
                                        </>
                                    ) : (
                                        <>
                                            <td className={CELL}>{money(group.subtotal.value, group.currencyCode, missingOf(group.rateUnavailable, resultMissing))}</td>
                                            <td className={CELL}>{money(group.subtotal.costBasis, group.currencyCode, missingOf(group.rateUnavailable, resultMissing))}</td>
                                            <td className={CELL}>{gain(group.subtotal.unrealizedGain, group.currencyCode, missingOf(group.rateUnavailable, resultMissing))}</td>
                                            <td className={CELL}>{gainPercent(group.subtotal, missingOf(group.rateUnavailable, resultMissing))}</td>
                                            <td className={CELL}>{share(group.subtotal, missingOf(group.rateUnavailable, resultMissing))}</td>
                                        </>
                                    )}
                                </tr>
                            ) : null}
                            {group.rows.map((row) => holdingRow(group, row))}
                        </Fragment>
                    ))}
                    <tr className={touch ? TOUCH_ROW : undefined}>
                        <th scope="row" className={cn('whitespace-nowrap border-t border-border-strong py-1 pr-2 text-left font-semibold text-text', touch && TOUCH_FIRST_CELL)}>Total</th>
                        <td className={TOTAL} />
                        <td className={TOTAL} />
                        <td className={TOTAL}>{money(result.total.value, result.currencyCode, resultMissing)}</td>
                        <td className={TOTAL}>{money(result.total.costBasis, result.currencyCode, resultMissing)}</td>
                        <td className={TOTAL}>{gain(result.total.unrealizedGain, result.currencyCode, resultMissing)}</td>
                        <td className={TOTAL}>{gainPercent(result.total, resultMissing)}</td>
                        <td className={TOTAL}>{share(result.total, resultMissing)}</td>
                    </tr>
                </tbody>
            </table>
        </div>
        </TouchFrame>
    );
}
