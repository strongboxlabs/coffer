import { useCallback, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useMutation } from '@/lib/mutation';

import { ApiError, bulkEditTransactions } from '@/lib/api';
import type { BulkEditField, BulkEditResponse, BulkEditValue, RegisterEntry } from '@/lib/types';
import type { UseSelectionResult } from '@/lib/useSelection';
import { invalidateHomeReads } from '@/lib/registerInvalidation';
import {
    bulkConflictWords,
    isBulkVersionConflict,
    withHeaderVersions,
} from '@/lib/api/transactionVersion';

/**
 * The register's bulk edits (FU-027): Payee, Memo, Date, Category and Tags set on the whole
 * selection, all or nothing. One dialog is open at a time; a refusal (an explicit selection
 * naming a row that cannot take the edit) stays in that dialog, naming the rows and why. A
 * select-all that had to leave rows out says how many and why, then waits for Done.
 *
 * The refresh is the one the other bulk actions run (`useRegisterBulkRecovery`): clear the
 * selection, reload the window, and invalidate the sidebar, the home reads and the
 * register's date buckets, plus holdings on the investment register. A Tags edit may have
 * created tags, and a Payee edit new payees, so those lists reload too.
 */
export interface UseRegisterBulkEditArgs {
    ledgerId: string;
    accountId: string;
    selection: UseSelectionResult;
    onRefresh: () => void;
    invalidateHoldings?: boolean;
    /** The loaded window: an explicit selection is sent with the version each of its
     *  headers shows there (FU-100), read when the edit is applied. */
    entries: readonly RegisterEntry[];
}

export interface UseRegisterBulkEditResult {
    /** The field whose dialog is open, or null. */
    field: BulkEditField | null;
    open: (field: BulkEditField) => void;
    close: () => void;
    apply: (value: BulkEditValue) => void;
    pending: boolean;
    /** The server's refusal, naming rows and reasons; null when there is none. */
    error: string | null;
    /** A landed select-all that left rows out; the dialog stays on it until Done. */
    result: BulkEditResponse | null;
}

export function useRegisterBulkEdit({
    ledgerId,
    accountId,
    selection,
    onRefresh,
    invalidateHoldings = false,
    entries,
}: UseRegisterBulkEditArgs): UseRegisterBulkEditResult {
    const queryClient = useQueryClient();
    const [field, setField] = useState<BulkEditField | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [result, setResult] = useState<BulkEditResponse | null>(null);
    // Each open or close starts a new session: an edit answers only the dialog it was
    // pressed in, so one that lands after its dialog closed does not rewrite the next.
    const session = useRef(0);

    const invalidateAfterBulk = useCallback(() => {
        selection.clear();
        onRefresh();
        queryClient.invalidateQueries({ queryKey: ['accounts', ledgerId] });
        queryClient.invalidateQueries({ queryKey: ['tags', ledgerId] });
        invalidateHomeReads(queryClient, ledgerId);
        queryClient.invalidateQueries({
            queryKey: ['register-index-buckets', ledgerId, accountId],
        });
        if (invalidateHoldings) {
            queryClient.invalidateQueries({ queryKey: ['holdings', ledgerId, accountId] });
        }
    }, [selection, onRefresh, queryClient, ledgerId, accountId, invalidateHoldings]);

    const mutation = useMutation<
        BulkEditResponse,
        ApiError,
        { value: BulkEditValue; session: number }
    >({
        mutationFn: ({ value }) =>
            bulkEditTransactions(ledgerId, withHeaderVersions(selection.selection, entries), value),
        onSuccess: (response, { session: pressedIn }) => {
            invalidateAfterBulk();
            if (pressedIn !== session.current) return;
            setError(null);
            if (response.excluded > 0) setResult(response);
            else setField(null);
        },
        onError: (err, { session: pressedIn }) => {
            // Rows changed since the window loaded: the dialog says so and the window
            // reloads, so a second press goes out with the versions it now shows.
            if (isBulkVersionConflict(err)) onRefresh();
            if (pressedIn === session.current) {
                setError(isBulkVersionConflict(err)
                    ? bulkConflictWords(err)
                    : err.detail || err.message || 'The edit failed.');
            }
        },
    });

    return {
        field,
        open: useCallback((next: BulkEditField) => {
            session.current += 1;
            setError(null);
            setResult(null);
            setField(next);
        }, []),
        close: useCallback(() => {
            session.current += 1;
            setField(null);
            setResult(null);
            setError(null);
        }, []),
        apply: useCallback(
            (value: BulkEditValue) => mutation.mutate({ value, session: session.current }),
            [mutation],
        ),
        pending: mutation.isPending,
        error,
        result,
    };
}
