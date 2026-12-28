import { currencySymbol } from '@/lib/money';
import type { BudgetTransactionLine, BudgetTransactionPage, RateUnavailable } from '@/lib/types';

/** The three states a category's transactions are in before there are lines to draw. */
export const TRANSACTIONS_WORDS = {
    loading: 'Loading transactions…',
    error: 'Could not load transactions for this category.',
    empty: 'No transactions this month.',
} as const;

/** One line a category's transactions list draws. */
export interface TransactionLineFacts {
    legId: string;
    postedAt: string;
    /** The payee, or "(no payee)". */
    payee: string;
    memo: string | null;
    /** The sub-category it landed in; null unless the category has children, where it is the reason the list is legible. */
    subcategory: string | null;
    /** "no CAD to USD rate for this day" when the line's own day has no rate (ADR-0114 D9); null otherwise. */
    noRate: string | null;
    /** The amount in the line's own currency, in the row's sign: the wire's negated, so a spend reads positive as the row does and a refund negative. */
    amount: number;
    currencyCode: string;
}

export interface TransactionsModel {
    lines: TransactionLineFacts[];
    /** "Showing the N most recent. " when the category exceeds the endpoint's ceiling, else "N transaction(s) this month. ". Ends in a space. */
    countSentence: string;
    /** Names the currencies the row's figure converted, where lines are in another; null when every line is in the reporting currency. Ends in a space. */
    convertedSentence: string | null;
}

/**
 * A category's transactions as the Budget draws them, from the page the endpoint answered.
 *
 * Covers the whole SUBTREE, so the list adds up to the number on the row it hangs from:
 * that row is a rollup. Each line is named by its own leg and printed in its own
 * currency, the paying account's, while the row's figure is in the reporting currency,
 * each line converted at its own date (ADR-0114 D7). Where lines are in another
 * currency the closing sentence says so: that is where a reader adds the lines up and
 * finds they do not match the row. A line whose day has no rate says so on itself
 * (ADR-0114 D9).
 *
 * Returns null for a page with no lines: the caller says so in `TRANSACTIONS_WORDS.empty`.
 */
export function budgetTransactionsModel(
    page: Pick<BudgetTransactionPage, 'lines' | 'hasMore'>,
    currency: string,
    missing: readonly RateUnavailable[],
    hasKids: boolean,
): TransactionsModel | null {
    const lines = page.lines;
    if (lines.length === 0) return null;

    // The other currencies the lines are in, by the symbol each line prints in.
    const others = [...new Set(lines.map((l) => l.currencyCode).filter((c) => c !== currency))].sort();
    const symbols = others.map((c) => currencySymbol(c));
    const convertedSentence = others.length === 0 ? null
        : `The ${symbols.length === 1 ? symbols[0] : `${symbols.slice(0, -1).join(', ')} and ${symbols.at(-1)}`} lines `
            + `are converted to ${currency} at each one's date in the row's figure. `;
    const noRateFor = (l: BudgetTransactionLine) => missing.some((m) =>
        m.fromCurrency === l.currencyCode && m.toCurrency === currency && m.date === l.postedAt.slice(0, 10));

    return {
        lines: lines.map((l) => ({
            legId: l.legId,
            postedAt: l.postedAt,
            payee: l.payee ?? '(no payee)',
            memo: l.memo,
            subcategory: hasKids && l.counterpartyAccountName !== null ? l.counterpartyAccountName : null,
            noRate: noRateFor(l) ? `no ${l.currencyCode} to ${currency} rate for this day` : null,
            amount: -l.amount,
            currencyCode: l.currencyCode,
        })),
        countSentence: page.hasMore
            ? `Showing the ${lines.length} most recent. `
            : `${lines.length} transaction${lines.length === 1 ? '' : 's'} this month. `,
        convertedSentence,
    };
}
