import { useQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';

import { fetchReminders } from '@/lib/api';

import type { RemindersSearch } from './remindersSearch';

/**
 * `?reminder=<id>` opens that series' editor, as the list's Edit does: a link
 * elsewhere (Cash ahead's footnote) names the reminder it is about. The param
 * holds the dialog open, so closing it clears the param, and Back does not
 * reopen it. An id that names no series opens nothing and says nothing. The
 * editor writes, and nothing presents a series read-only, so for a viewer the
 * param opens nothing either.
 *
 * Shared by the desktop page and the phone page, so a link works on either.
 */
export function useRemindersDeepLink(ledgerId: string, canEdit: boolean): {
    /** The series id to open, or null. */
    linked: string | null;
    /** Clears the param (the page has no other search to keep). */
    closeLinked: () => void;
} {
    const search = useSearch({ strict: false }) as RemindersSearch;
    const navigate = useNavigate();
    const reminders = useQuery({
        queryKey: ['reminders', ledgerId],
        queryFn: () => fetchReminders(ledgerId),
        enabled: canEdit && search.reminder !== undefined,
    });
    const linked = canEdit && search.reminder !== undefined && reminders.data?.some((r) => r.id === search.reminder)
        ? search.reminder
        : null;
    // The page has no other search to keep, so clearing it is clearing the param.
    const closeLinked = () => void navigate({ to: '.', search: {}, replace: true });
    return { linked, closeLinked };
}
