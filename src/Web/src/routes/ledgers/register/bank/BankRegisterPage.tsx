import { useEffect, useRef } from 'react';
import { Link, useParams } from '@tanstack/react-router';
import { CalendarClock, RefreshCw, Upload } from 'lucide-react';

import type { BankRow, ReconStatus } from '@/lib/types';
import type { DisplayRow } from '@/lib/splitCollapse';
import { TxnRowEdit } from '../../TxnRowEdit';
import { bankEditSeed } from '../../bank-edit/editSeed';
import { ReminderEditorDialog } from '../../reminders/ReminderEditorDialog';
import { RegisterDeleteConfirm } from '../shell/RegisterDeleteConfirm';
import { useRegisterFocusHome } from '../shell/useRegisterFocusHome';
import { useRegisterKeyboardNav } from '../shell/useRegisterKeyboardNav';
import { BulkEditDialog } from '../shell/BulkEditDialog';

import { ImportFileDialog } from '../shell/ImportFileDialog';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { MoveToAccountDialog } from '../shell/MoveToAccountDialog';

import { Button } from '@/components/ui/Button';
import { ContextMenu } from '@/components/ui/ContextMenu';
import { MainArea } from '@/components/ui/SidebarLayout';

import { RegisterTopBar } from '../shell/RegisterTopBar';
import { RegisterShell } from '../shell/RegisterShell';
import { RegisterScrollSurface } from '../shell/RegisterScrollSurface';
import { RegisterPositionIndicator } from '../RegisterPositionIndicator';
import { RegisterScrollTrack } from '../RegisterScrollTrack';
import { RegisterDateJumpPopover } from '../RegisterDateJumpPopover';
import { RegisterControlsBar } from '../shell/RegisterControlsBar';
import { RegisterLeadHeaderCells } from '../shell/RegisterRowLead';
import { RegisterVirtualList } from '../shell/RegisterVirtualList';

import { BANK_COLS, resolveRowStatus } from './columns';
import { RegisterRow } from '../shell/RegisterRow';
import { SyncFailureNotice } from '../shell/SyncFailureNotice';
import { TagColorsProvider } from '@/components/tags/TagColorsContext';
import { RawDataModal } from '../shell/RawDataModal';
import { REGISTER_SELECT_ALL_LABEL } from '../shell/registerLabels';
import { bankRowStrategy } from '../strategies/bankRowStrategy';
import { RegisterBulkActionBar } from '../shell/RegisterBulkActionBar';
import { BANK_BULK_REFUSALS } from '../shell/bulkRefusals';
import { rowActionsFor } from '../shell/viewerRowActions';
import {
    displayRowId,
    displayRowPostedAt,
    isStatusStatic,
    splitParentRow,
} from './bankRegisterModel';
import { useBankRegister } from './useBankRegister';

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

// Row-status derivation (resolveRowStatus / isScheduled /
// taxDateSubLabel / passesStatusFilter) + the StatusFilter / RowStatus
// types + the BANK_COLS grid template live in `./columns` (a
// non-component module the row components share). Split-transaction
// collapse logic lives in `@/lib/splitCollapse`; the page renders the
// resulting DisplayRow stream below.

/**
 * The desktop's drawing of `useBankRegister`: the reads, the view state, the selection, the
 * writes, the editor's session and the row menu are the hook's; what the page adds is the
 * grid, the keyboard and the dialogs' markup. The RegisterRouter dispatches every account
 * type but an investment one here (bank, credit card, cash, asset, liability, loan and
 * category); the cell renderers are bank-specific and imported directly from
 * `../strategies/bankStrategy`.
 */
export function BankRegisterPage() {
    const { ledgerId, accountId } = useParams({ strict: false }) as {
        ledgerId: string;
        accountId: string;
    };
    const {
        ledger,
        canEdit,
        account,
        currency,
        isCategory,
        hasSubcategories,
        categoryTrail,
        rollupRootId,
        accounts,
        payees,
        tags,
        accountPaths,
        systemIds,
        today,
        filter,
        handleFilterChange,
        statusFilter,
        setStatusFilter,
        sort,
        setSort,
        filterActive,
        resultCount,
        statusCounts,
        register,
        indexBuckets,
        currentYearMonth,
        seekToBucket,
        cycleReconStatus,
        displayRows,
        toggleGroupExpanded,
        oldestPostedAtLabel,
        listLoaded,
        listError,
        isEmpty,
        virtuosoRef,
        scrollParent,
        setScrollParent,
        viewportYearMonth,
        setViewportYearMonth,
        focus,
        selectionView,
        moveRefusal,
        conflicts,
        actions,
        editor,
        buildRowMenuItems,
        contextMenu,
        setContextMenu,
        closeContextMenu,
        pendingDelete,
        setPendingDelete,
        rawDataTarget,
        setRawDataTarget,
        rawDataLegs,
        importDialogOpen,
        setImportDialogOpen,
    } = useBankRegister({ ledgerId, accountId });
    const {
        selection,
        headerIdsInOrder,
        selectableRows,
        allVisibleSelected,
        someVisibleSelected,
        selectedCount,
        selectedSum,
        selectedSumCurrency,
        footerCounts,
        selectionHasReadOnly,
        bulkDeleteDisabled,
        bulkDeleteDisabledTitle,
    } = selectionView;
    const { recovery, bulkEdit } = actions;
    const { focusedRowId, setFocusedRowId } = focus;

    // Keyboard navigation + focus cursor (shared with the investment register). Iterates
    // `displayRows` (post-status filter, groups expanded) so ArrowDown steps through the
    // exact row list the user sees. Cursor is distinct from selection (ADR-0023 §B); it is
    // the register's (`focus`), which an arrival moves too.
    useRegisterKeyboardNav<DisplayRow<BankRow>>({
        rows: displayRows,
        getRowId: displayRowId,
        onLoadNewer: register.loadNewer,
        onLoadOlder: register.loadOlder,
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
        enabled: !editor.isEditing,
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
            toggleGroupExpanded(row.groupId);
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
                editor.startEdit(row.txn.headerId);
            } else if (row.kind === 'split-parent') {
                if (row.legs[0]!.isReadOnly) return;
                e.preventDefault();
                editor.startEdit(row.legs[0]!.headerId);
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
        onCreate: isCategory || !canEdit || currency === null ? undefined : editor.startCreate,
        focus,
    });
    // Focus taken away with the bulk bar's buttons or a closing editor goes
    // to the row list, never the page (ADR-0023 §L).
    useRegisterFocusHome(scrollParent, {
        editing: editor.isEditing,
        hasSelection: selection.hasSelection,
    });

    // Header-checkbox state — three-state per ADR-0024. Each visible header carries its
    // createdAt so the selection predicate stays honest in 'all' mode (rows newer than
    // selectedAt are not part of the selection — see ADR-0024 #3). A multi-split
    // contributes ONE header to the dedup set, not one per leg.
    const selectAllRef = useRef<HTMLInputElement>(null);
    useEffect(() => {
        if (selectAllRef.current)
            selectAllRef.current.indeterminate = someVisibleSelected;
    }, [someVisibleSelected]);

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
            if (editor.editingHeaderId === canonical.headerId && !canonical.isReadOnly) {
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
                        payees={payees ?? []}
                        accounts={accounts ?? []}
                        accountPaths={accountPaths}
                        // On a category the legs are in the paying account's
                        // currency, not the register's (ADR-0114 D7, D14).
                        currency={isCategory ? canonical.currencyCode : currency}
                        cols={BANK_COLS}
                        onSavePatch={(body) =>
                            void editor.saveEdit(canonical.headerId, body)
                        }
                        onCancel={editor.cancelEdit}
                        isSaving={actions.patchMutation.isPending}
                        saveError={editor.saveError}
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
            const parentRow = splitParentRow(row.legs);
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
                            ? selection.extendSelectionTo(canonical.headerId, headerIdsInOrder)
                            : selection.toggleId(canonical.headerId)
                    }
                    selectLabel={`Select split transaction with ${row.legs.length} legs`}
                    status={parentStatus}
                    cycleStatus={canonical.status}
                    statusHeaderId={canonical.headerId}
                    statusStatic={isStatusStatic(canonical, today, canEdit)}
                    expand={{
                        expanded: row.expanded,
                        onToggle: () => toggleGroupExpanded(row.groupId),
                        count: row.legs.length,
                        groupId: row.groupId,
                    }}
                    focused={focusedRowId === focusId}
                    onFocus={() => setFocusedRowId(focusId)}
                    onCycleReconStatus={cycleReconStatus}
                    readOnly={canonical.isReadOnly}
                    onDoubleClickEdit={canEdit ? () => editor.startEdit(canonical.headerId) : undefined}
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
            if (row.leg.headerId === editor.editingHeaderId) {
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
        if (editor.editingHeaderId === txn.headerId && !txn.isReadOnly) {
            return (
                <TxnRowEdit
                    ledgerId={ledgerId}
                    // Single-row → 1 posting seed (bank-edit/editSeed.ts).
                    mode={bankEditSeed({ kind: 'txn', txn })}
                    payees={payees ?? []}
                    accounts={accounts ?? []}
                    accountPaths={accountPaths}
                    // On a category the row is in the paying account's currency,
                    // not the register's (ADR-0114 D7, D14).
                    currency={isCategory ? txn.currencyCode : currency}
                    cols={BANK_COLS}
                    onSavePatch={(body) =>
                        void editor.saveEdit(txn.headerId, body)
                    }
                    onCancel={editor.cancelEdit}
                    isSaving={actions.patchMutation.isPending}
                    saveError={editor.saveError}
                />
            );
        }
        // Read-only rows (an investment event's counterpart, or a split line
        // seen from its other side) open no editor; the server's `isReadOnly`
        // says which rows those are. Recon-status cycling stays enabled
        // either way.
        const isReadOnly = txn.isReadOnly;
        const txnStatus = resolveRowStatus(txn, today);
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
                        ? selection.extendSelectionTo(txn.headerId, headerIdsInOrder)
                        : selection.toggleId(txn.headerId)}
                selectLabel={`Select transaction ${txn.id}`}
                onFocus={() => setFocusedRowId(txn.id)}
                cmdClickToggles
                readOnly={isReadOnly}
                status={txnStatus}
                cycleStatus={txn.status}
                statusHeaderId={txn.headerId}
                statusStatic={isStatusStatic(txn, today, canEdit)}
                needsReview={txn.needsReview}
                onDoubleClickEdit={canEdit ? () => editor.startEdit(txn.headerId) : undefined}
                onContextMenu={(anchor) =>
                    setContextMenu({ anchor, target: txn })
                }
                onCycleReconStatus={cycleReconStatus}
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
        <MainArea>
            <RegisterTopBar
                ledgerId={ledgerId}
                ledger={ledger}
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
                                onClick={() => actions.syncAccountMutation.mutate()}
                                pending={actions.syncAccountMutation.isPending}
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
                    onImported={actions.refreshAfterAccountChange}
                    // Undo moves the same rows the import moved, so it needs the same
                    // refresh. Shared rather than copied: the dialog cannot refresh the
                    // windowed register itself, and a second copy of this list is how
                    // one of them ends up missing a key.
                    onUndone={actions.refreshAfterAccountChange}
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
                <TagColorsProvider ledgerId={ledgerId}>
                <RegisterShell
                    columns={BANK_COLS}
                    initialLoaded={listLoaded}
                    initialError={listError}
                    isEmpty={isEmpty}
                    filterActive={filterActive}
                    isCategory={isCategory}
                    hasSubcategories={hasSubcategories}
                    subtreeIncluded={filter.includeSubcategories === true}
                    onIncludeSubcategories={() =>
                        handleFilterChange({ ...filter, includeSubcategories: true })}
                    toolbar={(
                            // Combined controls bar (fold #4): status-filter tabs
                            // (left) + New-transaction button & keyboard hint
                            // (right), one row. Identical to investment.
                            <RegisterControlsBar
                                hideNew={isCategory || !canEdit}
                                showSubcategoryScope={isCategory && hasSubcategories}
                                statusFilter={statusFilter}
                                onStatusFilterChange={setStatusFilter}
                                sort={sort}
                                onSortChange={setSort}
                                isInvestment={false}
                                filter={filter}
                                onFilterChange={handleFilterChange}
                                accounts={accounts ?? []}
                                // A CATEGORY's register faces MONEY ACCOUNTS: the
                                // counterparty column on these rows reads "Checking",
                                // so a Category picker filtered an axis the rows do
                                // not have and could never match.
                                counterpartyKind={isCategory ? 'account' : 'category'}
                                // The amount range is in the account's currency; a
                                // category's rows can be in several, so its range has no
                                // symbol and no places (ADR-0114 D14).
                                currency={isCategory ? null : currency}
                                tags={tags ?? []}
                                resultCount={resultCount}
                                statusCounts={statusCounts}
                                onNew={editor.startCreate}
                                newDisabled={editor.isCreatingNew || currency === null}
                            />
                        )}
                        newTxnEditor={editor.isCreatingNew && currency !== null ? (
                                <TxnRowEdit
                                    ledgerId={ledgerId}
                                    mode={{
                                        kind: 'new',
                                        sourceAccountId: accountId,
                                        prefill: editor.duplicateSource ?? undefined,
                                    }}
                                    payees={payees ?? []}
                                    accounts={accounts ?? []}
                                    accountPaths={accountPaths}
                                    currency={currency}
                                    cols={BANK_COLS}
                                    onSaveCreate={(body) => void editor.saveCreate(body)}
                                    onCancel={editor.cancelEdit}
                                    isSaving={actions.createMutation.isPending}
                                    saveError={editor.saveError}
                                />
                            ) : null}
                        headerCells={(
                            <>
                            <RegisterLeadHeaderCells
                                selectAllRef={selectAllRef}
                                allVisibleSelected={allVisibleSelected}
                                onToggleAll={() => selection.toggleAll()}
                                disabled={selectableRows.length === 0}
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
                                onSeek={seekToBucket}
                            />
                        ) : null}
                        positionIndicator={sort.column !== 'date' ? (
                            <RegisterPositionIndicator position={register.position} />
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
                            getRowPostedAt={displayRowPostedAt}
                            onViewportMonthChange={setViewportYearMonth}
                            onLoadNewer={register.loadNewer}
                            onLoadOlder={register.loadOlder}
                            // Always 0. Virtuoso reads this ONCE at mount, before the
                            // hook's fetch has resolved an anchor, so it could never
                            // carry a focus arrival — the arrival focus does that,
                            // for exactly this reason. An entry-space index would be the
                            // wrong space for a prop that takes a local one.
                            initialTopMostItemIndex={0}
                            atTimelineHead={register.atTimelineHead}
                            atTimelineTail={register.atTimelineTail}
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
                        loading={register.loadingOlder || register.loadingNewer}
                        bulkDeleteDisabled={bulkDeleteDisabled}
                        bulkDeleteDisabledTitle={bulkDeleteDisabledTitle}
                        onBulkSetReconStatus={(status: ReconStatus) =>
                            actions.bulkReconStatusMutation.mutate(status)}
                        onRequestBulkDelete={() => setPendingDelete({ kind: 'bulk' })}
                        onClearSelection={() => selection.clear()}
                        statusFilter={statusFilter}
                        onBulkApprove={recovery.onBulkApprove}
                        bulkApprovePending={recovery.bulkApprovePending}
                        approveDisabled={selectionHasReadOnly}
                        approveDisabledTitle={BANK_BULK_REFUSALS.accept}
                        allMode={selection.selection.kind === 'all'}
                        onBulkUnhide={recovery.onBulkUnhide}
                        bulkUnhidePending={recovery.bulkUnhidePending}
                        unhideDisabled={selectionHasReadOnly}
                        unhideDisabledTitle={BANK_BULK_REFUSALS.unhide}
                        onOpenMoveDialog={recovery.openMoveDialog}
                        moveDisabled={moveRefusal !== null}
                        moveIsCategory={isCategory}
                        bulkEdit={{
                            onOpen: bulkEdit.open,
                            includeCategory: !isCategory,
                            disabled: selectionHasReadOnly,
                            disabledTitle: BANK_BULK_REFUSALS.edit,
                        }}
                        moveDisabledTitle={BANK_BULK_REFUSALS.move}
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
                    onSeek={seekToBucket}
                />
                {/* Row context menu. Rendered as a sibling at the section
                    root so it isn't clipped by the virtualizer's
                    position:absolute children. The component handles its
                    own outside-click + Esc dismissal; we just provide
                    state and items. */}
                {contextMenu ? (
                    <ContextMenu
                        anchor={contextMenu.anchor}
                        items={rowActionsFor(buildRowMenuItems(contextMenu), canEdit)}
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
                        legs={rawDataLegs ?? []}
                        onClose={() => setRawDataTarget(null)}
                    />
                ) : null}
                <RegisterDeleteConfirm
                    pending={pendingDelete}
                    selectedCount={selectedCount}
                    allMode={selection.selection.kind === 'all'}
                    isConfirming={pendingDelete?.kind === 'bulk' && actions.bulkDeleteMutation.isPending}
                    onConfirmSingle={(target) => void actions.deleteMutation.mutateAsync(target)}
                    onConfirmBulk={() => actions.bulkDeleteMutation.mutate()}
                    onCancel={() => setPendingDelete(null)}
                />
                {editor.reminderFrom !== null ? (
                    <ReminderEditorDialog
                        ledgerId={ledgerId}
                        reminderId={null}
                        fromTransaction={editor.reminderFrom}
                        onClose={editor.clearReminder}
                        onSaved={editor.clearReminder}
                    />
                ) : null}
                </TagColorsProvider>
            </div>
            <MoveToAccountDialog
                open={recovery.moveDialogOpen}
                accounts={accounts ?? []}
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
                accounts={accounts ?? []}
                count={selection.summary?.count ?? 0}
                allMode={selection.selection.kind === 'all'}
                pending={bulkEdit.pending}
                error={bulkEdit.error}
                result={bulkEdit.result}
                onApply={bulkEdit.apply}
                onCancel={bulkEdit.close}
            />
            {actions.deleteError !== null ? (
                <ConfirmDialog
                    open
                    title="Couldn't delete this row"
                    body={actions.deleteError}
                    confirmLabel="OK"
                    variant="neutral"
                    onConfirm={actions.clearDeleteError}
                    onCancel={actions.clearDeleteError}
                />
            ) : null}
            {actions.staleSelectionNotice !== null ? (
                <ConfirmDialog
                    open
                    title="The selection is out of date"
                    body={actions.staleSelectionNotice}
                    confirmLabel="OK"
                    variant="neutral"
                    onConfirm={actions.dismissStaleSelection}
                    onCancel={actions.dismissStaleSelection}
                />
            ) : null}
            {recovery.acceptNotice !== null ? (
                <ConfirmDialog
                    open
                    title="Accept"
                    body={recovery.acceptNotice}
                    confirmLabel="OK"
                    variant="neutral"
                    onConfirm={recovery.dismissAcceptNotice}
                    onCancel={recovery.dismissAcceptNotice}
                />
            ) : null}
            <SyncFailureNotice
                failed={actions.syncAccountMutation.isError}
                error={actions.syncAccountMutation.error}
                onDismiss={actions.syncAccountMutation.reset}
            />
            {conflicts.dialog}
        </MainArea>
    );
}
