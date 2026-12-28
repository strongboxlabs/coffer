import { ConfirmDialog } from '@/components/ui/ConfirmDialog';

import { SYNC_FAILED_TITLE, syncFailureWords } from './syncFailureWords';

/**
 * Tells the reader a Sync account came to nothing, in the register's own dialog for a write
 * that failed (a refused delete, an Accept the server refused): shown once, dismissed with
 * OK. `error` is the sync mutation's error, null while there is none; `onDismiss` resets it.
 * The phone register prints the same words in its More sheet instead.
 */
export function SyncFailureNotice({
    failed,
    error,
    onDismiss,
}: {
    failed: boolean;
    error: unknown;
    onDismiss: () => void;
}) {
    if (!failed) return null;
    return (
        <ConfirmDialog
            open
            title={SYNC_FAILED_TITLE}
            body={syncFailureWords(error)}
            confirmLabel="OK"
            variant="neutral"
            onConfirm={onDismiss}
            onCancel={onDismiss}
        />
    );
}
