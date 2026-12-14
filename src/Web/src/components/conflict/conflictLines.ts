// The lines of a version-conflict dialog (FU-100): ONLY the fields where the reader's
// pending edit differs from the thing as it is now, labelled as the editors label them.
// A field the edit leaves alone is not compared, so it never appears. The transactions'
// builders (transactionConflictLines.ts) and every other entity's use these.

/** One field that differs: what the user typed, and what is saved now. */
export interface ConflictLine {
    label: string;
    mine: string;
    current: string;
}

/** What a field with no value reads as. */
export const NONE = '(none)';

/** A value as the dialog shows it: blank reads as (none). */
export const shown = (value: string): string => (value === '' ? NONE : value);

/** Trimmed text, absent as ''. */
export const text = (value: string | null | undefined): string => (value ?? '').trim();

/** A calendar day, `yyyy-MM-dd`, from a date or timestamp text; '' when absent. */
export const day = (iso: string | null | undefined): string => (iso ? iso.slice(0, 10) : '');

/** Two numbers equal to the rounding noise of a float, absent equal to absent. */
export const sameNumber = (a: number | null | undefined, b: number | null | undefined): boolean =>
    (a ?? null) === null || (b ?? null) === null
        ? (a ?? null) === (b ?? null)
        : Math.abs(a! - b!) < 1e-9;

/** A set of names as one line, in a stable order. */
export const listText = (items: readonly string[] | null | undefined): string =>
    [...(items ?? [])].sort((a, b) => a.localeCompare(b)).join(', ');

/** Adds a line when the two texts differ. `mine` and `current` are already display text. */
export function pushDiff(out: ConflictLine[], label: string, mine: string, current: string): void {
    if (mine !== current) out.push({ label, mine: shown(mine), current: shown(current) });
}

/** Reads `current` as a record, or an empty one when it is not (a malformed answer compares nothing). */
export function asRecord(current: unknown): Record<string, unknown> {
    return typeof current === 'object' && current !== null ? (current as Record<string, unknown>) : {};
}
