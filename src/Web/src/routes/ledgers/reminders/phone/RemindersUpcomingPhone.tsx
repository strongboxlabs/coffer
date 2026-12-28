import { useState, type ComponentType } from 'react';

import { Button } from '@/components/ui/Button';
import { Panel, PanelBody } from '@/components/ui/Panel';
import { ApiError } from '@/lib/api';
import { monthLabel } from '@/lib/calendar';
import { CALENDAR_LOAD_FAILED, type useUpcomingCalendar } from '../useUpcomingCalendar';
import { DayList } from './DayList';
import type { OccurrenceHostProps } from './hosts';
import { MonthGrid } from './MonthGrid';
import { dayAfterMonthChange, monthOf, stepMonth } from './reminderPhoneFacts';

/** The month header's buttons: 44px tall, the desktop's words. */
const NAV_BUTTON = 'px-2.5 text-[0.9375rem]';

/**
 * The Upcoming tab on a phone (ADR-0134 D4 (a)): the month header (Prev, Today, Next at 44px), the
 * notice line a post or a restore leaves, the month as a grid of glyph dots, the legend, and the
 * selected day's occurrences as rows under the grid. Today is selected to begin with. After Prev
 * or Next, today is selected when it is in that month, otherwise the 1st; a tap on a day that
 * only pads the weeks moves to its month and selects it (ADR-0134 D4).
 *
 * The month, the reads, the notice and the restore are `useUpcomingCalendar`'s, the desktop
 * panel's own hook; the page owns it, since the version-conflict dialog it opens is the page's.
 * The post-or-skip sheet is the host's (`hosts.occurrence`), opened by a due row's button; what it
 * reports (`onActed`) is printed in the notice line, where the desktop prints it.
 */
export function RemindersUpcomingPhone({ ledgerId, calendar, canEdit, Occurrence }: {
    ledgerId: string;
    calendar: ReturnType<typeof useUpcomingCalendar>;
    /** Owner or editor: a due row opens Post or skip, a skipped one restores. */
    canEdit: boolean;
    /** The post-or-skip sheet's component: the host's, not this folder's. */
    Occurrence?: ComponentType<OccurrenceHostProps>;
}) {
    const { today, view, query, byDate, grid, active, notice, unskip } = calendar;
    const [selected, setSelected] = useState(today.date);

    const goTo = (m: { year: number; month: number }) => {
        calendar.goMonth(m);
        setSelected(dayAfterMonthChange(m, today.date));
    };
    const selectDay = (date: string) => {
        const m = monthOf(date);
        if (m.year !== view.year || m.month !== view.month) calendar.goMonth(m);
        setSelected(date);
    };
    const label = monthLabel(view.year, view.month);
    // The window holds the weeks that pad the month too, so "no reminders" is about the month itself.
    const monthHasAny = grid.flat().some((c) => c.inMonth && (byDate.get(c.date)?.length ?? 0) > 0);
    const loaded = !query.isPending && !query.isError;

    return (
        <div className="space-y-3">
            <div className="flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-base font-semibold">
                    {label}
                    {query.isFetching ? (
                        <span className="text-[0.8125rem] font-normal text-text-subtle">Loading…</span>
                    ) : null}
                </h2>
                <div className="flex items-center">
                    <Button type="button" variant="ghost" size="lg" className={NAV_BUTTON}
                        onClick={() => goTo(stepMonth(view, -1))}>‹ Prev</Button>
                    <Button type="button" variant="ghost" size="lg" className={NAV_BUTTON}
                        onClick={() => { calendar.thisMonth(); setSelected(today.date); }}>Today</Button>
                    <Button type="button" variant="ghost" size="lg" className={NAV_BUTTON}
                        onClick={() => goTo(stepMonth(view, 1))}>Next ›</Button>
                </div>
            </div>

            {notice !== null ? (
                <p role="status" className="text-[0.8125rem] text-text-muted">{notice}</p>
            ) : null}

            {query.isError ? (
                <Panel className="rounded border-state-danger/40 bg-state-danger-soft">
                    <PanelBody>
                        <p role="alert" className="text-sm text-state-danger">
                            {query.error instanceof ApiError ? query.error.detail : CALENDAR_LOAD_FAILED}
                        </p>
                    </PanelBody>
                </Panel>
            ) : (
                <>
                    <MonthGrid
                        year={view.year}
                        month={view.month}
                        grid={grid}
                        byDate={byDate}
                        todayDate={today.date}
                        selected={selected}
                        onSelect={selectDay}
                        legend={(
                            <p className="mt-2 px-1 text-[0.8125rem] leading-[1.35] text-text-subtle">
                                <span className="whitespace-nowrap text-accent">● Reminder</span>
                                {canEdit ? <span className="whitespace-nowrap"> (tap to edit + post)</span> : null} ·{' '}
                                <span className="whitespace-nowrap text-text-muted">✓ Scheduled</span> (posted) ·{' '}
                                <span className="whitespace-nowrap text-text-subtle line-through">⊘ Skipped</span>
                            </p>
                        )}
                    />
                    {loaded ? (
                        <DayList
                            date={selected}
                            todayDate={today.date}
                            items={byDate.get(selected) ?? []}
                            canEdit={canEdit}
                            unskipping={unskip.isPending}
                            emptyLine={monthHasAny ? 'No reminders on this day.' : `No reminders in ${label}.`}
                            onOpen={calendar.openOccurrence}
                            onUnskip={(o) => unskip.mutate(o)}
                        />
                    ) : null}
                </>
            )}

            {active !== null && Occurrence !== undefined ? (
                <Occurrence
                    ledgerId={ledgerId}
                    occ={active}
                    onClose={calendar.closeOccurrence}
                    onActed={calendar.setNotice}
                />
            ) : null}
        </div>
    );
}
