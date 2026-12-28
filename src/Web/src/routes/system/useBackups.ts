import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMutation } from '@/lib/mutation';

import {
    BACKUPS_QUERY_KEY,
    createBackup,
    deleteBackup,
    downloadBackup,
    fetchBackups,
    fetchBackupSchedule,
    revealBackupPassphrase,
    pinBackup,
    unpinBackup,
} from '@/lib/api';
import { triggerDownload } from '@/lib/download';
import { errorMessage } from '@/lib/errorMessage';
import { formatBytes } from '@/lib/format';
import type { BackupSummary } from '@/lib/types';

// Re-exported name for the shared key — the restore card reads the same
// entry, so an invalidation here reaches it too.
export const BACKUPS_KEY = BACKUPS_QUERY_KEY;
/** The schedule read doubles as the passphrase-configured source; the schedule control shares this exact key. */
export const SCHEDULE_KEY = ['admin-backup-schedule'] as const;

/** A backup's time as its row words it. */
export function formatBackupDateTime(iso: string): string {
    return new Intl.DateTimeFormat(undefined, {
        month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit',
    }).format(new Date(iso));
}

/**
 * The Backups page's reads, writes and state (ADR-0060), for the desktop panel and the phone page: the
 * backup list, the schedule read that says whether a passphrase is set, create, pin, delete, download
 * and the passphrase's reveal. Each layout draws these its own way and sends the same requests.
 *
 * The revealed passphrase (ADR-0092 D7) lives in this state and in the reveal mutation's result, and
 * nowhere else: never a query, never stored or logged. Hide clears both at once (it resets the mutation,
 * which drops its result, as the mutation is collected the moment nothing observes it), and so does the
 * page unmounting. Each reveal is a fresh passkey step-up.
 */
export function useBackups() {
    const queryClient = useQueryClient();

    const backupsQuery = useQuery({ queryKey: BACKUPS_KEY, queryFn: fetchBackups });
    // The schedule query doubles as the passphrase-configured source; the
    // ScheduleControl shares this exact cache key so there's one fetch.
    const scheduleQuery = useQuery({ queryKey: SCHEDULE_KEY, queryFn: fetchBackupSchedule });
    const passphraseSet = scheduleQuery.data?.passphraseConfigured ?? false;
    // Known to be missing: the schedule has been read and says so. Until it has
    // been read nothing is known, and what needs a passphrase waits on the read.
    const passphraseMissing = scheduleQuery.isSuccess && !passphraseSet;

    const [actionError, setActionError] = useState<string | null>(null);
    /**
     * What just succeeded, said out loud.
     *
     * Without it, creating a backup confirms nothing: a row appears somewhere in
     * a list that already has rows, after a pause long enough to wonder whether
     * the click registered. Announcing failure and not success leaves the one
     * outcome you most want to be sure of as the one you have to infer.
     */
    const [actionNotice, setActionNotice] = useState<string | null>(null);
    /** Revealed backup passphrase (ADR-0092 D7). Hook state, and the reveal mutation's result: never a
     *  query, and both are dropped by Hide and when the page unmounts. */
    const [revealedPassphrase, setRevealedPassphrase] = useState<string | null>(null);

    const revealMutation = useMutation({
        mutationFn: revealBackupPassphrase,
        // A mutation's result stays in the client's mutation cache for its garbage time once nothing
        // observes it, and the result here is the passphrase. Zero drops it the moment the observer lets
        // go (Hide's reset, or the page unmounting), so it is not kept for minutes after Hide.
        gcTime: 0,
        onSuccess: setRevealedPassphrase,
    });
    const resetReveal = revealMutation.reset;
    useEffect(() => () => resetReveal(), [resetReveal]);

    const createMutation = useMutation({
        mutationFn: createBackup,
        onSuccess: (created) => {
            setActionError(null);
            // Names the artifact's size, so it is unambiguous WHICH row is the
            // new one and obvious that real bytes were written — an empty or
            // truncated dump would say so here.
            setActionNotice(`Backup created — ${formatBytes(created.sizeBytes)}.`);
            queryClient.invalidateQueries({ queryKey: BACKUPS_KEY });
        },
        onError: (err) => {
            setActionNotice(null);
            setActionError(errorMessage(err, 'Backup failed.'));
        },
    });

    const deleteMutation = useMutation({
        mutationFn: (id: string) => deleteBackup(id),
        onSuccess: () => {
            setActionError(null);
            // Cleared rather than replaced: the deleted row vanishing is its
            // own confirmation, and leaving "Backup created" sitting above a
            // list you have just deleted from would describe the wrong thing.
            setActionNotice(null);
            queryClient.invalidateQueries({ queryKey: BACKUPS_KEY });
        },
        onError: (err) => setActionError(errorMessage(err, 'Delete failed.')),
    });

    const downloadMutation = useMutation({
        mutationFn: async (id: string) => {
            const blob = await downloadBackup(id);
            triggerDownload(blob, `${id}.cofferbak`);
        },
        onSuccess: () => setActionError(null),
        onError: (err) => setActionError(errorMessage(err, 'Download failed.')),
    });

    const pinMutation = useMutation({
        mutationFn: ({ id, pin }: { id: string; pin: boolean }) => (pin ? pinBackup(id) : unpinBackup(id)),
        onSuccess: () => {
            setActionError(null);
            setActionNotice(null);
            queryClient.invalidateQueries({ queryKey: BACKUPS_KEY });
        },
        onError: (err) => setActionError(errorMessage(err, 'Could not change the pin.')),
    });

    return {
        backupsQuery,
        backups: backupsQuery.data ?? ([] as BackupSummary[]),
        scheduleQuery,
        passphraseSet,
        passphraseMissing,

        revealedPassphrase,
        reveal: () => revealMutation.mutate(),
        revealPending: revealMutation.isPending,
        /** The refusal of a reveal (a dismissed prompt, no passphrase to show), or null. */
        revealError: revealMutation.isError
            ? errorMessage(revealMutation.error, 'Could not show the passphrase.')
            : null,
        /** Hides the passphrase: the page's copy and the reveal mutation's result, which is the passphrase too. */
        hidePassphrase: () => {
            setRevealedPassphrase(null);
            revealMutation.reset();
        },

        create: () => createMutation.mutate(),
        createPending: createMutation.isPending,

        /** Deletes a backup; `onSettled` runs when the request has landed or been refused. */
        remove: (id: string, onSettled?: () => void) => deleteMutation.mutate(id, { onSettled }),
        deletePending: deleteMutation.isPending,
        download: (id: string) => downloadMutation.mutate(id),
        pin: (id: string, pin: boolean) => pinMutation.mutate({ id, pin }),
        /** A download, pin or delete is in flight: a row's controls keep focus and refuse to act (pending.ts). */
        rowActionPending: downloadMutation.isPending || deleteMutation.isPending || pinMutation.isPending,

        actionError,
        actionNotice,

        /** The passphrase was set or changed: drop any revealed value (it is the OLD one now), read the schedule again. */
        passphraseSaved: () => {
            // Leaving it on screen after a change is actively misleading.
            setRevealedPassphrase(null);
            revealMutation.reset();
            queryClient.invalidateQueries({ queryKey: SCHEDULE_KEY });
        },
    };
}
