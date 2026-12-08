import type { ReportAsOf, ReportAsOfPreset } from '@/types/report';

/**
 * The day Account balances, Portfolio and Asset allocation value (ADR-0118), as the
 * spec's one `asOf` key holds it: a PRESET, kept by name and resolved when the report
 * runs, so a saved report moves with the calendar; or a `yyyy-MM-dd` day, which stays
 * fixed (ADR-0104 D5's sliding/fixed rule applied to one date). Absent is Today.
 *
 * `resolveAsOf` mirrors the server's `ReportAsOf.Resolve` day for day, on the
 * calendar only (ADR-0104, 2026-11-25 amendment): the picker shows each preset's day,
 * and the describer names it, exactly as the server will value it.
 */

/** The presets, in the order the picker lists them. */
export const AS_OF_PRESETS: readonly ReportAsOfPreset[] = ['Today', 'EndOfLastMonth', 'EndOfLastQuarter', 'EndOfLastYear'];

/** What the picker and the control's button call each preset. */
export const AS_OF_PRESET_LABELS: Readonly<Record<ReportAsOfPreset, string>> = {
    Today: 'Today',
    EndOfLastMonth: 'End of last month',
    EndOfLastQuarter: 'End of last quarter',
    EndOfLastYear: 'End of last year',
};

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isAsOfPreset(value: unknown): value is ReportAsOfPreset {
    return typeof value === 'string' && (AS_OF_PRESETS as readonly string[]).includes(value);
}

/** Whether a value is a `yyyy-MM-dd` day that is on the calendar (not 2026-02-30). */
export function isAsOfDay(value: unknown): value is string {
    if (typeof value !== 'string') return false;
    const m = DAY.exec(value);
    if (m === null) return false;
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const date = new Date(Date.UTC(y, mo - 1, d));
    return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}

/**
 * An as-of as a URL or a stored spec carries it: a preset by its name, or a day.
 * Anything else is no as-of (Today), rather than a 400 the page cannot explain.
 */
export function readAsOf(value: unknown): ReportAsOf | undefined {
    return isAsOfPreset(value) || isAsOfDay(value) ? value : undefined;
}

/** A day as `yyyy-MM-dd`, from UTC calendar parts (month 0-based; day 0 is the last of the month before). */
function isoDay(year: number, month: number, day: number): string {
    const d = new Date(Date.UTC(year, month, day));
    return `${d.getUTCFullYear().toString().padStart(4, '0')}-${(d.getUTCMonth() + 1).toString().padStart(2, '0')}-${
        d.getUTCDate().toString().padStart(2, '0')}`;
}

/**
 * The day an as-of means on `today` (`yyyy-MM-dd`, the user's date): Today is today;
 * End of last month the day before the first of today's month; End of last quarter
 * the day before the first day of today's calendar quarter; End of last year 31
 * December of the year before. A day is itself (the server refuses one after today).
 */
export function resolveAsOf(asOf: ReportAsOf | undefined, today: string): string {
    const preset = asOf ?? 'Today';
    if (!isAsOfPreset(preset)) return preset;
    const m = DAY.exec(today);
    if (m === null) return today;
    const [y, mo] = [Number(m[1]), Number(m[2]) - 1];
    switch (preset) {
        case 'Today': return today;
        case 'EndOfLastMonth': return isoDay(y, mo, 0);
        case 'EndOfLastQuarter': return isoDay(y, Math.floor(mo / 3) * 3, 0);
        case 'EndOfLastYear': return isoDay(y - 1, 11, 31);
    }
}

/** Whether the as-of is a fixed day rather than a preset. */
export function isFixedAsOf(asOf: ReportAsOf | undefined): boolean {
    return asOf !== undefined && !isAsOfPreset(asOf);
}

/** The control's button text: the preset's label, or the fixed day. */
export function asOfLabel(asOf: ReportAsOf | undefined): string {
    const v = asOf ?? 'Today';
    return isAsOfPreset(v) ? AS_OF_PRESET_LABELS[v] : v;
}

/**
 * The as-of in a describer's sentence: "as of today", a preset with the day it means
 * now ("as of end of last month (2026-10-31)"), or a fixed day ("as of 2026-10-31").
 */
export function asOfPhrase(asOf: ReportAsOf | undefined, today: string): string {
    const v = asOf ?? 'Today';
    if (v === 'Today') return 'as of today';
    if (isAsOfPreset(v)) return `as of ${AS_OF_PRESET_LABELS[v].toLowerCase()} (${resolveAsOf(v, today)})`;
    return `as of ${v}`;
}
