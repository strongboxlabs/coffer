import type { CategoryNode, RateUnavailable } from '@/lib/types';
import { sumAmounts } from '@/lib/money';

/** The kinds the Categories list draws, each as its own section, in this order. */
export const SECTION_KINDS = ['income', 'expense', 'adjustment'] as const;

/**
 * Normalize a category's raw signed total to a positive-natural display
 * magnitude: expense nets positive (stays as-is), income nets negative so
 * earnings read positive under the Income header.
 *
 * `adjustment` (mig 224) is deliberately NOT normalized, and the arm is written
 * out rather than left to fall through a default. The
 * other two kinds have a natural direction (money earned, money spent) and
 * the negation exists to make each read positive under its own header. An
 * adjustment has no such direction: marking a house up and reconciling a
 * retirement balance down are the same kind of entry with opposite signs.
 * Negating it would assert the income reading; leaving it signed states what
 * happened.
 */
export function displayTotal(total: number, kind: string): number {
    switch (kind) {
        case 'income': return -total;
        case 'adjustment': return total;
        default: return total;
    }
}

/**
 * One kind's section total, over every category of that kind in `totalOf`: in the ledger's reporting
 * currency, every total converted. A category whose total needs a missing rate makes the sum "no rate"
 * (`missing` lists the rates), never a partial sum (ADR-0114 D9). Null when the total is left off
 * (`totalOf` is null: a search shows part of the tree, and a total of part of it would read as the whole)
 * or the categories read has not answered yet (`currencyKnown` false).
 */
export function kindTotal(
    totalOf: readonly CategoryNode[] | null,
    currencyKnown: boolean,
    kind: string,
): { amount: number; missing: RateUnavailable[] } | null {
    if (totalOf === null || !currencyKnown) return null;
    const ofKind = totalOf.filter((c) => c.categoryKind === kind);
    const missing = ofKind.flatMap((c) => (c.total === null ? (c.rateUnavailable ?? []) : []));
    if (ofKind.some((c) => c.total === null)) return { amount: 0, missing };
    const rawSum = sumAmounts(ofKind.map((c) => c.total!));
    return { amount: displayTotal(rawSum, kind), missing };
}
