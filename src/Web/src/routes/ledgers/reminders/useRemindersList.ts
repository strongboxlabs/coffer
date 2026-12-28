import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { useEntityConflict } from '@/components/conflict/useEntityConflict';
import type { ModalPlacement } from '@/components/ui/Modal';
import { fetchReminderDetail, fetchReminders, setReminderActive, skipReminder } from '@/lib/api';
import { formatLedgerDate } from '@/lib/dates';
import { useMutation } from '@/lib/mutation';
import type { ReminderDetail, ReminderSummary, SkipReminderResponse } from '@/lib/types';

/** The words of the list's failed read and failed action, one pair for every layout. */
export const REMINDERS_LOAD_FAILED = 'Could not load reminders.';
export const REMINDER_ACTION_FAILED = 'Action failed.';

/** The skip confirmation's title and button, one for every layout. */
export const SKIP_CONFIRM = { title: 'Skip the next occurrence?', confirmLabel: 'Skip occurrence' } as const;

/** The skip confirmation's sentence for a series, or '' when there is nothing to skip. */
export function skipConfirmBody(target: ReminderSummary | null): string {
    return target !== null && target.nextDueDate !== null
        ? `Skip the ${formatLedgerDate(target.nextDueDate)} occurrence of `
          + `"${target.payee ?? 'this reminder'}"? The cursor advances to the next due date.`
        : '';
}

/**
 * The Reminders list's reads and writes (ADR-0049 R1 + ADR-0051 R2 authoring): the series in
 * the API's order, the editor's subject (create or edit), the skip-next confirmation, and
 * Disable/Enable. The desktop draws a row per series with buttons; a phone draws a card whose
 * tap opens an actions sheet over the same operations. The page draws `conflict.dialog`.
 */
export function useRemindersList(ledgerId: string, placement: ModalPlacement = 'centred') {
    const queryClient = useQueryClient();
    const query = useQuery({
        queryKey: ['reminders', ledgerId],
        queryFn: () => fetchReminders(ledgerId),
    });

    // null = closed; { id: null } = create; { id } = edit that series.
    const [editor, setEditor] = useState<{ id: string | null } | null>(null);
    // Series whose next occurrence is pending a skip confirmation.
    const [skipTarget, setSkipTarget] = useState<ReminderSummary | null>(null);

    const invalidate = () => {
        queryClient.invalidateQueries({ queryKey: ['reminders', ledgerId] });
        queryClient.invalidateQueries({ queryKey: ['reminders', 'upcoming', ledgerId] });
    };

    // The series' version (FU-100, ADR-0126) as the list holds it when the action is taken
    // (a re-fetched list is picked up); read from the server only for a series the list
    // does not hold.
    const conflict = useEntityConflict(placement);
    async function versionOf(id: string): Promise<number> {
        const held = queryClient.getQueryData<ReminderSummary[]>(['reminders', ledgerId])
            ?.find((r) => r.id === id);
        return held !== undefined ? held.version : (await fetchReminderDetail(ledgerId, id)).version;
    }

    const activeMutation = useMutation({
        mutationFn: async (v: { id: string; active: boolean }) =>
            conflict.guard<void, ReminderDetail>({
                noun: 'reminder',
                action: 'change',
                version: await versionOf(v.id),
                send: (version) => setReminderActive(ledgerId, v.id, { version, active: v.active }),
            }),
        // Use current: nothing was sent, the list shows the series as it is now.
        onSuccess: invalidate,
    });
    const skipMutation = useMutation({
        mutationFn: async (v: { id: string; occurrenceDate: string }) =>
            conflict.guard<SkipReminderResponse, ReminderDetail>({
                noun: 'reminder',
                action: 'change',
                version: await versionOf(v.id),
                send: (version) => skipReminder(
                    ledgerId, v.id, { version, occurrenceDate: v.occurrenceDate }),
            }),
        onSuccess: invalidate,
    });

    const reminders = query.data ?? [];
    return {
        query,
        reminders,
        /** A change to a reminder is in flight: the controls keep focus and refuse to act (pending.ts). */
        busy: activeMutation.isPending || skipMutation.isPending,
        /** The last refused action, or null. */
        actionError: activeMutation.error ?? skipMutation.error,
        invalidate,
        conflict,

        editor,
        openEditor: (id: string | null) => setEditor({ id }),
        closeEditor: () => setEditor(null),

        toggleActive: (r: ReminderSummary) => activeMutation.mutate({ id: r.id, active: !r.isActive }),

        skipTarget,
        /** Ask to skip a series' next occurrence; nothing when it has none. */
        requestSkip: (r: ReminderSummary) => {
            if (r.nextDueDate === null) return;
            setSkipTarget(r);
        },
        cancelSkip: () => setSkipTarget(null),
        skipPending: skipMutation.isPending,
        confirmSkip: () => {
            if (skipTarget === null || skipTarget.nextDueDate === null) return;
            skipMutation.mutate(
                { id: skipTarget.id, occurrenceDate: skipTarget.nextDueDate },
                { onSettled: () => setSkipTarget(null) },
            );
        },
    };
}
