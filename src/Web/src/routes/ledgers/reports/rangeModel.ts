import type { ReportSpec, ReportWindowUnit } from '@/types/report';

import { exclusiveEnd, lastDayIncluded } from './rangeEnd';

export { LAST_PICKABLE_DAY } from './rangeEnd';

/**
 * The date range as a mode rather than a pair of dates (ADR-0104 D5), as data: the
 * presets in their groups, the patch each writes, the words that say a range, and the
 * patches a typed date writes. The Range popover and the phone's Range sheet both read
 * it, so a preset, a patch or a sentence is written once.
 *
 * THE MODE IS A HEADING, NOT A TOGGLE. Nobody chooses "sliding" in the abstract; they
 * choose "last 12 months", and the stored spec records that it slides because of the
 * group they picked it from. Whole-period presets set `windowAlign`, so "last 12 months"
 * draws twelve WHOLE columns rather than thirteen with two partial ones.
 *
 * COMPLETE PERIODS are their own group: "Last month" is the month before this one,
 * whole, where "Month to date" is this one so far. The window is aligned and ends where
 * the current period starts (`windowComplete`). Every year, quarter and month here is a
 * calendar one.
 */

export type RangePreset = {
    readonly key: string;
    readonly label: string;
    readonly apply: () => Partial<ReportSpec>;
};

function sliding(count: number, unit: ReportWindowUnit, align: boolean, complete = false): Partial<ReportSpec> {
    return {
        dateMode: 'Sliding',
        windowCount: count,
        windowUnit: unit,
        windowAlign: align,
        // Absent rather than false, so a to-date window's link stays as short as it was.
        windowComplete: complete ? true : undefined,
        from: undefined,
        to: undefined,
    };
}

export const SLIDING_PRESETS: readonly RangePreset[] = [
    { key: 'd30', label: 'Last 30 days', apply: () => sliding(30, 'Day', false) },
    { key: 'mtd', label: 'Month to date', apply: () => sliding(1, 'Month', true) },
    { key: 'm3', label: 'Last 3 months', apply: () => sliding(3, 'Month', true) },
    { key: 'qtd', label: 'Quarter to date', apply: () => sliding(1, 'Quarter', true) },
    { key: 'm12', label: 'Last 12 months', apply: () => sliding(12, 'Month', true) },
    { key: 'ytd', label: 'Year to date', apply: () => sliding(1, 'Year', true) },
    { key: 'y3', label: 'Last 3 years', apply: () => sliding(3, 'Year', true) },
    { key: 'y5', label: 'Last 5 years', apply: () => sliding(5, 'Year', true) },
    { key: 'y10', label: 'Last 10 years', apply: () => sliding(10, 'Year', true) },
];

export const COMPLETE_PRESETS: readonly RangePreset[] = [
    { key: 'lm', label: 'Last month', apply: () => sliding(1, 'Month', true, true) },
    { key: 'lq', label: 'Last quarter', apply: () => sliding(1, 'Quarter', true, true) },
    { key: 'ly', label: 'Last year', apply: () => sliding(1, 'Year', true, true) },
];

/** What the Range control calls the open fixed window of the kinds that open at inception. */
export const SINCE_INCEPTION = 'Since inception';

/** The patch of "Since inception": an open fixed window (the Returns report's default). */
export function sinceInceptionPatch(): Partial<ReportSpec> {
    return {
        dateMode: 'Static',
        from: undefined,
        to: undefined,
        windowCount: undefined,
        windowUnit: undefined,
        windowAlign: undefined,
    };
}

/**
 * A typed date makes the range fixed. A fixed range has no complete periods, so the
 * flag a complete-period preset set goes with it rather than staying in the URL for
 * a save to store.
 */
function customDate(bound: { from: string | undefined } | { to: string | undefined }): Partial<ReportSpec> {
    return { dateMode: 'Static', windowComplete: undefined, ...bound };
}

/** The patch a typed From date writes; no date clears the bound. */
export function customFromPatch(value: string): Partial<ReportSpec> {
    return customDate({ from: value ? `${value}T00:00:00Z` : undefined });
}

/**
 * The patch a typed To date writes (the last day included, which is what a person
 * picks; the spec stores the day after it, the exclusive bound the API reads, see
 * rangeEnd). No date clears the bound. Null for a day with no day after it the API can
 * read (9999-12-31): nothing is written.
 */
export function customToPatch(value: string): Partial<ReportSpec> | null {
    if (!value) return customDate({ to: undefined });
    const end = exclusiveEnd(value);
    return end === null ? null : customDate({ to: end });
}

/** The From field's value for a spec: the day the range starts, or empty. */
export const customFromValue = (spec: ReportSpec): string => spec.from?.slice(0, 10) ?? '';

/** The To field's value for a spec: the last day included, or empty. */
export const customToValue = (spec: ReportSpec): string => (spec.to ? lastDayIncluded(spec.to) : '');

/** A calendar year, as an exclusive upper bound: the convention the API uses. */
export function calendarYearPatch(year: number): Partial<ReportSpec> {
    return {
        dateMode: 'Static',
        from: `${year}-01-01T00:00:00Z`,
        to: `${year + 1}-01-01T00:00:00Z`,
        windowCount: undefined,
        windowComplete: undefined,
    };
}

/** The Fixed group's years: the three whole calendar years before `thisYear`, newest first. */
export const fixedYears = (thisYear: number): number[] => [thisYear - 1, thisYear - 2, thisYear - 3];

/** Complete periods are an aligned window's; a rolling one is never read as complete. */
function completeWindow(spec: ReportSpec): boolean {
    return spec.windowAlign === true && spec.windowComplete === true;
}

/** Whether a sliding spec is the window a preset sets. */
export function isPreset(preset: RangePreset, spec: ReportSpec): boolean {
    const a = preset.apply();
    return a.windowCount === spec.windowCount
        && a.windowUnit === spec.windowUnit
        && (a.windowAlign ?? false) === (spec.windowAlign ?? false)
        && (a.windowComplete ?? false) === completeWindow(spec);
}

/**
 * A sliding window by what it is, for any count and unit, so a window that is
 * not a preset still reads as itself, in the presets' own words.
 *
 * ALIGNED is N whole periods, the current one to date among them: "Last 6
 * months", and for one period "Month to date". ROLLING is N periods back from
 * this instant to the day: "Last 6 months (to the day)". The two must never
 * read alike: they start in different places, and a control that renders both
 * the same way is a coin flip the reader cannot see. In days they are the same
 * window (a day is the unit the boundary already falls on), so both read "Last
 * N days", and one day is "Today".
 *
 * COMPLETE is N whole periods before the current one: "Last month", and for
 * several "Last 3 complete months", so it never reads as the aligned window of
 * the same count, which takes in the current period to date. In days it ends
 * where today starts: "Yesterday".
 */
function describeSliding(
    count: number | undefined, unit: ReportWindowUnit, aligned: boolean, complete: boolean,
): string {
    const n = count ?? 1;
    const word = unit.toLowerCase();
    if (complete) {
        if (unit === 'Day') return n === 1 ? 'Yesterday' : `Last ${n} days before today`;
        return n === 1 ? `Last ${word}` : `Last ${n} complete ${word}s`;
    }
    if (unit === 'Day') return n === 1 ? 'Today' : `Last ${n} days`;
    if (aligned) return n === 1 ? `${unit} to date` : `Last ${n} ${word}s`;
    return `Last ${n} ${word}${n === 1 ? '' : 's'} (to the day)`;
}

/** The 1st of a month at 00:00 UTC, the form the calendar-year item and the cash-flow drill write. */
const MONTH_START = /^(\d{4})-(0[1-9]|1[0-2])-01T00:00:00Z$/;

/**
 * A fixed range that is one whole period, named as that period, or null.
 *
 * A calendar year reads as the year, as the Fixed item that set it does. A quarter
 * (a drill-down's "Open as Transactions report" opens one) reads `YYYY-Qn`, and a
 * month (the Overview's cash-flow chart opens one) `YYYY-MM`, the forms the report's
 * own columns take. Each is matched on the exact bounds those writers store, so a
 * custom range is never renamed by a near miss.
 */
function wholePeriod(from: string, to: string): string | null {
    const start = MONTH_START.exec(from);
    if (!start) return null;
    const y = start[1]!;
    const m = start[2]!;
    const nextYear = String(Number(y) + 1).padStart(4, '0');
    const monthsOn = (n: number) => {
        const k = Number(m) - 1 + n;
        return `${k >= 12 ? nextYear : y}-${String((k % 12) + 1).padStart(2, '0')}-01T00:00:00Z`;
    };
    if (m === '01' && to === `${nextYear}-01-01T00:00:00Z`) return y;
    if ((Number(m) - 1) % 3 === 0 && to === monthsOn(3)) return `${y}-Q${(Number(m) - 1) / 3 + 1}`;
    return to === monthsOn(1) ? `${y}-${m}` : null;
}

/** The reports whose open window starts at their own inception and whose series run to today. */
export const opensAtInception = (spec: Pick<ReportSpec, 'kind'>): boolean =>
    spec.kind === 'returns' || spec.kind === 'holdings-performance';

/**
 * What the control says when it is closed, and what every description of a
 * report says of its range.
 *
 * A fixed range reads by the last day it INCLUDES, not by its stored bound: `to`
 * is exclusive, and printed as stored, the "2025" item would read "2025-01-01 →
 * 2026-01-01", a year and a day (see rangeEnd).
 */
export function describeRange(spec: ReportSpec): string {
    if (spec.dateMode === 'Sliding') {
        const hit = [...SLIDING_PRESETS, ...COMPLETE_PRESETS].find((p) => isPreset(p, spec));
        if (hit) return hit.label;
        return describeSliding(
            spec.windowCount, spec.windowUnit ?? 'Month', spec.windowAlign ?? false, completeWindow(spec),
        );
    }
    // Returns has no "all time": its open window starts at the first invested point
    // (and Holdings performance's, at the first share movement of its holdings).
    if (!spec.from && !spec.to) return opensAtInception(spec) ? SINCE_INCEPTION : 'All time';
    const period = spec.from && spec.to ? wholePeriod(spec.from, spec.to) : null;
    if (period !== null) return period;
    const from = spec.from?.slice(0, 10) ?? '…';
    const to = spec.to ? lastDayIncluded(spec.to) : '…';
    return `${from} → ${to}`;
}

/** One choice of the range list: what it is called, what it writes, and whether it is the range on screen. */
export interface RangeItem {
    readonly key: string;
    readonly label: string;
    readonly patch: Partial<ReportSpec>;
    readonly active: boolean;
}

/** One group of the range list, under its heading. */
export interface RangeSection {
    readonly key: 'sliding' | 'complete' | 'fixed';
    readonly heading: string;
    readonly items: readonly RangeItem[];
}

/**
 * The range list's groups for a report, in the order they are listed: the sliding
 * presets (with "Since inception" first where the report offers it), the complete
 * periods (none for a kind whose series always runs to today), and the Fixed calendar
 * years before `thisYear`. Custom dates are the two fields (customFromPatch,
 * customToPatch), not an item.
 */
export function rangeSections(
    spec: ReportSpec,
    options: { inception?: boolean; thisYear: number },
): RangeSection[] {
    const presetItem = (preset: RangePreset): RangeItem => ({
        key: preset.key,
        label: preset.label,
        patch: preset.apply(),
        active: spec.dateMode === 'Sliding' && isPreset(preset, spec),
    });
    const sliding: RangeItem[] = [
        ...(options.inception
            ? [{
                key: 'inception',
                label: SINCE_INCEPTION,
                patch: sinceInceptionPatch(),
                active: describeRange(spec) === SINCE_INCEPTION,
            }]
            : []),
        ...SLIDING_PRESETS.map(presetItem),
    ];
    const sections: RangeSection[] = [{ key: 'sliding', heading: 'Sliding — moves with today', items: sliding }];
    // Returns resolves no complete-period window: its series always runs to today, as
    // Holdings performance's does.
    if (!opensAtInception(spec)) {
        sections.push({ key: 'complete', heading: 'Complete periods', items: COMPLETE_PRESETS.map(presetItem) });
    }
    sections.push({
        key: 'fixed',
        heading: 'Fixed',
        items: fixedYears(options.thisYear).map((year) => ({
            key: String(year),
            label: String(year),
            patch: calendarYearPatch(year),
            active: false,
        })),
    });
    return sections;
}
