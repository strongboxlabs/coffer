import { roundToMinorUnits } from '@/lib/money';
import type { BudgetCategoryRow } from '@/lib/types';

import { hasStoredTarget } from './cumulative';

/** How a field was left: Enter, or a blur (the desktop's two ways out of the cell). */
export type CommitMoment = 'enter' | 'blur';

/** What a typed figure comes to, for the page that wrote it to act on. */
export type TargetCommit =
    /** Nothing to say: the figure is what the row already holds, or an empty field left untouched. */
    | { kind: 'none' }
    /** The row keeps its target: the typed text is negative or is not a number. */
    | { kind: 'keep'; reason: 'negative' | 'not-a-number' }
    /** Delete the stored target, at the version the field opened on. */
    | { kind: 'clear'; version: number }
    /** Store `amount`, already at the currency's places, at the version the field opened on. */
    | { kind: 'set'; amount: number; version: number };

/**
 * What a target field's text means for its row, as one rule for both layouts.
 *
 * Empty clears a target the row showed, by blur or Enter. One that could not convert
 * (ADR-0114 D9) had no number to delete, so the field opened empty, and only Enter
 * clears it: a blur means the reader left a field they never changed. A negative or
 * non-number keeps the old value. A figure equal to the row's sends nothing. Otherwise
 * the figure is the reporting currency's money, at its places, half away from zero, by
 * Enter as by blur (ADR-0114 D12, D15). The field is seeded with every digit the stored
 * figure carries, so text equal to the figure the row holds returns before the rounding,
 * and a stored one finer than its currency is never rewritten by a visit.
 *
 * `openedVersion` is the version of the cell when the field opened, whatever a refetch
 * has brought in since: a write names it so another writer's change in between
 * conflicts rather than being overwritten (ADR-0126).
 */
export function decideTargetCommit(
    draft: string,
    how: CommitMoment,
    row: Pick<BudgetCategoryRow, 'target' | 'targetCurrencyCode'>,
    currency: string,
    openedVersion: number,
): TargetCommit {
    const trimmed = draft.trim();
    if (trimmed === '') {
        const unconverted = hasStoredTarget(row) && row.target === null;
        return row.target !== null || (unconverted && how === 'enter')
            ? { kind: 'clear', version: openedVersion }
            : { kind: 'none' };
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) return { kind: 'keep', reason: 'not-a-number' };
    if (parsed < 0) return { kind: 'keep', reason: 'negative' };
    if (parsed === row.target) return { kind: 'none' };
    const rounded = roundToMinorUnits(parsed, currency);
    if (rounded === row.target) return { kind: 'none' };
    return { kind: 'set', amount: rounded, version: openedVersion };
}
