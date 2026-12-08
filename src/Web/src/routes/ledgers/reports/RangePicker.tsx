import { useEffect, useRef, useState } from 'react';

import { cn } from '@/lib/cn';
import { FieldLabel } from '@/components/ui/FieldLabel';
import {
    dismissOnEscape,
    happenedInside,
    useDismissOnPageEscape,
    useReturnFocusOnClose,
} from '@/components/ui/popoverDismissal';
import type { ReportSpec, ReportWindowUnit } from '@/types/report';

import { LAST_PICKABLE_DAY, exclusiveEnd, lastDayIncluded } from './rangeEnd';

/**
 * The date range, as a mode rather than a pair of dates (ADR-0104 D5).
 *
 * THE MODE IS A HEADING, NOT A TOGGLE. Nobody chooses "sliding" in the
 * abstract; they choose "last 12 months", and the stored spec records that it
 * slides because of the group they picked it from. The rejected alternative
 * was an explicit Sliding/Fixed switch plus count, unit and whole-periods
 * inputs — four controls to say one thing, three of them inert in Fixed mode,
 * and a one-to-one mapping onto the spec that makes the reader assemble a
 * range out of storage fields.
 *
 * Whole-period presets set `windowAlign`, so "last 12 months" draws twelve
 * WHOLE columns rather than thirteen with two partial ones.
 *
 * COMPLETE PERIODS are their own group: "Last month" is the month before this
 * one, whole, where "Month to date" is this one so far. The window is aligned and
 * ends where the current period starts (`windowComplete`). Every year, quarter and
 * month here is a calendar one.
 */

type Preset = {
    readonly key: string;
    readonly label: string;
    readonly apply: () => Partial<ReportSpec>;
};

const SLIDING: readonly Preset[] = [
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

const COMPLETE: readonly Preset[] = [
    { key: 'lm', label: 'Last month', apply: () => sliding(1, 'Month', true, true) },
    { key: 'lq', label: 'Last quarter', apply: () => sliding(1, 'Quarter', true, true) },
    { key: 'ly', label: 'Last year', apply: () => sliding(1, 'Year', true, true) },
];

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

/**
 * A typed date makes the range fixed. A fixed range has no complete periods, so the
 * flag a complete-period preset set goes with it rather than staying in the URL for
 * a save to store.
 */
function customDate(bound: { from: string | undefined } | { to: string | undefined }): Partial<ReportSpec> {
    return { dateMode: 'Static', windowComplete: undefined, ...bound };
}

/** A calendar year, as an exclusive upper bound — the convention the API uses. */
function calendarYear(year: number): Partial<ReportSpec> {
    return {
        dateMode: 'Static',
        from: `${year}-01-01T00:00:00Z`,
        to: `${year + 1}-01-01T00:00:00Z`,
        windowCount: undefined,
        windowComplete: undefined,
    };
}

/** Whether a sliding spec is the window a preset sets. */
function isPreset(preset: Preset, spec: ReportSpec): boolean {
    const a = preset.apply();
    return a.windowCount === spec.windowCount
        && a.windowUnit === spec.windowUnit
        && (a.windowAlign ?? false) === (spec.windowAlign ?? false)
        && (a.windowComplete ?? false) === completeWindow(spec);
}

/** Complete periods are an aligned window's; a rolling one is never read as complete. */
function completeWindow(spec: ReportSpec): boolean {
    return spec.windowAlign === true && spec.windowComplete === true;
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
        const hit = [...SLIDING, ...COMPLETE].find((p) => isPreset(p, spec));
        if (hit) return hit.label;
        return describeSliding(
            spec.windowCount, spec.windowUnit ?? 'Month', spec.windowAlign ?? false, completeWindow(spec),
        );
    }
    // Returns has no "all time": its open window starts at the first invested point.
    if (!spec.from && !spec.to) return spec.kind === 'returns' ? 'Since inception' : 'All time';
    const period = spec.from && spec.to ? wholePeriod(spec.from, spec.to) : null;
    if (period !== null) return period;
    const from = spec.from?.slice(0, 10) ?? '…';
    const to = spec.to ? lastDayIncluded(spec.to) : '…';
    return `${from} → ${to}`;
}

export function RangePicker({
    spec,
    onChange,
    disabled,
    inception = false,
}: {
    spec: ReportSpec;
    onChange: (patch: Partial<ReportSpec>) => void;
    disabled?: boolean;
    /** Offer "Since inception", an open fixed window (the Returns report's default). */
    inception?: boolean;
}) {
    const [open, setOpen] = useState(false);
    const [custom, setCustom] = useState(false);
    const rootRef = useRef<HTMLDivElement>(null);
    const toggleRef = useRef<HTMLButtonElement>(null);
    const fromRef = useRef<HTMLInputElement>(null);

    // "Custom dates…" gives way to the two date fields, so focus goes on to the
    // first of them (ADR-0023 §L). The button that held it goes away, and focus
    // would otherwise fall to the page, outside the popover.
    useEffect(() => {
        if (custom) fromRef.current?.focus();
    }, [custom]);

    useEffect(() => {
        if (!open) return;
        const onDown = (e: MouseEvent) => {
            if (rootRef.current && !happenedInside(e, rootRef.current)) setOpen(false);
        };
        document.addEventListener('mousedown', onDown);
        return () => document.removeEventListener('mousedown', onDown);
    }, [open]);

    // Esc closes it too, from the list or from the page, and focus goes back
    // to the button however it closes (ADR-0023 §L).
    useDismissOnPageEscape(open, () => setOpen(false));
    useReturnFocusOnClose(open, toggleRef);

    const choose = (patch: Partial<ReportSpec>) => {
        onChange(patch);
        setOpen(false);
        setCustom(false);
    };

    const thisYear = new Date().getUTCFullYear();

    return (
        <div
            ref={rootRef}
            className="relative flex min-w-0 flex-col gap-1"
            onKeyDown={(e) => { if (open) dismissOnEscape(e, () => setOpen(false)); }}
        >
            <FieldLabel htmlFor="report-range">Range</FieldLabel>
            <button
                ref={toggleRef}
                id="report-range"
                type="button"
                disabled={disabled}
                aria-expanded={open}
                // The value, not just the field name. A `FieldLabel htmlFor`
                // association otherwise becomes the whole accessible name, so
                // this announced "Range" and never what the range WAS.
                aria-label={`Range: ${describeRange(spec)}`}
                onClick={() => setOpen((v) => !v)}
                className="flex h-control-28px items-center gap-2 rounded border border-border bg-surface px-2 text-xs text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-60"
            >
                <span className="truncate">{describeRange(spec)}</span>
                <span aria-hidden className="text-[0.625rem] text-text-subtle">▾</span>
            </button>

            {open ? (
                <div className="absolute top-full left-0 z-50 mt-1 w-fixed-256px overflow-hidden rounded border border-border-strong bg-surface shadow-lg">
                    <p className="px-2.5 pt-2 pb-1 text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted">
                        Sliding — moves with today
                    </p>
                    <ul className="pb-1">
                        {inception ? (
                            <li>
                                <button
                                    type="button"
                                    onClick={() => choose({
                                        dateMode: 'Static',
                                        from: undefined,
                                        to: undefined,
                                        windowCount: undefined,
                                        windowUnit: undefined,
                                        windowAlign: undefined,
                                    })}
                                    className={cn(
                                        'flex w-full items-center px-2.5 py-1 text-left text-xs hover:bg-surface-hover',
                                        describeRange(spec) === 'Since inception' ? 'bg-accent-soft text-accent-soft-text' : 'text-text',
                                    )}
                                >
                                    Since inception
                                </button>
                            </li>
                        ) : null}
                        {SLIDING.map((preset) => (
                            <PresetItem key={preset.key} preset={preset} spec={spec} choose={choose} />
                        ))}
                    </ul>

                    {/* Returns resolves no complete-period window: its series
                        always runs to today. */}
                    {spec.kind === 'returns' ? null : (
                        <div className="border-t border-border">
                            <p className="px-2.5 pt-2 pb-1 text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted">
                                Complete periods
                            </p>
                            <ul className="pb-1">
                                {COMPLETE.map((preset) => (
                                    <PresetItem key={preset.key} preset={preset} spec={spec} choose={choose} />
                                ))}
                            </ul>
                        </div>
                    )}

                    <div className="border-t border-border">
                        <p className="px-2.5 pt-2 pb-1 text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted">
                            Fixed
                        </p>
                        <ul className="pb-1">
                            {[thisYear - 1, thisYear - 2, thisYear - 3].map((year) => (
                                <li key={year}>
                                    <button
                                        type="button"
                                        onClick={() => choose(calendarYear(year))}
                                        className="flex w-full px-2.5 py-1 text-left text-xs text-text hover:bg-surface-hover"
                                    >
                                        {year}
                                    </button>
                                </li>
                            ))}
                        </ul>

                        {custom ? (
                            // Inline rather than a second dialog: two dates do
                            // not earn a modal, and keeping them here means the
                            // mode they belong to is still on screen.
                            <div className="flex items-end gap-1.5 border-t border-border px-2.5 py-2">
                                <label className="flex min-w-0 flex-col gap-1">
                                    <span className="text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted">From</span>
                                    <input
                                        ref={fromRef}
                                        type="date"
                                        aria-label="Range from"
                                        defaultValue={spec.from?.slice(0, 10) ?? ''}
                                        onChange={(e) => onChange(customDate({
                                            from: e.target.value ? `${e.target.value}T00:00:00Z` : undefined,
                                        }))}
                                        className="h-control-28px w-full rounded border border-border bg-surface px-1 text-xs"
                                    />
                                </label>
                                <label className="flex min-w-0 flex-col gap-1">
                                    <span className="text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted">To</span>
                                    {/* The last day included, which is what a
                                        person picks; the spec stores the day
                                        after it, the exclusive bound the API
                                        reads (see rangeEnd). 9999-12-31 has no
                                        day after it the API can read: the max
                                        keeps the picker off it, and a typed one
                                        is not written. */}
                                    <input
                                        type="date"
                                        aria-label="Range to"
                                        max={LAST_PICKABLE_DAY}
                                        defaultValue={spec.to ? lastDayIncluded(spec.to) : ''}
                                        onChange={(e) => {
                                            if (!e.target.value) {
                                                onChange(customDate({ to: undefined }));
                                                return;
                                            }
                                            const end = exclusiveEnd(e.target.value);
                                            if (end !== null) onChange(customDate({ to: end }));
                                        }}
                                        className="h-control-28px w-full rounded border border-border bg-surface px-1 text-xs"
                                    />
                                </label>
                            </div>
                        ) : (
                            <button
                                type="button"
                                onClick={() => setCustom(true)}
                                className="flex w-full border-t border-border px-2.5 py-1.5 text-left text-xs text-accent hover:bg-surface-hover"
                            >
                                Custom dates…
                            </button>
                        )}
                    </div>
                </div>
            ) : null}
        </div>
    );
}

/** One preset, marked when it is the range on screen. */
function PresetItem({ preset, spec, choose }: {
    preset: Preset;
    spec: ReportSpec;
    choose: (patch: Partial<ReportSpec>) => void;
}) {
    const active = spec.dateMode === 'Sliding' && isPreset(preset, spec);
    return (
        <li>
            <button
                type="button"
                onClick={() => choose(preset.apply())}
                className={cn(
                    'flex w-full items-center px-2.5 py-1 text-left text-xs hover:bg-surface-hover',
                    active ? 'bg-accent-soft text-accent-soft-text' : 'text-text',
                )}
            >
                {preset.label}
            </button>
        </li>
    );
}
