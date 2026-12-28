import { useId, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';

import { cn } from '@/lib/cn';
import { formatCurrency } from '@/lib/money';
import type { LoanScheduleRow } from '@/types/report';

import { TouchFrame } from '../phone/PhoneDataTable';
import { TOUCH_FIRST_CELL, TOUCH_FIRST_HEAD, TOUCH_ROW } from '../phone/touchTable';
import { foldRows } from './loanModel';

/** A payment's row: none opens anything, so it is as tall as the drawing gives it (36px); the header row is 44px. */
const TOUCH_PAYMENT_ROW = 'h-control-36px';

const TH = 'sticky top-0 z-10 border-b border-border bg-surface-muted px-2 py-1 text-right text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted';
const TD = 'whitespace-nowrap border-b border-border px-2 py-1 text-right font-mono tabular-nums text-text';
const LEFT = 'whitespace-nowrap border-b border-border py-1 pr-2 text-left font-mono font-normal tabular-nums text-text';

/**
 * The Loan schedule's table (ADR-0118 D11): every payment still to come, numbered, with
 * its principal and interest, the split, the escrow and what is owed after it.
 *
 * On screen it lists the first six and the last three, with the payments between
 * folded behind "Show N more payments" (ADR-0118, call 15). The folded rows are in the
 * table all the same, hidden on screen only, so a printout lists every payment
 * (ADR-0118, call 17) and the fold's own row does not print. Its figures open nothing
 * (ADR-0118 D4).
 *
 * `touch` is the phone's drawing (ADR-0135 D2): a 44px header row and 36px payment rows (nothing in them is pressed),
 * the payment number held at the left, the
 * fold's button 44px tall and held at the left too, the table in a sideways scroller of its own
 * (`PhoneDataTable`). The fold is the one the desktop draws: the first six and the last three.
 */
export function LoanScheduleTable({ rows, currencyCode, touch = false }: {
    rows: readonly LoanScheduleRow[];
    currencyCode: string;
    touch?: boolean;
}) {
    const [open, setOpen] = useState(false);
    const foldedId = useId();
    const { head, folded, tail } = foldRows(rows);
    const money = (n: number) => formatCurrency(n, currencyCode);

    const line = (r: LoanScheduleRow, hidden: boolean) => (
        <tr
            key={r.number}
            // Hidden on screen while folded; every row prints.
            className={cn(hidden && 'hidden print:table-row', touch && TOUCH_PAYMENT_ROW)}
        >
            <td className={cn(LEFT, touch ? TOUCH_FIRST_CELL : 'pl-0')}>{r.number}</td>
            <td className={LEFT}>{r.date}</td>
            <td className={TD}>{money(r.principalAndInterest)}</td>
            <td className={TD}>{money(r.interest)}</td>
            <td className={TD}>{money(r.principal)}</td>
            <td className={TD}>{money(r.escrow)}</td>
            <td className={TD}>{money(r.balanceAfter)}</td>
        </tr>
    );

    const foldControl = folded.length === 0 ? null : (
        <>
            <button
                type="button"
                aria-expanded={open}
                aria-controls={foldedId}
                onClick={() => setOpen((v) => !v)}
                className={cn(
                    'inline-flex items-center gap-1.5 rounded text-xs font-medium text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                    touch && 'min-h-control-44px text-base',
                )}
            >
                {touch ? null : open
                    ? <ChevronDown className="size-icon-xs" aria-hidden />
                    : <ChevronRight className="size-icon-xs" aria-hidden />}
                {open ? `Hide ${folded.length} payments` : `Show ${folded.length} more payments`}
            </button>
            <span className={touch ? 'text-[0.8125rem] text-text-subtle' : 'ml-2 text-[0.6875rem] text-text-subtle'}>
                {folded[0]!.date} to {folded[folded.length - 1]!.date}
            </span>
        </>
    );

    return (
        <TouchFrame touch={touch} label="Payments still to come" watch={rows.length}>
        <table aria-label="Payments still to come" className="w-full border-collapse text-xs">
            <thead>
                <tr className={touch ? TOUCH_ROW : undefined}>
                    <th className={cn(TH, touch ? 'w-fixed-48px text-left' : 'w-fixed-48px pl-0 text-left', touch && TOUCH_FIRST_HEAD)}>#</th>
                    <th className={cn(TH, 'text-left')}>Date</th>
                    <th className={TH}>Principal and interest</th>
                    <th className={TH}>Interest</th>
                    <th className={TH}>Principal</th>
                    <th className={TH}>Escrow</th>
                    <th className={TH}>Balance after</th>
                </tr>
            </thead>
            <tbody>
                {head.map((r) => line(r, false))}
                {folded.length > 0 ? (
                    <tr data-loan-fold="" data-print="hide">
                        <td colSpan={7} className="border-b border-border bg-surface-muted py-1.5 text-left">
                            {/* Under touch the button and its dates are held at the left, so they are in view
                                whatever the table is scrolled to. */}
                            {touch ? (
                                <div className="sticky left-0 flex w-[calc(100vw-2rem-2px)] max-w-full flex-col items-center px-2">{foldControl}</div>
                            ) : foldControl}
                        </td>
                    </tr>
                ) : null}
            </tbody>
            {/* The folded payments, a row group of their own the fold's button controls. */}
            {folded.length > 0 ? <tbody id={foldedId}>{folded.map((r) => line(r, !open))}</tbody> : null}
            <tbody>{tail.map((r) => line(r, false))}</tbody>
        </table>
        </TouchFrame>
    );
}
