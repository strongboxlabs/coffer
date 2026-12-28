import { useState } from 'react';

import { ApiError, createSnapshot } from '@/lib/api';
import { useMutation } from '@/lib/mutation';
import type { SnapshotSummary } from '@/lib/types';

import { AT_CAP_CODE, AT_CAP_TEXT } from './snapshotModel';

/**
 * Manual snapshot create (ADR-0037 slice 2): one field, an optional description, and the write. A 422
 * `snapshot-manual-at-cap` surfaces inline (it should not happen because the page disables the trigger
 * when the count is at the cap, but the server gate is authoritative). The desktop's dialog and the
 * phone's sheet both run it.
 *
 * `onCreated` is the host's: the create stays pending until what it returns has settled, so the host
 * can read its list again there, then close.
 */
export function useCreateSnapshot(
    ledgerId: string,
    onCreated: (snapshot: SnapshotSummary) => Promise<void> | void,
) {
    const [description, setDescription] = useState('');

    const createMutation = useMutation({
        mutationFn: () =>
            createSnapshot(ledgerId, {
                description: description.trim().length === 0
                    ? null
                    : description.trim(),
            }),
        // Returned, so the create stays pending while the host refetches.
        onSuccess: (response) => onCreated(response.snapshot),
    });

    const errorCode = createMutation.error instanceof ApiError
        ? createMutation.error.code
        : undefined;

    return {
        description, setDescription,
        /** Makes the snapshot. One per press: a press while one is in flight sends nothing. */
        create: () => {
            if (createMutation.isPending) return;
            createMutation.mutate();
        },
        pending: createMutation.isPending,
        /** What the server refused with, in words, or null. */
        error: errorCode === AT_CAP_CODE
            ? AT_CAP_TEXT
            : createMutation.isError
                ? (createMutation.error as Error).message
                : null,
    };
}
