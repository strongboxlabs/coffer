import type { ReactNode } from 'react';

import { Panel } from '@/components/ui/Panel';
import { cn } from '@/lib/cn';
import { monthLabel } from '@/lib/calendar';
import type { UpcomingOccurrence } from '@/lib/types';

import { WEEKDAYS } from '../useUpcomingCalendar';
import { cellGlyphs, cellLabel, type OccurrenceGlyph } from './reminderPhoneFacts';

/** A glyph's colour: due in the accent (it is the one that asks something), posted muted, skipped subtle. */
const GLYPH_CLASS: Record<OccurrenceGlyph, string> = {
    '●': 'text-accent',
    '✓': 'text-text-muted',
    '⊘': 'text-text-subtle',
};

interface Cell {
    date: string;
    inMonth: boolean;
}

/**
 * The month as seven columns of day cells (about 47px each at a phone's width), each a button of
 * at least 44px that selects its day. A cell carries no chips (they do not fit): its number, and a
 * glyph per occurrence, at most three then a "+" (ADR-0134 D4), in the API's order: ● due, ✓ posted,
 * ⊘ skipped. Today's number is bold and in the accent, the selected day has a ring and a tint, and
 * the days that only pad the weeks keep the desktop's faded look. What a cell holds is in its
 * accessible name, since a glyph alone says nothing to a screen reader.
 */
export function MonthGrid({
    year,
    month,
    grid,
    byDate,
    todayDate,
    selected,
    onSelect,
    legend,
}: {
    year: number;
    month: number;
    grid: readonly (readonly Cell[])[];
    byDate: ReadonlyMap<string, readonly UpcomingOccurrence[]>;
    todayDate: string;
    selected: string;
    onSelect: (date: string) => void;
    /** The legend line, drawn inside the panel under the last week (the desktop's place too). */
    legend?: ReactNode;
}) {
    return (
        <Panel
            role="group"
            aria-label={`Reminders in ${monthLabel(year, month)}`}
            className="rounded p-2"
        >
            <div className="grid grid-cols-7 py-1 text-center text-[0.6875rem] uppercase tracking-wider text-text-subtle">
                {WEEKDAYS.map((d) => <div key={d}>{d}</div>)}
            </div>
            <div className="grid grid-cols-7 gap-px bg-border">
                {grid.flat().map((cell) => {
                    const items = byDate.get(cell.date) ?? [];
                    const { shown, more } = cellGlyphs(items);
                    const isToday = cell.date === todayDate;
                    const isSelected = cell.date === selected;
                    return (
                        <button
                            key={cell.date}
                            type="button"
                            aria-label={cellLabel(cell.date, items)}
                            aria-pressed={isSelected}
                            aria-current={isToday ? 'date' : undefined}
                            data-date={cell.date}
                            onClick={() => onSelect(cell.date)}
                            className={cn(
                                'flex min-h-fixed-52px min-w-0 flex-col px-1 py-1 text-right focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent',
                                isSelected ? 'bg-accent-soft/35 ring-2 ring-inset ring-accent' : 'bg-surface',
                                cell.inMonth ? '' : 'opacity-40',
                            )}
                        >
                            <span
                                className={cn(
                                    'text-[0.8125rem] leading-[1.4]',
                                    isToday ? 'font-bold text-accent' : 'text-text-subtle',
                                )}
                            >
                                {Number(cell.date.slice(8, 10))}
                            </span>
                            <span aria-hidden className="mt-0.5 flex justify-center gap-0.5 text-[0.8125rem] leading-[1.25]">
                                {shown.map((g, i) => (
                                    // The cell holds a few glyphs in a fixed order: the place is the identity.
                                    <span key={i} className={GLYPH_CLASS[g]}>{g}</span>
                                ))}
                                {more > 0 ? <span className="text-text-subtle">+</span> : null}
                            </span>
                        </button>
                    );
                })}
            </div>
            {legend}
        </Panel>
    );
}
