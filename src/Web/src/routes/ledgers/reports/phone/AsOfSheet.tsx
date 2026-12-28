import { useState } from 'react';

import { ActionFooter } from '@/components/ui/ActionFooter';
import { FieldLabel } from '@/components/ui/FieldLabel';
import { FieldTextContext, PHONE_FIELD, PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';
import { todayInputValue } from '@/lib/dates';
import type { ReportSpec } from '@/types/report';

import { SHEET_ROW } from '../../register/investment/phone/editor/SheetSearch';
import { PhoneSheet } from '../../register/investment/phone/PhoneSheet';
import { PickedMark } from '../../register/shell/registerCues';
import { AS_OF_HINT, asOfDayUsable, asOfPatch, asOfPresetRows, initialAsOfDay } from '../asOfModel';

/**
 * The As of control as a sheet over the Settings draft: the four presets, each with the day it
 * means today (a tap stages it and returns to Settings), then "On a date…", a native date field
 * that stops at today and stages when this sheet's Done is pressed. The note under it says what
 * a preset does when the report is saved, since nothing else on screen would. The words, the
 * days and the rule that a date is never after today are asOfModel's, shared with the desktop.
 */
export function AsOfSheet({ spec, onStage, onClose }: {
    /** The draft: the day the sheet opens on. */
    spec: ReportSpec;
    onStage: (patch: Partial<ReportSpec>) => void;
    onClose: () => void;
}) {
    const today = todayInputValue();
    // The field opens on the day the report holds when it holds one.
    const opened = initialAsOfDay(spec);
    const [day, setDay] = useState(opened);
    // A whole day on the calendar, no later than today: what the server takes. Empty is no choice.
    const usable = day === '' || asOfDayUsable(day, today);

    const done = () => {
        if (day !== '' && day !== opened) onStage(asOfPatch(day));
        onClose();
    };

    return (
        <PhoneSheet
            picker
            title="As of"
            onClose={onClose}
            footer={(
                <ActionFooter
                    layout="stacked"
                    cancel={{ label: 'Cancel', onClick: onClose }}
                    confirm={{ label: 'Done', onClick: done, disabled: !usable }}
                />
            )}
        >
            <FieldTextContext.Provider value={PHONE_FIELD_TEXT}>
                <ul>
                    {asOfPresetRows(spec, today).map(({ preset, label, day: presetDay, active }) => (
                        <li key={preset}>
                            <button
                                type="button"
                                aria-pressed={active}
                                onClick={() => { onStage(asOfPatch(preset)); onClose(); }}
                                className={cn(
                                    SHEET_ROW,
                                    'border-b border-border/50',
                                    active ? 'bg-accent-soft text-accent' : 'active:bg-surface-hover',
                                )}
                            >
                                <span className="min-w-0 truncate">{label}</span>
                                <span className="flex flex-none items-center gap-2">
                                    <span className={cn('font-mono tabular-nums', active ? null : 'text-text-subtle')}>
                                        {presetDay}
                                    </span>
                                    {active ? <PickedMark /> : null}
                                </span>
                            </button>
                        </li>
                    ))}
                </ul>
                <div className="flex flex-col gap-1 px-4 py-3">
                    <FieldLabel htmlFor="as-of-date">On a date…</FieldLabel>
                    <input
                        id="as-of-date"
                        type="date"
                        aria-label="As of date"
                        max={today}
                        value={day}
                        onChange={(e) => setDay(e.target.value)}
                        className={cn('w-full rounded border border-border bg-surface text-text', PHONE_FIELD)}
                    />
                    <p className={cn('text-text-muted', PHONE_FIELD_TEXT.note)}>{AS_OF_HINT}</p>
                </div>
            </FieldTextContext.Provider>
        </PhoneSheet>
    );
}
