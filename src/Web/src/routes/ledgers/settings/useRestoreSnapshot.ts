import { useState } from 'react';

// Only `restoreSnapshot` and `ApiError` come from the client: the desktop dialog's test mocks
// '@/lib/api' with exactly those two, so any other name read in this path would be undefined there.
import { ApiError, restoreSnapshot } from '@/lib/api';
import { useMutation } from '@/lib/mutation';
import type { SnapshotSummary } from '@/lib/types';

import { canRetryRestore, restoreFailureMessage } from './snapshotModel';

/** The three states of a restore: before it, after it landed, after it failed. */
export type RestorePhase = 'idle' | 'success' | 'failure';

/**
 * Restoring a snapshot (ADR-0037 slice 2). A destructive action: it replaces the live ledger state
 * with whatever the snapshot captured. Two safety gates:
 *
 *   1. The box the reader must tick: `confirmed` is false until then, and the drawings keep Restore
 *      off until it is true.
 *   2. The server transactionally rolls back if anything in the restore function throws
 *      (ADR-0037 "Restore atomicity").
 *
 * Three phases, because a destructive action this big deserves an explicit acknowledgment of what
 * just happened: `idle` (the warning, the snapshot's details, the box, Restore), `success` (what
 * changed, Done) and `failure` (what went wrong, Close, and Try again unless the refusal is a
 * permanent one). Nothing closes by itself. A retry keeps the failure shown until its own result
 * replaces it (ADR-0023 §L), so the failure phase's buttons are pending while the retry is in flight:
 * Try again sends one restore per press, and Close waits as Esc and the backdrop do. `pending` is
 * also what a drawing keeps its backdrop and Esc dismissal off for: the server runs the transaction
 * whatever the reader does, so a click outside must not look like an abort.
 *
 * The desktop's dialog and the phone's sheet both run it.
 */
export function useRestoreSnapshot(ledgerId: string, snapshot: SnapshotSummary) {
    const [confirmed, setConfirmed] = useState(false);

    const restoreMutation = useMutation({
        mutationFn: () => restoreSnapshot(ledgerId, snapshot.id),
    });

    const errorCode = restoreMutation.error instanceof ApiError
        ? restoreMutation.error.code
        : undefined;

    const phase: RestorePhase =
        restoreMutation.isSuccess ? 'success'
        : restoreMutation.isError ? 'failure'
        : 'idle';

    return {
        phase,
        confirmed, setConfirmed,
        /** Restores. The same call is Restore in the idle phase and Try again in the failure phase. */
        restore: () => restoreMutation.mutate(),
        pending: restoreMutation.isPending,
        errorCode,
        /** What the failure phase says; null in the other phases. */
        failureMessage: phase === 'failure'
            ? restoreFailureMessage(errorCode, restoreMutation.error)
            : null,
        /** Whether the failure phase offers Try again. */
        canRetry: phase === 'failure' && canRetryRestore(errorCode),
    };
}
