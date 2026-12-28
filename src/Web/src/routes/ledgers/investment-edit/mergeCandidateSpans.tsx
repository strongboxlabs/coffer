import type { ReactElement } from 'react';

import type { MergeCandidateParts } from './mergeCandidateParts';

/** Which part of a merge candidate a span prints, in the order a candidate reads. */
export type MergeCandidateSpanKey =
    'date' | 'action' | 'payee' | 'arrow' | 'counterparty' | 'ticker' | 'shares' | 'amount';

export interface MergeCandidateSpan {
    key: MergeCandidateSpanKey;
    node: ReactElement;
}

/**
 * The parts a span set draws. An investment candidate always has an amount; a bank candidate
 * has none on a category's register (the server's candidate has no figure of its own, so the
 * editor derives it from the row's stored sum, which it cannot on a category), so its amount
 * is nullable and its span is left out.
 */
export type MergeCandidateSpanParts = Omit<MergeCandidateParts, 'amountLabel'> & { amountLabel: string | null };

/**
 * Each part of a merge candidate as the span that prints it, in the register's order: a subtle
 * date, the action as it stands, a medium payee, a subtle `→` before the other account of a
 * cash transfer, a medium ticker, subtle shares, and the amount in the mono face. A part the
 * candidate has none of is left out; the date is always there, and so is the amount unless the
 * candidate carries none. The desktop's chip and the phone's card both draw these, so the faces
 * cannot drift between them; each lays them out its own way and the span is where the face lives.
 */
export function mergeCandidateSpans(parts: MergeCandidateSpanParts): MergeCandidateSpan[] {
    const { dateLabel, actionLabel, payeeLabel, counterparty, ticker, sharesLabel, amountLabel } = parts;
    const spans: (MergeCandidateSpan | null)[] = [
        { key: 'date', node: <span key="date" className="text-text-subtle">{dateLabel}</span> },
        actionLabel ? { key: 'action', node: <span key="action">{actionLabel}</span> } : null,
        payeeLabel ? { key: 'payee', node: <span key="payee" className="font-medium">{payeeLabel}</span> } : null,
        counterparty ? { key: 'arrow', node: <span key="arrow" className="text-text-subtle">→</span> } : null,
        counterparty ? { key: 'counterparty', node: <span key="counterparty">{counterparty}</span> } : null,
        ticker ? { key: 'ticker', node: <span key="ticker" className="font-medium">{ticker}</span> } : null,
        sharesLabel ? { key: 'shares', node: <span key="shares" className="text-text-subtle">{sharesLabel}</span> } : null,
        amountLabel !== null
            ? { key: 'amount', node: <span key="amount" className="font-mono tabular-nums">{amountLabel}</span> }
            : null,
    ];
    return spans.filter((span) => span !== null);
}
