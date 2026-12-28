import { formatCurrency } from '@/lib/money';
import type { LoanScheduleResult } from '@/types/report';

import type { SummaryCell } from '../SummaryStrip';

/**
 * The loan's five figures (ADR-0118 D11), as cells: the balance today, the next payment
 * and what it is made of, the payments left, the payoff date and the interest still to
 * pay. The desktop's strip and the phone's figure grid both draw these cells, so a
 * figure, its caption and its note are written once. Every figure is the server's.
 */
export function loanFigureCells(result: LoanScheduleResult): SummaryCell[] {
    const ccy = result.currencyCode ?? '';
    const money = (n: number | null) => (n === null ? '—' : formatCurrency(n, ccy));
    const next = result.nextPayment;
    return [
        { label: 'Balance today', value: money(result.balanceToday) },
        {
            label: 'Next payment',
            value: next === null ? '—' : money(next.total),
            suffix: next === null ? undefined : `on ${next.date}`,
            note: next === null ? undefined : (
                <>
                    principal and interest <span className="font-mono tabular-nums">{money(next.principalAndInterest)}</span>
                    {next.escrow === 0 ? null : (
                        <> + escrow <span className="font-mono tabular-nums">{money(next.escrow)}</span></>
                    )}
                </>
            ),
            weight: 1.7,
        },
        { label: 'Payments left', value: String(result.paymentsLeft), weight: 0.8 },
        { label: 'Paid off', value: result.paidOffOn ?? '—' },
        { label: 'Interest still to pay', value: money(result.interestToPay) },
    ];
}
