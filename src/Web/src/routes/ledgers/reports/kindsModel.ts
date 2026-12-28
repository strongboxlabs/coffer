import type { ReportTransactionKind } from '@/types/report';

/**
 * The Transactions report's Kinds (ADR-0117 D5) as data: which lines it lists, by the
 * other side of each one: an expense category, an income category, or another real
 * account (a transfer). All three by default. The Kinds popover and the phone's
 * settings row both read it.
 *
 * ALL IS THE ABSENCE OF A CHOICE, and it also lists the adjustment lines no kind
 * names (ADR-0117 D5), so ticking the third kind back on returns to it rather than
 * to the three kinds without adjustments. At least one stays ticked: a list of no
 * kind is no report.
 */

/** The kinds in the order the control lists them. */
export const TRANSACTION_KINDS: readonly ReportTransactionKind[] = ['Expense', 'Income', 'Transfer'];

/** What the control says under its choices. */
export const KINDS_HINT = 'All three also lists adjustments. At least one stays on.';

/** Whether a kind is listed; absent is all three. */
export const kindOn = (kinds: readonly ReportTransactionKind[] | undefined, k: ReportTransactionKind): boolean =>
    kinds === undefined || kinds.includes(k);

/**
 * The kinds after `k` is flipped, or null when the flip is refused (the last kind
 * on stays on). All three is absent, never the full list.
 */
export function toggleKind(
    kinds: readonly ReportTransactionKind[] | undefined,
    k: ReportTransactionKind,
): { kinds: ReportTransactionKind[] | undefined } | null {
    const next = TRANSACTION_KINDS.filter((x) => (x === k ? !kindOn(kinds, x) : kindOn(kinds, x)));
    if (next.length === 0) return null;
    return { kinds: next.length === TRANSACTION_KINDS.length ? undefined : next };
}

/** What the control's button says: All, or the kinds listed. */
export const kindsLabel = (kinds: readonly ReportTransactionKind[] | undefined): string =>
    (kinds === undefined ? 'All' : TRANSACTION_KINDS.filter((k) => kindOn(kinds, k)).join(', '));
