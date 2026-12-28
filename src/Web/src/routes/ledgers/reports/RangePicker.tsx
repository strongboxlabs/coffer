import { useEffect, useRef, useState } from 'react';

import { cn } from '@/lib/cn';
import { todayInputValue } from '@/lib/dates';
import { FieldLabel } from '@/components/ui/FieldLabel';
import {
    dismissOnEscape,
    happenedInside,
    useDismissOnPageEscape,
    useReturnFocusOnClose,
} from '@/components/ui/popoverDismissal';
import type { ReportSpec } from '@/types/report';

import {
    LAST_PICKABLE_DAY, customFromPatch, customFromValue, customToPatch, customToValue, describeRange, rangeSections,
    type RangeItem, type RangeSection,
} from './rangeModel';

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
 * The presets, the patch each writes and the words that say a range are
 * rangeModel's, which the phone's Range sheet reads too; this is the popover
 * that draws them.
 */

export { describeRange };

const HEADING = 'px-2.5 pt-2 pb-1 text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted';
const DATE_CAPTION = 'text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted';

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

    // The year it is where the person is, the one the reports' own today is in.
    const thisYear = Number(todayInputValue().slice(0, 4));
    const sections = open ? rangeSections(spec, { inception, thisYear }) : [];
    const sliding = sections.find((s) => s.key === 'sliding');
    const complete = sections.find((s) => s.key === 'complete');
    const fixed = sections.find((s) => s.key === 'fixed');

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
                    {sliding ? (
                        <>
                            <p className={HEADING}>{sliding.heading}</p>
                            <ItemList section={sliding} choose={choose} />
                        </>
                    ) : null}

                    {/* Returns resolves no complete-period window: its series
                        always runs to today, as Holdings performance's does. */}
                    {complete ? (
                        <div className="border-t border-border">
                            <p className={HEADING}>{complete.heading}</p>
                            <ItemList section={complete} choose={choose} />
                        </div>
                    ) : null}

                    {fixed ? (
                        <div className="border-t border-border">
                            <p className={HEADING}>{fixed.heading}</p>
                            <ItemList section={fixed} choose={choose} />

                            {custom ? (
                                // Inline rather than a second dialog: two dates do
                                // not earn a modal, and keeping them here means the
                                // mode they belong to is still on screen.
                                <div className="flex items-end gap-1.5 border-t border-border px-2.5 py-2">
                                    <label className="flex min-w-0 flex-col gap-1">
                                        <span className={DATE_CAPTION}>From</span>
                                        <input
                                            ref={fromRef}
                                            type="date"
                                            aria-label="Range from"
                                            defaultValue={customFromValue(spec)}
                                            onChange={(e) => onChange(customFromPatch(e.target.value))}
                                            className="h-control-28px w-full rounded border border-border bg-surface px-1 text-xs"
                                        />
                                    </label>
                                    <label className="flex min-w-0 flex-col gap-1">
                                        <span className={DATE_CAPTION}>To</span>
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
                                            defaultValue={customToValue(spec)}
                                            onChange={(e) => {
                                                const patch = customToPatch(e.target.value);
                                                if (patch !== null) onChange(patch);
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
                    ) : null}
                </div>
            ) : null}
        </div>
    );
}

/** A group's choices, one per line. */
function ItemList({ section, choose }: {
    section: RangeSection;
    choose: (patch: Partial<ReportSpec>) => void;
}) {
    return (
        <ul className="pb-1">
            {section.items.map((item) => <PresetItem key={item.key} item={item} choose={choose} />)}
        </ul>
    );
}

/** One choice, marked when it is the range on screen. */
function PresetItem({ item, choose }: {
    item: RangeItem;
    choose: (patch: Partial<ReportSpec>) => void;
}) {
    return (
        <li>
            <button
                type="button"
                onClick={() => choose(item.patch)}
                className={cn(
                    'flex w-full items-center px-2.5 py-1 text-left text-xs hover:bg-surface-hover',
                    item.active ? 'bg-accent-soft text-accent-soft-text' : 'text-text',
                )}
            >
                {item.label}
            </button>
        </li>
    );
}
