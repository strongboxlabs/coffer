import { shiftDateInputValue, toDateInputValue } from '@/lib/dates';

/**
 * A fixed range's end, between how it is stored and how a person reads it.
 *
 * STORED, `to` IS EXCLUSIVE (the API's ReportSpec.ToUtc): a report counts what
 * falls before it, so a range through 31 March stores 1 April at 00:00 UTC, the
 * same bound the calendar-year item and the Overview's cash-flow months write. A
 * person thinks in the last day included, so the UI converts at the edge and
 * nowhere else: the To field shows and takes that day, and every description of a
 * range says it. Custom ranges saved before the To field converted stored the
 * picked day itself; migration 304 moved them a day later. It left alone the ones
 * whose picked day it could not tell from an exclusive bound or could not move: a
 * custom range typed with exactly a calendar year's or a whole month's bounds (it
 * now reads as that year or month, without the picked day), a day that does not
 * exist, and 9999-12-31. A range saved after the upgrade from a tab still running
 * the old SPA also stores the picked day, and nothing on the server can tell it
 * from a correct one.
 *
 * Both directions are calendar arithmetic on the ISO day in UTC. Local time never
 * enters: a bound at 00:00 UTC read in a western zone is the evening before, and
 * would be off by the day this exists to get right.
 */

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * `day` moved by `by` days, or null when `day` is not a real day or the result
 * leaves the four-digit years the API reads. A real day only, because Date takes
 * 2025-02-30 as 2 March rather than refusing it.
 */
function shiftDay(day: string, by: number): string | null {
    if (!ISO_DAY.test(day) || toDateInputValue(`${day}T00:00:00Z`) !== day) return null;
    const moved = shiftDateInputValue(day, by);
    return ISO_DAY.test(moved) ? moved : null;
}

/**
 * The last day a stored `to` includes, as `YYYY-MM-DD`: the day before the bound.
 * A bound with no readable day (a hand-edited link) is shown as written, since
 * there is no day to step back from; the API refuses it and the report says so.
 */
export function lastDayIncluded(to: string): string {
    const day = to.slice(0, 10);
    return shiftDay(day, -1) ?? day;
}

/**
 * The bound to store for a range whose last day is `day`: the next day at 00:00
 * UTC. Null for 9999-12-31, whose next day has a five-digit year the API cannot
 * read, and for anything that is not a real day.
 */
export function exclusiveEnd(day: string): string | null {
    const next = shiftDay(day, 1);
    return next === null ? null : `${next}T00:00:00Z`;
}

/** The last day the To field offers: the last one with a next day the API reads. */
export const LAST_PICKABLE_DAY = '9999-12-30';
