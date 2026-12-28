import { useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import type { ModalPlacement } from '@/components/ui/Modal';
import { useRowRemovalFocus } from '@/components/ui/rowRemovalFocus';
import { fetchUpcomingReminders } from '@/lib/api';
import { addMonths, monthGridRange, monthMatrix, todayParts } from '@/lib/calendar';
import type { UpcomingOccurrence } from '@/lib/types';

import { useUnskipOccurrence } from './useUnskipOccurrence';

/** The calendar's column heads, Sunday first (`monthMatrix`'s order). */
export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Chips drawn in a desktop calendar cell before "+N more". */
export const MAX_CHIPS = 3;

/**
 * A chip's key: its occurrence, never its state or its place in the cell. A
 * due chip skipped or restored is the same chip; a posted one is its own.
 */
export const chipKey = (o: UpcomingOccurrence) =>
    `${o.reminderId}:${o.date}:${o.kind === 'scheduled' ? 'posted' : 'due'}`;

/** The notice after a restore, and after one that failed: one pair of sentences for every layout. */
export const restoredNotice = (date: string) => `Restored the ${date} occurrence — it can be posted again.`;
export const RESTORE_FAILED_NOTICE = 'Could not restore that occurrence.';
/** The calendar's own failed read, when the server gave no detail. */
export const CALENDAR_LOAD_FAILED = 'Could not load the calendar.';

/**
 * The Upcoming calendar's state and reads (ADR-0049): the month shown, the occurrences of the
 * month's grid by date, the occurrence dialog's subject, the notice an action leaves, and
 * restoring a skipped occurrence. The desktop draws it as a month grid of chips; a phone draws
 * the same state as a grid of glyphs and a day list. The page draws `conflict.dialog`.
 */
export function useUpcomingCalendar(ledgerId: string, placement: ModalPlacement = 'centred') {
    const today = useMemo(() => todayParts(), []);
    const [view, setView] = useState<{ year: number; month: number }>(
        { year: today.year, month: today.month });
    const [active, setActive] = useState<UpcomingOccurrence | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const [expanded, setExpanded] = useState<Set<string>>(() => new Set());

    const { from, to } = monthGridRange(view.year, view.month);
    const query = useQuery({
        queryKey: ['reminders', 'upcoming', ledgerId, from, to],
        queryFn: () => fetchUpcomingReminders(ledgerId, from, to),
    });

    const goMonth = (next: { year: number; month: number }) => {
        setNotice(null);
        setExpanded(new Set());
        setView(next);
    };

    const occurrences = useMemo<UpcomingOccurrence[]>(() => query.data ?? [], [query.data]);
    const byDate = useMemo(() => {
        const map = new Map<string, UpcomingOccurrence[]>();
        for (const o of occurrences) {
            const list = map.get(o.date);
            if (list) list.push(o); else map.set(o.date, [o]);
        }
        return map;
    }, [occurrences]);
    const grid = useMemo(() => monthMatrix(view.year, view.month), [view]);

    // A chip's own action can change it (ADR-0023 §L). Skip and restore turn a
    // due chip into a skipped one and back: the chip is keyed by its occurrence,
    // not its state, so it stays the same button and keeps focus. A post turns
    // it into a read-only chip, and the button that held focus hands it to the
    // next chip button drawn (across the month, the chips folded behind
    // "+N more" left out), else the previous one, else the calendar itself,
    // which has no add control.
    const shownIn = (date: string) => {
        const items = byDate.get(date) ?? [];
        return expanded.has(date) ? items : items.slice(0, MAX_CHIPS);
    };
    const drawnChips = grid.flat().flatMap((cell) =>
        shownIn(cell.date).filter((o) => o.kind !== 'scheduled').map(chipKey));
    const calendarRef = useRef<HTMLDivElement | null>(null);
    const chipControl = useRowRemovalFocus(drawnChips, calendarRef);

    const openOccurrence = (o: UpcomingOccurrence) => { setNotice(null); setActive(o); };
    const expandDate = (date: string) => setExpanded((s) => new Set(s).add(date));

    // Restoring a suppressed occurrence (useUnskipOccurrence): only the slot pressed is restored.
    const { unskip, conflict } = useUnskipOccurrence(ledgerId, {
        // Use current: nothing was sent; the agenda shows the series as it is now.
        onDiscarded: () => setNotice(null),
        onRestored: (o) => setNotice(restoredNotice(o.date)),
        onError: () => setNotice(RESTORE_FAILED_NOTICE),
    }, placement);

    return {
        today, view, goMonth,
        query, occurrences, byDate, grid,
        shownIn, expandDate,
        calendarRef, chipControl,
        active, openOccurrence, closeOccurrence: () => setActive(null),
        notice, setNotice,
        unskip, conflict,
        previousMonth: () => goMonth(addMonths(view.year, view.month, -1)),
        nextMonth: () => goMonth(addMonths(view.year, view.month, 1)),
        thisMonth: () => goMonth({ year: today.year, month: today.month }),
    };
}
