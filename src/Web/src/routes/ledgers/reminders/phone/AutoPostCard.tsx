import { ScheduleControl } from '@/components/ScheduleControl';
import { fetchSchedule, saveSchedule } from '@/lib/api';

/** The job the card governs: the ledger's daily auto-post of due reminders. */
const JOB = 'reminder-auto-post';

/** The card's sentences, the desktop page's own (RemindersPage.tsx). */
export const AUTO_POST_LABEL = 'Due reminders post automatically each day';
export const AUTO_POST_NOTE =
    'only reminders that set their own Auto-post option and can post; one with no lines, an inactive account or an investment shape is skipped and announced';

/**
 * The auto-post card of the Reminders page: the desktop's `ScheduleControl`, at touch size, above
 * the Upcoming | List control on both tabs, because it governs both. Its words are the desktop's.
 * There is no on/off switch (the job is switched on by a reminder that asks to be auto-posted)
 * and no Save: a change of the daily run time is written as it is made, the same write the
 * desktop sends. The page draws it for an owner or editor only.
 */
export function AutoPostCard({ ledgerId }: { ledgerId: string }) {
    return (
        <div className="rounded border border-border bg-surface p-3">
            <ScheduleControl
                touch
                queryKey={['schedule', ledgerId, JOB]}
                load={() => fetchSchedule(ledgerId, JOB)}
                save={(body) => saveSchedule(ledgerId, JOB, body)}
                label={AUTO_POST_LABEL}
                note={AUTO_POST_NOTE}
                enabledElsewhere
            />
        </div>
    );
}
