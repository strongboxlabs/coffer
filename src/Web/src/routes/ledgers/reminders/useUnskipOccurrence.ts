import { useQueryClient } from '@tanstack/react-query';

import { useEntityConflict } from '@/components/conflict/useEntityConflict';
import type { ModalPlacement } from '@/components/ui/Modal';
import { fetchReminderDetail, unskipReminder } from '@/lib/api';
import { useMutation } from '@/lib/mutation';
import type { ReminderDetail, UpcomingOccurrence } from '@/lib/types';
import type { UnskipReminderResponse } from '@/lib/types/reminder';

/**
 * Restoring a skipped occurrence, for the Reminders calendar and the Overview's Bills rows
 * (and their phone forms). Only the slot named is restored: skipping sweeps earlier un-acted
 * occurrences, and un-skip deliberately does not undo that sweep, so a person clears a
 * cascade one occurrence at a time and keeps the ones they meant.
 *
 * An occurrence carries no version, so the series' is read from the server at the press
 * (FU-100, ADR-0126), never from the reminders list: that list may not be on screen, so its
 * cache can hold a version older than this very session's own skip.
 *
 * The mutation is pending until the restore and the refetch it starts have landed: a second
 * press sends nothing (ADR-0023 §L), and a refusal is shown. The caller draws `conflict.dialog`.
 */
export function useUnskipOccurrence(ledgerId: string, on: {
    /** The occurrence was restored; the series' reads are refreshed after this runs. */
    onRestored?: (o: UpcomingOccurrence) => void;
    /** Use current: nothing was sent, and the lists show the series now. */
    onDiscarded?: () => void;
    onError?: () => void;
} = {}, placement: ModalPlacement = 'centred') {
    const queryClient = useQueryClient();
    const conflict = useEntityConflict(placement);
    const seriesVersion = async (reminderId: string): Promise<number> =>
        (await queryClient.fetchQuery({
            queryKey: ['reminders', 'detail', ledgerId, reminderId],
            queryFn: () => fetchReminderDetail(ledgerId, reminderId),
            staleTime: 0,
        })).version;
    const unskip = useMutation({
        mutationFn: async (o: UpcomingOccurrence) =>
            conflict.guard<UnskipReminderResponse, ReminderDetail>({
                noun: 'reminder',
                action: 'change',
                version: await seriesVersion(o.reminderId),
                send: (version) => unskipReminder(ledgerId, o.reminderId, o.date, version),
            }),
        onSuccess: async (result, o) => {
            if (result.discarded) on.onDiscarded?.();
            else on.onRestored?.(o);
            // The series cursor may have moved EARLIER, so the whole agenda is stale, not just this cell.
            await queryClient.invalidateQueries({ queryKey: ['reminders'] });
        },
        onError: () => on.onError?.(),
    });
    return { unskip, conflict };
}
