import { useCallback, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useMutation } from '@/lib/mutation';

import { ApiError, bulkApproveTransactions, bulkMoveToAccount, bulkUnhideTransactions } from '@/lib/api';
import type {
    BulkMoveAccountResponse,
    BulkUnhideResponse,
    RegisterEntry,
} from '@/lib/types';
import {
    acceptOutcomeWords,
    runAccept,
    selectedReviewRows,
    type AcceptOutcome,
    type AcceptVerdict,
    type ReviewRow,
} from './acceptSelection';
import type { VersionedSelectionRequest } from '@/lib/types/selection';
import type { UseSelectionResult } from '@/lib/useSelection';
import { invalidateHomeReads } from '@/lib/registerInvalidation';
import {
    bulkConflictWords,
    isBulkVersionConflict,
    withHeaderVersions,
} from '@/lib/api/transactionVersion';

/**
 * Bulk recovery actions (ADR-0072 D2/D3) shared by BOTH registers so they can't
 * drift (feedback: registers unified by default). Unhide returns the selection
 * to the register; Move relocates it to another account (all-or-nothing — the
 * server enforces the guards and the rejection surfaces in the move dialog).
 * Approve (FU-030) takes the selection out of the review queue: it answers with a
 * count, and the register reloads its window as it does after the others.
 * Both bypass the SaveChanges interceptor server-side, so on success we clear
 * the selection, refresh the window, and invalidate the sidebar + bucket
 * queries (plus holdings on the investment register). One implementation; the
 * pages differ only by `invalidateHoldings`.
 */
export interface UseRegisterBulkRecoveryArgs {
    ledgerId: string;
    accountId: string;
    selection: UseSelectionResult;
    /** Re-seed the register window after a successful op (register.refresh). */
    onRefresh: () => void;
    /** Investment registers also invalidate holdings/lots. */
    invalidateHoldings?: boolean;
    /** The loaded window: an explicit selection is sent with the version each of its
     *  headers shows there (FU-100), read when the action runs. */
    entries: readonly RegisterEntry[];
    /** Accept (FU-030): the register's own answer to whether the editor's Accept would be
     *  enabled for a row, and what it writes. The bank register reads its row; the
     *  investment register reads its legs first. */
    accept: {
        judge: (row: ReviewRow) => Promise<AcceptVerdict>;
    };
}

export interface UseRegisterBulkRecoveryResult {
    /** The line a bulk Accept answered with when it left rows in the queue or could not
     *  save one; null when there is none. The register shows it once and calls
     *  `dismissAcceptNotice`. */
    acceptNotice: string | null;
    dismissAcceptNotice: () => void;
    /** The words of a bulk Unhide or Approve the server refused because selected rows
     *  changed since they loaded (nothing was changed); null when there is none. The
     *  register shows them once and calls `dismissStale`. */
    staleSelection: string | null;
    dismissStale: () => void;
    onBulkUnhide: () => void;
    bulkUnhidePending: boolean;
    onBulkApprove: () => void;
    bulkApprovePending: boolean;
    moveDialogOpen: boolean;
    openMoveDialog: () => void;
    closeMoveDialog: () => void;
    onMoveConfirm: (targetAccountId: string) => void;
    moveError: string | null;
    bulkMovePending: boolean;
    /** How many transfers the landed move left keeping two amounts (ADR-0114 D13). Above
     *  0, the move dialog stays open on that line and Done; 0 otherwise. */
    moveBecameTwoAmount: number;
}

export function useRegisterBulkRecovery({
    ledgerId,
    accountId,
    selection,
    onRefresh,
    invalidateHoldings = false,
    entries,
    accept,
}: UseRegisterBulkRecoveryArgs): UseRegisterBulkRecoveryResult {
    const queryClient = useQueryClient();
    const [staleSelection, setStaleSelection] = useState<string | null>(null);
    const [moveDialogOpen, setMoveDialogOpen] = useState(false);
    const [moveError, setMoveError] = useState<string | null>(null);
    const [moveBecameTwoAmount, setMoveBecameTwoAmount] = useState(0);
    // Each open or close of the move dialog starts a new session. A move answers
    // only the session it was pressed in, so one that lands after its dialog was
    // closed (or closed and opened again for another selection) neither closes
    // nor rewrites the dialog now showing.
    const moveSession = useRef(0);

    const invalidateAfterBulk = useCallback(() => {
        selection.clear();
        onRefresh();
        queryClient.invalidateQueries({ queryKey: ['accounts', ledgerId] });
        invalidateHomeReads(queryClient, ledgerId);
        queryClient.invalidateQueries({
            queryKey: ['register-index-buckets', ledgerId, accountId],
        });
        if (invalidateHoldings) {
            queryClient.invalidateQueries({ queryKey: ['holdings', ledgerId, accountId] });
        }
    }, [selection, onRefresh, queryClient, ledgerId, accountId, invalidateHoldings]);

    // Selected rows changed since the window loaded (FU-100): the server wrote nothing.
    // Say so, clear the selection and reload the window so the reader can pick again.
    const noteStale = useCallback((err: ApiError) => {
        if (!isBulkVersionConflict(err)) return false;
        setStaleSelection(bulkConflictWords(err));
        selection.clear();
        onRefresh();
        return true;
    }, [selection, onRefresh]);

    const unhideMutation = useMutation<BulkUnhideResponse, ApiError, void>({
        mutationFn: () =>
            bulkUnhideTransactions(ledgerId, withHeaderVersions(selection.selection, entries)),
        onSuccess: invalidateAfterBulk,
        onError: (err) => void noteStale(err),
    });

    // Accept (FU-030): the rows of the selection whose editor would accept them are
    // accepted, the rest are left in the queue and named (acceptSelection.ts).
    const [acceptNotice, setAcceptNotice] = useState<string | null>(null);
    const approveMutation = useMutation<AcceptOutcome, ApiError, void>({
        mutationFn: async () => {
            // A selection naming a row that has left the window is refused up front, as
            // the bulk approve has always done: its state is unknown.
            withHeaderVersions(selection.selection, entries);
            const rows = await selectedReviewRows({
                ledgerId,
                accountId,
                selection: selection.selection,
                isSelected: selection.isSelected,
                entries,
            });
            return runAccept({
                rows,
                judge: accept.judge,
                approvePlain: async (plain, others) => {
                    const picked = selection.selection;
                    // A hand-picked selection names the rows to accept, at the versions the
                    // window showed. A select-all stays a select-all, which keeps the server's
                    // own narrowing (a row the register shows read-only, or one an in-kind
                    // transfer holds, is left out rather than refusing the batch), and names the
                    // rows it must NOT take: those judged not ready and those accepted by their
                    // own save.
                    const body: VersionedSelectionRequest = picked.kind === 'all'
                        ? { ...picked, excludeIds: [...picked.excludeIds, ...others.map((r) => r.headerId)] }
                        : {
                            kind: 'explicit',
                            accountId,
                            headerIds: plain.map((r) => r.headerId),
                            headerVersions: Object.fromEntries(plain.map((r) => [r.headerId, r.version])),
                            includeSubcategories: picked.includeSubcategories,
                        };
                    return (await bulkApproveTransactions(ledgerId, body)).approved;
                },
            });
        },
        onSuccess: (outcome) => {
            invalidateAfterBulk();
            if (outcome.accepted > 0) {
                // A row accepted through its save is the editor's save: what that moves, it
                // refreshes (the payee list, the securities, the lots, the merge hints).
                queryClient.invalidateQueries({ queryKey: ['payees', ledgerId] });
                queryClient.invalidateQueries({ queryKey: ['securities', ledgerId] });
                queryClient.invalidateQueries({ queryKey: ['open-lots', ledgerId] });
                queryClient.invalidateQueries({ queryKey: ['investment-merge-candidates', ledgerId] });
                queryClient.invalidateQueries({ queryKey: ['similar-payees', ledgerId] });
            }
            // The rows left in the queue are named, and are still in the Needs review view to
            // be opened one by one. They are not kept selected: a select-all can leave rows
            // the reloaded window does not hold, and a selection naming a row that is not
            // loaded is refused by every bulk action that follows.
            setAcceptNotice(acceptOutcomeWords(outcome));
        },
        onError: (err) => {
            if (!noteStale(err)) setAcceptNotice(err.detail || err.message || 'Accept failed.');
        },
    });

    const moveMutation = useMutation<
        BulkMoveAccountResponse,
        ApiError,
        { targetAccountId: string; session: number }
    >({
        mutationFn: ({ targetAccountId }) =>
            bulkMoveToAccount(
                ledgerId, withHeaderVersions(selection.selection, entries), targetAccountId),
        onSuccess: (result, { session }) => {
            // The refresh happens whenever the move lands.
            invalidateAfterBulk();
            if (session !== moveSession.current) return;
            setMoveError(null);
            // A move that left transfers keeping two amounts says so, and the dialog
            // stays open on that line until it is closed (ADR-0114 D13, decided by the
            // owner, 2026-11-18); otherwise it closes.
            if (result.becameTwoAmount > 0) setMoveBecameTwoAmount(result.becameTwoAmount);
            else setMoveDialogOpen(false);
        },
        onError: (err, { session }) => {
            // Rows changed since the window loaded: the dialog says so and the window
            // reloads, so a second press goes out with the versions it now shows.
            if (isBulkVersionConflict(err)) onRefresh();
            if (session === moveSession.current) {
                setMoveError(isBulkVersionConflict(err)
                    ? bulkConflictWords(err)
                    : err.detail || err.message || 'Move failed.');
            }
        },
    });

    return {
        staleSelection,
        dismissStale: () => setStaleSelection(null),
        acceptNotice,
        dismissAcceptNotice: () => setAcceptNotice(null),
        onBulkUnhide: useCallback(() => unhideMutation.mutate(), [unhideMutation]),
        bulkUnhidePending: unhideMutation.isPending,
        onBulkApprove: useCallback(() => approveMutation.mutate(), [approveMutation]),
        bulkApprovePending: approveMutation.isPending,
        moveDialogOpen,
        // Opens on the picker, as a new session.
        openMoveDialog: useCallback(() => {
            moveSession.current += 1;
            setMoveError(null);
            setMoveBecameTwoAmount(0);
            setMoveDialogOpen(true);
        }, []),
        // Done and Escape close through here too; a move still saving no longer
        // answers this dialog.
        closeMoveDialog: useCallback(() => {
            moveSession.current += 1;
            setMoveDialogOpen(false);
            setMoveBecameTwoAmount(0);
        }, []),
        onMoveConfirm: useCallback(
            (targetAccountId: string) =>
                moveMutation.mutate({ targetAccountId, session: moveSession.current }),
            [moveMutation],
        ),
        moveError,
        bulkMovePending: moveMutation.isPending,
        moveBecameTwoAmount,
    };
}
