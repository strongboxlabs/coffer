import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';

import {
    ApiError,
    approveTransaction,
    bulkDeleteTransactions,
    bulkSetReconStatus,
    createTransaction,
    deleteTransaction,
    syncAccount,
} from '@/lib/api';
import {
    bulkConflictWords,
    isBulkVersionConflict,
    versionConflictOf,
    versionOfHeader,
    windowVersionOfHeader,
    withHeaderVersions,
} from '@/lib/api/transactionVersion';
import { invalidateHomeReads } from '@/lib/registerInvalidation';
import { useMutation } from '@/lib/mutation';
import type {
    AccountSummary,
    BankRow,
    BulkDeleteResponse,
    BulkReconStatusResponse,
    CreateTransactionRequest,
    DeleteTransactionResponse,
    PatchTransactionRequest,
    ReconStatus,
    RegisterEntry,
    RegisterRow,
} from '@/lib/types';
import type { UseSelectionResult } from '@/lib/useSelection';
import { entryPostedAt, type UseWindowedRegisterResult } from '@/lib/useWindowedRegister';
import type { RegisterEntryOf } from '@/lib/splitCollapse';

import { bankAccept } from '../../bank-edit/acceptGate';
import { saveBankEdit } from '../../bank-edit/save';
import { bankEditLines, type ConflictLabels } from '../shell/transactionConflictLines';
import {
    invalidateRegisterStatusCounts,
    type UseRegisterControllerResult,
} from '../shell/useRegisterController';
import { useRegisterBulkEdit } from '../shell/useRegisterBulkEdit';
import { useRegisterBulkRecovery } from '../shell/useRegisterBulkRecovery';
import {
    versionedResult,
    type Guarded,
    type UseTransactionConflict,
    type VersionedEntries,
} from '../shell/useTransactionConflict';

export interface UseBankRegisterActionsArgs {
    ledgerId: string;
    accountId: string;
    /** The ledger's accounts (inactive included); undefined until they have loaded. */
    accounts: readonly AccountSummary[] | undefined;
    /** This register is a CATEGORY's: its rows are in the paying account's currency. */
    isCategory: boolean;
    /** The account's currency; null until the account list has the account. */
    currency: string | null;
    register: UseWindowedRegisterResult;
    /** The shared controller's in-place helpers over the window. */
    refreshLoadedBalances: UseRegisterControllerResult['refreshLoadedBalances'];
    reseatIfMoved: UseRegisterControllerResult['reseatIfMoved'];
    patchHeadersStatus: UseRegisterControllerResult['patchHeadersStatus'];
    selection: UseSelectionResult;
    /** The page's one stale-version dialog: every single-row write goes through its guard. */
    conflicts: Pick<UseTransactionConflict, 'guard'>;
    conflictLabels: ConflictLabels;
}

/**
 * Every write the bank register runs, with the refreshes each one owes the rest of the
 * app: the editor's save (a PATCH, or a merge into another transaction) and create, the
 * single-row Accept and delete, the bulk status change, bulk delete, bulk Accept, Unhide
 * and Move, bulk edit, and the account's feed sync. The page, or any other surface that
 * lists this register, calls it and draws the result; the writes, their invalidation and
 * their error words are decided here, once.
 *
 * The one stale-version dialog, the account list and the selection stay the caller's (the
 * editor shares them), and arrive as arguments.
 */
export function useBankRegisterActions({
    ledgerId,
    accountId,
    accounts,
    isCategory,
    currency,
    register,
    refreshLoadedBalances,
    reseatIfMoved,
    patchHeadersStatus,
    selection,
    conflicts,
    conflictLabels,
}: UseBankRegisterActionsArgs) {
    const queryClient = useQueryClient();
    const navigate = useNavigate();

    // The refusals the register words in a dialog of its own.
    const [deleteError, setDeleteError] = useState<string | null>(null);
    // A bulk delete the server refused whole because selected rows changed (FU-100).
    const [staleSelection, setStaleSelection] = useState<string | null>(null);

    // Refresh path shared by import and undo — the same one a SimpleFIN sync uses.
    // Freshly-landed (or freshly-removed) rows need the WINDOWED register to re-fetch,
    // which only happens on register.refresh(); cache invalidation alone does not do it
    // (ADR-0079). Shared rather than copied, because a second copy is how one of them
    // ends up missing a key.
    function refreshAfterAccountChange() {
        register.refresh();
        queryClient.invalidateQueries({ queryKey: ['accounts', ledgerId] });
        invalidateHomeReads(queryClient, ledgerId);
        queryClient.invalidateQueries({
            queryKey: ['register-index-buckets', ledgerId, accountId],
        });
    }

    // PATCH a transaction's overrides (header fields + leg edits) in one atomic call.
    // Under the sliding-window model the register isn't a TanStack Query —
    // `register.mutateEntries` drives optimistic patches directly.
    const patchMutation = useMutation({
        // A merge or the PATCH, by the body (bank-edit/save.ts), at the version the window
        // shows for the header, and the survivor's for a merge.
        mutationFn: async (args: { headerId: string; body: PatchTransactionRequest; version?: number | null }) => {
            // The editor names the version of the row as it OPENED on it: its fields were seeded
            // from that row, and a window reload since (an import, an external change) must not
            // lend it a newer one. Without one, the window's now.
            const version = args.version ?? versionOfHeader(register.entries, args.headerId);
            const body: PatchTransactionRequest = args.body.mergeFromHeaderId
                ? {
                    ...args.body,
                    mergeFromVersion: args.body.mergeFromVersion
                        ?? windowVersionOfHeader(register.entries, args.body.mergeFromHeaderId),
                }
                : args.body;
            return versionedResult(await conflicts.guard({
                version,
                action: body.mergeFromHeaderId ? 'merge' : 'save',
                merge: body.mergeFromHeaderId && body.mergeFromVersion !== undefined
                    ? { survivorId: body.mergeFromHeaderId, fromVersion: body.mergeFromVersion }
                    : undefined,
                send: (v, fromVersion) => saveBankEdit(
                    ledgerId, args.headerId, fromVersion === undefined ? body : { ...body, mergeFromVersion: fromVersion },
                    accountId, v),
                lines: (current) => bankEditLines(body, current, conflictLabels),
            }));
        },
        onSuccess: (saved, args) => {
            const savedEntries = saved.entries;
            queryClient.invalidateQueries({ queryKey: ['payees', ledgerId] });
            // Any save can clear / drop a `needs_review` row: an
            // edit-then-approve (approve: true) clears the flag, and a
            // merge stamps `is_merged_into` on the source row (dropping
            // it from the account). The sidebar's green review-dot
            // reads `needsReviewCount` off the per-ledger accounts
            // query, so invalidate it here — the dot resets live
            // (lightweight background refetch, no page reload) when the
            // last pending item in the account is handled.
            queryClient.invalidateQueries({ queryKey: ['accounts', ledgerId] });
            invalidateHomeReads(queryClient, ledgerId);
            // Slice 2c.6 follow-up: any save can shift the Accept-
            // flow chip surfaces — accepting a row clears its
            // needs_review (the editor's gates now return empty);
            // a merge stamps `is_merged_into` on the source row,
            // dropping it from every OTHER row's candidate list;
            // approving a manual row adds a new (payee, category)
            // datapoint that may surface as a similar-payee
            // suggestion elsewhere. Invalidate the per-ledger
            // family so the next editor open re-fetches; the
            // queries are cheap and per-row, so the cost is bounded
            // by how many rows the user opens, not how many exist.
            queryClient.invalidateQueries({ queryKey: ['merge-candidates', ledgerId] });
            queryClient.invalidateQueries({ queryKey: ['similar-payees', ledgerId] });

            // Use current on a conflict naming the merge's survivor: the merge is dropped,
            // the survivor shows as it is now in its own slot, and the edited row stays as loaded.
            if (saved.discarded && saved.survivor === true && saved.headerId !== undefined) {
                register.replaceHeaderEntries(saved.headerId, saved.entries);
                invalidateRegisterStatusCounts(queryClient, ledgerId, accountId);
                return;
            }

            // Always swap the saved header's rows in place for the server's
            // answer: every entry the header has in this account, which can
            // be several (each line of a split seen from its other side is
            // its own row), or none when it left the register (e.g. it
            // became hidden / merged-away). For BALANCE-AFFECTING edits we ALSO
            // fetch fresh balance + net-amount for every header
            // currently loaded and patch them in place — same
            // refresh path the user sees on a manual reload, just
            // scoped to the loaded window so virtuoso doesn't
            // data-swap and the scroll position survives.
            //
            // Not `register.refresh(headerId)`, which re-fetches the whole
            // page, swaps virtuoso's data prop, and jerks the viewport. The in-place
            // balance refresh below preserves the row's screen
            // position — important after the user spends seconds in
            // an edit and expects to land back where they were.
            const savedHeaderId = args.headerId;
            // Use current re-seats the header from the entries the server answered with
            // the conflict, whatever the edit was: a discarded merge did not merge.
            const mergedIntoId = saved.discarded ? null : args.body.mergeFromHeaderId ?? null;
            if (mergedIntoId !== null) {
                // Inverted-merge direction: the editor row
                // (savedHeaderId) became the loser; the candidate
                // (mergedIntoId) is the surviving canonical row.
                // The server returned the survivor's freshly-
                // resolved entries, so swap THOSE into place (they may
                // have a refreshed balance / is_merge_winner flag),
                // and remove the editor row from the view.
                register.replaceHeaderEntries(savedHeaderId, []);
                const survivor = savedEntries[0];
                if (survivor !== undefined) {
                    // ADR-0034: the survivor adopts the imported (loser)
                    // row's posted timestamp, which can move its sort position,
                    // even within the same day. Re-seat anchored at the survivor —
                    // the same re-seat the edit branch below does — so it lands in
                    // its sorted slot (the re-fetch also brings fresh running
                    // balances). Without this the merged row is stuck at its OLD
                    // slot until a manual refresh. When the key did NOT move, fall
                    // through to the in-place swap that keeps the viewport steady.
                    if (reseatIfMoved(mergedIntoId, entryPostedAt(survivor))) {
                        queryClient.invalidateQueries({
                            queryKey: ['register-index-buckets', ledgerId, accountId],
                        });
                        return;
                    }
                }
                register.replaceHeaderEntries(mergedIntoId, savedEntries);
                // Date unchanged: the survivor was swapped in-place above and is
                // focused in-place by the editor session's save (setFocusedRowId on the
                // returned entry) — so the viewport stays put after a fold. Do NOT navigate
                // to ?focus=survivor here: that re-seeds the windowed register and
                // jerks the scroll on every merge — merges highlight the
                // survivor in place, not re-fetch + scroll.
            } else if (savedEntries.length === 0) {
                register.replaceHeaderEntries(savedHeaderId, []);
            } else {
                // A posted-timestamp change moves the row's sort position, so
                // patching in place would leave it stuck. An Accept writes the
                // date at midnight, so a feed row that carried a time of day
                // moves even when the day is unchanged. Re-seed the window
                // anchored at the header so it relocates to its sorted slot
                // (the re-fetch also brings fresh balances, so skip the
                // in-place patch + balance refresh below). Writes that keep
                // the key fall through to the in-place patch that preserves
                // the row's screen position.
                if (reseatIfMoved(savedHeaderId, entryPostedAt(savedEntries[0]!))) {
                    queryClient.invalidateQueries({
                        queryKey: ['register-index-buckets', ledgerId, accountId],
                    });
                    return;
                }
                register.replaceHeaderEntries(savedHeaderId, savedEntries);
            }

            const isBalanceAffecting =
                saved.discarded
                || args.body.mergeFromHeaderId != null
                || args.body.postings != null
                || args.body.postedAt != null;
            if (isBalanceAffecting) {
                void refreshLoadedBalances();
                queryClient.invalidateQueries({
                    queryKey: ['register-index-buckets', ledgerId, accountId],
                });
            }
            // Any edit can shift a counted dimension — needs_review via Approve,
            // or category/amount/date under an active filter — so refresh the
            // status counts. (The date + balance branches above already
            // invalidate the parent, which covers counts; this catches the
            // in-place-patch case that otherwise leaves counts stale.)
            invalidateRegisterStatusCounts(queryClient, ledgerId, accountId);
        },
    });

    // POST a new manual transaction. On success invalidate the
    // register + payees + accounts queries (new payee might create
    // a fresh entry in the typeahead source; accounts list doesn't
    // change but balances do once balance materialisation lands).
    const createMutation = useMutation({
        mutationFn: (body: CreateTransactionRequest) =>
            createTransaction(ledgerId, body),
        onSuccess: (response) => {
            queryClient.invalidateQueries({ queryKey: ['payees', ledgerId] });
            // A new manual row in the source account may match an
            // existing needs_review row's amount/date window — so a
            // future open of that row should re-fetch its candidate
            // list rather than serving stale (pre-create) data.
            queryClient.invalidateQueries({ queryKey: ['merge-candidates', ledgerId] });
            queryClient.invalidateQueries({ queryKey: ['similar-payees', ledgerId] });
            // The new row may land in a month that didn't previously
            // have a bucket — invalidate so the scroll-track shows it.
            queryClient.invalidateQueries({
                queryKey: ['register-index-buckets', ledgerId, accountId],
            });
            // The new row moves this account's balance, and a transfer's
            // other side too: the prefix refreshes the account list and the
            // sidebar's figures (FU-052).
            queryClient.invalidateQueries({ queryKey: ['accounts', ledgerId] });
            invalidateHomeReads(queryClient, ledgerId);
            // Navigate to ?focus=<newHeaderId> so the Show-Other-Side
            // arrival path takes over: useWindowedRegister re-seeds
            // with starting_at=<headerId>, anchors the new row at the
            // top, and the arrival seed focuses it. Same code path as
            // right-click "Show other side" — no parallel
            // "scroll-to-new-row" plumbing.
            void navigate({
                to: '/ledgers/$ledgerId/accounts/$accountId',
                params: { ledgerId, accountId },
                search: { focus: response.headerId },
            } as unknown as Parameters<typeof navigate>[0]);
        },
    });

    // Slice 2c: flip the bank-feed review flag in-place so the
    // row's visual treatment clears immediately. Same trust-the-
    // mutation posture as reconStatusMutation — server-side
    // refresh handles the rare rejection case.
    function patchHeaderNeedsReview(headerId: string, needsReview: boolean) {
        const patchTxn = <R extends RegisterRow>(txn: R): R =>
            txn.headerId === headerId ? { ...txn, needsReview } : txn;
        register.mutateEntries((entry) => {
            if (entry.kind === 'txn' && entry.txn) {
                return { ...entry, txn: patchTxn(entry.txn) };
            }
            if (entry.kind === 'group' && entry.legs) {
                return { ...entry, legs: entry.legs.map(patchTxn) };
            }
            return entry;
        });
    }

    // Approve-as-is is a COMMAND, so it posts to a route that says so rather
    // than sending a PATCH whose entire body is one flag. The edit-then-approve
    // flow still rides on the PATCH and stays one atomic round-trip — splitting
    // THAT would let the edit land and the approval fail, leaving the row
    // changed but still queued.
    //
    // Returns the freshly-resolved register entries when account-scoped, which
    // this mutation ignores: the optimistic patch already fired in onMutate,
    // on every row of the header.
    const approveMutation = useMutation<VersionedEntries, ApiError, { headerId: string }>({
        mutationFn: async (args) => {
            return versionedResult(await conflicts.guard({
                version: versionOfHeader(register.entries, args.headerId),
                action: 'approve',
                send: (v) => approveTransaction(ledgerId, args.headerId, accountId, v),
            }));
        },
        onMutate: (args) => patchHeaderNeedsReview(args.headerId, false),
        onError: (err, args) => {
            // A refused approve (Cancel on the conflict dialog included) left the row as
            // it was: put its review flag back, which onMutate cleared ahead of the answer.
            if (versionConflictOf(err) !== undefined) patchHeaderNeedsReview(args.headerId, true);
        },
        onSuccess: (saved, args) => {
            // Use current: the row is re-seated from the transaction as it is now.
            if (saved.discarded) register.replaceHeaderEntries(args.headerId, saved.entries);
            // Approve clears the row's `needs_review`. Invalidate the
            // per-ledger accounts query so the sidebar's green review-
            // dot (sourced from `needsReviewCount`) resets live when
            // this was the account's last pending item — no reload.
            queryClient.invalidateQueries({ queryKey: ['accounts', ledgerId] });
            invalidateHomeReads(queryClient, ledgerId);
        },
    });

    // Slice 2c.3: per-account sync. Account-scoped — only the bound SimpleFIN
    // account is pulled (not the whole connection), so the wire roundtrip is small
    // and the result affects just this register. The server-side
    // SyncConnectionLock + DB UNIQUE index keep concurrent per-connection syncs
    // serialized. Fresh rows just landed in txn_headers, so the sliding window is
    // refreshed to show the new (needs_review) entries at their date-sorted position.
    const syncAccountMutation = useMutation({
        mutationFn: () => syncAccount(ledgerId, accountId),
        onSuccess: () => refreshAfterAccountChange(),
    });

    // DELETE a single transaction. Bank registers may show legs
    // from investment headers (Transfer / DividendXfr cash side), but
    // those rows are read-only here — the `↗ Investment` badge +
    // context-menu gate prevent the user from initiating a delete
    // on a row whose canonical owner is an investment header. So
    // every row that reaches this mutation is bank-shape, and we
    // can call the bank delete endpoint unconditionally. Server
    // picks hard-delete (manual entries, no external_id) vs
    // soft-hide (any feed / import-keyed row); response carries
    // the chosen kind so the caller can render the appropriate
    // toast / confirmation copy.
    //
    // On success: refresh the windowed register so the deleted row
    // disappears AND every downstream row's balance refetches with
    // the post-DELETE recompute applied by the API's
    // BalanceRecomputeInterceptor. Just removing the entry locally
    // would leave the rest of the window showing pre-delete balance
    // values — same bug class as patch-without-refresh.
    // Also invalidate the holdings + accounts queries since deletes
    // can shift cost-basis + review-dot counts.
    // A refused delete must not vanish. The single path is invoked as
    // `void onDelete(target)`, so without an onError a 422 or a dropped connection
    // becomes an unhandled rejection, the confirm dialog closes, and the row stays
    // on screen. It reads as a click that did not register, so the user clicks
    // again. The error is shown instead, as the investment register shows it.
    const deleteMutation = useMutation<
        Guarded<DeleteTransactionResponse>,
        ApiError,
        BankRow
    >({
        mutationFn: (target) =>
            conflicts.guard({
                // The row the confirm was opened on, with the version it showed.
                version: target.version,
                action: 'delete',
                send: (v) => deleteTransaction(ledgerId, target.headerId, v),
            }),
        onSuccess: (guarded, target) => {
            // Use current: nothing was deleted; the row is re-seated from the transaction
            // as it is now (or leaves, when it is gone already).
            if (guarded.discarded) {
                register.replaceHeaderEntries(target.headerId, guarded.entries);
                return;
            }
            // In-place delete: drop the row from the loaded window,
            // then refresh balance + net-amount on every remaining
            // entry (the server's recompute has already shifted
            // downstream values). No full re-fetch, no virtuoso
            // data-swap, no scroll jump.
            const deletedId = target.headerId;
            register.removeEntries((entry) =>
                (entry.kind === 'txn' ? entry.txn.headerId : entry.legs[0]!.headerId)
                    === deletedId);
            void refreshLoadedBalances();
            queryClient.invalidateQueries({ queryKey: ['accounts', ledgerId] });
            invalidateHomeReads(queryClient, ledgerId);
            queryClient.invalidateQueries({ queryKey: ['holdings'] });
            queryClient.invalidateQueries({
                queryKey: ['register-index-buckets', ledgerId, accountId],
            });
        },
        onError: (err) => {
            // Cancel on the conflict dialog already said what happened.
            if (versionConflictOf(err) !== undefined) return;
            setDeleteError(err.detail || err.message || 'Delete failed.');
        },
    });

    // Bulk recon-status mutation (ADR-0024). Sends the active
    // selection to the server in one round-trip — server resolves
    // the predicate and applies the status in one atomic UPDATE.
    // Optimistic-update for VISIBLE rows only: the SPA enumerates
    // currently-loaded headers matching the selection and flips their
    // badge before the round-trip resolves. Rows not in memory will
    // surface the new status when they next re-enter the window.
    const bulkReconStatusMutation = useMutation<
        BulkReconStatusResponse,
        ApiError,
        ReconStatus
    >({
        mutationFn: (status) =>
            bulkSetReconStatus(ledgerId, selection.selection, accountId, status),
        onMutate: (status) => {
            // Optimistic: walk currently-loaded entries, find every
            // header in the active selection (regardless of whether
            // it's visible after filtering — the predicate covers
            // them), flip their status badge.
            const visibleHeaders = new Set<string>();
            for (const entry of register.entries) {
                const row = entry.kind === 'txn' ? entry.txn : entry.legs[0]!;
                if (selection.isSelected(row.headerId, row.createdAt)) {
                    visibleHeaders.add(row.headerId);
                }
            }
            patchHeadersStatus(visibleHeaders, status);
        },
        onSuccess: () => {
            // Clear selection — the bulk intent has been fulfilled,
            // and leaving N rows checked across stale predicate
            // semantics is the kind of dangling state ADR-0024
            // explicitly avoids.
            selection.clear();
            // Bulk recon-status shifts rows between status views; refresh the
            // dropdown counts (month totals unchanged, so counts-only).
            invalidateRegisterStatusCounts(queryClient, ledgerId, accountId);
        },
    });

    // Bulk delete mutation (ADR-0024). Mirrors the single-row delete
    // policy (hard-vs-soft based on external_id) but applied across
    // the entire selection in one server-side transaction. The
    // server-side BulkDeleteAsync explicitly invokes the balance
    // recompute service after its ExecuteDeleteAsync (which bypasses
    // the EF SaveChangesInterceptor); we refresh the window so the
    // updated balance rows surface for every remaining row.
    const bulkDeleteMutation = useMutation<BulkDeleteResponse, ApiError, void>({
        mutationFn: () =>
            bulkDeleteTransactions(ledgerId, withHeaderVersions(selection.selection, register.entries)),
        onSuccess: () => {
            selection.clear();
            register.refresh();
            // Bulk delete can remove `needs_review` rows; invalidate
            // the per-ledger accounts query so the sidebar's green
            // review-dot (sourced from `needsReviewCount`) resets live
            // without a page reload.
            queryClient.invalidateQueries({ queryKey: ['accounts', ledgerId] });
            invalidateHomeReads(queryClient, ledgerId);
            queryClient.invalidateQueries({
                queryKey: ['register-index-buckets', ledgerId, accountId],
            });
        },
        onError: (err) => {
            // Rows changed since the window loaded: nothing was deleted. Say so and
            // reload the window, so the reader can select again.
            if (isBulkVersionConflict(err)) {
                setStaleSelection(bulkConflictWords(err));
                selection.clear();
                register.refresh();
                return;
            }
            setDeleteError(err.detail || err.message || 'Delete failed.');
        },
    });

    // Bulk recovery (Accept / Unhide / Move, ADR-0072 D2/D3) — shared with the
    // investment register via useRegisterBulkRecovery so the two can't drift.
    const recovery = useRegisterBulkRecovery({
        ledgerId,
        accountId,
        selection,
        onRefresh: () => register.refresh(),
        entries: register.entries,
        // Accept is the editor's: a row whose editor would not enable Accept stays in the
        // queue (bank-edit/acceptGate.ts). A bank row's Accept writes nothing but the flag.
        accept: {
            judge: async (row) => {
                const rows = row.entry.kind === 'txn' ? [row.entry.txn] : row.entry.legs;
                // On a category the legs are in the paying account's currency, not the
                // register's, as the editor is given it (ADR-0114 D7, D14).
                const rowCurrency = isCategory ? rows[0]?.currencyCode : currency ?? undefined;
                if (rowCurrency === undefined) return { kind: 'skip', reasons: ['The account is still loading.'] };
                const verdict = bankAccept(
                    row.entry as RegisterEntryOf<BankRow>, accounts ?? [], rowCurrency);
                return verdict.eligible ? { kind: 'plain' } : { kind: 'skip', reasons: verdict.reasons };
            },
        },
    });
    // Bulk edits (FU-027): Payee, Memo, Date, Category and Tags on the selection.
    const bulkEdit = useRegisterBulkEdit({
        ledgerId,
        accountId,
        selection,
        onRefresh: () => register.refresh(),
        entries: register.entries,
    });

    return {
        refreshAfterAccountChange,
        patchMutation,
        createMutation,
        /** Save an edit: resolves to every entry the saved header has in this register, in
         *  register order. `openedVersion` is the version the editor was opened on. */
        patch: (headerId: string, body: PatchTransactionRequest, openedVersion: number | null): Promise<RegisterEntry[]> =>
            patchMutation.mutateAsync({ headerId, body, version: openedVersion }).then((saved) => saved.entries),
        /** Create a new manual transaction; resolves once the server has confirmed it. */
        create: (body: CreateTransactionRequest): Promise<unknown> => createMutation.mutateAsync(body),
        approveMutation,
        syncAccountMutation,
        deleteMutation,
        bulkReconStatusMutation,
        bulkDeleteMutation,
        recovery,
        bulkEdit,
        deleteError,
        clearDeleteError: () => setDeleteError(null),
        // One stale-selection dialog for the bulk delete's refusal and the bulk Accept,
        // Unhide and Move's.
        staleSelectionNotice: staleSelection ?? recovery.staleSelection,
        dismissStaleSelection: () => {
            setStaleSelection(null);
            recovery.dismissStale();
        },
    };
}

export type BankRegisterActions = ReturnType<typeof useBankRegisterActions>;
