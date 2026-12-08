import { toDateInputValue } from './dates';

/**
 * The tax date field, shared by the bank and investment editors so both
 * follow one rule.
 *
 * The server stores the tax date AS ENTERED: `transacted_at` is null when
 * nobody entered one, and any entered value is kept, a value on the posted day
 * included. The implied tax date (the posted date when none was entered) is
 * never stored and never seeded into the field.
 *
 * The seed and the writer must agree. The writers send null for a blank
 * field, and the investment save replaces the whole record, so a seed that
 * blanked an entered value would make an untouched save clear it.
 */

/** The field's starting value: the entered tax date as a date-input value, or
 *  '' when none was entered. */
export function seedTaxDate(transactedAt: string | null | undefined): string {
    return transactedAt ? toDateInputValue(transactedAt) : '';
}

/** The request value for the field: null when blank ("not entered"), else the
 *  picked day at UTC midnight, as every calendar date is sent. */
export function taxDateToRequest(value: string): string | null {
    return value.length === 0 ? null : `${value}T00:00:00.000Z`;
}
