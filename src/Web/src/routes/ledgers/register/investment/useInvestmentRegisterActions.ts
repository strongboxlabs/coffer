import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useMutation } from '@/lib/mutation';

import {
    ApiError,
    approveInvestmentTransaction,
    bulkDeleteTransactions,
    bulkSetReconStatus,
    deleteInvestmentTransaction,
    deleteTransaction,
    fetchHeaderLegs,
    patchInvestmentTransaction,
    syncAccount,
} from '@/lib/api';
import {
    bulkConflictWords,
    isBulkVersionConflict,
    versionConflictOf,
    versionOfHeader,
    withHeaderVersions,
} from '@/lib/api/transactionVersion';
import { todayInputValue } from '@/lib/dates';
import { invalidateHomeReads } from '@/lib/registerInvalidation';
import type {
    AccountSummary,
    BulkDeleteResponse,
    BulkReconStatusResponse,
    DeleteTransactionResponse,
    InvestmentRow,
    LedgerInvestmentAction,
    PatchInvestmentTransactionRequest,
    ReconStatus,
    RegisterEntry,
} from '@/lib/types';
import type { UseSelectionResult } from '@/lib/useSelection';
import { entryPostedAt, type UseWindowedRegisterResult } from '@/lib/useWindowedRegister';

import { legsToDraft } from '../../investment-edit/legsToDraft';
import type { InvestmentTxnDraft } from '../../investment-edit/validation';
import { investmentSaveErrorWords } from '../../saveErrorWords';
import { investmentEditLines, type ConflictLabels } from '../shell/transactionConflictLines';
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
import { judgeInvestmentAccept } from './investmentAcceptJudgement';

export interface UseInvestmentRegisterActionsArgs {
    ledgerId: string;
    accountId: string;
    /** The ledger's accounts (inactive included); undefined until they have loaded. */
    accounts: readonly AccountSummary[] | undefined;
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
 * Every write the investment register runs, with the refreshes each one owes the
 * rest of the app: the single-row delete, Accept (plain and of a feed row that is
 * only the classifier's hint), the bulk status change, bulk delete, bulk Accept,
 * Unhide and Move, bulk edit, and the account's feed sync. Also what the register
 * does with a saved row's entries, and the draft a row hands to Duplicate and to
 * Create reminder. The page, or any other surface that lists this register, calls
 * it and draws the result; the writes, their invalidation and their error words
 * are decided here, once.
 *
 * The one stale-version dialog and the account list stay the caller's (the editor
 * shares them), and arrive as arguments.
 */
export function useInvestmentRegisterActions({
    ledgerId,
    accountId,
    accounts,
    register,
    refreshLoadedBalances,
    reseatIfMoved,
    patchHeadersStatus,
    selection,
    conflicts,
    conflictLabels,
}: UseInvestmentRegisterActionsArgs) {
    const queryClient = useQueryClient();

    // The refusals the register words in a dialog of its own.
    const [deleteError, setDeleteError] = useState<string | null>(null);
    // A row-menu Accept of a hint row the server refused (its save can fail as the editor's does).
    const [acceptError, setAcceptError] = useState<string | null>(null);
    // A bulk delete the server refused whole because selected rows changed (FU-100).
    const [staleSelection, setStaleSelection] = useState<string | null>(null);

    // What the account's reads owe a change made outside the window: an import, its
    // undo, a feed sync. The windowed register re-reads on register.refresh(), not on
    // cache invalidation (ADR-0079); holdings and lots derive from the same legs, so
    // they move whichever direction the rows went — an undone buy changes them
    // exactly as much as the buy did.
    function refreshAfterAccountChange() {
        register.refresh();
        queryClient.invalidateQueries({ queryKey: ['accounts', ledgerId] });
        invalidateHomeReads(queryClient, ledgerId);
        queryClient.invalidateQueries({
            queryKey: ['register-index-buckets', ledgerId, accountId],
        });
        queryClient.invalidateQueries({ queryKey: ['holdings', ledgerId, accountId] });
    }

    // Per-account SimpleFIN sync — parity with the bank register. Only surfaced when
    // this brokerage account is bound to a feed connection; pulls just this account's
    // transactions.
    const syncAccountMutation = useMutation({
        mutationFn: () => syncAccount(ledgerId, accountId),
        onSuccess: () => refreshAfterAccountChange(),
    });

    // Delete mutation: investment-specific endpoint. On success
    // refreshes the windowed register so every downstream row's
    // balance reflects the deletion. removeEntries alone would
    // drop the deleted row but leave the rest of the window
    // showing pre-delete balance values — same class of bug as
    // patch-without-refresh on balance-affecting saves.
    const deleteMutation = useMutation<
        Guarded<DeleteTransactionResponse>,
        ApiError,
        InvestmentRow
    >({
        // Investment-shape headers (action != null) go through the
        // dedicated /investment-transactions DELETE; bank-shape headers
        // landing in this register (cash sweeps, ACH credits feeding
        // the cash sleeve, transfer counter-legs) go through the
        // universal /transactions DELETE — the investment endpoint
        // 422s on `HeaderNotInvestment` and the user sees nothing.
        mutationFn: (target) =>
            conflicts.guard({
                // The row the confirm was opened on, with the version it showed.
                version: target.version,
                action: 'delete',
                send: (v) =>
                    target.investmentAction !== null
                        ? deleteInvestmentTransaction(ledgerId, target.headerId, v)
                        : deleteTransaction(ledgerId, target.headerId, v),
            }),
        onSuccess: (guarded, target) => {
            // Use current: nothing was deleted; the row is re-seated from the transaction
            // as it is now (or leaves, when it is gone already).
            if (guarded.discarded) {
                register.replaceHeaderEntries(target.headerId, guarded.entries);
                return;
            }
            // In-place delete: drop the row, then refresh downstream
            // balances in the loaded window. Avoids the full
            // register.refresh data-swap (and the scroll jerk).
            const deletedId = target.headerId;
            register.removeEntries((entry) =>
                (entry.kind === 'txn' ? entry.txn.headerId : entry.legs[0]!.headerId)
                    === deletedId);
            void refreshLoadedBalances();
            // Match the bank delete: a deleted lot shifts this account's cash
            // balance / review-dot count AND its holdings — invalidate both, not
            // just the scroll-rail buckets (prior asymmetry).
            queryClient.invalidateQueries({ queryKey: ['accounts', ledgerId] });
            invalidateHomeReads(queryClient, ledgerId);
            queryClient.invalidateQueries({ queryKey: ['holdings', ledgerId, accountId] });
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

    // Accept an imported row as-is — the bank register has offered this since slice
    // 2c and this one never did, so the only way to accept an investment row was to
    // open the editor and re-save every field through a wholesale PATCH. Going
    // through the dedicated route matters for the same reason: a PATCH IS the new
    // state of the row, so accepting via one writes back whatever the client
    // reconstructed, and accepting should change nothing.
    const approveMutation = useMutation<VersionedEntries, ApiError, string>({
        mutationFn: async (headerId) => {
            return versionedResult(await conflicts.guard({
                version: versionOfHeader(register.entries, headerId),
                action: 'approve',
                send: (v) => approveInvestmentTransaction(ledgerId, headerId, accountId, v),
            }));
        },
        onSuccess: (saved, headerId) => {
            // Use current: the row is re-seated from the transaction as it is now.
            if (saved.discarded) {
                register.replaceHeaderEntries(headerId, saved.entries);
                return;
            }
            // Flip the flag on the loaded row rather than refetching the window:
            // the row does not move and a refresh would cost the scroll position.
            register.mutateEntries((entry) => {
                const id = entry.kind === 'txn'
                    ? entry.txn.headerId
                    : entry.legs[0]!.headerId;
                if (id !== headerId) return entry;
                return entry.kind === 'txn'
                    ? { ...entry, txn: { ...entry.txn, needsReview: false } }
                    : { ...entry, legs: entry.legs.map((l) => ({ ...l, needsReview: false })) };
            });
            // Accepting clears the row's review flag, which is what lights the
            // sidebar dot — invalidate so it resets live when this was the
            // account's last pending item.
            queryClient.invalidateQueries({ queryKey: ['accounts', ledgerId] });
            invalidateHomeReads(queryClient, ledgerId);
        },
    });

    // What the register does with a saved row's entries (the editor's save and the
    // menu's Accept of a hint row both end here). Investment PATCH is a full reshape
    // per ADR-0025 — leg amounts can shift, every downstream balance updates. Swap the
    // saved header's rows in place (replaceHeaderEntries with the server's returned
    // entries, which can be several) and refresh downstream balances via the bulk
    // balances endpoint — no full window re-fetch, no virtuoso data-swap, no scroll jerk.
    function applySavedEntries(savedHeaderId: string, entries: readonly RegisterEntry[]) {
        const first = entries[0];
        if (first !== undefined) {
            // A posted-timestamp change moves the row's sort position (an Accept writes
            // the date at midnight, moving a feed row that carried a time of day);
            // re-seed the window anchored at it so it relocates (the re-fetch brings
            // fresh balances too, so skip the in-place patch + balance refresh).
            if (reseatIfMoved(savedHeaderId, entryPostedAt(first))) {
                queryClient.invalidateQueries({
                    queryKey: ['register-index-buckets', ledgerId, accountId],
                });
                return;
            }
        }
        register.replaceHeaderEntries(savedHeaderId, entries);
        void refreshLoadedBalances();
        queryClient.invalidateQueries({
            queryKey: ['register-index-buckets', ledgerId, accountId],
        });
    }

    // Accept on a feed row that is only the classifier's hint: the editor's own Accept,
    // which is what confirms the action, builds the legs and records the security
    // mapping (investment-edit/acceptGate.ts). Every other row is accepted by
    // `approveMutation` above, which writes nothing but the flag.
    const acceptHintMutation = useMutation<
        VersionedEntries,
        ApiError,
        { headerId: string; body: PatchInvestmentTransactionRequest }
    >({
        // A save, as the editor's: it writes the row's fields, so a conflict names what
        // would be overwritten and Keep mine knows what it is keeping.
        mutationFn: async ({ headerId, body }) => versionedResult(await conflicts.guard({
            version: versionOfHeader(register.entries, headerId),
            action: 'save',
            send: (v) => patchInvestmentTransaction(ledgerId, headerId, { ...body, version: v }, accountId),
            lines: (current) => investmentEditLines(body, current, conflictLabels),
        })),
        onError: (err) => {
            // Cancel on the conflict dialog already said what happened.
            if (versionConflictOf(err) !== undefined) return;
            setAcceptError(investmentSaveErrorWords(err, null));
        },
        onSuccess: (saved, { headerId }) => {
            // Use current: the row is re-seated from the transaction as it is now.
            if (saved.discarded) {
                register.replaceHeaderEntries(headerId, saved.entries);
                return;
            }
            applySavedEntries(headerId, saved.entries);
            // What the editor's save moves, this refreshes.
            queryClient.invalidateQueries({ queryKey: ['accounts', ledgerId] });
            invalidateHomeReads(queryClient, ledgerId);
            queryClient.invalidateQueries({ queryKey: ['payees', ledgerId] });
            queryClient.invalidateQueries({ queryKey: ['holdings'] });
            queryClient.invalidateQueries({ queryKey: ['securities', ledgerId] });
            queryClient.invalidateQueries({ queryKey: ['open-lots', ledgerId] });
            queryClient.invalidateQueries({ queryKey: ['investment-merge-candidates', ledgerId] });
            queryClient.invalidateQueries({ queryKey: ['similar-payees', ledgerId] });
            queryClient.removeQueries({ queryKey: ['header-legs', ledgerId, headerId] });
        },
    });

    // Bulk recon-status mutation (ADR-0024). Identical wiring to the
    // bank register: one round-trip per status, server resolves the
    // predicate + applies the status in a single atomic UPDATE, and the
    // SPA optimistically flips the badge on every loaded header that's
    // in the active selection. The recon status is a universal header
    // field, so this stays enabled even when the selection includes
    // read-only target rows (only Delete is gated).
    const bulkReconStatusMutation = useMutation<
        BulkReconStatusResponse,
        ApiError,
        ReconStatus
    >({
        mutationFn: (status) =>
            bulkSetReconStatus(ledgerId, selection.selection, accountId, status),
        onMutate: (status) => {
            // Optimistic: walk currently-loaded entries, find every
            // header in the active selection, flip its status badge.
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
            // Clear selection once the bulk intent is fulfilled — same
            // posture as bank (no dangling N-selected state across a
            // now-stale predicate).
            selection.clear();
            // Bulk recon-status shifts rows between status views; refresh the
            // dropdown counts (month totals unchanged, so counts-only).
            invalidateRegisterStatusCounts(queryClient, ledgerId, accountId);
        },
    });

    // Bulk delete mutation (ADR-0024). Mirrors the bank register: the
    // server applies the per-row hard-delete vs soft-hide policy across
    // the whole selection in one transaction and recomputes balances.
    // We refresh the window so every remaining row surfaces its updated
    // balance, then clear the selection.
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
            queryClient.invalidateQueries({
                queryKey: ['holdings', ledgerId, accountId],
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
            setDeleteError(err.detail || err.message || 'Bulk delete failed.');
        },
    });

    // Bulk recovery (Accept / Unhide / Move, ADR-0072 D2/D3) — shared with the bank
    // register via useRegisterBulkRecovery. Investment also invalidates
    // holdings after a bulk op.
    const recovery = useRegisterBulkRecovery({
        ledgerId,
        accountId,
        selection,
        onRefresh: () => register.refresh(),
        invalidateHoldings: true,
        entries: register.entries,
        // Accept is the editor's: a row whose editor would not enable Accept stays in the
        // queue. The editor opens on the row's full leg set, so that is read first
        // (investment-edit/acceptGate.ts). A feed row that is only the classifier's hint is
        // accepted through the editor's save, which is what confirms its action; every
        // other row by the plain approve.
        accept: {
            judge: async (row) => {
                // Read fresh, and not kept: the editor seeds its draft once from this key, so a
                // copy left in the cache would be the seed of a row opened later.
                const legs = await queryClient.fetchQuery({
                    queryKey: ['header-legs', ledgerId, row.headerId],
                    queryFn: () => fetchHeaderLegs(ledgerId, row.headerId),
                    staleTime: 0,
                    gcTime: 0,
                });
                const judgement = judgeInvestmentAccept(row.headerId, accountId, legs, accounts ?? []);
                if (judgement.state === 'blocked') return { kind: 'skip', reasons: judgement.reasons };
                const { verdict } = judgement;
                if (!verdict.promotesHint) return { kind: 'plain' };
                return {
                    kind: 'save',
                    save: (version) => patchInvestmentTransaction(
                        ledgerId, row.headerId, { ...verdict.body, version }, accountId),
                };
            },
        },
    });
    // Bulk edits (FU-027). No Category here: an investment row's categories belong to the
    // legs its action derives.
    const bulkEdit = useRegisterBulkEdit({
        ledgerId,
        accountId,
        selection,
        onRefresh: () => register.refresh(),
        invalidateHoldings: true,
        entries: register.entries,
    });

    // The draft a row hands to Duplicate and to Create reminder: the row's full leg set
    // (all accounts) inverted by the same `legsToDraft` the edit path uses. ADR-0080: the
    // register window no longer carries raw legs, so they are read from the shared
    // ['header-legs'] cache (instant when the editor has warmed that header; a quick
    // on-demand fetch otherwise). This also fixes a latent bug — the old on-account legs
    // map omitted the off-account category / transfer / fee legs.
    //
    // No tax date is copied: a copy is a new event, and a reminder template carries none
    // (an occurrence takes its own at Post or skip). The bank register's Duplicate copies
    // none either. Only a row of a recognised action (`isLedgerInvestmentAction`) can be
    // inverted; bank-shape cash rows lack posting roles.
    const draftFromRow = async (
        target: InvestmentRow,
        action: LedgerInvestmentAction,
    ): Promise<InvestmentTxnDraft> =>
        legsToDraft(
            action,
            accountId,
            {
                postedAt: target.postedAt,
                payee: target.payee,
                // A duplicate copies what this register shows as
                // the copy's own, tags included.
                memo: target.memo,
                checkNumber: target.checkNumber,
                tags: target.tags,
            },
            await queryClient.fetchQuery({
                queryKey: ['header-legs', ledgerId, target.headerId],
                queryFn: () => fetchHeaderLegs(ledgerId, target.headerId),
            }),
        );

    // Duplicate's seed: dated today, as the bank register's Duplicate is — the copy
    // records a new event, not the source's.
    const duplicateDraftOf = async (
        target: InvestmentRow,
        action: LedgerInvestmentAction,
    ): Promise<InvestmentTxnDraft> =>
        ({ ...(await draftFromRow(target, action)), postedAt: todayInputValue() });

    return {
        syncAccountMutation,
        refreshAfterAccountChange,
        deleteMutation,
        approveMutation,
        acceptHintMutation,
        applySavedEntries,
        bulkReconStatusMutation,
        bulkDeleteMutation,
        recovery,
        bulkEdit,
        draftFromRow,
        duplicateDraftOf,
        deleteError,
        clearDeleteError: () => setDeleteError(null),
        acceptError,
        clearAcceptError: () => setAcceptError(null),
        // One stale-selection dialog for the bulk delete's refusal and the bulk Accept,
        // Unhide and Move's.
        staleSelectionNotice: staleSelection ?? recovery.staleSelection,
        dismissStaleSelection: () => {
            setStaleSelection(null);
            recovery.dismissStale();
        },
    };
}

export type InvestmentRegisterActions = ReturnType<typeof useInvestmentRegisterActions>;
