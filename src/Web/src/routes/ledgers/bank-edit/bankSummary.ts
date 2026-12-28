import { counterpartyWords, type CounterpartyKind } from '@/lib/counterparty';
import { currencyAffix, formatSignedAmount } from '@/lib/money';

import type { BankMergeCandidateParts } from './bankMergeCandidateParts';
import type { PostingDraft } from './postingDraft';

/**
 * The phone editor's footer summary for a bank transaction: what it would be, and the
 * figure it comes to, kept in view beside Save. Pure text; the footer draws it. The
 * investment editor's twin is `investment-edit/investmentSummary.ts`, and the two share the
 * footer's neutral summary shape (headline, detail, figure label, figure, tone).
 *
 *   headline  the payee, or "No payee"
 *   detail    the counterparty's FULL path (an account's, for a transfer), "N splits" on a
 *             split, or "No category" / "No account" while none is picked ("Unknown category" /
 *             "Unknown account" when one is picked but its path cannot be resolved); with a
 *             merge armed, the candidate's payee and counterparty
 *   figure    the signed figure, red (`danger`) when negative and plain when positive; `—`
 *             (null) until an amount is typed; the "mixed" marker (`mixed`) when a category's
 *             register pays from accounts in more than one currency, where no figure adds
 *             currencies (ADR-0114 D7)
 *
 * With a merge armed the summary is the fold's: "Fold into <date>", the candidate's payee and
 * path, and the figure the fold keeps.
 *
 * THE FIGURE CARRIES NO CURRENCY SYMBOL (as in the series editor's footer, ADR-0134 H5): the
 * sheet's subtitle names the currency, and every footer prints its figure the one way. It is
 * the register's signed amount (`formatSignedAmount`, which owns the digits and the minus) less
 * the symbol its own formatter printed.
 */
export type FigureTone = 'default' | 'danger' | 'muted';

export interface BankSummary {
    headline: string;
    detail: string;
    figureLabel: 'Amount';
    /** The signed figure, or null while there is none (the footer prints a dash). */
    figure: string | null;
    /** True in place of a figure that cannot be one: a category's register across currencies. */
    mixed: boolean;
    figureTone: FigureTone;
}

/** A signed figure as the footer prints it: the register's digits and minus, no symbol. */
export function signedFigureText(amount: number, currency: string): string {
    const text = formatSignedAmount(amount, currency);
    const affix = currencyAffix(currency);
    if (affix === null) return text;
    // A symbol spelled as a code leaves the space it was set off by (KWD): close it up to the sign.
    return text.replace(affix.symbol, '').replace(/^([-\u2212])\s+/, '$1').trim();
}

export interface BankSummaryContext {
    payee: string;
    postings: readonly Pick<PostingDraft, 'counterpartyId' | 'amount'>[];
    /** The editor's running total in the one currency every posting is in; `amount` is null
     *  across currencies (the hook's `sourceTotal`). */
    total: { amount: number | null; currency: string };
    counterpartyKind: CounterpartyKind;
    /** An account or category as its full path; null if unknown. */
    pathOf: (accountId: string) => string | null;
    /** The armed merge candidate, whose fold replaces the transaction. */
    fold: BankMergeCandidateParts | null;
    /** A figure that is not yet posted is muted, never red (the series editor, ADR-0023 §H). */
    muted?: boolean;
}

export function bankSummary(ctx: BankSummaryContext): BankSummary {
    const { total, muted = false } = ctx;
    const toneOf = (amount: number): FigureTone => (muted ? 'muted' : amount < 0 ? 'danger' : 'default');

    if (ctx.fold !== null) {
        const { fold } = ctx;
        return {
            headline: `Fold into ${fold.dateLabel}`,
            detail: [fold.payeeLabel, fold.counterparty].filter((part) => part !== null && part !== '').join(' · '),
            figureLabel: 'Amount',
            figure: fold.amount !== null ? signedFigureText(fold.amount, total.currency) : null,
            mixed: false,
            figureTone: fold.amount !== null ? toneOf(fold.amount) : muted ? 'muted' : 'default',
        };
    }

    const payee = ctx.payee.trim();
    const one = ctx.postings.length === 1 ? ctx.postings[0]! : null;
    const word = counterpartyWords(ctx.counterpartyKind).lower;
    // "No <word>" means nothing is picked; an id whose path cannot be resolved (the list has not
    // loaded, or the account is hidden or deleted) is a pick we cannot name, so it says so.
    const detail = ctx.postings.length > 1
        ? `${ctx.postings.length} splits`
        : one?.counterpartyId != null
            ? (ctx.pathOf(one.counterpartyId) ?? `Unknown ${word}`)
            : `No ${word}`;

    // A figure is there once any line carries a number; a blank line adds nothing to it.
    const typed = ctx.postings.some((p) => p.amount.trim().length > 0 && Number.isFinite(Number(p.amount)));
    const mixed = typed && total.amount === null;
    const amount = typed ? total.amount : null;
    return {
        headline: payee.length > 0 ? payee : 'No payee',
        detail,
        figureLabel: 'Amount',
        figure: amount !== null ? signedFigureText(amount, total.currency) : null,
        mixed,
        figureTone: amount !== null ? toneOf(amount) : muted ? 'muted' : 'default',
    };
}
