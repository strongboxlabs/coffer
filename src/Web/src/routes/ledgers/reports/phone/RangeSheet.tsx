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
import {
    LAST_PICKABLE_DAY, customFromPatch, customFromValue, customToPatch, customToValue, rangeSections,
    type RangeItem,
} from '../rangeModel';

/** What the sheet says of when its custom dates take effect. */
const RANGE_STAGED_NOTE = 'Used with the other settings when you press Done in Settings.';

/** A group's caption: a tinted band the width of the sheet, ruled above and below, as the picker's groups are. */
const HEADING = 'border-y border-border bg-surface-muted px-4 py-3 font-semibold uppercase tracking-wider text-text-muted';
const DATE_FIELD = cn('w-full rounded border border-border bg-surface text-text', PHONE_FIELD);

/**
 * The Range control as a sheet over the Settings draft: the presets in the desktop's groups
 * (rangeModel), a tap on one stages it and returns to Settings; the two custom dates stage when
 * this sheet's Done is pressed, only the side that was changed (as each of the desktop's date
 * fields writes on its own). `onStage` takes a range patch; the Settings sheet puts what it makes
 * impossible right (Day on a long range, Compare on a range with no start) as it stages it.
 *
 * Nothing here reaches the report: it stages in Settings, and Settings applies once.
 */
export function RangeSheet({ spec, inception, onStage, onClose }: {
    /** The draft: the range the sheet opens on. */
    spec: ReportSpec;
    /** Offer "Since inception" (Returns and Holdings performance). */
    inception: boolean;
    onStage: (range: Partial<ReportSpec>) => void;
    onClose: () => void;
}) {
    const initialFrom = customFromValue(spec);
    const initialTo = customToValue(spec);
    const [from, setFrom] = useState(initialFrom);
    const [to, setTo] = useState(initialTo);
    // The year it is where the person is, the one the reports' own today is in.
    const thisYear = Number(todayInputValue().slice(0, 4));
    const sections = rangeSections(spec, { inception, thisYear });

    const done = () => {
        const toPatch = to === initialTo ? null : customToPatch(to);
        const fromPatch = from === initialFrom ? null : customFromPatch(from);
        if (fromPatch !== null || toPatch !== null) onStage({ ...fromPatch, ...toPatch });
        onClose();
    };

    return (
        // A picker-height sheet: it stops 112px short of the top, so the Settings sheet it was opened
        // from shows its header above it, and its presets scroll inside it.
        <PhoneSheet
            picker
            title="Range"
            onClose={onClose}
            footer={(
                <ActionFooter
                    layout="stacked"
                    cancel={{ label: 'Cancel', onClick: onClose }}
                    confirm={{ label: 'Done', onClick: done }}
                />
            )}
        >
            <FieldTextContext.Provider value={PHONE_FIELD_TEXT}>
                {sections.map((section) => (
                    <section key={section.key} aria-label={section.heading}>
                        <h3 className={cn(HEADING, PHONE_FIELD_TEXT.label)}>{section.heading}</h3>
                        {/* The last row's rule is the next caption band's top edge. */}
                        <ul className="[&>li:last-child>button]:border-b-0">
                            {section.items.map((item) => (
                                <PresetRow key={item.key} item={item} onPick={() => { onStage(item.patch); onClose(); }} />
                            ))}
                        </ul>
                    </section>
                ))}
                <section aria-label="Custom dates">
                    <h3 className={cn(HEADING, PHONE_FIELD_TEXT.label)}>Custom dates</h3>
                    <div className="flex flex-col gap-3 px-4 py-3">
                        <div className="grid grid-cols-2 gap-3">
                            <div className="flex min-w-0 flex-col gap-1">
                                <FieldLabel htmlFor="range-from">From</FieldLabel>
                                <input
                                    id="range-from"
                                    type="date"
                                    aria-label="Range from"
                                    value={from}
                                    onChange={(e) => setFrom(e.target.value)}
                                    className={DATE_FIELD}
                                />
                            </div>
                            <div className="flex min-w-0 flex-col gap-1">
                                <FieldLabel htmlFor="range-to">To</FieldLabel>
                                {/* The last day included, which is what a person picks; 9999-12-31 has
                                    no day after it the API can read, so the max keeps the picker off it
                                    and a typed one is not written (customToPatch). */}
                                <input
                                    id="range-to"
                                    type="date"
                                    aria-label="Range to"
                                    max={LAST_PICKABLE_DAY}
                                    value={to}
                                    onChange={(e) => setTo(e.target.value)}
                                    className={DATE_FIELD}
                                />
                            </div>
                        </div>
                        <p className={cn('text-text-muted', PHONE_FIELD_TEXT.note)}>{RANGE_STAGED_NOTE}</p>
                    </div>
                </section>
            </FieldTextContext.Provider>
        </PhoneSheet>
    );
}

/** One preset: 52px, the one that is the range on screen marked. */
function PresetRow({ item, onPick }: { item: RangeItem; onPick: () => void }) {
    return (
        <li>
            <button
                type="button"
                aria-pressed={item.active}
                onClick={onPick}
                className={cn(
                    SHEET_ROW,
                    'border-b border-border/50',
                    item.active ? 'bg-accent-soft text-accent' : 'active:bg-surface-hover',
                )}
            >
                <span className="min-w-0 truncate">{item.label}</span>
                {item.active ? <PickedMark /> : null}
            </button>
        </li>
    );
}
