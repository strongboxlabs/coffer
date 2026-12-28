import { formatCurrency } from '@/lib/money';
import type { BudgetCategoryRow, RateUnavailable } from '@/lib/types';

import { hasStoredTarget, pastMark } from './cumulative';

/** How a row's spend compares with its mark, as the two figures print. */
export type RowDifference =
    /** Past the mark by `amount` (always positive). */
    | { kind: 'over'; amount: number }
    /** Short of the mark by `amount` (always positive). */
    | { kind: 'under'; amount: number }
    /** Exactly at the mark. */
    | { kind: 'at' }
    /** A spend or a mark that needs a missing rate: nothing to judge by, and these name it. */
    | { kind: 'no-rate'; missing: readonly RateUnavailable[] }
    /** No mark to judge by: a category with no history and no target. */
    | { kind: 'new' };

/** What a row's target cell shows. */
export type RowTarget =
    /** The row's mark, in the reporting currency. */
    | { kind: 'figure'; amount: number }
    /** The mark needs a missing rate; these name it (the target's own pair first when it is the target that did not convert). */
    | { kind: 'no-rate'; missing: readonly RateUnavailable[] }
    /** Nothing to compare against. */
    | { kind: 'none' };

/** The facts one budget row prints, as a pure function of the row, for both layouts. */
export interface BudgetRowFigures {
    /** The row's spend, or null with `spentMissing` naming the rates it needs. */
    spent: number | null;
    spentMissing: readonly RateUnavailable[];
    /** A target is STORED for this row and month, whether or not it converted. */
    typed: boolean;
    /** Stored in another currency whose rate for the month is missing: `target` is null though one is stored. */
    unconverted: boolean;
    target: RowTarget;
    difference: RowDifference;
}

/**
 * Everything a row says about itself.
 *
 * Everything compares against the MARK, never `typical`: the mark is the typed target
 * where there is one, so judging against history after someone has said what they
 * intend is answering a question nobody asked. Over is over: any amount past it counts,
 * and "at" means exactly at it.
 *
 * A mark that is null for a missing rate (ADR-0114 D9) is not "nothing to compare
 * against": a target typed in another currency can sit behind it, so it reads "no rate",
 * never what an unset row reads.
 */
export function budgetRowFigures(row: BudgetCategoryRow, currency: string): BudgetRowFigures {
    const missing = row.rateUnavailable ?? [];
    const typed = hasStoredTarget(row);
    const unconverted = typed && row.target === null;
    // An unconverted target's own pair is the one to name; the row's other missing rates
    // (its spend's, its window's) are named on their own figures.
    const targetMissing = unconverted
        ? missing.filter((m) => m.fromCurrency === row.targetCurrencyCode && m.toCurrency === currency)
        : [];

    const target: RowTarget = row.mark !== null ? { kind: 'figure', amount: row.mark }
        : targetMissing.length > 0 ? { kind: 'no-rate', missing: targetMissing }
            : missing.length > 0 ? { kind: 'no-rate', missing }
                : { kind: 'none' };

    const diff = pastMark(row, currency);
    const difference: RowDifference = diff === null && missing.length > 0 ? { kind: 'no-rate', missing }
        : diff === null ? { kind: 'new' }
            : diff === 0 ? { kind: 'at' }
                : diff > 0 ? { kind: 'over', amount: diff } : { kind: 'under', amount: Math.abs(diff) };

    return { spent: row.actual, spentMissing: missing, typed, unconverted, target, difference };
}

/** The Difference column's text where it is a figure: `+$X` over, `−$X` under, `—` at the mark, `new` with no mark. A no-rate difference has no text: it draws the rate note. */
export function differenceText(difference: RowDifference, currency: string): string | null {
    switch (difference.kind) {
        case 'over': return `+${formatCurrency(difference.amount, currency)}`;
        case 'under': return `−${formatCurrency(difference.amount, currency)}`;
        case 'at': return '—';
        case 'new': return 'new';
        case 'no-rate': return null;
    }
}

/** The sentence naming the currency an unconverted target was typed in. */
export function typedInWords(row: Pick<BudgetCategoryRow, 'targetCurrencyCode'>): string {
    return `Typed in ${row.targetCurrencyCode}, which has no rate for this month.`;
}

/** What the target's own control says it is, in words: its hover title on the desktop. */
export function targetTitle(figures: Pick<BudgetRowFigures, 'typed' | 'unconverted'>, row: Pick<BudgetCategoryRow, 'targetCurrencyCode'>): string {
    return figures.unconverted
        ? `Your target. ${typedInWords(row)} Press Enter on the empty field to clear it, or type a new one.`
        : figures.typed ? 'Your target. Clear it to go back to the usual.' : 'Set a target';
}

/** Why a row's target cannot be set: another category already holds one (ADR-0099 D1a). */
export function blockedTargetWords(blocker: string): string {
    return `“${blocker}” already has a target for this month, and one target `
        + 'covers everything beneath it. Clear that one to set this.';
}
