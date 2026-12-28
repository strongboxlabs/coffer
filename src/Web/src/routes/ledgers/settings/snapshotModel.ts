import type { SnapshotSummary } from '@/lib/types';

/**
 * What Settings → Snapshots says, as data and pure rules: the cap, the sentences, the date line.
 * Imports nothing from the API client, so `useRestoreSnapshot` (whose dialog test mocks `@/lib/api` with
 * only what the restore uses) can read it.
 */

/** Snapshots a ledger keeps: manual and automatic together (ADR-0037). */
export const SNAPSHOT_CAP = 5;

/** The longest note a manual snapshot takes. */
export const DESCRIPTION_MAX_LENGTH = 200;

/** Why Create snapshot is off at the cap, and what the server's refusal says when it is pressed anyway. */
export const AT_CAP_TEXT = 'Delete a snapshot first — this ledger has 5 already.';

/** The server's code for a manual snapshot refused at the cap. */
export const AT_CAP_CODE = 'snapshot-manual-at-cap';

/** The label and the note of the daily auto-snapshot schedule. */
export const SCHEDULE_LABEL = 'Take an automatic snapshot each day';
export const SCHEDULE_NOTE = 'oldest auto-snapshot rotates out at the 5 cap';

/**
 * Banner condition: 5 entries in the pool AND all of them are manual. The scheduler logs
 * SkippedDueToFullPool in that state (slice 1); the page surfaces it without needing a
 * server-side notification channel.
 */
export function snapshotsAutoPaused(snapshots: readonly SnapshotSummary[]): boolean {
    return snapshots.length === SNAPSHOT_CAP && snapshots.every((s) => s.kind === 'manual');
}

/** What deleting a snapshot is confirmed with. */
export function deleteSnapshotBody(snapshot: SnapshotSummary): string {
    return `Delete this ${snapshot.kind} snapshot? You can't undo this.`;
}

/** The date and time a snapshot was taken, as every snapshot line prints it. */
export function formatSnapshotDateTime(iso: string): string {
    const d = new Date(iso);
    return new Intl.DateTimeFormat(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
    }).format(d);
}

/** The refusals a restore does not offer another try for: they will not fix themselves. */
export const PERMANENT_RESTORE_ERRORS: readonly string[] = [
    'snapshot-schema-version-mismatch',
    'snapshot-payload-corrupt',
];

/** Whether a failed restore may be tried again. */
export function canRetryRestore(errorCode: string | undefined): boolean {
    return errorCode === undefined || !PERMANENT_RESTORE_ERRORS.includes(errorCode);
}

/**
 * What a failed restore says, by the code the server names:
 *   - `snapshot-schema-version-mismatch` — Phase 1 refuses cross-version restore
 *     (forward-migration deferred to its own ADR).
 *   - `snapshot-payload-corrupt` — the payload did not decode (envelope format mismatch or
 *     storage corruption).
 *   - `snapshot-not-found` — a race with a delete, or the wrong ledger.
 * Any other failure shows its own message.
 */
export function restoreFailureMessage(errorCode: string | undefined, error: unknown): string {
    return errorCode === 'snapshot-schema-version-mismatch'
        ? 'This snapshot was taken on a different schema version; restore is not supported in this release.'
        : errorCode === 'snapshot-payload-corrupt'
            ? "The snapshot's stored payload could not be decoded."
            : errorCode === 'snapshot-not-found'
                ? 'Snapshot not found — it may have been deleted in another session.'
                : (error instanceof Error ? error.message : 'Restore failed.');
}
