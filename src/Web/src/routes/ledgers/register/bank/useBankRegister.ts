import { useCallback, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import type { VirtuosoHandle } from 'react-virtuoso';

import type { ModalPlacement } from '@/components/ui/Modal';
import { fetchAccounts, fetchHeaderLegs, fetchPayees, fetchTags } from '@/lib/api';
import { buildAccountPathMap } from '@/lib/accountPath';
import { isRegisterFilterActive, type RegisterFilterArgs } from '@/lib/api/register';
import { systemCategoryIds } from '@/lib/categoryChip';
import type { AccountSummary, BankRow } from '@/lib/types';
import { useLedgerRole } from '@/lib/useLedgerRole';

import { accountReadError } from '../shell/accountReadError';
import type { PendingDelete } from '../shell/RegisterDeleteConfirm';
import { DEFAULT_SORT, type RegisterSortState } from '../shell/registerSort';
import {
    arrivalStatusOf,
    type RegisterArrivalStatus,
    type StatusFilter,
} from '../shell/registerStatus';
import { useFocusedRow } from '../shell/useFocusedRow';
import { useRegisterController } from '../shell/useRegisterController';
import { useTransactionConflict } from '../shell/useTransactionConflict';
import { useRegisterArrivalFocus } from '../investment/useRegisterArrivalFocus';
import { useRegisterSelectionView } from '../investment/useRegisterSelectionView';
import {
    BANK_SELECTION_RULES,
    PAGE_SIZE,
    bankDisplayRows,
    categoryTrailOf,
    displayRowId,
    filterResultCount,
    moveRefusal,
    narrowToBankEntries,
    oldestPostedAtLabelOf,
    registerIsEmpty,
    visibleBankEntries,
} from './bankRegisterModel';
import { useBankEditorSession } from './useBankEditorSession';
import { useBankRegisterActions } from './useBankRegisterActions';
import { useBankRowMenu, type BankRowMenuTarget } from './useBankRowMenu';

export interface UseBankRegisterArgs {
    ledgerId: string;
    accountId: string;
    /** Where the stale-version dialog sits (Modal's); the phone's is a sheet. */
    conflictPlacement?: ModalPlacement;
    /** What floats over the list's foot, for an arrival's scroll to clear (the phone's New button). */
    arrivalBottomInset?: (scroller: HTMLElement) => number;
}

/** A row menu that is open: where, and on which row. */
export interface BankContextMenu extends BankRowMenuTarget {
    anchor: { x: number; y: number };
}

/**
 * Everything a bank register surface reads and does, apart from how it is drawn: the
 * account and its role, the reads the register leans on, the windowed rows and the view
 * over them (status, sort, filter, the expanded splits), the selection and what the bulk
 * bar shows of it, every write, the editor's session, the row menu, and the open state of
 * the dialogs a row or the bar opens. The desktop page and any other surface that lists
 * the same register draw this one object, so what a row offers, what a bulk change refuses
 * and what a write refreshes cannot differ between them.
 *
 * It owns no keyboard navigation (the desktop page mounts that over `focus`, `editor` and
 * the rows) and no markup. Serves every account type the bank register is for: bank,
 * credit card, cash, asset, liability, loan and category.
 */
export function useBankRegister({
    ledgerId,
    accountId,
    conflictPlacement,
    arrivalBottomInset,
}: UseBankRegisterArgs) {
    // Optional `?focus=<headerId>` search param. The "Show other side" row action
    // navigates here with focus set so the receiving page scrolls + focuses the matching
    // counterparty leg on load. NULL when navigating directly (e.g. from the sidebar).
    const search = useSearch({ strict: false }) as {
        focus?: string;
        subcategories?: boolean;
        status?: RegisterArrivalStatus;
    };
    const navigate = useNavigate();
    const focusFromUrl = search.focus;
    // `?subcategories` is URL-owned, unlike the rest of the filter. It decides WHICH
    // REGISTER you are reading — a category alone, or the category and everything under
    // it — so it has to survive a link, a refresh and the Back button, exactly like the
    // budget's month. It is also how the budget links here: its rows are rollups, so the
    // register it opens must be one too, or the figure you clicked would not be the
    // figure you land on.
    const subtreeIncluded = search.subcategories === true;

    // A viewer reads the register and writes nothing: no new transaction, no editor, no
    // write item in the row menu, no bulk action, import or sync.
    const { ledger, canEdit } = useLedgerRole(ledgerId);
    // The register works with the full account universe — including inactive accounts (so
    // an inactive account's register still resolves its name + currency for the
    // breadcrumb) and every counterparty (so the row chips + editor render any account).
    // "What's pickable as a NEW counterparty" (active, non-system) is the picker's own
    // eligibility filter (pickableCounterparties), not something we enforce by starving
    // this list. Shares the includeInactive cache with the sidebar's "show inactive" query.
    const accountsQuery = useQuery({
        queryKey: ['accounts', ledgerId, { includeInactive: true }],
        queryFn: () => fetchAccounts(ledgerId, { includeInactive: true }),
    });
    const accounts = accountsQuery.data;
    const account = accounts?.find((a: AccountSummary) => a.id === accountId) ?? null;
    // The account's currency. Each row's Amount and Balance print in the currencies the row
    // names (ADR-0114 D7): on a category the Amount is the paying account's and the Balance
    // the reporting currency's. Until the account list has the account the list keeps its
    // loading state, as the editor and the header figures read this one.
    const currency = account?.currencyCode ?? null;
    // Account-id → full slash path, so the register's category / transfer chips render
    // their parent→child chain (ADR-0068 Slice A). Covers every account incl. categories
    // (categories ARE accounts).
    const accountPaths = useMemo(() => buildAccountPathMap(accounts ?? []), [accounts]);
    // The ledger's Uncategorized, whose chip is always neutral.
    const systemIds = useMemo(() => systemCategoryIds(accounts), [accounts]);

    // A register for a CATEGORY is a different thing from one for an account: no
    // statements to import, no transaction to author inside it, and if it has children
    // then having none of its own is expected rather than a gap.
    const isCategory = account?.accountType === 'category';
    const hasSubcategories = isCategory
        && (accounts ?? []).some((a) => a.parentId === accountId);
    // …and it is reached from the Categories tree rather than the accounts list, so the
    // breadcrumb walks that tree: Ledger / Categories / Food / Groceries. Ancestors only —
    // the leaf is the account's name.
    const categoryTrail = useMemo(
        () => (isCategory ? categoryTrailOf(accounts ?? [], accountId, account?.parentId) : null),
        [isCategory, accounts, account?.parentId, accountId],
    );

    // Pre-fetch the payee suggestions for the inline-edit typeahead. Server ranks them; the
    // SPA filters in-memory on every keystroke (a personal-finance ledger has O(hundreds)
    // of distinct payees).
    const payeesQuery = useQuery({
        queryKey: ['payees', ledgerId],
        queryFn: () => fetchPayees(ledgerId),
        staleTime: 30_000,
    });
    // Ledger tag dictionary — feeds the Tag filter's autocomplete. The row chips' colours
    // come from TagColorsProvider, which shares this ['tags', ledgerId] cache key so one
    // fetch serves both.
    const tagsQuery = useQuery({
        queryKey: ['tags', ledgerId],
        queryFn: () => fetchTags(ledgerId),
        staleTime: 60_000,
    });

    // Status filter, incl. the ADR-0072 Hidden view. `hidden` re-scopes the windowed
    // fetch, so the controller takes it as an input. Seeded from `?status=` on arrival
    // (Needs review or Hidden); the register's own state after.
    const [statusFilter, setStatusFilter] = useState<StatusFilter>(
        arrivalStatusOf(search.status) ?? 'all');
    // Structured/search filter (mig 164). useState keeps a stable reference between
    // renders — required, since the controller threads it into the windowed hook's effect
    // deps.
    const [filterState, setFilterState] = useState<RegisterFilterArgs>({});
    // One filter object for every consumer, with the URL-owned dimension folded in — so
    // nothing downstream has to know that this one key lives elsewhere.
    const filter = useMemo<RegisterFilterArgs>(
        () => (subtreeIncluded
            ? { ...filterState, includeSubcategories: true }
            : filterState),
        [filterState, subtreeIncluded],
    );
    // Column sort (mig 166). Threaded to the controller (windowed read only) and the
    // controls bar's Sort ▾ menu. A bank register offers no investment-only columns. A
    // change resets the window (fresh keyset walk).
    const [sort, setSort] = useState<RegisterSortState>(DEFAULT_SORT);

    // Shared register-container controller: owns the windowed register, the index-bucket
    // query, currentYearMonth, seekToBucket, refreshLoadedBalances, and the recon-status
    // optimistic patch + mutation + cycle order. Initial load anchors on `focusFromUrl`
    // when present (the Show-Other-Side arrival path); otherwise returns the most-recent K
    // entries.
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

    // Total matches for the filter chips row — the (filter-aware) scroll-track buckets sum
    // to the full filtered entry count. Shown only when a structured/search dimension is
    // active.
    const filterActive = isRegisterFilterActive(filter);
    const resultCount = filterResultCount(filter, indexBuckets);

    // Clear the ?focus= anchor whenever the structured/search filter changes (ADR-0076). A
    // pinned focus row must not survive a freshly-applied filter and hijack the top of the
    // filtered list. The backend also refuses to pin a non-matching anchor
    // (ResolveCursorForHeaderAsync), but dropping the URL anchor here gives a clean
    // filtered list from the top even when the anchor would still match.
    const handleFilterChange = useCallback(
        (next: RegisterFilterArgs) => {
            const { includeSubcategories: wantSubtree, ...rest } = next;
            setFilterState(rest);

            // Only when the caller MENTIONS the scope. Clear-all sends a bare `{}`, and
            // clearing the filters must not silently change which register you are looking at.
            const scopeTouched = 'includeSubcategories' in next;
            const nextSubtree = scopeTouched ? wantSubtree === true : subtreeIncluded;

            if (nextSubtree !== subtreeIncluded || focusFromUrl !== undefined) {
                void navigate({
                    to: '/ledgers/$ledgerId/accounts/$accountId',
                    params: { ledgerId, accountId },
                    // The ?focus= anchor is dropped on any filter change (ADR-0076): a
                    // pinned row must not survive a fresh filter and hijack the top of the
                    // list. The scope is carried, because it is not a filter.
                    search: nextSubtree ? { subcategories: true } : {},
                } as unknown as Parameters<typeof navigate>[0]);
            }
        },
        [focusFromUrl, navigate, ledgerId, accountId, subtreeIncluded],
    );

    // ADR-0030 §2: the register read is account-scoped, so a bank account's window is
    // homogeneous `BankRow`. Narrow on the `kind` discriminant once (the model), so
    // everything downstream operates on `BankRow` with no casts. No client-side
    // clustering: only the account that owns a split gets a group entry, and each line of
    // a split seen from its other side is its own row.
    const allEntries = useMemo(() => narrowToBankEntries(register.entries), [register.entries]);

    // Pin "today" once per render so filter behavior is stable for the duration of a
    // render pass. Day-level resolution.
    const today = useMemo(() => new Date(), []);

    // The displayed list — the entries that pass the active status view — and the flat
    // display rows over it, where a multi-leg group keeps the split-parent / expand-children
    // flow (legit for paychecks etc.). Everything downstream (keyboard nav, select-all set)
    // reads these so the filter, counts, and bulk select-all stay consistent.
    const [expandedGroups, setExpandedGroups] = useState<ReadonlySet<string>>(() => new Set());
    const visibleEntries = useMemo(
        () => visibleBankEntries(allEntries, statusFilter, today),
        [allEntries, statusFilter, today],
    );
    const displayRows = useMemo(
        () => bankDisplayRows(visibleEntries, expandedGroups),
        [visibleEntries, expandedGroups],
    );
    function toggleGroupExpanded(groupId: string) {
        setExpandedGroups((prev) => {
            const next = new Set(prev);
            if (next.has(groupId)) next.delete(groupId);
            else next.add(groupId);
            return next;
        });
    }

    // virtuoso handle for scrollIntoView (arrival, keyboard nav) + the viewport-center
    // yearMonth for the scroll-track marker. The scroll container is state, not a ref, so
    // virtuoso re-renders once it is in the DOM (a ref leaves `customScrollParent`
    // undefined on first paint, yielding two stacked scrollbars).
    const virtuosoRef = useRef<VirtuosoHandle | null>(null);
    const [scrollParent, setScrollParent] = useState<HTMLDivElement | null>(null);
    const [viewportYearMonth, setViewportYearMonth] = useState<string | null>(null);

    // The focus cursor, distinct from selection (ADR-0023 §B): moved by an arrival here,
    // and by the keyboard where the surface mounts keyboard navigation over it.
    const focus = useFocusedRow();
    useRegisterArrivalFocus({
        anchorHeaderId: register.focusAnchorHeaderId,
        displayRows,
        listShown: true,
        virtuosoRef,
        scrollParent,
        focus,
        bottomInset: arrivalBottomInset,
        rowId: displayRowId,
    });

    // Selection + what the bulk bar shows (Σ, counts, refusals).
    const selectionView = useRegisterSelectionView({
        ledgerId,
        accountId,
        statusFilter,
        filter,
        displayRows,
        currency,
        rules: BANK_SELECTION_RULES,
    });
    const { selection } = selectionView;
    // Move does not share Delete's gate (`moveRefusal`): the sentence that says why it is
    // refused, or null.
    const moveRefused = useMemo(
        () => moveRefusal(selection.selection, displayRows, isCategory),
        [selection.selection, displayRows, isCategory],
    );

    // A write refused for a stale header version (FU-100) opens one dialog for every
    // single-row write: save, merge, approve and delete.
    const conflicts = useTransactionConflict(conflictPlacement);
    const conflictLabels = useMemo(() => ({
        accountName: (id: string | null) =>
            id === null ? '' : (accounts ?? []).find((a) => a.id === id)?.name ?? '',
        securityName: () => '',
    }), [accounts]);
    // Every write this register runs, with the refreshes each owes the rest of the app.
    const actions = useBankRegisterActions({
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
    });

    // Which transaction the editor is open on, and what a save or a create does to the window.
    const editor = useBankEditorSession({
        accountId,
        displayRows,
        patch: actions.patch,
        create: actions.create,
        focus,
    });

    // The dialogs a row or the bulk bar opens: held here so every surface that draws them
    // opens them the same way.
    const [contextMenu, setContextMenu] = useState<BankContextMenu | null>(null);
    const closeContextMenu = useCallback(() => setContextMenu(null), []);
    // Pending destructive confirm. `null` while idle; set to either a single-row delete or
    // a bulk delete while the ConfirmDialog is open. The dialog drives the actual delete
    // on confirm.
    const [pendingDelete, setPendingDelete] = useState<PendingDelete<BankRow>>(null);
    // "Show raw data". Diagnostic only: the provider's verbatim payload when there is one,
    // else a dump of the row and its legs. The legs come from the shared ['header-legs']
    // cache the editor also fills, so opening this on a row the editor has already touched
    // costs no request.
    const [rawDataTarget, setRawDataTarget] = useState<BankRow | null>(null);
    const rawDataLegsQuery = useQuery({
        queryKey: ['header-legs', ledgerId, rawDataTarget?.headerId ?? ''],
        queryFn: () => fetchHeaderLegs(ledgerId, rawDataTarget!.headerId),
        enabled: rawDataTarget !== null,
    });
    // File-import wizard (OFX/QFX/QIF — format by file extension). Dialog state is local —
    // the dialog handles preview + import internally and calls `onImported` so we can
    // refresh the window.
    const [importDialogOpen, setImportDialogOpen] = useState(false);

    // Navigate to the counterparty account's register with ?focus=<headerId> so the
    // receiving page scrolls + focuses that row. The cast escapes the router's path-param
    // typing (registered routes only know /ledgers/$ledgerId/accounts/$accountId shapes,
    // but the search-param widening isn't inferred at this call site).
    function showOtherSide(counterpartyAccountId: string, headerId: string) {
        void navigate({
            to: '/ledgers/$ledgerId/accounts/$accountId',
            params: { ledgerId, accountId: counterpartyAccountId },
            search: { focus: headerId },
        } as unknown as Parameters<typeof navigate>[0]);
    }

    // The row menu: its items and their gates are the hook's; what choosing one does to
    // this register is said here.
    const { buildRowMenuItems } = useBankRowMenu({
        accounts,
        isCategory,
        currency,
        actions,
        handlers: {
            onEdit: editor.startEdit,
            onDuplicate: editor.startDuplicate,
            onCreateReminder: editor.startReminder,
            onShowOtherSide: showOtherSide,
            onShowRawData: setRawDataTarget,
            onDelete: (target) => setPendingDelete({ kind: 'single', target }),
        },
    });

    return {
        // Who is looking, and at what.
        ledger: ledger ?? null,
        canEdit,
        account,
        currency,
        isCategory,
        hasSubcategories,
        /** Ancestors of a category register's account, for its breadcrumb; null on any other. */
        categoryTrail,
        /** A category's id while the subtree widening is on, else null. */
        rollupRootId: isCategory && subtreeIncluded ? accountId : null,
        subtreeIncluded,
        accounts,
        payees: payeesQuery.data,
        tags: tagsQuery.data,
        accountPaths,
        systemIds,
        today,

        // The view over the register.
        filter,
        handleFilterChange,
        statusFilter,
        setStatusFilter,
        sort,
        setSort,
        filterActive,
        resultCount,
        statusCounts,

        // The window, and the rows the view shows of it.
        register,
        indexBuckets,
        currentYearMonth,
        seekToBucket,
        cycleReconStatus,
        displayRows,
        toggleGroupExpanded,
        /** The oldest loaded entry's date, which the list's end sentinel names. */
        oldestPostedAtLabel: oldestPostedAtLabelOf(register.entries),
        /** The list may draw: the window has loaded and the account's currency is known. */
        listLoaded: register.initialLoaded && currency !== null,
        /** Why the list cannot draw, when it cannot: the window's, else the account read's. */
        listError: register.initialError ?? accountReadError(accountsQuery, account),
        isEmpty: registerIsEmpty(allEntries),

        // The scroll surface and the focus cursor.
        virtuosoRef,
        scrollParent,
        setScrollParent,
        viewportYearMonth,
        setViewportYearMonth,
        focus,

        // The selection and the bulk bar's figures.
        selectionView,
        /** Why Move is refused for the selection, or null. */
        moveRefusal: moveRefused,

        // Writes, the editor, the row menu.
        conflicts,
        conflictLabels,
        actions,
        editor,
        buildRowMenuItems,
        showOtherSide,

        // Dialog state.
        contextMenu,
        setContextMenu,
        closeContextMenu,
        pendingDelete,
        setPendingDelete,
        rawDataTarget,
        setRawDataTarget,
        rawDataLegs: rawDataLegsQuery.data,
        importDialogOpen,
        setImportDialogOpen,
    };
}

export type BankRegister = ReturnType<typeof useBankRegister>;
