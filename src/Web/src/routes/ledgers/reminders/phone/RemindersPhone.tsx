import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useParams } from '@tanstack/react-router';

import { useEffectiveLedger } from '@/components/useEffectiveLedger';
import { MainArea } from '@/components/ui/SidebarLayout';
import { SegmentedControl } from '@/components/ui/SegmentedControl';
import { useHideRail } from '@/lib/shellChrome';
import { useLedgerRole } from '@/lib/useLedgerRole';

import { PhoneTitleBar } from '../../register/investment/phone/PhoneControls';
import { GoToMenu } from '../../phone/GoToMenu';
import { useRemindersDeepLink } from '../useRemindersDeepLink';
import { useRemindersList } from '../useRemindersList';
import { useUpcomingCalendar } from '../useUpcomingCalendar';
import { AutoPostCard } from './AutoPostCard';
import type { RemindersPhoneHosts } from './hosts';
import { NewReminderPill } from './NewReminderPill';
import { PAGE_HOSTS } from './pageHosts';
import { RemindersListPhone } from './RemindersListPhone';
import { RemindersUpcomingPhone } from './RemindersUpcomingPhone';

type ReminderView = 'upcoming' | 'list';

const VIEWS = [
    { value: 'upcoming', label: 'Upcoming' },
    { value: 'list', label: 'List' },
] as const;

/**
 * `/ledgers/:ledgerId/reminders` on a phone (ADR-0134 D7 and D2 (amendments)). It is the desktop
 * page's other drawing over the same hooks: the series list (`useRemindersList`), the calendar
 * (`useUpcomingCalendar`), the `?reminder=` link (`useRemindersDeepLink`) and the auto-post
 * schedule (`ScheduleControl`) are the desktop's, and none of their reads or writes is copied here.
 *
 * What it draws: the rail is hidden and a Menu button opens the Go to sheet; the auto-post card
 * (owner and editor only) sits above the Upcoming | List control on both tabs, where the
 * desktop puts it, because it governs both; then the tab's panel. The page scrolls as one, and the
 * New reminder pill floats over the List tab's foot.
 *
 * The two screens a tap here opens are not this folder's: the sheet that posts or skips one
 * occurrence and the sheet that edits or creates a series. The page is given a component that
 * draws each (`hosts`, the desktop's own by default), and owns when they open and close, so a
 * host changes nothing here.
 * Only the tab on screen reads: the List's series and the Upcoming's month are each fetched
 * by their own tab, as on the desktop.
 */
export function RemindersPhone({ hosts = PAGE_HOSTS }: { hosts?: RemindersPhoneHosts }) {
    useHideRail();
    // The rail is what remembers the last ledger on the desktop, and it is not drawn here: the
    // same hook writes the memory, so a reload of the tab comes back to this ledger.
    useEffectiveLedger();
    const { ledgerId } = useParams({ strict: false }) as { ledgerId: string };
    const { canEdit } = useLedgerRole(ledgerId);
    const [view, setView] = useState<ReminderView>('upcoming');
    // Where the List tab floats its pill: beside the scroll region, so the pill stays in reach.
    const [pillSlot, setPillSlot] = useState<HTMLElement | null>(null);
    // `?reminder=<id>` opens that series' editor, as the List's Edit does.
    const { linked, closeLinked } = useRemindersDeepLink(ledgerId, canEdit);
    const SeriesEditor = hosts.seriesEditor;

    return (
        <MainArea>
            <PhoneTitleBar
                ledgerId={ledgerId}
                ledgerName={null}
                accountName="Reminders"
                leading={<GoToMenu />}
                onSelect={null}
                onMore={null}
            />
            <div className="relative min-h-0 flex-1">
                <div
                    role="region"
                    aria-label="Reminders"
                    tabIndex={-1}
                    className="absolute inset-0 overflow-y-auto focus-visible:outline-none"
                >
                    <div className="space-y-3 px-4 pt-3">
                        {canEdit ? <AutoPostCard ledgerId={ledgerId} /> : null}
                        <SegmentedControl
                            label="Reminders views"
                            size="touch"
                            options={VIEWS}
                            value={view}
                            onChange={setView}
                            className="w-full"
                        />
                        {view === 'upcoming'
                            ? <UpcomingTab ledgerId={ledgerId} canEdit={canEdit} hosts={hosts} />
                            : <ListTab ledgerId={ledgerId} canEdit={canEdit} hosts={hosts} pillSlot={pillSlot} />}
                    </div>
                    {/* The end spacer, so the last card clears the floating pill. */}
                    <div aria-hidden className="h-fixed-96px" />
                </div>
                <div ref={setPillSlot} />
            </div>
            {linked !== null && SeriesEditor !== undefined ? (
                <SeriesEditor
                    ledgerId={ledgerId}
                    reminderId={linked}
                    onClose={closeLinked}
                    // The editor refreshes the reminder reads itself, and closes.
                    onSaved={() => undefined}
                />
            ) : null}
        </MainArea>
    );
}

/** The Upcoming tab: its own month reads, notice and restore, and the post-or-skip host. */
function UpcomingTab({ ledgerId, canEdit, hosts }: {
    ledgerId: string;
    canEdit: boolean;
    hosts: RemindersPhoneHosts;
}) {
    // Version conflicts (a stale restore) ask in a sheet.
    const calendar = useUpcomingCalendar(ledgerId, 'sheet');
    return (
        <>
            <RemindersUpcomingPhone
                ledgerId={ledgerId}
                calendar={calendar}
                canEdit={canEdit}
                Occurrence={hosts.occurrence}
            />
            {calendar.conflict.dialog}
        </>
    );
}

/** The List tab: its own series reads and writes, the series-editor host, and the New reminder pill. */
function ListTab({ ledgerId, canEdit, hosts, pillSlot }: {
    ledgerId: string;
    canEdit: boolean;
    hosts: RemindersPhoneHosts;
    pillSlot: HTMLElement | null;
}) {
    const list = useRemindersList(ledgerId, 'sheet');
    const SeriesEditor = hosts.seriesEditor;
    // An empty list has its own New reminder button, so the pill is not drawn beside it. A list
    // that failed to load still takes a new reminder, as the desktop's header button does.
    const showPill = canEdit && !list.query.isPending && (list.query.isError || list.reminders.length > 0);
    const pill = showPill && pillSlot !== null
        ? createPortal(<NewReminderPill onClick={() => list.openEditor(null)} />, pillSlot)
        : null;
    return (
        <>
            <RemindersListPhone list={list} canEdit={canEdit} />
            {pill}
            {list.editor !== null && SeriesEditor !== undefined ? (
                <SeriesEditor
                    ledgerId={ledgerId}
                    reminderId={list.editor.id}
                    onClose={list.closeEditor}
                    onSaved={list.invalidate}
                />
            ) : null}
            {list.conflict.dialog}
        </>
    );
}
