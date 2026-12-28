import { useEffect, useRef } from 'react';
import { useParams } from '@tanstack/react-router';

import { Upload, RefreshCw } from 'lucide-react';

import { ContextMenu } from '@/components/ui/ContextMenu';
import { Button } from '@/components/ui/Button';
import { MainArea } from '@/components/ui/SidebarLayout';
import type { DisplayRow } from '@/lib/splitCollapse';
import { rowActionsFor } from '../shell/viewerRowActions';

import { PortfolioBar, HoldingsTable } from '../../HoldingsPanel';
import { InvestmentTxnRowEdit } from '../../investment-edit/InvestmentTxnRowEdit';
import { ReminderEditorDialog } from '../../reminders/ReminderEditorDialog';
import { TagColorsProvider } from '@/components/tags/TagColorsContext';
import { RawDataModal } from '../shell/RawDataModal';
import { REGISTER_SELECT_ALL_LABEL } from '../shell/registerLabels';
import { RegisterTopBar } from '../shell/RegisterTopBar';
import { RegisterShell } from '../shell/RegisterShell';
import { RegisterScrollSurface } from '../shell/RegisterScrollSurface';
import { ImportFileDialog } from '../shell/ImportFileDialog';
import { useRegisterFocusHome } from '../shell/useRegisterFocusHome';
import { useRegisterKeyboardNav } from '../shell/useRegisterKeyboardNav';
import { RegisterDeleteConfirm } from '../shell/RegisterDeleteConfirm';
import { RegisterBulkActionBar } from '../shell/RegisterBulkActionBar';
import { BulkEditDialog } from '../shell/BulkEditDialog';
import { MoveToAccountDialog } from '../shell/MoveToAccountDialog';
import { RegisterPositionIndicator } from '../RegisterPositionIndicator';
import { RegisterScrollTrack } from '../RegisterScrollTrack';
import { RegisterDateJumpPopover } from '../RegisterDateJumpPopover';
import { RegisterControlsBar } from '../shell/RegisterControlsBar';
import { RegisterLeadHeaderCells } from '../shell/RegisterRowLead';
import { RegisterVirtualList } from '../shell/RegisterVirtualList';
import { resolveRowStatus } from '../shell/registerStatus';
import { INVESTMENT_REGISTER_COLS } from './columns';
import {
    displayRowId,
    displayRowPostedAt,
    isStatusStatic,
} from './registerModel';
import { INVESTMENT_BULK_REFUSALS } from '../shell/bulkRefusals';
import { useInvestmentRegister } from './useInvestmentRegister';
import { InvestmentRegisterNotices } from './InvestmentRegisterNotices';
import { RegisterRow } from '../shell/RegisterRow';
import { SyncFailureNotice } from '../shell/SyncFailureNotice';
import { investmentRowStrategy } from '../strategies/investmentRowStrategy';

import type { InvestmentRow as InvestmentRowType } from '@/lib/types';

/**
 * Investment-domain register page (ADR-0030 §3 / roadmap A4.d).
 * Renders for accounts whose <c>accountType === 'investment'</c>;
 * <c>RegisterRouter</c> dispatches here based on the resolved
 * account.
 *
 * The page is the desktop's drawing of `useInvestmentRegister`: the reads, the
 * view state, the selection, the writes and the editor's session are the hook's;
 * what it adds is the grid, the keyboard and the dialogs' markup.
 */
export function InvestmentRegisterPage() {
    const { ledgerId, accountId } = useParams({ strict: false }) as {
        ledgerId: string;
        accountId: string;
    };
    const {
        ledger,
        canEdit,
        account,
        currency,
        isInvestment,
        accounts,
        securities,
        tags,
        accountPaths,
        systemIds,
        today,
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
        register,
        indexBuckets,
        currentYearMonth,
        seekToBucket,
        cycleReconStatus,
        displayRows,
        oldestPostedAtLabel,
        listLoaded,
        listError,
        isEmpty,
        virtuosoRef,
        scrollParent,
        setScrollParent,
        setViewportYearMonth,
        viewportYearMonth,
        focus,
        selectionView,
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
    } = useInvestmentRegister({ ledgerId, accountId });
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

    // Keyboard navigation + focus cursor (shared with the bank
    // register). Iterates `displayRows` (post-aggregation + status
    // filter) so ArrowDown steps through the exact row list the user
    // sees. Focus id comes from `displayRowId`: headerId on editable
    // rows (survives an investment PATCH reshape), leg id on read-only
    // rows. `N` opens the new-transaction editor; `Enter` edits the
    // focused row only when it is editable (opposite-side lines and
    // event counterparts are read-only). The cursor is the register's
    // (`focus`), which an arrival moves too.
    useRegisterKeyboardNav<DisplayRow<InvestmentRowType>>({
        rows: displayRows,
        getRowId: displayRowId,
        onLoadNewer: register.loadNewer,
        onLoadOlder: register.loadOlder,
        // Filtering is server-side (mig 164) — the payload IS the filtered
        // set, so edge-load always paginates through matches.
        suppressEdgeLoad: false,
        // Investment register feeds virtuoso plain (local) indices —
        // it doesn't thread firstItemIndex into the list — so the
        // scroll target is the local index directly.
        scrollRowIntoView: (localIndex) =>
            virtuosoRef.current?.scrollIntoView({ index: localIndex }),
        enabled: !editor.isEditing,
        // A viewer creates and edits nothing, so neither key is bound. Nor is
        // `n` before the account's currency is known, as New transaction is
        // disabled until then: a press would open the editor by itself later.
        onCreate: canEdit && currency !== null ? editor.startCreate : undefined,
        onEnterRow: (currentId, e) => {
            if (!canEdit) return;
            const row = displayRows.find((r) => displayRowId(r) === currentId);
            // A read-only row opens only in the register that owns it; leave
            // the default intact (no preventDefault) on one.
            if (row?.kind !== 'txn') return;
            if (row.txn.isReadOnly) return;
            e.preventDefault();
            editor.startEdit(row.txn.headerId);
        },
        focus,
    });
    // Focus taken away with the bulk bar's buttons or a closing editor goes
    // to the row list, never the page (ADR-0023 §L).
    useRegisterFocusHome(scrollParent, {
        editing: editor.isEditing,
        hasSelection: selection.hasSelection,
    });

    const selectAllRef = useRef<HTMLInputElement>(null);
    useEffect(() => {
        if (selectAllRef.current) {
            selectAllRef.current.indeterminate = someVisibleSelected;
        }
    }, [someVisibleSelected]);

    return (
        // Tag chips take their colour from here (ADR-0077 D4): the rows carry
        // NAMES only, and the provider joins name -> colour from the same
        // ['tags', ledgerId] query the filter and the Tags panel use, so a
        // recolor there repaints this register too, as it does the bank
        // register.
        <TagColorsProvider ledgerId={ledgerId}>
        <MainArea>
            <RegisterTopBar
                ledgerId={ledgerId}
                ledger={ledger}
                accountName={account?.name ?? null}
                actions={
                    <>
                        {/* Single file-import affordance — OFX/QFX
                            (ADR-0031 Phase 4) and QIF (ADR-0042) are
                            distinguished by the picked file's extension.

                            Gated on isActive, as the bank register gates it: a
                            retired brokerage was still inviting new rows into an
                            account the user had deliberately closed, and the
                            import would succeed. Deactivating an account is a
                            statement that nothing more should land in it. */}
                        {canEdit && account?.isActive ? (
                            <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                title="Import statement file (OFX / QFX / QIF)"
                                onClick={() => setImportDialogOpen(true)}
                                className="gap-1.5"
                            >
                                <Upload className="size-icon-sm" aria-hidden />
                                Import
                            </Button>
                        ) : null}
                        {canEdit
                        && account?.isActive
                        && account?.feedConnectionId !== null
                        && account?.feedConnectionId !== undefined ? (
                            // Per-account SimpleFIN sync — parity with the bank
                            // register; only when this account is bound to a feed
                            // connection. Syncs JUST this account.
                            <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                title="Sync this account from SimpleFIN (also refreshes prices)"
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
                    accountKind="investment"
                    importProviderKey={account.importProviderKey}
                    onClose={() => setImportDialogOpen(false)}
                    onImported={actions.refreshAfterAccountChange}
                    // Undo moves the same rows, so it needs the same refresh —
                    // including holdings, which an undone buy changes just as much as
                    // the buy did.
                    onUndone={actions.refreshAfterAccountChange}
                />
            ) : null}
            {/* Portfolio summary + Activity / Holdings view switch. Always
                on top for investment accounts; the per-security table now
                lives in the Holdings view rather than stacked above the
                register, so a long holdings list no longer eats the
                register's vertical space. */}
            {isInvestment ? (
                <PortfolioBar
                    ledgerId={ledgerId}
                    accountId={accountId}
                    view={view}
                    onViewChange={setView}
                />
            ) : null}

            {isInvestment && view === 'holdings' ? (
                <HoldingsTable ledgerId={ledgerId} accountId={accountId} />
            ) : (
            <RegisterShell
                columns={INVESTMENT_REGISTER_COLS}
                initialLoaded={listLoaded}
                // The list also waits for the account (its currency), so the
                // account read's failure is the list's too.
                initialError={listError}
                isEmpty={isEmpty}
                filterActive={filterActive}
                toolbar={(
                    // Combined controls bar (fold #4): status-filter tabs
                    // (left) + New-transaction button & keyboard hint
                    // (right), one row. Identical to bank.
                    <RegisterControlsBar
                        hideNew={!canEdit}
                        statusFilter={statusFilter}
                        onStatusFilterChange={setStatusFilter}
                        sort={sort}
                        onSortChange={setSort}
                        isInvestment={isInvestment}
                        filter={filter}
                        onFilterChange={setFilter}
                        // An investment account faces categories, like any
                        // other money account; the picker applies eligibility
                        // itself, so it wants the whole list.
                        accounts={accounts ?? []}
                        // The amount range is in the brokerage's currency (ADR-0114 D14).
                        currency={currency}
                        tags={tags ?? []}
                        securities={securities ?? []}
                        resultCount={resultCount}
                        statusCounts={statusCounts}
                        onNew={editor.startCreate}
                        // Matches the bank register: an open row editor does not
                        // block starting a new transaction. Investment disabled the
                        // button instead, which reads as broken — a greyed control
                        // with no explanation of what to close first. Bank's
                        // startCreate closes the open editor and opens the new-row
                        // form, which is what the click plainly means. Disabled
                        // too until the account's currency is known, as in the
                        // bank register: the editor prints figures in it.
                        newDisabled={editor.isCreatingNew || currency === null}
                        newButtonTitle="New investment transaction (N)"
                    />
                )}
                newTxnEditor={editor.isCreatingNew && account !== null ? (
                    <InvestmentTxnRowEdit
                        ledgerId={ledgerId}
                        brokerageAccountId={accountId}
                        accounts={accounts ?? []}
                        isTradeCommission={account.isTradeCommission}
                        cols={INVESTMENT_REGISTER_COLS}
                        onCancel={editor.cancelEdit}
                        mode={editor.newMode}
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
                    <span role="columnheader" className="truncate">Date</span>
                    <span role="columnheader" className="truncate">Action · Check #</span>
                    <span role="columnheader" className="truncate">Payee · Memo</span>
                    {/* The "|" announces the three account sub-slots; tags join
                        them with a "·" the way the bank header reads
                        "Category · tags", since they are a fourth thing in the
                        same cell rather than a fourth account. */}
                    <span role="columnheader" className="truncate">Category | Transfer · Fee · Tags</span>
                    <span role="columnheader" className="truncate">Security · Shares @ Price</span>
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
                        <RegisterVirtualList
                            virtuosoRef={virtuosoRef}
                            scrollParent={scrollParent}
                            rows={displayRows}
                            getRowId={displayRowId}
                            getRowPostedAt={displayRowPostedAt}
                            onViewportMonthChange={setViewportYearMonth}
                            onLoadNewer={register.loadNewer}
                            onLoadOlder={register.loadOlder}
                            atTimelineHead={register.atTimelineHead}
                            atTimelineTail={register.atTimelineTail}
                            oldestLabel={oldestPostedAtLabel}
                            renderRow={(index, row) => {
                                // The list renders only once the currency is
                                // known (the shell's loading state holds until
                                // then), so this is never taken.
                                if (currency === null) return null;
                                // Every row here is flat: the server collapses
                                // an event into one row, and a split's lines
                                // seen from here are each their own.
                                if (row.kind !== 'txn') return null;
                                const txn = row.txn;
                                // Read-only rows can share a headerId (the
                                // lines of one split), so identity for focus +
                                // edit-substitution comes off `txn.id` there,
                                // or a click on one would select / open all
                                // its siblings.
                                const isReadOnly = txn.isReadOnly;
                                if (
                                    !isReadOnly
                                    && editor.editingHeaderId === txn.headerId
                                    && editor.editMode !== null
                                    && account !== null
                                ) {
                                    return (
                                        <InvestmentTxnRowEdit
                                            ledgerId={ledgerId}
                                            brokerageAccountId={accountId}
                                            accounts={accounts ?? []}
                                            isTradeCommission={account.isTradeCommission}
                                            cols={INVESTMENT_REGISTER_COLS}
                                            onCancel={editor.cancelRowEdit}
                                            mode={editor.editMode}
                                        />
                                    );
                                }
                                const rowFocusId = displayRowId(row);
                                return (
                                    <RegisterRow
                                        strategy={investmentRowStrategy}
                                        rowIndex={index}
                                        variant="txn"
                                        row={txn}
                                        accountPaths={accountPaths}
                                        systemCategoryIds={systemIds}
                                        currency={currency}
                                        today={today}
                                        cmdClickToggles
                                        readOnly={isReadOnly}
                                        needsReview={txn.needsReview}
                                        focused={focusedRowId === rowFocusId}
                                        onFocus={() => setFocusedRowId(rowFocusId)}
                                        onDoubleClickEdit={canEdit ? () => editor.startEdit(txn.headerId) : undefined}
                                        onContextMenu={(anchor) =>
                                            setContextMenu({ anchor, target: txn })
                                        }
                                        onCycleReconStatus={cycleReconStatus}
                                        status={resolveRowStatus(txn, today)}
                                        cycleStatus={txn.status}
                                        statusHeaderId={txn.headerId}
                                        statusStatic={isStatusStatic(txn, today, canEdit)}
                                        selected={selection.isSelected(
                                            txn.headerId,
                                            txn.createdAt,
                                        )}
                                        onToggleSelected={(shiftKey) =>
                                            shiftKey
                                                ? selection.extendSelectionTo(txn.headerId, headerIdsInOrder)
                                                : selection.toggleId(txn.headerId)
                                        }
                                        selectLabel={`Select transaction ${txn.id}`}
                                        title={canEdit
                                            ? 'Click to focus · double-click to edit · right-click for actions'
                                            : 'Click to focus · right-click for actions'}
                                    />
                                );
                            }}
                        />
                </RegisterScrollSurface>
                {/* Multi-select action bar (ADR-0024) — shared with the
                    bank register. Rendered UNCONDITIONALLY for parity
                    with bank: the footer's `alwaysVisible` default makes
                    it a persistent "N rows loaded" status strip, with the
                    selection Σ + action buttons appearing only once a row
                    is checked. No `extraActions` — and neither does bank
                    pass any, despite a long-standing comment here claiming
                    it had Categorize / Tag placeholders to be excluded
                    from. */}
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
                    onBulkSetReconStatus={(status) =>
                        actions.bulkReconStatusMutation.mutate(status)
                    }
                    onRequestBulkDelete={() => setPendingDelete({ kind: 'bulk' })}
                    onClearSelection={() => selection.clear()}
                    statusFilter={statusFilter}
                    onBulkApprove={recovery.onBulkApprove}
                    bulkApprovePending={recovery.bulkApprovePending}
                    approveDisabled={selectionHasReadOnly}
                    approveDisabledTitle={INVESTMENT_BULK_REFUSALS.accept}
                    allMode={selection.selection.kind === 'all'}
                    onBulkUnhide={recovery.onBulkUnhide}
                    bulkUnhidePending={recovery.bulkUnhidePending}
                    unhideDisabled={selectionHasReadOnly}
                    unhideDisabledTitle={INVESTMENT_BULK_REFUSALS.unhide}
                    onOpenMoveDialog={recovery.openMoveDialog}
                    moveDisabled={selectionHasReadOnly}
                    moveDisabledTitle={INVESTMENT_BULK_REFUSALS.move}
                    bulkEdit={{
                        onOpen: bulkEdit.open,
                        includeCategory: false,
                        disabled: selectionHasReadOnly,
                        disabledTitle: INVESTMENT_BULK_REFUSALS.edit,
                    }}
                />
            </RegisterShell>
            )}
            <RegisterDateJumpPopover
                buckets={[...indexBuckets]}
                onSeek={seekToBucket}
            />

            {/* Right-click context menu — opens at the clicked row's
                anchor coords; items dispatched by row callbacks. */}
            {contextMenu !== null ? (
                <ContextMenu
                    anchor={contextMenu.anchor}
                    items={rowActionsFor(buildRowMenuItems(contextMenu.target), canEdit)}
                    onClose={closeContextMenu}
                />
            ) : null}

            <MoveToAccountDialog
                open={recovery.moveDialogOpen}
                accounts={accounts ?? []}
                sourceAccountId={accountId}
                // This page only ever renders for an investment account
                // (RegisterRouter), so the domain is not in doubt here — but
                // it is passed rather than assumed inside the dialog, so the
                // rule lives in one place.
                sourceAccountType="investment"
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

            {editor.reminder !== null ? (
                <ReminderEditorDialog
                    ledgerId={ledgerId}
                    reminderId={null}
                    fromInvestmentTransaction={editor.reminder}
                    onClose={editor.clearReminder}
                    onSaved={editor.clearReminder}
                />
            ) : null}

            {/* Delete confirmation (single + bulk) — shared with the bank
                register via RegisterDeleteConfirm. Single cites the row
                (hard-delete vs soft-hide by external_id); bulk counts headers
                and requires a typed confirm above the ADR-0024 threshold. */}
            <RegisterDeleteConfirm
                pending={pendingDelete}
                selectedCount={selectedCount}
                allMode={selection.selection.kind === 'all'}
                isConfirming={
                    pendingDelete?.kind === 'single'
                        ? actions.deleteMutation.isPending
                        : actions.bulkDeleteMutation.isPending
                }
                // The refusal shows in its own dialog, which is dismissed (and
                // the refusal cleared) before a delete can be confirmed again.
                onConfirmSingle={(target) => actions.deleteMutation.mutate(target)}
                onConfirmBulk={() => actions.bulkDeleteMutation.mutate()}
                onCancel={() => setPendingDelete(null)}
            />

            <InvestmentRegisterNotices actions={actions} />
            <SyncFailureNotice
                failed={actions.syncAccountMutation.isError}
                error={actions.syncAccountMutation.error}
                onDismiss={actions.syncAccountMutation.reset}
            />
            {conflicts.dialog}

            {/* Diagnostic: raw-data dump for the right-clicked row.
                Useful when debugging classifier coverage — the user
                sees the exact payee text + the row's full SPA-side
                shape including the new ADR-0031 hint fields. The
                legs are fetched on demand from the shared /legs cache
                (ADR-0080), so multi-leg transactions show every leg's
                amount + account binding across all accounts. */}
            {rawDataTarget !== null ? (
                <RawDataModal
                    target={rawDataTarget}
                    legs={rawDataLegs ?? []}
                    onClose={() => setRawDataTarget(null)}
                />
            ) : null}
        </MainArea>
        </TagColorsProvider>
    );
}
