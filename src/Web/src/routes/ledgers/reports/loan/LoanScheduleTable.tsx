import { useId, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';

import { cn } from '@/lib/cn';
import { formatCurrency } from '@/lib/money';
import type { LoanScheduleRow } from '@/types/report';

import { foldRows } from './loanModel';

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
 */
export function LoanScheduleTable({ rows, currencyCode }: { rows: readonly LoanScheduleRow[]; currencyCode: string }) {
    const [open, setOpen] = useState(false);
    const foldedId = useId();
    const { head, folded, tail } = foldRows(rows);
    const money = (n: number) => formatCurrency(n, currencyCode);

    const line = (r: LoanScheduleRow, hidden: boolean) => (
        <tr
            key={r.number}
            // Hidden on screen while folded; every row prints.
            className={cn(hidden && 'hidden print:table-row')}
        >
            <td className={cn(LEFT, 'pl-0')}>{r.number}</td>
            <td className={LEFT}>{r.date}</td>
            <td className={TD}>{money(r.principalAndInterest)}</td>
            <td className={TD}>{money(r.interest)}</td>
            <td className={TD}>{money(r.principal)}</td>
            <td className={TD}>{money(r.escrow)}</td>
            <td className={TD}>{money(r.balanceAfter)}</td>
        </tr>
    );

    return (
        <table aria-label="Payments still to come" className="w-full border-collapse text-xs">
            <thead>
                <tr>
                    <th className={cn(TH, 'w-fixed-48px pl-0 text-left')}>#</th>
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
                            <button
                                type="button"
                                aria-expanded={open}
                                aria-controls={foldedId}
                                onClick={() => setOpen((v) => !v)}
                                className="inline-flex items-center gap-1.5 rounded text-xs font-medium text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                            >
                                {open
                                    ? <ChevronDown className="size-icon-xs" aria-hidden />
                                    : <ChevronRight className="size-icon-xs" aria-hidden />}
                                {open ? `Hide ${folded.length} payments` : `Show ${folded.length} more payments`}
                            </button>
                            <span className="ml-2 text-[0.6875rem] text-text-subtle">
                                {folded[0]!.date} to {folded[folded.length - 1]!.date}
                            </span>
                        </td>
                    </tr>
                ) : null}
            </tbody>
            {/* The folded payments, a row group of their own the fold's button controls. */}
            {folded.length > 0 ? <tbody id={foldedId}>{folded.map((r) => line(r, !open))}</tbody> : null}
            <tbody>{tail.map((r) => line(r, false))}</tbody>
        </table>
    );
}
