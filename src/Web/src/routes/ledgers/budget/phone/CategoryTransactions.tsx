import { Link } from '@tanstack/react-router';

import { FIELD_LABEL_CLASS, PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';
import { formatLedgerDate } from '@/lib/dates';
import { formatCurrency } from '@/lib/money';
import type { RateUnavailable } from '@/lib/types';

import { useLeaveSheets } from '../../phone/GoToLeave';
import { budgetTransactionsModel, TRANSACTIONS_WORDS } from '../budgetTransactionsModel';
import { useBudgetCategoryTransactions } from '../useBudgetCategoryTransactions';

const NOTE = cn('text-text-muted', PHONE_FIELD_TEXT.note);

/**
 * A category's transactions for the month, under its figures in the sheet (ADR-0135): the desktop's one
 * fetch (`useBudgetCategoryTransactions`, 200 lines, read once while shown) and its model
 * (`budgetTransactionsModel`), drawn as line rows. A line is its date, its payee (with the
 * sub-category it landed in when the row has children, and a line whose day has no rate says so), and
 * its amount in its OWN currency in the row's sign; the memo the desktop keeps as a hover title is a
 * second line, because a phone has no hover.
 *
 * Covers the whole subtree, so the lines add up to the row they hang from. Where lines are in another
 * currency the foot says they are converted at each one's date in the row's figure: nothing is summed here.
 *
 * "Open the register" is a 44px link to the category's register with its sub-categories included. It
 * leaves through `useLeaveSheets`, so the history does not keep the sheet's entry as a spare step
 * between the budget and the register.
 */
export function CategoryTransactions({
    ledgerId,
    categoryId,
    monthKey,
    hasKids,
    currency,
    missing,
}: {
    ledgerId: string;
    categoryId: string;
    monthKey: string;
    hasKids: boolean;
    /** The reporting currency the row's figure is in. */
    currency: string;
    /** Every missing rate the row's figures needed. */
    missing: readonly RateUnavailable[];
}) {
    const query = useBudgetCategoryTransactions(ledgerId, categoryId, monthKey);
    const leave = useLeaveSheets();

    // The caption of a block with no caption of its own on the desktop: the editors' 10px capitals, the
    // size a list's title takes under the figures above it.
    // 4px above (under the bar's own 12) and 4px below, so the first row starts 4px under its caption.
    const heading = <h3 className={cn('py-1', FIELD_LABEL_CLASS)}>Transactions</h3>;

    // Reserves height while loading, so the list does not open one line tall and grow under the thumb.
    if (query.isPending) {
        return (
            <section>
                {heading}
                <p className={cn('flex h-fixed-160px items-start pt-2', NOTE)}>{TRANSACTIONS_WORDS.loading}</p>
            </section>
        );
    }
    if (query.isError) {
        return (
            <section>
                {heading}
                <p className={cn('pt-2 text-state-danger', PHONE_FIELD_TEXT.note)}>{TRANSACTIONS_WORDS.error}</p>
            </section>
        );
    }

    const model = budgetTransactionsModel(query.data ?? { lines: [], hasMore: false }, currency, missing, hasKids);
    if (model === null) {
        return (
            <section>
                {heading}
                <p className={cn('pt-2', NOTE)}>{TRANSACTIONS_WORDS.empty}</p>
            </section>
        );
    }

    return (
        <section>
            {heading}
            <ul>
                {model.lines.map((l) => (
                    // 44px at the least, so a line row is a thumb tall and the payees stand in one column:
                    // the date has a width of its own (a short date does not pull its payee left).
                    <li key={l.legId} className="flex min-h-control-44px flex-col justify-center border-b border-border/50 py-2">
                        <div className="flex items-baseline gap-2 text-base">
                            <span className={cn('min-w-fixed-96px shrink-0 tabular-nums text-text-subtle', PHONE_FIELD_TEXT.note)}>
                                {formatLedgerDate(l.postedAt)}
                            </span>
                            <span className="min-w-0 flex-1 break-words text-text">
                                {l.payee}
                                {/* Which sub-category it landed in: the reason a subtree list is legible. */}
                                {l.subcategory !== null ? <span className="text-text-muted"> · {l.subcategory}</span> : null}
                                {l.noRate !== null ? <span className="text-text-muted"> · {l.noRate}</span> : null}
                            </span>
                            <span className="shrink-0 whitespace-nowrap font-mono tabular-nums">
                                {formatCurrency(l.amount, l.currencyCode)}
                            </span>
                        </div>
                        {l.memo !== null && l.memo !== '' ? (
                            <p className={NOTE}>{l.memo}</p>
                        ) : null}
                    </li>
                ))}
            </ul>
            <div className={cn('pt-2', NOTE)}>
                <p>
                    {model.countSentence}
                    {model.convertedSentence}
                </p>
                {/* With the subtree ON. A budget row is a ROLLUP, so the number just read already contains
                    every descendant; a register scoped to the parent alone would open empty and contradict
                    the figure that prompted the tap. */}
                <p className="flex flex-wrap items-center gap-x-1">
                    <Link
                        to="/ledgers/$ledgerId/accounts/$accountId"
                        params={{ ledgerId, accountId: categoryId }}
                        search={{ subcategories: true }}
                        onClick={leave}
                        className="inline-flex min-h-control-44px items-center text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    >
                        Open the register
                    </Link>
                    <span>for the full history.</span>
                </p>
            </div>
        </section>
    );
}
