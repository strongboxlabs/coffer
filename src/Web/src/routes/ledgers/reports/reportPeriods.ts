import type { ReportRow, ReportTimeBucket } from '@/types/report';

import { lastDayIncluded } from './rangeEnd';

/**
 * A report's periods, labelled as the server labels them (`2026-05`, `2026-Q2`,
 * `2026`, `2026-05-14`), all in UTC as the server keys them.
 */

/**
 * The columns, ascending — EVERY period in range, not only the ones with
 * postings.
 *
 * Taking the axis from the rows drops a month with no activity entirely: the
 * gap reads as no column rather than as zero, and the columns either side of
 * it then look adjacent when they are not. A quiet month is a fact about the
 * ledger and belongs on the chart.
 *
 * Falls back to the periods present when the range is open-ended, which is the
 * one case where nothing says how far the axis should run.
 */
export function periodsOf(
    rows: readonly ReportRow[],
    bucket: ReportTimeBucket,
    fromUtc: string | null,
    toUtc: string | null,
): string[] {
    if (bucket === 'None') return [];

    const present = new Set<string>();
    for (const r of rows) if (r.period) present.add(r.period);

    if (fromUtc === null || toUtc === null) return [...present].sort();

    const out: string[] = [];
    const end = new Date(toUtc);
    // From the start of the period the range starts in. A range starting on the
    // 31st walked from that day would land on 31 February, which is 3 March, and
    // February would have no column (31 March plus a quarter skips the second
    // quarter the same way); the 1st of every month exists. A day is its own
    // period's start.
    const cursor = periodStart(new Date(fromUtc), bucket);
    // Guarded: a malformed range must not spin. 3660 is ten years of days,
    // which is past any axis a person reads.
    // The end is exclusive: a window ending at midnight on the 1st has no
    // column for that month.
    for (let i = 0; cursor < end && i < 3660; i++) {
        out.push(labelFor(cursor, bucket));
        advance(cursor, bucket);
    }
    // Anything the server labelled that the walk did not produce still shows,
    // rather than a figure vanishing because a boundary was computed one way
    // here and another way there.
    for (const p of present) if (!out.includes(p)) out.push(p);
    return [...new Set(out)].sort();
}

/** The first instant of the period `at` falls in, in UTC as the server keys periods. */
function periodStart(at: Date, bucket: ReportTimeBucket): Date {
    if (bucket === 'Day') return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));
    const y = at.getUTCFullYear();
    if (bucket === 'Year') return new Date(Date.UTC(y, 0, 1));
    const m = at.getUTCMonth();
    return new Date(Date.UTC(y, bucket === 'Quarter' ? m - (m % 3) : m, 1));
}

function labelFor(at: Date, bucket: ReportTimeBucket): string {
    const y = at.getUTCFullYear();
    const m = at.getUTCMonth() + 1;
    if (bucket === 'Year') return String(y);
    if (bucket === 'Quarter') return `${y}-Q${Math.floor((m - 1) / 3) + 1}`;
    if (bucket === 'Day') {
        return `${y}-${String(m).padStart(2, '0')}-${String(at.getUTCDate()).padStart(2, '0')}`;
    }
    return `${y}-${String(m).padStart(2, '0')}`;
}

function advance(at: Date, bucket: ReportTimeBucket): void {
    if (bucket === 'Day') at.setUTCDate(at.getUTCDate() + 1);
    else if (bucket === 'Quarter') at.setUTCMonth(at.getUTCMonth() + 3);
    else if (bucket === 'Year') at.setUTCFullYear(at.getUTCFullYear() + 1);
    else at.setUTCMonth(at.getUTCMonth() + 1);
}

/** A UTC instant as the API writes a bound: `2026-07-01T00:00:00Z`. */
const iso = (d: Date) => d.toISOString().replace('.000Z', 'Z');

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTH = /^(\d{4})-(\d{2})$/;
const QUARTER = /^(\d{4})-Q([1-4])$/;
const YEAR = /^(\d{4})$/;

/**
 * A period's own bounds from its label, half-open as the server's are: `2026-Q3` is
 * 2026-07-01 up to 2026-10-01. Null for a label that is not a period's.
 */
export function periodBounds(label: string): { fromUtc: string; toUtc: string } | null {
    let start: Date;
    let bucket: Exclude<ReportTimeBucket, 'None'>;
    let m: RegExpExecArray | null;
    if ((m = DAY.exec(label))) {
        start = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
        bucket = 'Day';
    } else if ((m = MONTH.exec(label))) {
        start = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 1));
        bucket = 'Month';
    } else if ((m = QUARTER.exec(label))) {
        start = new Date(Date.UTC(Number(m[1]), (Number(m[2]) - 1) * 3, 1));
        bucket = 'Quarter';
    } else if ((m = YEAR.exec(label))) {
        start = new Date(Date.UTC(Number(m[1]), 0, 1));
        bucket = 'Year';
    } else {
        return null;
    }
    if (Number.isNaN(start.getTime()) || labelFor(start, bucket) !== label) return null;
    const end = new Date(start);
    advance(end, bucket);
    return { fromUtc: iso(start), toUtc: iso(end) };
}

/**
 * The part of a period a report's window covers: a sliding window's first and last
 * periods are cut where the window starts and ends. An open bound of the window
 * leaves the period's own. Null for a label that is not a period's.
 */
export function periodWithin(
    label: string,
    fromUtc: string | null,
    toUtc: string | null,
): { fromUtc: string; toUtc: string } | null {
    const own = periodBounds(label);
    if (own === null) return null;
    const later = (a: string, b: string | null) => (b !== null && Date.parse(b) > Date.parse(a) ? iso(new Date(b)) : a);
    const earlier = (a: string, b: string | null) => (b !== null && Date.parse(b) < Date.parse(a) ? iso(new Date(b)) : a);
    return { fromUtc: later(own.fromUtc, fromUtc), toUtc: earlier(own.toUtc, toUtc) };
}

/** Whether `at` is the first instant of its period. */
function onBoundary(at: Date, bucket: ReportTimeBucket): boolean {
    return periodStart(at, bucket).getTime() === at.getTime();
}

/**
 * A resolved window, named the way the report names a period: one whole year,
 * quarter, month or day by its label (`2026-Q3`), a run of whole ones by its first
 * and last (`2026-05 → 2026-07`), and anything else by its first and last day
 * (`2026-07-01 → 2026-08-25`). `to` is exclusive, as the server's is, so the last
 * day shown is the one before it (rangeEnd).
 *
 * The coarsest unit both bounds sit on names it, so a quarter reads as a quarter
 * and not as its three months.
 */
export function windowLabel(fromUtc: string, toUtc: string): string {
    const from = new Date(fromUtc);
    const to = new Date(toUtc);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from >= to) {
        return `${fromUtc.slice(0, 10)} → ${lastDayIncluded(toUtc)}`;
    }
    for (const unit of ['Year', 'Quarter', 'Month', 'Day'] as const) {
        if (!onBoundary(from, unit) || !onBoundary(to, unit)) continue;
        // The last period the window holds starts one step back from its end.
        const last = new Date(to);
        retreat(last, unit);
        const first = labelFor(from, unit);
        const final = labelFor(last, unit);
        return first === final ? first : `${first} → ${final}`;
    }
    return `${fromUtc.slice(0, 10)} → ${lastDayIncluded(toUtc)}`;
}

function retreat(at: Date, bucket: ReportTimeBucket): void {
    if (bucket === 'Day') at.setUTCDate(at.getUTCDate() - 1);
    else if (bucket === 'Quarter') at.setUTCMonth(at.getUTCMonth() - 3);
    else if (bucket === 'Year') at.setUTCFullYear(at.getUTCFullYear() - 1);
    else at.setUTCMonth(at.getUTCMonth() - 1);
}

/**
 * The window's first and last periods when the window cuts them short: the first
 * when the window starts after its period does, the last when the window ends
 * before its period does. Null where the period is whole, and both null for a
 * window open at either end or with no periods.
 */
export function partialPeriods(
    fromUtc: string | null,
    toUtc: string | null,
    bucket: ReportTimeBucket,
): { first: string | null; last: string | null } {
    if (fromUtc === null || toUtc === null || bucket === 'None') return { first: null, last: null };
    const from = new Date(fromUtc);
    const to = new Date(toUtc);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from >= to) {
        return { first: null, last: null };
    }
    // The period the exclusive end falls in is the last one shown only when the
    // end is not its first instant; otherwise the last shown is the one before.
    return {
        first: onBoundary(from, bucket) ? null : labelFor(from, bucket),
        last: onBoundary(to, bucket) ? null : labelFor(to, bucket),
    };
}
