import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import {
    deleteSnapshot,
    fetchSchedule,
    fetchSnapshots,
    saveSchedule,
} from '@/lib/api';
import { errorMessage } from '@/lib/errorMessage';
import { useMutation } from '@/lib/mutation';
import { invalidateLedgerRegister } from '@/lib/registerInvalidation';
import type { SnapshotSummary } from '@/lib/types';
import { useLedgerRole } from '@/lib/useLedgerRole';

import {
    AT_CAP_TEXT,
    SCHEDULE_LABEL,
    SCHEDULE_NOTE,
    SNAPSHOT_CAP,
    snapshotsAutoPaused,
} from './snapshotModel';

/**
 * Settings → Snapshots (ADR-0037 slice 2): the ledger's snapshots (up to 5), the "auto-snap paused"
 * condition, the delete, and the daily schedule. The desktop panel and the phone's Snapshots both read
 * it; creating and restoring are `useCreateSnapshot` and `useRestoreSnapshot`, which the two drawings'
 * dialogs run.
 *
 * Creating and deleting a snapshot, and its schedule, are an owner's or an editor's; restoring one
 * replaces the ledger's data, which is the owner's alone. A viewer reads the list. The API refuses each
 * the same way.
 */
export function useSnapshots(ledgerId: string) {
    const queryClient = useQueryClient();
    const { canEdit, isOwner } = useLedgerRole(ledgerId);

    const query = useQuery({
        queryKey: ['snapshots', ledgerId],
        queryFn: () => fetchSnapshots(ledgerId),
    });

    const [restoreTarget, setRestoreTarget] = useState<SnapshotSummary | null>(null);
    const [deleteTarget, setDeleteTarget] = useState<SnapshotSummary | null>(null);
    const [deleteError, setDeleteError] = useState<string | null>(null);

    const deleteMutation = useMutation({
        mutationFn: (snapshotId: string) => deleteSnapshot(ledgerId, snapshotId),
        onSuccess: () => {
            setDeleteError(null);
            queryClient.invalidateQueries({ queryKey: ['snapshots', ledgerId] });
        },
        onError: (err) => {
            setDeleteError(errorMessage(err, 'Delete failed.'));
        },
    });

    const snapshots = query.data ?? [];
    const atCap = snapshots.length >= SNAPSHOT_CAP;

    return {
        canEdit, isOwner,
        query, snapshots,
        loading: query.isPending,
        loadError: query.isError ? errorMessage(query.error, 'Could not load snapshots.') : null,
        /** 5 manual snapshots fill the pool, so the scheduled one has no room. */
        autoPaused: snapshotsAutoPaused(snapshots),
        /** The ledger has all it can keep: Create snapshot is off, with {@link capHint} as its reason. */
        atCap,
        capHint: atCap ? AT_CAP_TEXT : undefined,
        // Restore and delete each pick a snapshot, then confirm.
        restoreTarget, setRestoreTarget,
        deleteTarget, setDeleteTarget, deleteError,
        deleting: deleteMutation.isPending,
        /** Deletes the picked snapshot, and closes the question however it ends. */
        confirmDelete: () => {
            if (deleteTarget === null) return;
            deleteMutation.mutate(deleteTarget.id, {
                onSettled: () => setDeleteTarget(null),
            });
        },
        /**
         * A snapshot was made. The list is read again before the host closes its dialog, so the render
         * that closes it draws the new row, and at the cap the disabled trigger.
         */
        refreshAfterCreate: () => queryClient.invalidateQueries({ queryKey: ['snapshots', ledgerId] }),
        /**
         * A restore was acknowledged. It replaces the ledger's data graph, so the register surface is
         * refreshed (rows via the ADR-0079 canonical key, plus buckets / accounts / holdings / the
         * sidebar's folders) so a mounted register and the rail reload, plus the snapshots list and the
         * securities catalog.
         */
        refreshAfterRestore: () => {
            invalidateLedgerRegister(queryClient, ledgerId);
            queryClient.invalidateQueries({ queryKey: ['snapshots', ledgerId] });
            queryClient.invalidateQueries({ queryKey: ['securities', ledgerId] });
        },
        /** The daily auto-snapshot's `ScheduleControl` props, one for both drawings. */
        schedule: {
            queryKey: ['schedule', ledgerId, 'snapshot'] as const,
            load: () => fetchSchedule(ledgerId, 'snapshot'),
            save: (body: Parameters<typeof saveSchedule>[2]) => saveSchedule(ledgerId, 'snapshot', body),
            label: SCHEDULE_LABEL,
            note: SCHEDULE_NOTE,
        },
    };
}
