import { type RecurrenceState, buildRrule, humanizeRrule } from '@/lib/recurrence';

// The schedule section of the reminder editor (ADR-0051 slice B), as a model: the closed
// pattern set lib/recurrence.ts supports (daily / weekly-by-day / monthly-by-day /
// monthly-last-day / yearly + interval), plus the editor's own start/end/auto-commit
// fields. The desktop builder and the phone's series sheet draw the same model, so the
// defaults, the seeding on a frequency change, the clamps and the preview cannot differ.
//
// Controlled: the parent owns the canonical ScheduleValue and passes it in; every edit
// emits a new value through `onChange`. The model holds NO canonical state of its own.
// The server (Ical.Net) owns RRULE expansion; buildRrule/humanizeRrule drive the live
// preview line only.

export const FREQ_OPTIONS: ReadonlyArray<{ value: RecurrenceState['freq']; label: string; unit: string }> = [
    { value: 'daily', label: 'Daily', unit: 'day' },
    { value: 'weekly', label: 'Weekly', unit: 'week' },
    { value: 'monthly', label: 'Monthly', unit: 'month' },
    { value: 'yearly', label: 'Yearly', unit: 'year' },
];

// Canonical SU..SA order (matches RecurrenceState.weekdays / lib/recurrence).
export const WEEKDAYS: ReadonlyArray<{ code: string; label: string }> = [
    { code: 'SU', label: 'S' },
    { code: 'MO', label: 'M' },
    { code: 'TU', label: 'T' },
    { code: 'WE', label: 'W' },
    { code: 'TH', label: 'T' },
    { code: 'FR', label: 'F' },
    { code: 'SA', label: 'S' },
];

const WEEKDAY_ORDER = WEEKDAYS.map((d) => d.code);

/** The server's CHECK on the number of occurrences an estimate averages: it REJECTS out of
 *  range rather than clamping, and the column has always carried its cap, so there are no
 *  out-of-range rows to keep editable. */
export const ESTIMATE_SAMPLE_MIN = 1;
export const ESTIMATE_SAMPLE_MAX = 24;
/** The default number of occurrences an estimate averages: enough to smooth a variable bill,
 *  short enough to track a real change in it. */
export const ESTIMATE_SAMPLE_DEFAULT = 3;

/**
 * The most days before due that an auto-post may be set. Capped to match
 * ReminderAutoPostLimits, which the server CLAMPS rather than rejects: an existing row above
 * the cap must stay editable, so the bound is enforced where the behaviour happens and mirrored
 * here so nobody sets a number that quietly will not be honoured. Beyond this the transaction
 * is written so far ahead of its due date that the balance drops long before the money leaves.
 */
export const AUTO_COMMIT_MAX_DAYS = 90;

export interface ScheduleValue {
    recurrence: RecurrenceState;          // { freq, interval, weekdays, monthDay }
    startDate: string;                    // 'YYYY-MM-DD'
    endDate: string | null;               // null = never
    autoCommitDaysBefore: number | null;  // null = manual approve; >=0 = auto-commit N days before due
    /**
     * null = use the amount typed below; N (1-24) = average the last N committed
     * occurrences of this series (mig 220).
     */
    estimateSampleCount: number | null;
}

/** Day-of-month (1..31) parsed from a 'YYYY-MM-DD' string; falls back to 1. */
export function dayOfMonth(startDate: string): number {
    const day = Number.parseInt(startDate.slice(8, 10), 10);
    return Number.isInteger(day) && day >= 1 && day <= 31 ? day : 1;
}

/** Weekday code (SU..SA) of a 'YYYY-MM-DD' string, or null if unparseable. */
function weekdayOf(startDate: string): string | null {
    const ms = Date.parse(`${startDate}T00:00:00`);
    if (Number.isNaN(ms)) return null;
    return WEEKDAY_ORDER[new Date(ms).getDay()] ?? null;
}

/** Same month/day one calendar year later (Feb 29 -> Feb 28 in a non-leap
 *  target year). A sensible default end when the user switches to "ends On". */
export function oneYearAfter(startDate: string): string {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(startDate);
    if (m === null) return startDate;
    const year = Number(m[1]) + 1;
    const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
    const day = m[2] === '02' && m[3] === '29' && !isLeap(year) ? 28 : Number(m[3]);
    return `${year}-${m[2]}-${String(day).padStart(2, '0')}`;
}

/** A sensible default for create: Monthly on the start date's day-of-month, no end, manual. */
export function defaultSchedule(startDate: string): ScheduleValue {
    return {
        recurrence: { freq: 'monthly', interval: 1, weekdays: [], monthDay: dayOfMonth(startDate) },
        startDate,
        endDate: null,
        autoCommitDaysBefore: null,
        estimateSampleCount: null,
    };
}

/** The live preview line: the rule in words, from the start date, until the end date. */
export function schedulePreview(value: ScheduleValue): string {
    return humanizeRrule(buildRrule(value.recurrence), value.startDate) +
        (value.startDate ? ` · from ${value.startDate}` : '') +
        (value.endDate ? `, until ${value.endDate}` : '');
}

/** Whether the monthly hint about days 29-31 shows: only for a numbered day from the 29th. */
export function showsShortMonthHint(recurrence: RecurrenceState): boolean {
    return typeof recurrence.monthDay === 'number' && recurrence.monthDay >= 29;
}

/** The hint's words (desktop and phone alike). */
export const SHORT_MONTH_HINT = 'Days 29-31 are skipped in shorter months. Use the Last day option for month-end.';

/**
 * The schedule's edits over a controlled value. Every method emits a whole new value through
 * `onChange`; the typed-number methods take the field's text and apply the rule of the field
 * (a whole number at least 1 for the interval, clamped 1-31 for the day, and so on).
 */
export function useRecurrenceModel(value: ScheduleValue, onChange: (next: ScheduleValue) => void) {
    const { recurrence } = value;
    const freqMeta = FREQ_OPTIONS.find((f) => f.value === recurrence.freq) ?? FREQ_OPTIONS[0]!;

    const emitRecurrence = (patch: Partial<RecurrenceState>) =>
        onChange({ ...value, recurrence: { ...recurrence, ...patch } });

    const handleFreq = (freq: RecurrenceState['freq']) => {
        // Seed the by-parts when switching INTO a freq that needs them, so the
        // emitted recurrence is immediately valid (weekly => start's weekday;
        // monthly => start's day-of-month).
        if (freq === 'weekly' && recurrence.weekdays.length === 0) {
            const seed = weekdayOf(value.startDate);
            emitRecurrence({ freq, weekdays: seed ? [seed] : [] });
            return;
        }
        if (freq === 'monthly' && recurrence.monthDay === 'last') {
            emitRecurrence({ freq });
            return;
        }
        if (freq === 'monthly') {
            emitRecurrence({ freq, monthDay: dayOfMonth(value.startDate) });
            return;
        }
        emitRecurrence({ freq });
    };

    const toggleWeekday = (code: string) => {
        const has = recurrence.weekdays.includes(code);
        // Keep at least one weekday selected: an empty BYDAY makes buildRrule
        // drop the part, and the server then falls back to the start date's
        // weekday - so an empty UI would silently mean "the start weekday".
        if (has && recurrence.weekdays.length === 1) return;
        const next = has
            ? recurrence.weekdays.filter((c) => c !== code)
            : [...recurrence.weekdays, code];
        next.sort((a, b) => WEEKDAY_ORDER.indexOf(a) - WEEKDAY_ORDER.indexOf(b));
        emitRecurrence({ weekdays: next });
    };

    const monthDayIsLast = recurrence.monthDay === 'last';
    const monthDayNumber = typeof recurrence.monthDay === 'number' ? recurrence.monthDay : 1;

    return {
        recurrence,
        freqMeta,
        /** "day" / "days", "week" / "weeks", … for the interval beside the Every field. */
        intervalUnit: recurrence.interval === 1 ? freqMeta.unit : `${freqMeta.unit}s`,
        monthDayIsLast,
        monthDayNumber,
        /** Whether the days 29-31 hint shows. */
        shortMonthHint: showsShortMonthHint(recurrence),
        preview: schedulePreview(value),

        setFreq: handleFreq,
        toggleWeekday,
        /** A whole number at least 1; anything else is 1. */
        setIntervalText: (text: string) => {
            const n = Number.parseInt(text, 10);
            emitRecurrence({ interval: Number.isInteger(n) && n >= 1 ? n : 1 });
        },
        /** The day of the month, clamped 1-31; text that is no number changes nothing. */
        setMonthDayText: (text: string) => {
            const n = Number.parseInt(text, 10);
            if (!Number.isInteger(n)) return;
            emitRecurrence({ monthDay: Math.min(31, Math.max(1, n)) });
        },
        setLastDay: (last: boolean) =>
            emitRecurrence({ monthDay: last ? 'last' : dayOfMonth(value.startDate) }),

        setStartDate: (startDate: string) => onChange({ ...value, startDate }),
        setNeverEnds: () => onChange({ ...value, endDate: null }),
        /** Selecting "On" seeds a concrete end date (one year out) so the choice registers and the
         *  date field is populated and editable; "Never" clears it again. */
        setEndsOn: () => onChange({ ...value, endDate: value.endDate ?? oneYearAfter(value.startDate) }),
        setEndDate: (endDate: string) => onChange({ ...value, endDate: endDate || null }),

        setAmountAsEntered: () => onChange({ ...value, estimateSampleCount: null }),
        setAmountEstimated: () =>
            onChange({ ...value, estimateSampleCount: value.estimateSampleCount ?? ESTIMATE_SAMPLE_DEFAULT }),
        /** The occurrences to average, clamped 1-24; text that is no number is 1. */
        setEstimateCountText: (text: string) => {
            const n = Number.parseInt(text, 10);
            onChange({
                ...value,
                estimateSampleCount: Number.isNaN(n)
                    ? ESTIMATE_SAMPLE_MIN
                    : Math.min(ESTIMATE_SAMPLE_MAX, Math.max(ESTIMATE_SAMPLE_MIN, n)),
            });
        },

        setManualApproval: () => onChange({ ...value, autoCommitDaysBefore: null }),
        setAutoPost: () => onChange({ ...value, autoCommitDaysBefore: value.autoCommitDaysBefore ?? 0 }),
        /** Days before due: a whole number from 0; anything else is 0. */
        setAutoCommitDaysText: (text: string) => {
            const n = Number.parseInt(text, 10);
            onChange({ ...value, autoCommitDaysBefore: Number.isInteger(n) && n >= 0 ? n : 0 });
        },
    };
}
