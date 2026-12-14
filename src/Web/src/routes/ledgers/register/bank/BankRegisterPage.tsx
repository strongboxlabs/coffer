import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMutation } from '@/lib/mutation';
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { type VirtuosoHandle } from 'react-virtuoso';

import {
    ApiError,
    bulkDeleteTransactions,
    bulkSetReconStatus,
    createTransaction,
    deleteTransaction,
    fetchAccounts,
    fetchHeaderLegs,
    fetchPayees,
    fetchTags,
    approveTransaction,
    syncAccount,
} from '@/lib/api';
import type {
    AccountSummary,
    BankRow,
    BulkDeleteResponse,
    BulkEditField,
    BulkReconStatusResponse,
    CreateTransactionRequest,
    DeleteTransactionResponse,
    PatchTransactionRequest,
    PayeeSuggestion,
    ReconStatus,
    RegisterEntry,
    RegisterRow as RegisterRowUnion,
} from '@/lib/types';
import { useSelection, type UseSelectionResult } from '@/lib/useSelection';
import { entryPostedAt } from '@/lib/useWindowedRegister';
import { invalidateHomeReads } from '@/lib/registerInvalidation';
import { TxnRowEdit } from '../../TxnRowEdit';
import { saveRefusal } from '../../saveErrorWords';
import type { TxnRowNewPrefill } from '../../TxnRowEdit';
import { bankEditSeed } from '../../bank-edit/editSeed';
import { rowsToDuplicatePrefill } from './duplicatePrefill';
import { saveBankEdit } from '../../bank-edit/save';
import {
    useTransactionConflict,
    versionedResult,
    type Guarded,
    type VersionedEntries,
} from '../shell/useTransactionConflict';
import { bankEditLines } from '../shell/transactionConflictLines';
import {
    bulkConflictWords,
    isBulkVersionConflict,
    versionConflictOf,
    versionOfHeader,
    windowVersionOfHeader,
    withHeaderVersions,
} from '@/lib/api/transactionVersion';
import { ReminderEditorDialog } from '../../reminders/ReminderEditorDialog';
import {
    invalidateRegisterStatusCounts,
    useRegisterController,
} from '../shell/useRegisterController';
import { RegisterDeleteConfirm } from '../shell/RegisterDeleteConfirm';
import { useRegisterFocusHome } from '../shell/useRegisterFocusHome';
import { useRegisterKeyboardNav } from '../shell/useRegisterKeyboardNav';
import { useRegisterBulkRecovery } from '../shell/useRegisterBulkRecovery';
import { useRegisterBulkEdit } from '../shell/useRegisterBulkEdit';
import { BulkEditDialog } from '../shell/BulkEditDialog';
import { buildAccountPathMap } from '@/lib/accountPath';
import { CalendarClock, RefreshCw, Upload } from 'lucide-react';

import { ImportFileDialog } from '../shell/ImportFileDialog';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { MoveToAccountDialog } from '../shell/MoveToAccountDialog';

import { Button } from '@/components/ui/Button';
import { ContextMenu } from '@/components/ui/ContextMenu';
import { MainArea } from '@/components/ui/SidebarLayout';

import { RegisterTopBar } from '../shell/RegisterTopBar';
import { RegisterShell } from '../shell/RegisterShell';
import { accountReadError } from '../shell/accountReadError';
import { RegisterScrollSurface } from '../shell/RegisterScrollSurface';
import { RegisterPositionIndicator } from '../RegisterPositionIndicator';
import { RegisterScrollTrack } from '../RegisterScrollTrack';
import { RegisterDateJumpPopover } from '../RegisterDateJumpPopover';
import { RegisterControlsBar } from '../shell/RegisterControlsBar';
import { DEFAULT_SORT, type RegisterSortState } from '../shell/registerSort';
import { arrivalStatusOf, toSelectionStatusFilter, type RegisterArrivalStatus } from '../shell/registerStatus';
import {
    isRegisterFilterActive,
    type RegisterFilterArgs,
    type RegisterStatusCounts,
} from '@/lib/api/register';
import { RegisterLeadHeaderCells } from '../shell/RegisterRowLead';
import { RegisterVirtualList } from '../shell/RegisterVirtualList';
import {
    buildDisplayRows,
    groupAmount,
    groupBalanceAfter,
    groupBalanceRateUnavailable,
    rowHasHeader,
    type DisplayRow,
} from '@/lib/splitCollapse';
import { splitParentNotes } from '@/lib/annotations/splitHeader';

import {
    BANK_COLS,
    isInvestmentOwnedRow,
    passesStatusFilter,
    resolveRowStatus,
    type StatusFilter,
} from './columns';
import { RegisterRow } from '../shell/RegisterRow';
import { TagColorsProvider } from '@/components/tags/TagColorsContext';
import { RawDataModal } from '../shell/RawDataModal';
import { REGISTER_SELECT_ALL_LABEL } from '../shell/registerLabels';
import { bankRowStrategy } from '../strategies/bankRowStrategy';
import { RegisterBulkActionBar } from '../shell/RegisterBulkActionBar';
import { selectionFooterCounts } from '../shell/selectionFooterCounts';
import { ensureRowFullyVisible } from '../shell/ensureRowFullyVisible';
import { buildBankRowMenuItems } from './bankRowMenu';
import { rowActionsFor } from '../shell/viewerRowActions';
import { useLedgerRole } from '@/lib/useLedgerRole';
import { systemCategoryIds } from '@/lib/categoryChip';

// Per-account register, full Moneydance feature-parity columns:
//   * Toolbar with status filters (All / Cleared / Pending / Scheduled)
//     applied client-side over the loaded transactions
//   * Selection checkboxes + bulk-action footer (Phase 6+ wires)
//   * Status column: ✓ cleared / P pending / S scheduled (future-dated)
//   * Date column with optional tax-date sub-line when transactedAt is set
//     and differs from postedAt
//   * Check# column — populated for paper-check transactions
//   * Payee · memo column (truncated)
//   * Category chip — the "other leg" of the symmetric posting per
//     ADR-0019, mapped to a chip variant via categoryChipVariant
//   * Tags chips — small default-variant chips, deterministic order
//   * Outflow / Inflow / Balance — monospace tabular-num
//
// Future-dated (scheduled) rows are de-emphasised: italic subtle text
// (the shared RegisterRow state treatment), amounts without the
// inflow/outflow colour, and the S status badge. A scheduled entry has
// not happened yet, so it reads as distinct from posted rows; it is
// de-emphasised rather than highlighted so it does not compete with
// the needs-review and status cues.

import { formatLedgerDate } from '@/lib/dates';

const PAGE_SIZE = 100;

// Row-status derivation (resolveRowStatus / isScheduled /
// taxDateSubLabel / passesStatusFilter) + the StatusFilter / RowStatus
// types + the BANK_COLS grid template live in `./columns` (a
// non-component module the row components share). Split-transaction
// collapse logic lives in `@/lib/splitCollapse`; the page renders the
// resulting DisplayRow stream below.

export function BankRegisterPage() {
    const { ledgerId, accountId } = useParams({ strict: false }) as {
        ledgerId: string;
        accountId: string;
    };

    // Optional `?focus=<headerId>` search param. The "Show other side"
    // row action navigates here with focus set so the receiving page
    // scrolls + focuses the matching counterparty leg on load. NULL
    // when navigating directly (e.g. from the sidebar).
    const search = useSearch({ strict: false }) as {
        focus?: string;
        subcategories?: boolean;
        status?: RegisterArrivalStatus;
    };
    const focusFromUrl = search.focus;
    // `?subcategories` is URL-owned, unlike the rest of the filter. It decides
    // WHICH REGISTER you are reading — a category alone, or the category and
    // everything under it — so it has to survive a link, a refresh and the Back
    // button, exactly like the budget's month. It is also how the budget links
    // here: its rows are rollups, so the register it opens must be one too, or
    // the figure you clicked would not be the figure you land on.
    const subtreeIncluded = search.subcategories === true;

    // A viewer reads the register and writes nothing: no new transaction, no
    // editor, no write item in the row menu, no bulk action, import or sync.
    const { ledger, canEdit } = useLedgerRole(ledgerId);
    // The register works with the full account universe — including inactive
    // accounts (so an inactive account's register still resolves its name +
    // currency for the breadcrumb) and every counterparty (so the row chips +
    // editor render any account). "What's pickable as a NEW counterparty"
    // (active, non-system) is the picker's own eligibility filter
    // (pickableCounterparties), not something we enforce by starving this list.
    // Shares the includeInactive cache with the sidebar's "show inactive" query.
    const accountsQuery = useQuery({
        queryKey: ['accounts', ledgerId, { includeInactive: true }],
        queryFn: () => fetchAccounts(ledgerId, { includeInactive: true }),
    });

    const account = findById<AccountSummary>(accountsQuery.data, accountId);
    // RegisterRouter dispatches investment accounts to
    // InvestmentRegisterPage, so this page only ever renders
    // bank-shape account types (bank / credit / cash / asset /
    // liability / loan / category). The cell renderers are bank-
    // specific and imported directly from `../strategies/bankStrategy`.

    // Shared register-container controller: owns the
    // windowed register, the index-bucket query, currentYearMonth,
    // seekToBucket, refreshLoadedBalances, and the recon-status
    // optimistic patch + mutation + cycle order. Initial load anchors
    // on `focusFromUrl` when present (the Show-Other-Side arrival
    // path); otherwise returns the most-recent K entries.
    // Status filter, incl. the ADR-0072 Hidden view. Declared here —
    // above the controller — because `hidden` re-scopes the windowed
    // fetch, so the controller takes it as an input.
    // Seeded from `?status=` on arrival (Needs review or Hidden); the register's own
    // state after.
    const [statusFilter, setStatusFilter] = useState<StatusFilter>(
        arrivalStatusOf(search.status) ?? 'all');
    // Structured/search filter (mig 164). useState keeps a stable reference
    // between renders — required, since the controller threads it into the
    // windowed hook's effect deps.
    const [filterState, setFilterState] = useState<RegisterFilterArgs>({});
    // One filter object for every consumer, with the URL-owned dimension folded
    // in — so nothing downstream has to know that this one key lives elsewhere.
    const filter = useMemo<RegisterFilterArgs>(
        () => (subtreeIncluded
            ? { ...filterState, includeSubcategories: true }
            : filterState),
        [filterState, subtreeIncluded],
    );
    // Column sort (mig 166). Threaded to the controller (windowed read only)
    // and the controls bar's Sort ▾ menu. A bank register offers no
    // investment-only columns. A change resets the window (fresh keyset walk).
    const [sort, setSort] = useState<RegisterSortState>(DEFAULT_SORT);

    const {
        register,
        indexBuckets,
        statusCounts,
        currentYearMonth,
        seekToBucket,
        refreshLoadedBalances,
        reseatIfMoved,
        patchHeadersStatus,
        cycleReconStatus,
    } = useRegisterController({
        ledgerId,
        accountId,
        focusHeaderId: focusFromUrl,
        pageSize: PAGE_SIZE,
        statusFilter,
        filter,
        sort,
    });

    // A register for a CATEGORY is a different thing from one for an account:
    // no statements to import, no transaction to author inside it, and if it
    // has children then having none of its own is expected rather than a gap.
    const isCategory = account?.accountType === 'category';
    const hasSubcategories = isCategory
        && (accountsQuery.data ?? []).some((a) => a.parentId === accountId);
    // …and it is reached from the Categories tree rather than the accounts
    // list, so the breadcrumb walks that tree: Ledger / Categories / Food /
    // Groceries. Ancestors only — the leaf is `accountName`.
    const categoryTrail = useMemo(() => {
        if (!isCategory) return null;
        const byId = new Map(
            (accountsQuery.data ?? []).map((a) => [a.id, a] as const),
        );
        const trail: { id: string; name: string }[] = [];
        const seen = new Set<string>([accountId]);
        let parentId = account?.parentId ?? null;
        while (parentId !== null && !seen.has(parentId)) {
            seen.add(parentId);
            const parent = byId.get(parentId);
            if (parent === undefined) break;
            trail.unshift({ id: parent.id, name: parent.name });
            parentId = parent.parentId;
        }
        return trail;
    }, [isCategory, accountsQuery.data, account?.parentId, accountId]);

    // Total matches for the filter chips row — the (filter-aware) scroll-track
    // buckets sum to the full filtered entry count. Shown only when a
    // structured/search dimension is active.
    const filterActive = isRegisterFilterActive(filter);
    const filterResultCount = filterActive
        ? indexBuckets.reduce((sum, b) => sum + b.count, 0)
        : null;

    // Pre-fetch the payee suggestions for the inline-edit typeahead.
    // Server ranks them; the SPA filters in-memory on every keystroke
    // (a personal-finance ledger has O(hundreds) of distinct payees).
    const payeesQuery = useQuery({
        queryKey: ['payees', ledgerId],
        queryFn: () => fetchPayees(ledgerId),
        staleTime: 30_000,
    });

    // PATCH a transaction's overrides (header fields + leg edits)
    // in one atomic call. Under the sliding-window model the
    // register isn't a TanStack Query — `register.mutateEntries`
    // drives optimistic patches directly. We still use
    // `useQueryClient` for the payees-typeahead cache (separate
    // useQuery), which the register doesn't own.
    const navigate = useNavigate();

    // Clear the ?focus= anchor whenever the structured/search filter changes
    // (ADR-0076). A pinned focus row must not survive a freshly-applied filter
    // and hijack the top of the filtered list. The backend also refuses to pin a
    // non-matching anchor (ResolveCursorForHeaderAsync), but dropping the URL
    // anchor here gives a clean filtered list from the top even when the anchor
    // would still match.
    const handleFilterChange = useCallback(
        (next: RegisterFilterArgs) => {
            const { includeSubcategories: wantSubtree, ...rest } = next;
            setFilterState(rest);

            // Only when the caller MENTIONS the scope. Clear-all sends a bare
            // `{}`, and clearing the filters must not silently change which
            // register you are looking at.
            const scopeTouched = 'includeSubcategories' in next;
            const nextSubtree = scopeTouched ? wantSubtree === true : subtreeIncluded;

            if (nextSubtree !== subtreeIncluded || focusFromUrl !== undefined) {
                void navigate({
                    to: '/ledgers/$ledgerId/accounts/$accountId',
                    params: { ledgerId, accountId },
                    // The ?focus= anchor is dropped on any filter change
                    // (ADR-0076): a pinned row must not survive a fresh filter
                    // and hijack the top of the list. The scope is carried,
                    // because it is not a filter.
                    search: nextSubtree ? { subcategories: true } : {},
                } as unknown as Parameters<typeof navigate>[0]);
            }
        },
        [focusFromUrl, navigate, ledgerId, accountId, subtreeIncluded],
    );

    const queryClient = useQueryClient();

    // Refresh path shared by import and undo — the same one a SimpleFIN sync uses.
    // Freshly-landed (or freshly-removed) rows need the WINDOWED register to re-fetch,
    // which only happens on register.refresh(); cache invalidation alone does not do it
    // (ADR-0079). Shared rather than copied, because a second copy is how one of them
    // ends up missing a key.
    function refreshAfterImportChange() {
        register.refresh();
        queryClient.invalidateQueries({ queryKey: ['accounts', ledgerId] });
        invalidateHomeReads(queryClient, ledgerId);
        queryClient.invalidateQueries({
            queryKey: ['register-index-buckets', ledgerId, accountId],
        });
    }

    // A write refused for a stale header version (FU-100) opens one dialog for every
    // single-row write below: save, merge, approve and delete.
    const conflicts = useTransactionConflict();
    const conflictLabels = {
        accountName: (id: string | null) =>
            id === null ? '' : (accountsQuery.data ?? []).find((a) => a.id === id)?.name ?? '',
        securityName: () => '',
    };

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
                // focused in-place by saveEdit (setFocusedRowId on the returned
                // entry) — so the viewport stays put after a fold. Do NOT navigate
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
            // top, and the seededFocusForIndexRef effect scrolls +
            // single-selects it. Same code path as right-click "Show
            // other side" — no parallel "scroll-to-new-row" plumbing.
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
    const patchHeaderNeedsReview = useCallback(
        (headerId: string, needsReview: boolean) => {
            const patchTxn = <R extends RegisterRowUnion>(txn: R): R =>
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
        },
        [register],
    );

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

    // Slice 2c.3: per-account sync. Fires when the user clicks
    // the Sync icon in the register top bar. Account-scoped — only
    // the bound SimpleFIN account is pulled (not the whole
    // connection), so the wire roundtrip is small and the result
    // affects just this register. The server-side
    // SyncConnectionLock + DB UNIQUE index keep concurrent
    // per-connection syncs serialized.
    const syncAccountMutation = useMutation({
        mutationFn: () => syncAccount(ledgerId, accountId),
        onSuccess: () => {
            // Fresh rows just landed in txn_headers — refresh the
            // sliding window so the new (needs_review) entries
            // appear at their date-sorted position.
            register.refresh();
            queryClient.invalidateQueries({ queryKey: ['accounts', ledgerId] });
            invalidateHomeReads(queryClient, ledgerId);
            queryClient.invalidateQueries({
                queryKey: ['register-index-buckets', ledgerId, accountId],
            });
        },
    });

    // File-import wizard (OFX/QFX/QIF — format by file extension).
    // Dialog state is local — the dialog handles preview + import
    // internally and calls `onImported` so we can refresh the window.
    const [importDialogOpen, setImportDialogOpen] = useState(false);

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
    const [deleteError, setDeleteError] = useState<string | null>(null);
    // A bulk delete the server refused whole because selected rows changed (FU-100).
    const [staleSelection, setStaleSelection] = useState<string | null>(null);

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

    // Account path map for the counterparty Typeahead — memoised so
    // we don't rebuild on every keystroke in the edit row.
    const accountPaths = useMemo(
        () => buildAccountPathMap(accountsQuery.data ?? []),
        [accountsQuery.data],
    );

    // `entries` from useWindowedRegister is already the flat
    // time-DESC array — no flatMap/page-walk needed under the
    // sliding-window model.
    //
    // ADR-0030 §2: the register read is account-scoped, so a bank
    // account's window is homogeneous `BankRow`. Narrow on the `kind`
    // discriminant once at the page boundary (RegisterRouter dispatches
    // investment accounts to InvestmentRegisterPage, so any non-`bank`
    // row here would be a routing bug — drop it rather than coerce).
    // Everything downstream then operates on `BankRow` with no casts.
    // No client-side clustering: only the account that owns a split gets a
    // group entry, and each line of a split seen from its other side is its
    // own row.
    const allEntries = useMemo<readonly BankEntry[]>(
        () => narrowToBankEntries(register.entries),
        [register.entries],
    );

    // Bulk-selection state (ADR-0024). useSelection owns the
    // discriminated explicit/all selection + a debounced server-side
    // summary query (count, Σ). It supersedes the old leg-id Set —
    // selection now lives in HEADER id space because bulk actions
    // operate on headers.
    const selection = useSelection({
        ledgerId,
        accountId,
        // The server-side selection filter mirrors every register tab,
        // including "Needs review" (resolved via txn_headers.needs_review),
        // so an 'all'-mode select-all honors exactly the active filter.
        statusFilter: toSelectionStatusFilter(statusFilter),
        // Non-status filter/search dims (mig 164) so an 'all'-mode select-all
        // covers exactly the filtered set, not the whole account.
        filter,
    });

    // Bulk recovery (Unhide / Move, ADR-0072 D2/D3) — shared with the
    // investment register via useRegisterBulkRecovery so the two can't drift.
    const recovery = useRegisterBulkRecovery({
        ledgerId,
        accountId,
        selection,
        onRefresh: () => register.refresh(),
        entries: register.entries,
    });
    // Bulk edits (FU-027): Payee, Memo, Date, Category and Tags on the selection.
    const bulkEdit = useRegisterBulkEdit({
        ledgerId,
        accountId,
        selection,
        onRefresh: () => register.refresh(),
        entries: register.entries,
    });

    const [expandedGroups, setExpandedGroups] = useState<ReadonlySet<string>>(
        () => new Set(),
    );

    // Pin "today" once per render so filter behavior is stable for
    // the duration of a render pass. Day-level resolution.
    const today = useMemo(() => new Date(), []);

    // Status is derived from the entry's canonical row — for a group,
    // that's the leg_index=0 leg (server sorts ASC so legs[0]). Every
    // leg in a group shares posted_at and (typically) feed_status, so
    // the canonical leg is representative.
    const entryStatusRow = (entry: BankEntry): BankRow =>
        entry.kind === 'txn' ? entry.txn : entry.legs[0]!;

    const visibleEntries = useMemo(
        () =>
            allEntries.filter((e) =>
                passesStatusFilter(entryStatusRow(e), statusFilter, today),
            ),
        [allEntries, statusFilter, today],
    );

    // Bank / credit / cash / asset / liability entries pass straight
    // through to buildDisplayRows, where multi-leg groups keep the
    // split-parent / expand-children flow (legit for paychecks etc.).
    const displayRows = useMemo(
        () => buildDisplayRows<BankRow>(visibleEntries, expandedGroups),
        [visibleEntries, expandedGroups],
    );

    // The account's currency. Each row's Amount and Balance print in the currencies
    // the row names (ADR-0114 D7): on a category the Amount is the paying account's and
    // the Balance the reporting currency's. Until the account list has the account the
    // list keeps its loading state, as the editor and the header figures read this one.
    const currency = account?.currencyCode ?? null;

    function toggleGroupExpanded(groupId: string) {
        setExpandedGroups((prev) => {
            const next = new Set(prev);
            if (next.has(groupId)) next.delete(groupId);
            else next.add(groupId);
            return next;
        });
    }

    return (
        <MainArea>
            <RegisterTopBar
                ledgerId={ledgerId}
                ledger={ledger ?? null}
                accountName={account?.name ?? null}
                categoryTrail={categoryTrail}
                actions={
                    <>
                        {/* A loan's payments still to come, split into interest and
                            principal: its Loan schedule report (ADR-0118, call 14).
                            Reading it writes nothing, so every reader is offered it. */}
                        {account?.accountType === 'loan' ? (
                            <Link
                                to="/ledgers/$ledgerId/reports/view"
                                params={{ ledgerId }}
                                search={{ kind: 'loan-schedule', loanAccountId: accountId }}
                                title="This loan's payments still to come, and when it is paid off"
                                className="ml-2 inline-flex h-control-36px items-center gap-1.5 whitespace-nowrap rounded-md border border-border bg-surface px-3 text-sm font-medium text-text hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                            >
                                <CalendarClock className="size-icon-sm" aria-hidden />
                                Loan schedule
                            </Link>
                        ) : null}
                        {/* Statement-file import (OFX/QFX — ADR-0031 Phase 4;
                            QIF — ADR-0042). Only for an active real account —
                            never a category (you don't import a statement into a
                            budget category) nor an inactive account. */}
                        {canEdit && account?.isActive && account?.accountType !== 'category' ? (
                            <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                title="Import statement file (OFX / QFX / QIF)"
                                onClick={() => setImportDialogOpen(true)}
                                className="ml-2 gap-1.5"
                            >
                                <Upload className="size-icon-sm" aria-hidden />
                                Import
                            </Button>
                        ) : null}
                        {canEdit
                        && account?.isActive
                        && account?.feedConnectionId !== null
                        && account?.feedConnectionId !== undefined ? (
                            // Slice 2c.3: per-account sync. Visible only when
                            // this account is bound to a SimpleFIN connection;
                            // pulls JUST this account (the connection-wide sync
                            // lives on the Bank feeds settings).
                            <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                title="Sync this account from SimpleFIN"
                                onClick={() => syncAccountMutation.mutate()}
                                pending={syncAccountMutation.isPending}
                                pendingLabel={<><RefreshCw className="size-icon-sm animate-spin" aria-hidden />Syncing…</>}
                                className="ml-1 gap-1.5"
                            >
                                <RefreshCw className="size-icon-sm" aria-hidden />
                                Sync account
                            </Button>
                        ) : null}
                    </>
                }
            />

            {importDialogOpen && account ? (
                <ImportFileDialog
                    ledgerId={ledgerId}
                    accountId={accountId}
                    accountName={account.name}
                    accountKind="bank"
                    onClose={() => setImportDialogOpen(false)}
                    onImported={refreshAfterImportChange}
                    // Undo moves the same rows the import moved, so it needs the same
                    // refresh. Shared rather than copied: the dialog cannot refresh the
                    // windowed register itself, and a second copy of this list is how
                    // one of them ends up missing a key.
                    onUndone={refreshAfterImportChange}
                />
            ) : null}

            {/* The register is a workflow surface — the TABLE is the
                single scrollable region. We do NOT wrap the rest in
                MainPane (which has its own overflow-y-auto) because
                that produces a double scrollbar (one for the main
                pane, one inside the virtualizer). Instead, the KPI
                strip + Toolbar are intrinsic-height siblings, and
                the table grows into the remaining space with its
                own scroll container. */}
            <div className="flex flex-1 flex-col overflow-hidden">
                {/* No account-summary band here: the account name lives in
                    the breadcrumb, the Uncleared / Scheduled counts live on
                    the status-filter tabs (in the controls bar below), and
                    row amounts already carry currency formatting — a KPI
                    strip would only duplicate them. The table starts right
                    under the breadcrumb + tabs. */}

                    <RegisterTable
                        ledgerId={ledgerId}
                        canEdit={canEdit}
                        displayRows={displayRows}
                        currency={currency}
                        today={today}
                        selection={selection}
                        statusFilter={statusFilter}
                        onStatusFilterChange={setStatusFilter}
                        sort={sort}
                        onSortChange={setSort}
                        isInvestment={false}
                        onToggleGroupExpanded={toggleGroupExpanded}
                        onLoadOlder={register.loadOlder}
                        onLoadNewer={register.loadNewer}
                        loadingOlder={register.loadingOlder}
                        loadingNewer={register.loadingNewer}
                        focusAnchorHeaderId={register.focusAnchorHeaderId}
                        atTimelineHead={register.atTimelineHead}
                        atTimelineTail={register.atTimelineTail}
                        oldestEntry={register.entries.at(-1) ?? null}
                        payees={payeesQuery.data ?? []}
                        accounts={accountsQuery.data ?? []}
                        accountPaths={accountPaths}
                        currentAccountId={accountId}
                        onPatch={(headerId, body, version) =>
                            patchMutation.mutateAsync({ headerId, body, version }).then((saved) => saved.entries)
                        }
                        isPatching={patchMutation.isPending}
                        onCreate={(body) => createMutation.mutateAsync(body)}
                        isCreating={createMutation.isPending}
                        onCycleReconStatus={cycleReconStatus}
                        onApprove={(headerId) =>
                            approveMutation.mutate({ headerId })
                        }
                        onDelete={(target) => deleteMutation.mutateAsync(target)}
                        onBulkSetReconStatus={(status) =>
                            bulkReconStatusMutation.mutate(status)
                        }
                        onBulkDelete={() => bulkDeleteMutation.mutate()}
                        isBulkDeleting={bulkDeleteMutation.isPending}
                        onBulkUnhide={recovery.onBulkUnhide}
                        bulkUnhidePending={recovery.bulkUnhidePending}
                        onBulkApprove={recovery.onBulkApprove}
                        bulkApprovePending={recovery.bulkApprovePending}
                        onOpenMoveDialog={recovery.openMoveDialog}
                        onOpenBulkEdit={bulkEdit.open}
                        onShowOtherSide={(counterpartyAccountId, headerId) => {
                            // Navigate to the counterparty account's
                            // register with ?focus=<headerId> so the
                            // receiving page scrolls + focuses that
                            // row. Cast escapes the router's path-param
                            // typing (registered routes only know
                            // /ledgers/$ledgerId/accounts/$accountId
                            // shapes, but the search-param widening
                            // isn't inferred at this call site).
                            void navigate({
                                to: '/ledgers/$ledgerId/accounts/$accountId',
                                params: {
                                    ledgerId,
                                    accountId: counterpartyAccountId,
                                },
                                search: { focus: headerId },
                            } as unknown as Parameters<typeof navigate>[0]);
                        }}
                        indexBuckets={indexBuckets}
                        windowPosition={register.position}
                        currentYearMonth={currentYearMonth}
                        onSeekBucket={seekToBucket}
                        filter={filter}
                        onFilterChange={handleFilterChange}
                        filterResultCount={filterResultCount}
                        isCategory={isCategory}
                        rollupRootId={
                            isCategory && subtreeIncluded ? accountId : null
                        }
                        hasSubcategories={hasSubcategories}
                        statusCounts={statusCounts}
                        initialLoaded={register.initialLoaded}
                        // The list also waits for the account (its currency), so
                        // the account read's failure is the list's too.
                        initialError={register.initialError ?? accountReadError(accountsQuery, account)}
                        isEmpty={allEntries.length === 0}
                        filterActive={filterActive}
                    />
            </div>
            <MoveToAccountDialog
                open={recovery.moveDialogOpen}
                accounts={accountsQuery.data ?? []}
                sourceAccountId={accountId}
                sourceAccountType={account?.accountType ?? 'bank'}
                count={selection.summary?.count ?? 0}
                pending={recovery.bulkMovePending}
                error={recovery.moveError}
                becameTwoAmount={recovery.moveBecameTwoAmount}
                onConfirm={recovery.onMoveConfirm}
                onCancel={recovery.closeMoveDialog}
            />
            <BulkEditDialog
                ledgerId={ledgerId}
                field={bulkEdit.field}
                accounts={accountsQuery.data ?? []}
                count={selection.summary?.count ?? 0}
                allMode={selection.selection.kind === 'all'}
                pending={bulkEdit.pending}
                error={bulkEdit.error}
                result={bulkEdit.result}
                onApply={bulkEdit.apply}
                onCancel={bulkEdit.close}
            />
            {deleteError !== null ? (
                <ConfirmDialog
                    open
                    title="Couldn't delete this row"
                    body={deleteError}
                    confirmLabel="OK"
                    variant="neutral"
                    onConfirm={() => setDeleteError(null)}
                    onCancel={() => setDeleteError(null)}
                />
            ) : null}
            {(staleSelection ?? recovery.staleSelection) !== null ? (
                <ConfirmDialog
                    open
                    title="The selection is out of date"
                    body={staleSelection ?? recovery.staleSelection}
                    confirmLabel="OK"
                    variant="neutral"
                    onConfirm={() => { setStaleSelection(null); recovery.dismissStale(); }}
                    onCancel={() => { setStaleSelection(null); recovery.dismissStale(); }}
                />
            ) : null}
            {conflicts.dialog}
        </MainArea>
    );
}

interface RegisterTableProps {
    /** Ledger scope. Threaded down to TxnRowEdit so the editor's
     *  similar-payees fetch (slice 2c.6c) has a per-ledger key. */
    ledgerId: string;
    /** The user may write to this ledger (owner or editor). False for a
     *  viewer: every write control is withheld (lib/ledgerRole.ts). */
    canEdit: boolean;
    displayRows: readonly DisplayRow<BankRow>[];
    /** The account's currency; null until the account list has the account.
     *  Until then the list keeps its loading state, no Σ is drawn and no new
     *  transaction opens, so no figure prints in a currency it is not in. */
    currency: string | null;
    today: Date;
    /** Bulk-selection facade (ADR-0024). Owns the discriminated
     *  explicit-vs-all selection state and exposes per-row +
     *  per-visible-set predicates. RegisterTable reads these to
     *  render checkboxes; bulk-action buttons fire the parent's
     *  bulk mutations which read `selection.selection` to send to
     *  the server. */
    selection: UseSelectionResult;
    /** Active status-filter tab — rendered in the combined controls
     *  bar inside RegisterShell (fold #4). */
    statusFilter: StatusFilter;
    /** Change the active status-filter tab. */
    onStatusFilterChange: (next: StatusFilter) => void;
    /** Column sort (mig 166) + handler. Bank never offers investment columns. */
    sort: RegisterSortState;
    onSortChange: (next: RegisterSortState) => void;
    isInvestment: boolean;
    /** Structured/search filter (mig 164) + its handler + result count,
     *  rendered in the controls bar. */
    filter: RegisterFilterArgs;
    onFilterChange: (next: RegisterFilterArgs) => void;
    filterResultCount: number | null;
    /** This register is a CATEGORY: no statements, no new-entry button. */
    isCategory: boolean;
    /** This category's id while the subtree widening is on, else null — rows
     *  from a descendant then name their own sub-category. */
    rollupRootId: string | null;
    /** …and it has children, so no postings of its own is expected, not a gap. */
    hasSubcategories: boolean;
    /** Per-status counts for the Show dropdown's badges (mig 165). */
    statusCounts: RegisterStatusCounts | null;
    /** List-area gating forwarded to RegisterShell so the toolbar (search /
     *  filter controls) stays mounted across filter-triggered refetches. */
    initialLoaded: boolean;
    initialError: unknown;
    isEmpty: boolean;
    filterActive: boolean;
    /** Count badges for the Uncleared / Scheduled / Needs review tabs. */
    onToggleGroupExpanded: (groupId: string) => void;
    /** Load more older entries (called when virtuoso reaches the
     *  bottom of the visible list). No-op when there's no older
     *  history left. */
    onLoadOlder: () => void;
    /** Load more newer entries (called when virtuoso reaches the
     *  top of the visible list). No-op at the timeline head. */
    onLoadNewer: () => void;
    /** True while a load-older fetch is in flight. */
    loadingOlder: boolean;
    /** True while a load-newer fetch is in flight. */
    loadingNewer: boolean;
    /** The anchor the server actually placed in the window, or null. Resolved
     *  against `displayRows` here — see the seed effect. */
    focusAnchorHeaderId: string | null;
    /** True when the window covers the absolute timeline head —
     *  drives the "Newest transaction" sentinel above the first
     *  row. Honest cue that no more rows exist past the top. */
    atTimelineHead: boolean;
    /** True when the window covers the absolute timeline tail —
     *  drives the "Oldest transaction" sentinel below the last row. */
    atTimelineTail: boolean;
    /** Oldest entry currently loaded (the tail). Used to label the
     *  tail sentinel with a real date so the user has a date anchor
     *  at the timeline end. Null only on the empty pre-fetch state. */
    oldestEntry: RegisterEntry | null;
    /** Pre-fetched payee suggestions for the edit form's typeahead. */
    payees: readonly PayeeSuggestion[];
    /** All accounts in the ledger — drives the counterparty
     *  Typeahead in new-transaction mode (and slice #2's category
     *  editing on existing rows). */
    accounts: readonly AccountSummary[];
    /** Pre-built slash-joined paths keyed by account id. */
    accountPaths: Map<string, string>;
    /** Current register's account id (source leg for new txns). */
    currentAccountId: string;
    /** Apply the patch to a single transaction. Returns the mutation
     *  promise so the edit row can exit edit mode only after the
     *  server confirms (or surface errors on failure). Resolves to every
     *  entry the saved header has in this register, in register order. */
    onPatch: (
        headerId: string, body: PatchTransactionRequest, openedVersion: number | null,
    ) => Promise<RegisterEntry[]>;
    /** True while a save is in flight — disables Save and the input
     *  cells in the edit row so a rapid second commit doesn't race
     *  the first. */
    isPatching: boolean;
    /** Create a new manual single-row transaction. Returns the
     *  mutation promise so the new-row form can wait for the server
     *  to confirm before exiting create mode. */
    onCreate: (body: CreateTransactionRequest) => Promise<unknown>;
    isCreating: boolean;
    /** Cycle the reconciliation status on one header. Called from
     *  the status-badge click; ordering is uncleared → reconciling →
     *  cleared → uncleared. */
    onCycleReconStatus: (headerId: string, current: ReconStatus) => void;
    /** Delete a transaction. Server picks hard-vs-soft based on the
     *  row's external_id; the returned promise carries the chosen
     *  kind so the caller can render the right toast. */
    /** Delete a bank-register row. Every row here is `BankRow`
     *  (the page is account-scoped to a bank-domain account), and
     *  read-only investment-owned / split-counter rows are gated
     *  out of the delete affordance upstream, so this always hits
     *  the bank delete endpoint. Returns the server's chosen kind
     *  (hard-deleted vs soft-hidden) for toast copy. */
    onDelete: (target: BankRow) => Promise<unknown>;
    /** Navigate to the counterparty account's register, optionally
     *  with `?focus=<headerId>` so the receiving page scrolls to and
     *  focuses that row on load. */
    onShowOtherSide: (counterpartyAccountId: string, headerId: string) => void;
    /** Set the reconciliation status on the active selection
     *  (ADR-0024). Server resolves the predicate; SPA optimistically
     *  flips visible badges. */
    onBulkSetReconStatus: (status: ReconStatus) => void;
    /** Delete the active selection (ADR-0024). Server applies the
     *  per-row hard-delete vs soft-hide policy in one transaction.
     *  Caller surfaces the typed-confirm dialog before invoking
     *  when the count is large. */
    onBulkDelete: () => void;
    /** True while a bulk delete is in flight — disables the Delete
     *  button and the confirm dialog's Confirm action so a double-
     *  click doesn't re-fire the operation. */
    isBulkDeleting: boolean;
    /** ADR-0072 D2: bulk-unhide the (hidden) selection. */
    onBulkUnhide: () => void;
    bulkUnhidePending: boolean;
    onBulkApprove: () => void;
    bulkApprovePending: boolean;
    /** ADR-0072 D3: open the move-to-account dialog for the selection. */
    onOpenMoveDialog: () => void;
    /** FU-027: open the bulk edit dialog for one field. */
    onOpenBulkEdit: (field: BulkEditField) => void;
    /** Slice 2c: clear the bank-feed `needs_review` flag on one
     *  row. Caller wires this to the approve mutation
     *  (PATCH /transactions/{id} with `approve: true` per slice
     *  2c.6a); the row's visual treatment clears optimistically
     *  before the PATCH round-trip resolves. */
    onApprove: (headerId: string) => void;
    /** Month buckets for the date-aware scroll-track (ADR-0024
     *  follow-up). One row per month-with-activity on this account,
     *  most-recent first. Empty array → track + popover both
     *  self-hide. */
    indexBuckets: readonly import('@/lib/types/register').IndexBucketDto[];
    /** Where the loaded window sits in the whole register, for the position
     *  indicator a non-date sort shows (FU-026). */
    windowPosition: import('@/lib/useWindowedRegister').RegisterWindowPosition | null;
    /** `yyyy-MM` of the topmost loaded entry — drives the
     *  scroll-track's active-bucket highlight + the "you are here"
     *  pill. Null when no entries are loaded. */
    currentYearMonth: string | null;
    /** Seek the windowed register to that bucket's anchor — called
     *  from clicks on the scroll-track AND from the Cmd/Ctrl+J
     *  date-jump popover. Argument is the bucket's `sampleHeaderId`;
     *  the parent calls `register.refresh(headerId)` to re-seed the
     *  window. */
    onSeekBucket: (sampleHeaderId: string) => void;
}

function RegisterTable({
    ledgerId,
    displayRows,
    currency,
    today,
    selection,
    statusFilter,
    onStatusFilterChange,
    sort,
    onSortChange,
    isInvestment,
    filter,
    onFilterChange,
    filterResultCount,
    isCategory,
    rollupRootId,
    hasSubcategories,
    statusCounts,
    initialLoaded,
    initialError,
    isEmpty,
    filterActive,
    onToggleGroupExpanded,
    onLoadOlder,
    onLoadNewer,
    loadingOlder,
    loadingNewer,
    focusAnchorHeaderId,
    atTimelineHead,
    atTimelineTail,
    oldestEntry,
    payees,
    accounts,
    accountPaths,
    currentAccountId,
    onPatch,
    isPatching,
    onCreate,
    isCreating,
    onCycleReconStatus,
    onDelete,
    onShowOtherSide,
    onBulkSetReconStatus,
    onBulkDelete,
    isBulkDeleting,
    onBulkUnhide,
    bulkUnhidePending,
    onBulkApprove,
    bulkApprovePending,
    onOpenMoveDialog,
    onOpenBulkEdit,
    onApprove,
    indexBuckets,
    windowPosition,
    currentYearMonth,
    onSeekBucket,
    canEdit,
}: RegisterTableProps) {
    // The ledger's Uncategorized, whose chip is always neutral.
    const systemIds = useMemo(() => systemCategoryIds(accounts), [accounts]);
    // Ledger tag dictionary — feeds the Tag filter's autocomplete. The row
    // chips' colours come from TagColorsProvider (wraps the shell below),
    // which shares this ['tags', ledgerId] cache key so one fetch serves both.
    const tagsQuery = useQuery({
        queryKey: ['tags', ledgerId],
        queryFn: () => fetchTags(ledgerId),
        staleTime: 60_000,
    });

    // Header ids of the selectable rows in display order — powers shift-click
    // range selection (useSelection.extendSelectionTo). Split-leg rows share
    // their parent's header, so they contribute no new ids.
    const orderedHeaderIds = useMemo(() => {
        const ids: string[] = [];
        let last: string | null = null;
        for (const row of displayRows) {
            const id = row.kind === 'txn'
                ? row.txn.headerId
                : row.kind === 'split-parent'
                    ? (row.legs[0]?.headerId ?? null)
                    : null;
            if (id !== null && id !== last) { ids.push(id); last = id; }
        }
        return ids;
    }, [displayRows]);

    // Which header (if any) is in row-level edit mode. The edit row
    // shows ALL editable fields at once with Save / Cancel, not per-cell
    // commit-on-blur.
    const [editingHeaderId, setEditingHeaderId] = useState<string | null>(null);
    // The version of the row being edited as the editor opened on it (FU-100, ADR-0126).
    const [editOpenedVersion, setEditOpenedVersion] = useState<number | null>(null);
    // Whether a new-transaction row is being composed. Mutually
    // exclusive with editingHeaderId — entering one cancels the
    // other.
    const [isCreatingNew, setIsCreatingNew] = useState(false);
    // Cursor / focused row — distinct from selection (per
    // ADR-0023 §B selection-vs-focus model). Click on a row body
    // sets focus; arrow keys move focus; Enter on focused row
    // opens edit. Selection (checkboxes) is unaffected by focus
    // changes, and vice versa.
    const [saveError, setSaveError] = useState<string | ApiError | null>(null);
    // Scroll container ref. virtuoso owns the actual list element
    // but reads its scroll offset from this parent so the sticky
    // toolbar + column header (siblings of the list, inside the
    // same scroll surface) stay pinned via plain `position: sticky`.
    // State (not ref) so virtuoso re-renders once the scroll parent
    // is in the DOM (a ref leaves `customScrollParent` undefined on
    // first paint, yielding two stacked scrollbars).
    const [scrollParent, setScrollParent] = useState<HTMLDivElement | null>(null);
    const virtuosoRef = useRef<VirtuosoHandle | null>(null);

    // Keyboard navigation + focus cursor (shared with the investment
    // register). Owns `focusedRowId`, the synchronous
    // ref-mirror, `moveFocus`, and the document ArrowUp/Down/Enter/N
    // handler. Cursor is distinct from selection (ADR-0023 §B).
    const { focusedRowId, setFocusedRowId } = useRegisterKeyboardNav<DisplayRow<BankRow>>({
        rows: displayRows,
        getRowId: displayRowId,
        onLoadNewer,
        onLoadOlder,
        // Filtering is now server-side (mig 164) — the payload IS the filtered
        // set, so edge-load always paginates through matches (never suppressed).
        suppressEdgeLoad: false,
        // LOCAL index. Virtuoso does not add a firstItemIndex offset internally:
        // the scroll-to-index system takes only { gap, listRefresh, sizes,
        // totalCount }; it never receives firstItemIndex, so it cannot subtract
        // one, and the index it wants is in the same space as `sizes` — the
        // rendered data array. Adding the offset would overshoot after a front
        // eviction (firstItemIndex climbs) and clamp to the top after a prepend
        // (it goes negative), so keyboard navigation would scroll to the wrong
        // row once the window has moved — while looking right on a fresh window,
        // where the offset is 0. The investment register passes the local index
        // too.
        scrollRowIntoView: (localIndex) =>
            virtuosoRef.current?.scrollIntoView({ index: localIndex }),
        enabled: editingHeaderId === null && !isCreatingNew,
        // ArrowRight expands a focused split parent, ArrowLeft collapses it —
        // the conventional treegrid keys. Enter edits a split parent, so
        // without these expansion is reachable only by Tabbing to the toggle,
        // which works and is not what a keyboard user reaches for on a
        // disclosure row.
        //
        // No-ops deliberately when the row is not a split parent, or when it is
        // already in the asked-for state: without preventDefault the browser
        // keeps the key, so ArrowLeft on a collapsed row still does whatever it
        // would otherwise do.
        onExpandCollapseRow: (currentId, expand, e) => {
            const row = displayRows.find((r) => displayRowId(r) === currentId);
            if (row?.kind !== 'split-parent') return;
            if (row.expanded === expand) return;
            e.preventDefault();
            onToggleGroupExpanded(row.groupId);
        },
        onEnterRow: (currentId, e) => {
            // Enter opens the editor on the focused row — the keyboard twin
            // of double-click, which both editable shapes already wire to
            // this same `startEdit`.
            //
            // Split parents are included (bank-edit/fields/SplitsGrid.tsx edits
            // them): excluding them would leave a keyboard user with NO route
            // to a split's legs at all.
            //
            // A split LEG stays a no-op on purpose. The group owns the edit,
            // and the editor opened from a leg would be the same editor —
            // so Enter there would silently act on something other than the
            // row under the cursor.
            //
            // A read-only row is a no-op too, for the same reason double-click
            // is: it is edited in the register that owns it.
            // A viewer edits nothing.
            if (!canEdit) return;
            const row = displayRows.find((r) => displayRowId(r) === currentId);
            if (row === undefined) return;
            if (row.kind === 'txn') {
                if (row.txn.isReadOnly) return;
                e.preventDefault();
                startEdit(row.txn.headerId);
            } else if (row.kind === 'split-parent') {
                if (row.legs[0]!.isReadOnly) return;
                e.preventDefault();
                startEdit(row.legs[0]!.headerId);
            }
        },
        // Undefined on a CATEGORY register, which removes the `n` shortcut
        // outright (the hook only binds the key when a handler exists). Hiding
        // the button while leaving the hotkey live left the action reachable by
        // the exact route a regular would take — and the editor it opened
        // authors against the register's own account, which here is a category.
        // Undefined for a viewer too, for the same reason, and until the
        // account's currency is known, as New transaction is disabled until
        // then: a press would open the editor by itself later.
        onCreate: isCategory || !canEdit || currency === null ? undefined : startCreate,
    });
    // Focus taken away with the bulk bar's buttons or a closing editor goes
    // to the row list, never the page (ADR-0023 §L).
    useRegisterFocusHome(scrollParent, {
        editing: editingHeaderId !== null || isCreatingNew,
        hasSelection: selection.hasSelection,
    });
    // Viewport-center `yyyy-MM` for the date-aware scroll-track's
    // "you are here" indicator. Updated by virtuoso's rangeChanged
    // (see Virtuoso prop below). Null until virtuoso emits a range
    // — the scroll-track falls back to the parent's
    // `currentYearMonth` (entries[0]-derived) in that gap.
    const [viewportYearMonth, setViewportYearMonth] = useState<string | null>(null);

    // Right-click context menu. `target` is the row the menu acts on
    // (anchored to the cursor coordinates at right-click time).
    // Closed when null.
    const [contextMenu, setContextMenu] = useState<{
        anchor: { x: number; y: number };
        target: BankRow;
        /** True when opened on a multi-leg split-parent (originating
         *  side) — the menu offers the editable-origin actions, not the
         *  read-only counter-side set. */
        originatingSplit?: boolean;
        /** All legs of the split, when opened on a split-parent — so
         *  Duplicate can clone the whole split (every posting), not just
         *  the canonical leg. */
        splitLegs?: readonly BankRow[];
        /** True when opened on one expanded line of a split this account
         *  owns: the menu offers only Show other side. */
        splitLine?: boolean;
    } | null>(null);
    const closeContextMenu = useCallback(() => setContextMenu(null), []);

    // Duplicate prefill — when set, the new-transaction form opens
    // prefilled with the source's header fields + postings (posted_at
    // still defaults to today). One unified shape: a single-row
    // duplicate carries one posting, a split duplicate carries all its
    // legs (see `rowsToDuplicatePrefill`). Cleared on cancel / save so
    // the next "+ New" starts blank.
    const [duplicateSource, setDuplicateSource] =
        useState<TxnRowNewPrefill | null>(null);

    // ADR-0051 slice C: "Create reminder" from a row opens the reminder editor
    // prefilled (source = this account, postings from the row[s]); the schedule
    // is left blank. Reuses the Duplicate row->prefill mapping.
    const [reminderFrom, setReminderFrom] =
        useState<{ sourceAccountId: string; prefill: TxnRowNewPrefill } | null>(null);

    // Pending destructive confirm. `null` while idle; set to either
    // a single-row delete or a bulk delete while the ConfirmDialog
    // is open. The dialog drives the actual delete on confirm.
    const [pendingDelete, setPendingDelete] = useState<
        | { kind: 'single'; target: BankRow }
        | { kind: 'bulk' }
        | null
    >(null);

    // Right-click -> "Show raw data". Diagnostic only: the provider's verbatim
    // payload when there is one, else a dump of the row and its legs. The legs
    // come from the shared ['header-legs'] cache the editor also fills, so
    // opening this on a row the editor has already touched costs no request.
    const [rawDataTarget, setRawDataTarget] = useState<BankRow | null>(null);
    const rawDataLegs = useQuery({
        queryKey: ['header-legs', ledgerId, rawDataTarget?.headerId ?? ''],
        queryFn: () => fetchHeaderLegs(ledgerId, rawDataTarget!.headerId),
        enabled: rawDataTarget !== null,
    });

    // Resolve selected leg ids → the owning header set + the sum of
    // their amounts. Multi-selected legs from the same header
    // collapse to one header (bulk reconcile / delete is header-
    // level).
    //
    // Two passes:
    //  1) Walk displayRows to collect every selected row's owning
    //     header id (txn → own header; split-parent → group's
    //     header; split-leg → leg's header).
    //
    // Post-ADR-0024 the count + Σ no longer come from this client-
    // side enumeration — `selection.summary` is the server-resolved
    // truth (works for 'all'-mode and for explicit selections whose
    // rows have been evicted from the window). The optimistic
    // update for bulk-recon-status walks `register.entries` in the
    // parent component, which has the canonical row data; no need
    // to keep a parallel visible-set here.

    /** The rows a bulk change acts on, for the delete and move
     *  confirmations. Defers to the server summary when present;
     *  falls back to the explicit ids count while the debounced
     *  summary query is still in flight. */
    const selectedCount =
        selection.summary?.count ??
        (selection.selection.kind === 'explicit'
            ? selection.selection.headerIds.length
            : 0);
    // In the summary's own currency (ADR-0114 D7): on a category's register whose
    // selected rows are in several currencies, the reporting one, each row converted
    // at its date, or null for a missing rate. Zero in the account's currency until
    // the first summary answers.
    const selectedSum = selection.summary === null ? 0 : selection.summary.sumOnAccount;
    const selectedSumCurrency = currency === null ? null : selection.summary?.currencyCode ?? currency;
    /** Footer count: every selected row, read-only rows included, with the
     *  read-only part named beside it ("N selected · M read-only"). */
    const footerCounts = useMemo(
        () => selectionFooterCounts(
            selection.selection,
            selection.summary,
            selection.isSummaryCurrent,
            displayRows,
        ),
        [selection.selection, selection.summary, selection.isSummaryCurrent, displayRows],
    );

    /** True when the user's selection includes any row that's
     *  read-only from this register's perspective (the row's
     *  `isReadOnly`: an investment event's counterpart, or a split
     *  line seen from its other side). Bulk Delete sends
     *  the selection to `/transactions/bulk-delete` (bank-shape only);
     *  read-only rows must be excluded to avoid silent cross-domain
     *  mutations OR a server-side 422 mid-batch. Bulk recon-status
     *  stays enabled — it's a universal header field.
     *
     *  Only meaningful for 'explicit' selections (returns false in
     *  'all'-mode): in 'all'-mode the server restricts bulk ops to
     *  headers with a row this register can edit, by the same stored
     *  read-only flag the row carries, so unloaded read-only rows are
     *  excluded server-side and there's nothing for the client to
     *  audit. */
    const selectionHasReadOnly = useMemo(() => {
        if (selection.selection.kind !== 'explicit') return false;
        const selectedIds = new Set(selection.selection.headerIds);
        for (const row of displayRows) {
            if (row.kind !== 'txn') continue;
            if (!selectedIds.has(row.txn.headerId)) continue;
            if (row.txn.isReadOnly) return true;
        }
        return false;
    }, [selection.selection, displayRows]);

    /** Bulk Delete is disabled only when an explicit selection includes
     *  a read-only row. 'all'-mode is now allowed: the server restricts
     *  all-mode bulk ops to headers with a row this register can edit,
     *  so it can never touch a row shown read-only here. The
     *  typed-confirm dialog (count > threshold → type "delete N") still
     *  guards large all-mode deletes. */
    const bulkDeleteDisabled = selectionHasReadOnly;

    /**
     * MOVE does not share Delete's gate.
     *
     * `selectionHasReadOnly` means "this row's canonical owner is elsewhere",
     * which is exactly right for Delete: removing a split's counter-side from
     * here would destroy a transaction another account owns. A move touches
     * only the legs sitting on THIS register's account, so a split's leg can
     * be recategorised from here without the rest of the transaction noticing
     * — and borrowing Delete's rule would block that.
     *
     * What stays blocked is an investment-owned row on a non-category
     * register: moving the brokerage's own leg would leave its holdings on the
     * account the cash just left. On a CATEGORY register the leg is the
     * category leg, which no holding derives from (migration 068 — holdings
     * come only from legs carrying a security_id), so there is nothing to
     * strand and a dividend's category can be corrected like any other.
     */
    const moveDisabled = useMemo(() => {
        if (isCategory) return false;
        if (selection.selection.kind !== 'explicit') return false;
        const selectedIds = new Set(selection.selection.headerIds);
        for (const row of displayRows) {
            if (row.kind !== 'txn') continue;
            if (!selectedIds.has(row.txn.headerId)) continue;
            if (isInvestmentOwnedRow(row.txn)) return true;
        }
        return false;
    }, [isCategory, selection.selection, displayRows]);
    const bulkDeleteDisabledTitle = selectionHasReadOnly
        ? 'Selection includes rows whose canonical owner is elsewhere (investment header, or split counter-side). Delete those from the source register.'
        : 'Delete the active selection';

    /** Stable id for any display row — used to address the
     *  focused row across re-renders. Txn rows use the leg id,
     *  split-parents use the group id, split-legs use their own
     *  leg id. */
    function displayRowId(row: DisplayRow<BankRow>): string {
        if (row.kind === 'txn') return row.txn.id;
        if (row.kind === 'split-parent') return `g:${row.groupId}`;
        return row.leg.id;
    }


    function startEdit(headerId: string) {
        // The edited header's version as the window shows it now, which is what the editor
        // is seeded from: the save names it, whatever a later window reload brings in.
        const opened = displayRows.find((r) => rowHasHeader(r, headerId));
        setEditOpenedVersion(
            opened === undefined ? null
                : opened.kind === 'txn' ? opened.txn.version
                : opened.kind === 'split-parent' ? opened.legs[0]!.version
                : opened.leg.version);
        setEditingHeaderId(headerId);
        setIsCreatingNew(false);
        setSaveError(null);
    }

    function startCreate() {
        setIsCreatingNew(true);
        setEditingHeaderId(null);
        setSaveError(null);
    }

    function cancelEdit() {
        setEditingHeaderId(null);
        setIsCreatingNew(false);
        setDuplicateSource(null);
        setSaveError(null);
    }

    // A save error stays shown until this save's result replaces or clears it,
    // never at the press: cleared then, the alert would go and move the
    // editor's Save from under the pointer (ADR-0023 §L).
    async function saveEdit(headerId: string, body: PatchTransactionRequest) {
        try {
            const savedEntries = await onPatch(headerId, body, editOpenedVersion);
            setSaveError(null);
            setEditingHeaderId(null);
            // Move the keyboard cursor onto the saved row's NEW
            // id. Important when the patch reshaped the entry —
            // single → split changes the row id from the source
            // leg id to `g:<headerId>`, and the previous
            // focusedRowId would silently become a no-op.
            // patchMutation.onSuccess already swapped the entries
            // into the window via replaceHeaderEntries (same logical
            // index, no scroll change); we just need to retarget
            // focus, onto the header's first row.
            const savedEntry = savedEntries[0];
            if (savedEntry !== undefined) {
                const newRowId =
                    savedEntry.kind === 'txn'
                        ? savedEntry.txn.id
                        : `g:${savedEntry.groupId}`;
                setFocusedRowId(newRowId);
            }
        } catch (error) {
            setSaveError(saveRefusal(error));
        }
    }

    async function saveCreate(body: CreateTransactionRequest) {
        try {
            await onCreate(body);
            setSaveError(null);
            setIsCreatingNew(false);
        } catch (error) {
            setSaveError(saveRefusal(error));
        }
    }

    // Seed focus from the resolved anchor, once per arrival, and scroll it into
    // view. The hook reports an anchor only when the server actually placed it
    // in the window, so there is no longer a case where this focuses a row the
    // user never asked for.
    //
    // Resolved by HEADER ID against displayRows, not by index. Two index spaces
    // exist here — the hook counts ENTRIES, this list renders ROWS after
    // applying the status filter and expanding groups — and they are not equal. `displayRows[focusIndex - firstItemIndex]`
    // mixes both, and passing that logical index to `scrollIntoView`, which
    // takes a LOCAL one, scrolls to the wrong row. An id cannot be in the
    // wrong space.
    //
    // The gate is the anchor id plus a nonce, so an anchored refresh onto the
    // SAME row (post-save, the common case) re-seeds rather than being skipped
    // as steady state.
    const seededFocusForRef = useRef<string | null>(null);
    useEffect(() => {
        if (focusAnchorHeaderId === null) {
            seededFocusForRef.current = null;
            return;
        }
        if (seededFocusForRef.current === focusAnchorHeaderId) return;

        const localIndex = displayRows.findIndex((row) => rowHasHeader(row, focusAnchorHeaderId));
        if (localIndex < 0) return;

        const targetRow = displayRows[localIndex]!;
        setFocusedRowId(displayRowId(targetRow));
        // Focus seed sets the keyboard cursor + scrolls into view, but does NOT
        // pre-check the row. Focus and selection are distinct (ADR-0023 §B);
        // auto-checking the focused row on Show-Other-Side / post-create
        // surprised the user — they expect the checkbox to reflect ONLY their
        // explicit clicks.
        seededFocusForRef.current = focusAnchorHeaderId;
        const handle = window.setTimeout(() => {
            // No `align` → virtuoso's default "smart" mode: no-op when the row
            // is already in the viewport, otherwise the minimum scroll to bring
            // it in. `align: 'start'` would yank the saved row to the top
            // after every save-refresh, which is disruptive mid-list.
            //
            // "Already in the viewport" is the catch: a row clipped by a pixel
            // at the top edge passes that test, so smart mode leaves it half
            // under the header band and calls it done. The correction below
            // settles it from the DOM instead of from virtuoso's opinion.
            virtuosoRef.current?.scrollIntoView({
                index: localIndex,
                done: () => ensureRowFullyVisible(scrollParent, focusAnchorHeaderId),
            });
        }, 100);
        return () => window.clearTimeout(handle);
    }, [focusAnchorHeaderId, displayRows, setFocusedRowId, scrollParent]);

    // Column template: select / status / date+taxdate / check# /
    // payee+memo / counterparty+tags / amount / balance. The
    // counterparty and tags share one column (the header reads
    // "Category · tags", or "Account · tags" on a category's own
    // register, because the facing side swaps) so
    // tags chips wrap beneath the category chip — mirrors the
    // payee+memo stacked pattern. Single signed Amount column
    // replaces the legacy Outflow/Inflow split.
    // Fits 1024px+ main panes; PR 5.3 will responsively collapse
    // less-essential columns on narrower viewports.
    //
    // Bank uses 8 cols (status/checkbox/date/check#/payee/cat/amt/bal).
    const COLS = BANK_COLS;

    // Header-checkbox state — three-state per ADR-0024. Each visible
    // header carries its createdAt so the selection predicate stays
    // honest in 'all' mode (rows newer than selectedAt are not part
    // of the selection — see ADR-0024 #3). A multi-split contributes
    // ONE header to the dedup set, not one per leg.
    const visibleRowsForSelection = useMemo(() => {
        const seen = new Set<string>();
        const out: { headerId: string; createdAt: string }[] = [];
        for (const row of displayRows) {
            let headerId: string;
            let createdAt: string;
            if (row.kind === 'txn') {
                headerId = row.txn.headerId;
                createdAt = row.txn.createdAt;
            } else if (row.kind === 'split-parent') {
                headerId = row.legs[0]!.headerId;
                createdAt = row.legs[0]!.createdAt;
            } else {
                // split-leg rows share their group's header id —
                // already collected via the parent.
                continue;
            }
            if (seen.has(headerId)) continue;
            seen.add(headerId);
            out.push({ headerId, createdAt });
        }
        return out;
    }, [displayRows]);

    const allVisibleSelected = selection.isAllVisibleSelected(visibleRowsForSelection);
    const someVisibleSelected = selection.isSomeVisibleSelected(visibleRowsForSelection);
    const selectAllRef = useRef<HTMLInputElement>(null);
    useEffect(() => {
        if (selectAllRef.current)
            selectAllRef.current.indeterminate = someVisibleSelected;
    }, [someVisibleSelected]);

    function handleSelectAll() {
        selection.toggleAll();
    }

    // Edge sentinels — honest cues for "yes, this really is the
    // end" so the user isn't second-guessing whether the scrollbar
    // means "absolute end" or "edge of the loaded window." Only
    // rendered when the hook says we're at the actual timeline
    // head / tail. Memoised so virtuoso doesn't re-mount the
    // Header / Footer on every parent render.
    const oldestPostedAtLabel = oldestEntry
        ? (() => {
              const r = oldestEntry.kind === 'txn'
                  ? oldestEntry.txn
                  : oldestEntry.legs[0]!;
              return formatLedgerDate(r.postedAt);
          })()
        : null;

    // Per-row renderer for virtuoso's `itemContent`. Branches on
    // the DisplayRow discriminator: split-parent / split-leg /
    // txn-in-edit-mode / regular-txn. virtuoso wraps the return
    // value in its own positioned container, so the rows don't
    // carry `position: absolute` / `transform: translateY(...)`
    // styles anymore — measurement happens via virtuoso's
    // ResizeObserver automatically.
    function renderRow(index: number, row: DisplayRow<BankRow>): JSX.Element {
        // The list renders only once the currency is known (the shell's loading
        // state holds until then), so this is never taken.
        if (currency === null) return <div />;
        if (row.kind === 'split-parent') {
            const focusId = `g:${row.groupId}`;
            const canonical = row.legs[0]!;
            if (editingHeaderId === canonical.headerId && !canonical.isReadOnly) {
                // Editing a split → load every source-side leg as a
                // posting seed so the user sees the full breakdown
                // in the editor (bank-edit/editSeed.ts). The group's
                // expansion state was already collapsed by startEdit so
                // the now-hidden leg rows don't double-render below the
                // editor.
                return (
                    <TxnRowEdit
                        ledgerId={ledgerId}
                        mode={bankEditSeed({ kind: 'group', legs: row.legs })}
                        payees={payees}
                        accounts={accounts}
                        accountPaths={accountPaths}
                        // On a category the legs are in the paying account's
                        // currency, not the register's (ADR-0114 D7, D14).
                        currency={isCategory ? canonical.currencyCode : currency}
                        cols={COLS}
                        onSavePatch={(body) =>
                            void saveEdit(canonical.headerId, body)
                        }
                        onCancel={cancelEdit}
                        isSaving={isPatching}
                        saveError={saveError}
                    />
                );
            }
            // Synthesize the representative parent row: the canonical leg
            // with the group's net amount + balance-after-last-leg and the
            // transaction's memo and tags, so the strategy reads off `row`
            // directly (no in-strategy group math, no header reads). A category's
            // split paid from accounts in different currencies has no net
            // (ADR-0114 D7): its Amount cell reads the legs it is handed and shows
            // the mixed marker, and the 0 standing in for the net is never printed.
            const parentRow: BankRow = {
                ...splitParentNotes(canonical, row.legs),
                amount: groupAmount(row.legs) ?? 0,
                balanceAfter: groupBalanceAfter(row.legs),
                balanceRateUnavailable: groupBalanceRateUnavailable(row.legs),
            };
            const parentStatus = resolveRowStatus(canonical, today);
            return (
                <RegisterRow
                    strategy={bankRowStrategy}
                    variant="split-parent"
                    row={parentRow}
                    rowIndex={index}
                    // Cmd/Ctrl-click toggles selection here as it does on a
                    // plain row and on BOTH investment variants. Without it the
                    // modifier fell through to a plain focus, so the same
                    // gesture on the same-looking row did two different things
                    // depending on whether the row was a split.
                    cmdClickToggles
                    accountPaths={accountPaths}
                    systemCategoryIds={systemIds}
                    // `parentRow` is a synthesized representative carrying the
                    // group's NET amount, so it cannot answer "which
                    // categories are in here". The legs can.
                    legs={row.legs}
                    // The server filters at entry level, so a category filter
                    // matches one LEG and returns the whole group. Handing the
                    // filter down is what lets the collapsed row name the leg
                    // that answered it.
                    filterCategoryIds={filter.categoryIds ?? null}
                    currency={currency}
                    today={today}
                    selected={selection.isSelected(
                        canonical.headerId,
                        canonical.createdAt,
                    )}
                    onToggleSelected={(shiftKey) =>
                        shiftKey
                            ? selection.extendSelectionTo(canonical.headerId, orderedHeaderIds)
                            : selection.toggleId(canonical.headerId)
                    }
                    selectLabel={`Select split transaction with ${row.legs.length} legs`}
                    status={parentStatus}
                    cycleStatus={canonical.status}
                    statusHeaderId={canonical.headerId}
                    statusStatic={parentStatus === 'scheduled' || canonical.isPending || !canEdit}
                    expand={{
                        expanded: row.expanded,
                        onToggle: () => onToggleGroupExpanded(row.groupId),
                        count: row.legs.length,
                        groupId: row.groupId,
                    }}
                    focused={focusedRowId === focusId}
                    onFocus={() => setFocusedRowId(focusId)}
                    onCycleReconStatus={onCycleReconStatus}
                    readOnly={canonical.isReadOnly}
                    onDoubleClickEdit={canEdit ? () => startEdit(canonical.headerId) : undefined}
                    onContextMenu={(anchor) =>
                        setContextMenu({
                            anchor,
                            target: canonical,
                            originatingSplit: !canonical.isReadOnly,
                            splitLegs: row.legs,
                        })
                    }
                    title={canEdit
                        ? 'Click to focus · double-click to edit · right-click for actions'
                        : 'Click to focus · right-click for actions'}
                />
            );
        }
        if (row.kind === 'split-leg') {
            // Hide leg rows of the group currently in edit mode —
            // the editor (rendered on the parent above) replaces
            // the whole group's visual footprint.
            if (row.leg.headerId === editingHeaderId) {
                return <div data-edit-hidden="true" />;
            }
            return (
                <RegisterRow
                    strategy={bankRowStrategy}
                    variant="split-leg"
                    row={row.leg}
                    rowIndex={index}
                    accountPaths={accountPaths}
                    systemCategoryIds={systemIds}
                    currency={currency}
                    today={today}
                    // Leg rows take focus-on-click and a right-click menu of
                    // one item, Show other side; selection / status / edit
                    // belong to the group, not the leg.
                    selected={false}
                    onToggleSelected={() => {}}
                    status={row.leg.status}
                    cycleStatus={row.leg.status}
                    statusHeaderId={row.leg.headerId}
                    onCycleReconStatus={() => {}}
                    focused={focusedRowId === row.leg.id}
                    onFocus={() => setFocusedRowId(row.leg.id)}
                    onContextMenu={(anchor) =>
                        setContextMenu({ anchor, target: row.leg, splitLine: true })
                    }
                    title="Right-click to show the other side"
                />
            );
        }
        const txn = row.txn;
        if (editingHeaderId === txn.headerId && !txn.isReadOnly) {
            return (
                <TxnRowEdit
                    ledgerId={ledgerId}
                    // Single-row → 1 posting seed (bank-edit/editSeed.ts).
                    mode={bankEditSeed({ kind: 'txn', txn })}
                    payees={payees}
                    accounts={accounts}
                    accountPaths={accountPaths}
                    // On a category the row is in the paying account's currency,
                    // not the register's (ADR-0114 D7, D14).
                    currency={isCategory ? txn.currencyCode : currency}
                    cols={COLS}
                    onSavePatch={(body) =>
                        void saveEdit(txn.headerId, body)
                    }
                    onCancel={cancelEdit}
                    isSaving={isPatching}
                    saveError={saveError}
                />
            );
        }
        // Read-only rows (an investment event's counterpart, or a split line
        // seen from its other side) open no editor; the server's `isReadOnly`
        // says which rows those are. Recon-status cycling stays enabled
        // either way.
        const isReadOnly = txn.isReadOnly;
        const txnStatus = resolveRowStatus(txn, today);
        const txnScheduled = txnStatus === 'scheduled';
        return (
            <RegisterRow
                strategy={bankRowStrategy}
                variant="txn"
                row={txn}
                rowIndex={index}
                accountPaths={accountPaths}
                systemCategoryIds={systemIds}
                rollupRootId={rollupRootId}
                currency={currency}
                today={today}
                selected={selection.isSelected(txn.headerId, txn.createdAt)}
                focused={focusedRowId === txn.id}
                onToggleSelected={(shiftKey) =>
                    shiftKey
                        ? selection.extendSelectionTo(txn.headerId, orderedHeaderIds)
                        : selection.toggleId(txn.headerId)}
                selectLabel={`Select transaction ${txn.id}`}
                onFocus={() => setFocusedRowId(txn.id)}
                cmdClickToggles
                readOnly={isReadOnly}
                status={txnStatus}
                cycleStatus={txn.status}
                statusHeaderId={txn.headerId}
                statusStatic={txnScheduled || txn.isPending || !canEdit}
                needsReview={txn.needsReview}
                onDoubleClickEdit={canEdit ? () => startEdit(txn.headerId) : undefined}
                onContextMenu={(anchor) =>
                    setContextMenu({ anchor, target: txn })
                }
                onCycleReconStatus={onCycleReconStatus}
                title={
                    !canEdit
                        ? 'Click to focus · right-click for actions'
                        : txn.needsReview
                            ? 'Needs review · right-click → Accept to clear the flag'
                            : 'Click to focus · double-click to edit · right-click for actions'
                }
            />
        );
    }

    return (
        <TagColorsProvider ledgerId={ledgerId}>
        <RegisterShell
            columns={COLS}
            initialLoaded={initialLoaded && currency !== null}
            initialError={initialError}
            isEmpty={isEmpty}
            filterActive={filterActive}
            isCategory={isCategory}
            hasSubcategories={hasSubcategories}
            subtreeIncluded={filter.includeSubcategories === true}
            onIncludeSubcategories={() =>
                onFilterChange({ ...filter, includeSubcategories: true })}
            toolbar={(
                    // Combined controls bar (fold #4): status-filter tabs
                    // (left) + New-transaction button & keyboard hint
                    // (right), one row. Identical to investment.
                    <RegisterControlsBar
                        hideNew={isCategory || !canEdit}
                        showSubcategoryScope={isCategory && hasSubcategories}
                        statusFilter={statusFilter}
                        onStatusFilterChange={onStatusFilterChange}
                        sort={sort}
                        onSortChange={onSortChange}
                        isInvestment={isInvestment}
                        filter={filter}
                        onFilterChange={onFilterChange}
                        accounts={accounts}
                        // A CATEGORY's register faces MONEY ACCOUNTS: the
                        // counterparty column on these rows reads "Checking",
                        // so a Category picker filtered an axis the rows do
                        // not have and could never match.
                        counterpartyKind={isCategory ? 'account' : 'category'}
                        // The amount range is in the account's currency; a
                        // category's rows can be in several, so its range has no
                        // symbol and no places (ADR-0114 D14).
                        currency={isCategory ? null : currency}
                        tags={tagsQuery.data ?? []}
                        resultCount={filterResultCount}
                        statusCounts={statusCounts}
                        onNew={startCreate}
                        newDisabled={isCreatingNew || currency === null}
                    />
                )}
                newTxnEditor={isCreatingNew && currency !== null ? (
                        <TxnRowEdit
                            ledgerId={ledgerId}
                            mode={{
                                kind: 'new',
                                sourceAccountId: currentAccountId,
                                prefill: duplicateSource ?? undefined,
                            }}
                            payees={payees}
                            accounts={accounts}
                            accountPaths={accountPaths}
                            currency={currency}
                            cols={COLS}
                            onSaveCreate={(body) => void saveCreate(body)}
                            onCancel={cancelEdit}
                            isSaving={isCreating}
                            saveError={saveError}
                        />
                    ) : null}
                headerCells={(
                    <>
                    <RegisterLeadHeaderCells
                        selectAllRef={selectAllRef}
                        allVisibleSelected={allVisibleSelected}
                        onToggleAll={handleSelectAll}
                        disabled={visibleRowsForSelection.length === 0}
                        selectAllLabel={REGISTER_SELECT_ALL_LABEL}
                    />
                    <span role="columnheader" className="truncate">
                        Date
                    </span>
                    <span role="columnheader" className="truncate">
                        Check #
                    </span>
                    <span role="columnheader" className="truncate">
                        Payee · memo
                    </span>
                    {/* The counterparty column, so its NAME depends on which
                        side you are standing on. An account's register faces
                        categories; a CATEGORY's register faces money accounts,
                        and the cells below read "Checking" — under a heading
                        that said "Category", which is simply the wrong word
                        for what is in the column.

                        `counterpartyKind` above already made exactly this
                        distinction for the filter picker; the header had been
                        left as a literal. */}
                    <span role="columnheader" className="truncate">
                        {isCategory ? 'Account · tags' : 'Category · tags'}
                    </span>
                    <span role="columnheader" className="truncate text-right">Amount</span>
                    <span role="columnheader" className="truncate text-right">Balance</span>
                    </>
                )}
            >
            <RegisterScrollSurface
                scrollRef={setScrollParent}
                scrollRegionId="register-scroll-region"
                scrollTrack={sort.column === 'date' ? (
                    <RegisterScrollTrack
                        // Date-asc → oldest-first buckets so the rail's top
                        // matches the list's top (newest-first is the default).
                        buckets={sort.dir === 'asc' ? [...indexBuckets].reverse() : [...indexBuckets]}
                        currentYearMonth={viewportYearMonth ?? currentYearMonth}
                        onSeek={onSeekBucket}
                    />
                ) : null}
                positionIndicator={sort.column !== 'date' ? (
                    <RegisterPositionIndicator position={windowPosition} />
                ) : null}
            >
                {/* virtuoso owns row positioning + measurement;
                    customScrollParent wires it to the surface
                    above so scroll events drive its windowing. */}
                <RegisterVirtualList
                    virtuosoRef={virtuosoRef}
                    scrollParent={scrollParent}
                    rows={displayRows}
                    getRowId={displayRowId}
                    renderRow={renderRow}
                    getRowPostedAt={(row) =>
                        row.kind === 'txn'
                            ? row.txn.postedAt
                            : row.kind === 'split-parent'
                                ? row.legs[0]?.postedAt
                                : row.kind === 'split-leg'
                                    ? row.leg.postedAt
                                    : undefined
                    }
                    onViewportMonthChange={setViewportYearMonth}
                    onLoadNewer={onLoadNewer}
                    onLoadOlder={onLoadOlder}
                    // Always 0. Virtuoso reads this ONCE at mount, before the
                    // hook's fetch has resolved an anchor, so it could never
                    // carry a focus arrival — the seed effect above does that,
                    // for exactly this reason. An entry-space index would be the
                    // wrong space for a prop that takes a local one.
                    initialTopMostItemIndex={0}
                    atTimelineHead={atTimelineHead}
                    atTimelineTail={atTimelineTail}
                    oldestLabel={oldestPostedAtLabel}
                />
            </RegisterScrollSurface>

            <RegisterBulkActionBar
                readOnly={!canEdit}
                selectedCount={footerCounts.selected}
                readOnlyCount={footerCounts.readOnly}
                selectedSum={selectedSum}
                sumRateUnavailable={selection.summary?.rateUnavailable}
                summaryError={selection.summaryError}
                currency={selectedSumCurrency}
                loading={loadingOlder || loadingNewer}
                bulkDeleteDisabled={bulkDeleteDisabled}
                bulkDeleteDisabledTitle={bulkDeleteDisabledTitle}
                onBulkSetReconStatus={onBulkSetReconStatus}
                onRequestBulkDelete={() => setPendingDelete({ kind: 'bulk' })}
                onClearSelection={() => selection.clear()}
                statusFilter={statusFilter}
                onBulkApprove={onBulkApprove}
                bulkApprovePending={bulkApprovePending}
                approveDisabled={selectionHasReadOnly}
                approveDisabledTitle="Selection includes rows whose canonical owner is elsewhere (investment header, or split counter-side). Approve those from the source register."
                allMode={selection.selection.kind === 'all'}
                onBulkUnhide={onBulkUnhide}
                bulkUnhidePending={bulkUnhidePending}
                unhideDisabled={selectionHasReadOnly}
                unhideDisabledTitle="Selection includes rows whose canonical owner is elsewhere (investment header, or split counter-side). Unhide those from the source register."
                onOpenMoveDialog={onOpenMoveDialog}
                moveDisabled={moveDisabled}
                moveIsCategory={isCategory}
                bulkEdit={{
                    onOpen: onOpenBulkEdit,
                    includeCategory: !isCategory,
                    disabled: selectionHasReadOnly,
                    disabledTitle: 'Selection includes rows whose canonical owner is elsewhere (investment header, or split counter-side). Edit those from the source register.',
                }}
                moveDisabledTitle="Selection includes an investment transaction. Moving its leg off the brokerage would leave the holdings behind — recategorise it from the category's register instead."
            />
        </RegisterShell>

        {/* Overlays render OUTSIDE RegisterShell, as they already did on the
            investment register. The shell passes its children through
            RegisterStates, which REPLACES them with a placeholder while the
            list is loading, errored or empty — so anything rendered inside it
            is unmounted by the list's own state. Harmless for list content,
            wrong for a modal: a bulk delete that clears the last matching rows
            flips isEmpty true and unmounts the confirm dialog mid-operation,
            and Cmd/Ctrl+J stops working under a filter that matches nothing.

            RegisterBulkActionBar deliberately stays inside — it belongs to the
            list, and the investment register keeps it there too. */}
        <RegisterDateJumpPopover
            buckets={[...indexBuckets]}
            onSeek={onSeekBucket}
        />
        {/* Row context menu. Rendered as a sibling at the section
            root so it isn't clipped by the virtualizer's
            position:absolute children. The component handles its
            own outside-click + Esc dismissal; we just provide
            state and items. */}
        {contextMenu ? (
            <ContextMenu
                anchor={contextMenu.anchor}
                items={rowActionsFor(buildBankRowMenuItems(contextMenu.target, {
                    onApprove,
                    onEdit: (target) => startEdit(target.headerId),
                    onDuplicate: (target) => {
                        // Open the new-transaction form prefilled
                        // from the source. One path: a split-parent
                        // carries all its legs (every posting), a
                        // single row carries just itself — both via
                        // rowsToDuplicatePrefill. posted_at defaults
                        // to today in the form's own derivation.
                        const rows = contextMenu.splitLegs ?? [target];
                        setDuplicateSource(rowsToDuplicatePrefill(rows));
                        startCreate();
                    },
                    onCreateReminder: (target) => {
                        // ADR-0051 slice C: reuse the Duplicate row->prefill
                        // mapping, but route it to the reminder editor (with
                        // a blank schedule) instead of the new-txn form.
                        const rows = contextMenu.splitLegs ?? [target];
                        setReminderFrom({
                            sourceAccountId: currentAccountId,
                            prefill: rowsToDuplicatePrefill(rows),
                        });
                    },
                    onShowOtherSide,
                    onRequestDelete: (target) =>
                        setPendingDelete({ kind: 'single', target }),
                    onShowRawData: setRawDataTarget,
                }, {
                    originatingSplit: contextMenu.originatingSplit,
                    splitLine: contextMenu.splitLine,
                    noAuthoring: isCategory,
                }), canEdit)}
                onClose={closeContextMenu}
            />
        ) : null}
        {/* Destructive-action confirm. Drives single-row + bulk
            delete; the dialog stays mounted under the modal scrim
            until the user confirms or cancels. Copy varies by
            policy: manual entries hard-delete (cannot be undone),
            feed/import rows soft-hide (reversible via "show
            hidden" once that lands). */}
        {rawDataTarget !== null ? (
            <RawDataModal
                target={rawDataTarget}
                legs={rawDataLegs.data ?? []}
                onClose={() => setRawDataTarget(null)}
            />
        ) : null}
        <RegisterDeleteConfirm
            pending={pendingDelete}
            selectedCount={selectedCount}
            allMode={selection.selection.kind === 'all'}
            isConfirming={pendingDelete?.kind === 'bulk' && isBulkDeleting}
            onConfirmSingle={(target) => void onDelete(target)}
            onConfirmBulk={onBulkDelete}
            onCancel={() => setPendingDelete(null)}
        />
        {reminderFrom !== null ? (
            <ReminderEditorDialog
                ledgerId={ledgerId}
                reminderId={null}
                fromTransaction={reminderFrom}
                onClose={() => setReminderFrom(null)}
                onSaved={() => setReminderFrom(null)}
            />
        ) : null}
        </TagColorsProvider>
    );

}

/**
 * A register entry whose rows are all `BankRow` — the homogeneous
 * shape of a bank-domain account's window (ADR-0030 §2). Mirrors the
 * `RegisterEntry` union with the row type pinned to `BankRow`.
 */
type BankEntry =
    | { kind: 'txn'; txn: BankRow; groupId: null; legs: null }
    | { kind: 'group'; txn: null; groupId: string; legs: BankRow[] };

/**
 * Narrow the account-scoped window to `BankEntry[]` on the `kind`
 * discriminant. The bank register only ever loads a bank-domain
 * account (RegisterRouter dispatches investment accounts elsewhere),
 * so every row is `kind: 'bank'`; a non-bank row would be a routing
 * defect and is dropped rather than coerced into the wrong shape.
 */
function narrowToBankEntries(
    entries: readonly RegisterEntry[],
): BankEntry[] {
    const out: BankEntry[] = [];
    for (const entry of entries) {
        if (entry.kind === 'txn') {
            if (entry.txn.kind !== 'bank') continue;
            out.push({
                kind: 'txn',
                txn: entry.txn,
                groupId: null,
                legs: null,
            });
            continue;
        }
        const legs = entry.legs.filter(
            (l): l is BankRow => l.kind === 'bank',
        );
        if (legs.length === 0) continue;
        out.push({
            kind: 'group',
            txn: null,
            groupId: entry.groupId,
            legs,
        });
    }
    return out;
}

function findById<T extends { id: string }>(
    items: readonly T[] | undefined,
    id: string,
): T | undefined {
    if (!items) return undefined;
    return items.find((item) => item.id === id);
}

