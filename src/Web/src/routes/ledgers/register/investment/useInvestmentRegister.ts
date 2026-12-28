import { useCallback, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import type { VirtuosoHandle } from 'react-virtuoso';

import type { ModalPlacement } from '@/components/ui/Modal';
import { fetchAccounts, fetchHeaderLegs, fetchSecurities, fetchTags } from '@/lib/api';
import { buildAccountPathMap } from '@/lib/accountPath';
import { isRegisterFilterActive, type RegisterFilterArgs } from '@/lib/api/register';
import { systemCategoryIds } from '@/lib/categoryChip';
import type { AccountSummary, InvestmentRow } from '@/lib/types';
import { useLedgerRole } from '@/lib/useLedgerRole';

import type { AccountView } from '../../HoldingsPanel';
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
import {
    PAGE_SIZE,
    filterResultCount,
    investmentDisplayRows,
    narrowToInvestmentEntries,
    oldestPostedAtLabelOf,
    registerIsEmpty,
    visibleInvestmentEntries,
} from './registerModel';
import { useInvestmentEditorSession } from './useInvestmentEditorSession';
import { useInvestmentRegisterActions } from './useInvestmentRegisterActions';
import { useInvestmentRowMenu } from './useInvestmentRowMenu';
import { useRegisterArrivalFocus } from './useRegisterArrivalFocus';
import { useRegisterSelectionView } from './useRegisterSelectionView';

export interface UseInvestmentRegisterArgs {
    ledgerId: string;
    accountId: string;
    /** Where the stale-version dialog sits (Modal's); the phone's is a sheet. */
    conflictPlacement?: ModalPlacement;
    /** What floats over the list's foot, for an arrival's scroll to clear (the phone's New button). */
    arrivalBottomInset?: (scroller: HTMLElement) => number;
}

/**
 * Everything an investment register surface reads and does, apart from how it is drawn:
 * the account and its role, the three reads the register leans on, the windowed rows and
 * the view over them (status, sort, filter, Activity or Holdings), the selection and what
 * the bulk bar shows of it, every write, the editor's session, the row menu, and the
 * open state of the dialogs a row or the bar opens. The desktop page and any other
 * surface that lists the same register draw this one object, so what a row offers, what a
 * bulk change refuses and what a write refreshes cannot differ between them.
 *
 * It owns no keyboard navigation (the desktop page mounts that over `focus`, `editor` and
 * the rows) and no markup.
 */
export function useInvestmentRegister({
    ledgerId,
    accountId,
    conflictPlacement,
    arrivalBottomInset,
}: UseInvestmentRegisterArgs) {
    const navigate = useNavigate();
    // `?focus=<headerId>` — an arrival anchor. Set by "Show other side" from a
    // bank row, by this register's own "Show other side" (a transfer_shares
    // counterparty is always another brokerage), and by every row of the
    // Security Detail transactions table, whose rows are security-bearing legs
    // and so always land on a brokerage account. The register seeds the window
    // on that row and focuses it; NULL when navigating in normally.
    const search = useSearch({ strict: false }) as { focus?: string; status?: RegisterArrivalStatus };
    const focusFromUrl = search.focus;

    // A viewer reads the register and writes nothing: no new transaction, no
    // editor, no write item in the row menu, no bulk action, import or sync.
    const { ledger: visibleLedger, canEdit } = useLedgerRole(ledgerId);
    const ledger = visibleLedger ?? null;
    // Full account universe (incl. inactive) — mirrors BankRegisterPage: the
    // register resolves any account (so an inactive brokerage's register still
    // shows its name + currency) and renders any counterparty. The editor's
    // field pickers filter to active themselves (isEligible below), so inactive
    // accounts aren't offered for new picks. Shared includeInactive cache key.
    const accountsQuery = useQuery({
        queryKey: ['accounts', ledgerId, { includeInactive: true }],
        queryFn: () => fetchAccounts(ledgerId, { includeInactive: true }),
    });
    // Securities catalog — feeds the register filter's Security picker
    // (investment-only). Small, stable per-ledger list.
    const securitiesQuery = useQuery({
        queryKey: ['securities', ledgerId],
        queryFn: () => fetchSecurities(ledgerId),
    });
    // Ledger tag dictionary — feeds the Tag filter's autocomplete.
    const tagsQuery = useQuery({
        queryKey: ['tags', ledgerId],
        queryFn: () => fetchTags(ledgerId),
        staleTime: 60_000,
    });
    // Server-side register filter (mig 164): search + date/amount range +
    // category/tag/security. Owned here; the controller derives status/today
    // and threads it through the windowed fetch + index buckets.
    const [filter, setFilter] = useState<RegisterFilterArgs>({});

    const account = accountsQuery.data?.find((a: AccountSummary) => a.id === accountId) ?? null;
    // The account's currency, which every figure here is in. The register's page
    // carries none, so until the account list has the account the list keeps its
    // loading state rather than print figures in a currency they are not in.
    const currency = account?.currencyCode ?? null;
    // Account-id → full slash path, so the register's category / transfer
    // chips render their parent→child chain (ADR-0068 Slice A). Covers
    // every account incl. categories (categories ARE accounts).
    const accountPaths = useMemo(
        () => buildAccountPathMap(accountsQuery.data ?? []),
        [accountsQuery.data],
    );
    // The ledger's Uncategorized, whose chip is always neutral.
    const systemIds = useMemo(() => systemCategoryIds(accountsQuery.data), [accountsQuery.data]);
    const isInvestment = account?.accountType === 'investment';

    // Two views share the register: the activity register (default) and the
    // Holdings positions table. Local state — Activity is the primary view,
    // Holdings is a quick peek; both keep the same PortfolioBar on top.
    const [view, setView] = useState<AccountView>('activity');

    // Status filter (All / Cleared / Uncleared N / Scheduled N) — the
    // same shared tabs the bank register uses (ADR-0030 reuse). Applied
    // client-side over the aggregated (displayed) rows, and fed into
    // useSelection so a 'select-all' click selects only rows matching
    // the active filter — identical semantics to bank. Seeded from
    // `?status=` on arrival (Needs review or Hidden), as the bank register is.
    const [statusFilter, setStatusFilter] = useState<StatusFilter>(
        arrivalStatusOf(search.status) ?? 'all');
    // Column sort (mig 166). Threaded to the controller (windowed read only)
    // and the controls bar's Sort ▾ menu; an investment register also offers
    // the Security / Shares / Price / Action columns.
    const [sort, setSort] = useState<RegisterSortState>(DEFAULT_SORT);

    // Pin "today" once per render so the scheduled/uncleared derivation
    // is stable for the duration of a render pass. Day-level resolution.
    const today = useMemo(() => new Date(), []);

    // Shared register-container controller (the same hook the bank
    // register uses; per ADR-0028 the windowing behavior is
    // shape-agnostic). Owns the windowed register, the index-bucket
    // query, currentYearMonth, seekToBucket, refreshLoadedBalances,
    // and the recon-status optimistic patch + mutation + cycle.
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
        pageSize: PAGE_SIZE,
        statusFilter,
        filter,
        sort,
        focusHeaderId: focusFromUrl,
    });

    // When any user filter is active the index buckets already reflect the
    // same filtered set, so their total IS the match count (null hides the
    // count chip). Mirrors bank.
    const filterActive = isRegisterFilterActive(filter);
    const resultCount = filterResultCount(filter, indexBuckets);

    // Investment EVENTS are already collapsed server-side (ADR-0080), and a
    // split's lines seen from here are each their own row, so there is no
    // client-side entry transform beyond narrowing the row type.
    const allEntries = useMemo(
        () => narrowToInvestmentEntries(register.entries),
        [register.entries],
    );

    // The displayed list — the aggregated entries that pass the active status
    // view (registerModel). Everything downstream (displayRows, keyboard nav,
    // select-all set) reads this so the filter, counts, and bulk select-all
    // stay consistent.
    const visibleEntries = useMemo(
        () => visibleInvestmentEntries(allEntries, statusFilter, today),
        [allEntries, statusFilter, today],
    );

    // The visible entry stream as a flat DisplayRow list — same pipeline the
    // bank register uses, narrowed to the investment row type.
    const displayRows = useMemo(
        () => investmentDisplayRows(visibleEntries),
        [visibleEntries],
    );

    // virtuoso handle for scrollIntoView (arrival, keyboard nav) + the
    // viewport-center yearMonth for the scroll-track marker.
    const virtuosoRef = useRef<VirtuosoHandle | null>(null);
    const [scrollParent, setScrollParent] = useState<HTMLDivElement | null>(null);
    const [viewportYearMonth, setViewportYearMonth] = useState<string | null>(null);

    // The focus cursor: moved by an arrival here, and by the keyboard where the surface
    // mounts keyboard navigation over it.
    const focus = useFocusedRow();
    useRegisterArrivalFocus({
        anchorHeaderId: register.focusAnchorHeaderId,
        displayRows,
        listShown: view !== 'holdings',
        virtuosoRef,
        scrollParent,
        focus,
        bottomInset: arrivalBottomInset,
    });

    // Selection + what the bulk bar shows (Σ, counts, refusals).
    const selectionView = useRegisterSelectionView({
        ledgerId,
        accountId,
        statusFilter,
        filter,
        displayRows,
        currency,
    });
    const { selection } = selectionView;

    // A write refused for a stale header version (FU-100) opens one dialog for every
    // single-row write: the editor's save and merge, approve and delete.
    const conflicts = useTransactionConflict(conflictPlacement);
    const conflictLabels = useMemo(() => ({
        accountName: (id: string | null) =>
            id === null ? '' : (accountsQuery.data ?? []).find((a) => a.id === id)?.name ?? '',
        securityName: (id: string | null) => {
            if (id === null) return '';
            const sec = (securitiesQuery.data ?? []).find((s) => s.id === id);
            return sec?.ticker ?? sec?.name ?? '';
        },
    }), [accountsQuery.data, securitiesQuery.data]);
    // Every write this register runs, with the refreshes each owes the rest of the app.
    const actions = useInvestmentRegisterActions({
        ledgerId,
        accountId,
        accounts: accountsQuery.data,
        register,
        refreshLoadedBalances,
        reseatIfMoved,
        patchHeadersStatus,
        selection,
        conflicts,
        conflictLabels,
    });

    // Which transaction the editor is open on, and what a save or a create does to the window.
    const editor = useInvestmentEditorSession({
        ledgerId,
        accountId,
        register,
        refreshLoadedBalances,
        reseatIfMoved,
        applySavedEntries: actions.applySavedEntries,
        conflicts,
        conflictLabels,
    });

    // The dialogs a row or the bulk bar opens: held here so every surface that draws
    // them opens them the same way.
    const [contextMenu, setContextMenu] = useState<{
        anchor: { x: number; y: number };
        target: InvestmentRow;
    } | null>(null);
    const [pendingDelete, setPendingDelete] =
        useState<PendingDelete<InvestmentRow>>(null);
    // Right-click → "Show raw data" target. Diagnostic-only — pops a
    // modal with the row + its raw legs as JSON. Particularly useful
    // when debugging classifier coverage (you see the exact payee
    // text the orchestrator received).
    const [rawDataTarget, setRawDataTarget] = useState<InvestmentRow | null>(null);
    // ADR-0080: the register window returns collapsed events, not raw legs,
    // so the diagnostic modal fetches the full leg set on demand from the
    // shared ['header-legs'] cache (warm when the editor has touched it).
    const rawDataLegsQuery = useQuery({
        queryKey: ['header-legs', ledgerId, rawDataTarget?.headerId ?? ''],
        queryFn: () => fetchHeaderLegs(ledgerId, rawDataTarget!.headerId),
        enabled: rawDataTarget !== null,
    });
    // File-import wizard (OFX/QFX/QIF — format by file extension).
    const [importDialogOpen, setImportDialogOpen] = useState(false);
    const closeContextMenu = useCallback(() => setContextMenu(null), [setContextMenu]);

    // The row menu: its items and their gates are the hook's; what choosing one does
    // to this register is said here.
    const { buildRowMenuItems } = useInvestmentRowMenu({
        ledgerId,
        accountId,
        accounts: accountsQuery.data,
        openTarget: contextMenu?.target ?? null,
        actions,
        handlers: {
            onEdit: editor.startEdit,
            onDuplicate: editor.startDuplicate,
            onCreateReminder: editor.setReminder,
            onShowOtherSide: (counterpartyAccountId, headerId) => {
                void navigate({
                    to: '/ledgers/$ledgerId/accounts/$accountId',
                    params: {
                        ledgerId,
                        accountId: counterpartyAccountId,
                    },
                    search: { focus: headerId },
                } as unknown as Parameters<typeof navigate>[0]);
            },
            onShowRawData: setRawDataTarget,
            onDelete: (target) => setPendingDelete({ kind: 'single', target }),
        },
    });

    // The oldest loaded entry's date, which the list's end sentinel names.
    const oldestPostedAtLabel = oldestPostedAtLabelOf(allEntries);

    return {
        // Who is looking, and at what.
        ledger,
        canEdit,
        account,
        currency,
        isInvestment,
        accounts: accountsQuery.data,
        securities: securitiesQuery.data,
        tags: tagsQuery.data,
        accountPaths,
        systemIds,
        today,

        // The view over the register.
        view,
        setView,
        filter,
        setFilter,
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
        oldestPostedAtLabel,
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

        // Writes, the editor, the row menu.
        conflicts,
        conflictLabels,
        actions,
        editor,
        buildRowMenuItems,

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

export type InvestmentRegister = ReturnType<typeof useInvestmentRegister>;
