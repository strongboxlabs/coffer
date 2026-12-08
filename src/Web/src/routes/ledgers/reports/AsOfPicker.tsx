import { useEffect, useId, useRef, useState } from 'react';

import { cn } from '@/lib/cn';
import { Button } from '@/components/ui/Button';
import { FieldLabel } from '@/components/ui/FieldLabel';
import {
    dismissOnEscape,
    happenedInside,
    useDismissOnPageEscape,
    useReturnFocusOnClose,
} from '@/components/ui/popoverDismissal';
import type { ReportSpec } from '@/types/report';

import {
    AS_OF_PRESETS, AS_OF_PRESET_LABELS, asOfLabel, isAsOfDay, isFixedAsOf, resolveAsOf,
} from './asOf';

/**
 * The As of control of Account balances, Portfolio and Asset allocation (ADR-0118
 * D2): the one day the report values.
 *
 * THE PRESETS FIRST, each with the day it means today, so the reader sees which date
 * "End of last quarter" is before picking it. A preset is kept by its name and moves
 * with the calendar once the report is saved; a date of the reader's own stays that
 * day (ADR-0104 D5's sliding/fixed rule, applied to one date). The hint under the
 * list says so, since nothing else on screen would.
 *
 * NEVER AFTER TODAY: there are no projected balances or holdings (ADR-0118, call 2).
 * The field stops at today and Apply stays off for a later day, which the server would refuse.
 */
export function AsOfPicker({
    spec,
    today,
    onChange,
    disabled,
}: {
    spec: ReportSpec;
    /** The reader's date, `yyyy-MM-dd`: each preset's day, and the last day a date may be. */
    today: string;
    onChange: (patch: Partial<ReportSpec>) => void;
    disabled?: boolean;
}) {
    const id = useId();
    const [open, setOpen] = useState(false);
    const rootRef = useRef<HTMLDivElement>(null);
    const toggleRef = useRef<HTMLButtonElement>(null);

    useEffect(() => {
        if (!open) return;
        const onDown = (e: MouseEvent) => {
            if (rootRef.current && !happenedInside(e, rootRef.current)) setOpen(false);
        };
        document.addEventListener('mousedown', onDown);
        return () => document.removeEventListener('mousedown', onDown);
    }, [open]);

    // Esc closes it, from the list or from the page, and focus goes back to the
    // button however it closes (ADR-0023 §L).
    useDismissOnPageEscape(open, () => setOpen(false));
    useReturnFocusOnClose(open, toggleRef);

    const choose = (asOf: string) => {
        onChange({ asOf });
        setOpen(false);
    };
    const label = asOfLabel(spec.asOf);

    return (
        <div
            ref={rootRef}
            className="relative flex min-w-0 flex-col gap-1"
            onKeyDown={(e) => { if (open) dismissOnEscape(e, () => setOpen(false)); }}
        >
            <FieldLabel htmlFor={`${id}-toggle`}>As of</FieldLabel>
            <button
                ref={toggleRef}
                id={`${id}-toggle`}
                type="button"
                disabled={disabled}
                aria-expanded={open}
                aria-controls={open ? `${id}-list` : undefined}
                // The value, not just the field's name, as the Range control says its range.
                aria-label={`As of: ${label}`}
                onClick={() => setOpen((v) => !v)}
                className="flex h-control-28px items-center gap-2 rounded border border-border bg-surface px-2 text-xs text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-60"
            >
                <span className="truncate">{label}</span>
                <span aria-hidden className="text-[0.625rem] text-text-subtle">▾</span>
            </button>

            {open ? (
                <AsOfList
                    id={`${id}-list`}
                    spec={spec}
                    today={today}
                    choose={choose}
                />
            ) : null}
        </div>
    );
}

function AsOfList({ id, spec, today, choose }: {
    id: string;
    spec: ReportSpec;
    today: string;
    choose: (asOf: string) => void;
}) {
    const fixed = isFixedAsOf(spec.asOf);
    const current = spec.asOf ?? 'Today';
    // The field opens on the day the report holds when it holds one.
    const [day, setDay] = useState(fixed ? current : '');
    // A whole day on the calendar, no later than today: what the server takes.
    const usable = isAsOfDay(day) && day <= today;
    const apply = () => { if (usable) choose(day); };

    return (
        <div
            id={id}
            role="group"
            aria-label="As of"
            className="absolute top-full left-0 z-50 mt-1 w-fixed-288px overflow-hidden rounded border border-border-strong bg-surface shadow-lg"
        >
            <ul className="py-1">
                {AS_OF_PRESETS.map((preset) => {
                    const on = !fixed && current === preset;
                    return (
                        <li key={preset}>
                            <button
                                type="button"
                                aria-current={on ? 'true' : undefined}
                                onClick={() => choose(preset)}
                                className={cn(
                                    'flex w-full items-center justify-between gap-2 px-2.5 py-1 text-left text-xs hover:bg-surface-hover',
                                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent',
                                    on ? 'bg-accent-soft text-accent-soft-text' : 'text-text',
                                )}
                            >
                                {AS_OF_PRESET_LABELS[preset]}
                                <span className={cn('font-mono tabular-nums', on ? null : 'text-text-subtle')}>
                                    {resolveAsOf(preset, today)}
                                </span>
                            </button>
                        </li>
                    );
                })}
            </ul>
            <div className="border-t border-border px-2.5 pt-1.5 pb-2">
                <label htmlFor={`${id}-date`} className="mb-1.5 block text-xs text-text">On a date…</label>
                <div className="flex items-center gap-1.5">
                    <input
                        id={`${id}-date`}
                        type="date"
                        aria-label="As of date"
                        max={today}
                        value={day}
                        onChange={(e) => setDay(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key !== 'Enter') return;
                            e.preventDefault();
                            apply();
                        }}
                        className="h-control-28px min-w-0 flex-1 rounded border border-border bg-surface px-1 text-xs"
                    />
                    <Button size="xs" variant="secondary" disabled={!usable} onClick={apply}>Apply</Button>
                </div>
            </div>
            <p className="border-t border-border px-2.5 pt-1.5 pb-2 text-[0.6875rem] leading-[1.4] text-text-muted">
                A preset moves with the calendar when the report is saved. A date stays fixed.
            </p>
        </div>
    );
}
