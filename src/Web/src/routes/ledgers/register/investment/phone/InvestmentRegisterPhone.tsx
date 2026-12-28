import { useCallback, useMemo, useRef, useState } from 'react';
import { useParams } from '@tanstack/react-router';
import { CalendarDays, RefreshCw } from 'lucide-react';

import { TagColorsProvider } from '@/components/tags/TagColorsContext';
import type { ContextMenuItem } from '@/components/ui/ContextMenu';
import { MainArea } from '@/components/ui/SidebarLayout';
import { ToastProvider } from '@/components/ui/Toast';
import { counterpartyWords } from '@/lib/counterparty';
import { useHideRail } from '@/lib/shellChrome';
import type { InvestmentRow, RateUnavailable } from '@/lib/types';

import { ReminderEditorDialog } from '../../../reminders/ReminderEditorDialog';
import { RegisterPositionIndicator } from '../../RegisterPositionIndicator';
import { BulkEditDialog } from '../../shell/BulkEditDialog';
import { MoveToAccountDialog } from '../../shell/MoveToAccountDialog';
import { RawDataModal } from '../../shell/RawDataModal';
import { RegisterDeleteConfirm } from '../../shell/RegisterDeleteConfirm';
import { filterDimensionCount, patchedFilter } from '../../shell/registerFilterModel';
import { sortColumnLabel } from '../../shell/registerSort';
import { REGISTER_STATUS_VIEWS, statusCountFor } from '../../shell/registerStatus';
import type { SentinelRenderer } from '../../shell/registerSentinels';
import { RegisterStates } from '../../shell/RegisterStates';
import { RegisterVirtualList } from '../../shell/RegisterVirtualList';
import { syncFailureWords } from '../../shell/syncFailureWords';
import { useDebouncedSearch } from '../../shell/useDebouncedSearch';
import { rowActionsFor } from '../../shell/viewerRowActions';
import { investmentRowFacts, type InvestmentRowFactsCtx } from '../../strategies/investmentRowFacts';
import { InvestmentRegisterNotices } from '../InvestmentRegisterNotices';
import { displayRowId, displayRowPostedAt } from '../registerModel';
import { useInvestmentRegister } from '../useInvestmentRegister';
import { PhoneBulkBar } from './BulkBar';
import { DateThumb } from './DateThumb';
import { EditorSheetHost } from './EditorSheetHost';
import { FilterSheet } from './FilterSheet';
import { JumpSheet, MoreSheet, type MoreEntry } from './MoreSheets';
import { NewTransactionPill } from './NewTransactionPill';
import { PILL_END_SPACER } from './pillEndSpacer';
import { NoRateSheet } from './NoRate';
import { ControlRow, MatchChips, PhoneTitleBar, PinnedSearch, SearchField } from './PhoneControls';
import { PhoneSentinel } from './PhoneSentinel';
import { pillCoverage } from './pillCoverage';
import { HoldingsCards, PortfolioBarPhone } from './PortfolioPhone';
import { RowSheet } from './RowSheet';
import { SelectAllBar, SelectionTitleBar } from './SelectionChrome';
import { ShowSheet, SortSheet } from './ViewSheets';
import { TransactionCard } from './TransactionCard';
import { useClearOnInteraction } from './useClearOnInteraction';
import { useStableCallback } from './useStableCallback';

/** Which of the page's own sheets is open. The row's sheet and the raw-data dump are the
 *  register's dialog state (`contextMenu`, `rawDataTarget`), so they are not here. */
type Sheet = 'show' | 'sort' | 'filter' | 'more' | 'jump' | null;

/** A module constant, so the list's edges are not rebuilt on every render. */
const renderPhoneSentinel: SentinelRenderer = (text) => <PhoneSentinel text={text} />;

/**
 * The investment register on a phone. It is the desktop page's other drawing of the same
 * `useInvestmentRegister`: the reads, the view, filter, status and sort state, the window,
 * the arrival focus, the row menu, every write and the editor's session are the hook's,
 * and none of them is copied here. What it adds is the layout: a 56px title bar, a control
 * row, the portfolio bar and chips as the first things in the scrolled list, cards for
 * rows, and sheets for every choice the desktop makes in a popover or a menu.
 *
 * Writes are the same operations the desktop offers, reached differently. The status
 * glyph cycles the status. Select (or a hold on a card) starts selecting: a tap on a card
 * toggles it, the title bar counts the selection and its X leaves, and a docked bar offers
 * the desktop bar's actions (a refused one says why in a toast). The row's sheet offers the
 * row menu's items, and More offers Sync account. New transaction is a floating button;
 * New, Edit and Duplicate open the editor in a sheet. Every dialog the register opens is a
 * sheet.
 *
 * The rail is hidden for as long as it is on screen. There is no keyboard navigation: a
 * phone has no keys, so nothing here moves a focus cursor, and the one outline it draws
 * (an arrival's row, or the row whose sheet is open) is cleared by the next touch.
 */
export function InvestmentRegisterPhone() {
    return (
        <ToastProvider>
            <PhoneRegister />
        </ToastProvider>
    );
}

function PhoneRegister() {
    useHideRail();
    const { ledgerId, accountId } = useParams({ strict: false }) as {
        ledgerId: string;
        accountId: string;
    };
    const pillRef = useRef<HTMLDivElement>(null);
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
    } = useInvestmentRegister({
        ledgerId,
        accountId,
        conflictPlacement: 'sheet',
        // An arrived row is kept clear of the floating New transaction button.
        arrivalBottomInset: (scroller) => pillCoverage(scroller, pillRef.current),
    });
    const {
        selection,
        selectableRows,
        allVisibleSelected,
        someVisibleSelected,
        selectedCount,
        selectedSum,
        selectedSumCurrency,
        footerCounts,
        selectionHasReadOnly,
    } = selectionView;
    const { recovery, bulkEdit, syncAccountMutation } = actions;

    const [sheet, setSheet] = useState<Sheet>(null);
    const [searching, setSearching] = useState(false);
    const [selecting, setSelecting] = useState(false);
    const [noRate, setNoRate] = useState<readonly RateUnavailable[] | null>(null);
    const closeSheet = useCallback(() => setSheet(null), []);

    // Selecting ends with the X, and with a change of view: the rows it chose are not on
    // the Holdings view.
    const exitSelecting = () => {
        selection.clear();
        setSelecting(false);
    };
    const { toggleId } = selection;
    const onToggleSelected = useCallback(
        (txn: InvestmentRow) => toggleId(txn.headerId),
        [toggleId],
    );
    // A hold on a card starts selecting with that card chosen.
    const onLongPress = useCallback((txn: InvestmentRow) => {
        setSelecting(true);
        toggleId(txn.headerId);
    }, [toggleId]);
    const onCycleStatus = useStableCallback(cycleReconStatus);

    // Search is held in the box and reaches the filter after a pause, or at once on Enter.
    const search = useDebouncedSearch(filter, setFilter);

    // The outline an arrival drew ends with the next touch.
    const { focusedRowId, setFocusedRowId } = focus;
    const clearRing = useCallback(() => setFocusedRowId(null), [setFocusedRowId]);
    useClearOnInteraction(focusedRowId !== null, clearRing);

    const factsCtx = useMemo<InvestmentRowFactsCtx | null>(
        () => (currency === null
            ? null
            : { currency, accountPaths, systemCategoryIds: systemIds, today }),
        [currency, accountPaths, systemIds, today],
    );

    const activity = view === 'activity';
    const statusView = REGISTER_STATUS_VIEWS.find((v) => v.value === statusFilter);

    const moreEntries: MoreEntry[] = [];
    if (activity && indexBuckets.length >= 2) {
        moreEntries.push({
            id: 'jump',
            label: 'Jump to date',
            icon: <CalendarDays className="size-icon-lg" aria-hidden />,
            onSelect: () => setSheet('jump'),
        });
    }
    // Per-account sync, as on the desktop: only for an account bound to a feed connection.
    // The sheet stays open while it runs and closes when it succeeds; a failure is printed
    // in the sheet.
    if (canEdit
        && account?.isActive
        && account.feedConnectionId !== null
        && account.feedConnectionId !== undefined) {
        moreEntries.push({
            id: 'sync',
            label: 'Sync account',
            hint: 'Sync this account from SimpleFIN (also refreshes prices)',
            icon: <RefreshCw className="size-icon-lg" aria-hidden />,
            // The desktop's Sync account turns the same arrows while it runs.
            runningIcon: <RefreshCw className="size-icon-lg animate-spin" aria-hidden />,
            pending: syncAccountMutation.isPending,
            pendingLabel: 'Syncing…',
            onSelect: () => syncAccountMutation.mutate(undefined, { onSuccess: closeSheet }),
        });
    }
    const syncError = syncAccountMutation.isError ? syncFailureWords(syncAccountMutation.error) : null;
    const openMore = () => {
        syncAccountMutation.reset();
        setSheet('more');
    };

    const openRow = useCallback((txn: InvestmentRow) => {
        setContextMenu({ anchor: { x: 0, y: 0 }, target: txn });
    }, [setContextMenu]);

    // The row sheet's items: the row menu's own, in its order, gated as the desktop gates them.
    const rowItems = contextMenu !== null
        ? rowActionsFor(buildRowMenuItems(contextMenu.target), canEdit)
        : [];
    const chooseRowItem = (item: ContextMenuItem) => {
        closeContextMenu();
        item.onSelect();
    };

    const thumbBuckets = useMemo(
        () => (sort.dir === 'asc' ? [...indexBuckets].reverse() : [...indexBuckets]),
        [indexBuckets, sort.dir],
    );

    const closeSearch = () => setSearching(false);
    // Clearing empties the box as well as the filter: a pause still running on the box's
    // text would otherwise apply it after the person said clear. A filter that has no
    // search is left as it is, so nothing reloads for an edit that changed nothing.
    const clearSearch = () => {
        search.setSearchText('');
        const next = patchedFilter(filter, { search: undefined });
        if (next !== null) setFilter(next);
        setSearching(false);
    };

    // The floating New transaction pill, and the room the list keeps at its end for it.
    const showPill = canEdit && activity && !selecting && listLoaded && !editor.isEditing;

    return (
        // Tag names take their colour from here, as on the desktop page.
        <TagColorsProvider ledgerId={ledgerId}>
            <MainArea>
                {selecting ? (
                    <SelectionTitleBar
                        selectedCount={footerCounts.selected}
                        readOnlyCount={footerCounts.readOnly}
                        onExit={exitSelecting}
                    />
                ) : (
                    <PhoneTitleBar
                        ledgerId={ledgerId}
                        ledgerName={ledger?.name ?? null}
                        accountName={account?.name ?? null}
                        // Select needs loaded rows: a failed read of the list offers none.
                        onSelect={activity && listLoaded && !listError ? () => setSelecting(true) : null}
                        onMore={moreEntries.length > 0 ? openMore : null}
                    />
                )}

                {activity && searching && !selecting ? (
                    <SearchField
                        text={search.searchText}
                        onText={search.setSearchText}
                        onSubmit={() => {
                            search.applySearch();
                            closeSearch();
                        }}
                        onClear={clearSearch}
                        helper={`Search payee, memo, check #, ${counterpartyWords('category').noun.toLowerCase()}, or tag`}
                    />
                ) : null}
                {activity && !searching && !selecting ? (
                    <ControlRow
                        statusLabel={statusView?.label ?? 'All'}
                        statusCount={statusCountFor(statusCounts, statusFilter)}
                        sortLabel={sortColumnLabel(sort.column)}
                        sortArrow={sort.dir === 'asc' ? '↑' : '↓'}
                        searchApplied={filter.search !== undefined && filter.search !== ''}
                        filterCount={filterDimensionCount(filter)}
                        onShow={() => setSheet('show')}
                        onSort={() => setSheet('sort')}
                        onSearch={() => setSearching(true)}
                        onFilter={() => setSheet('filter')}
                    />
                ) : null}
                {activity && !searching && !selecting && filter.search ? (
                    <PinnedSearch
                        query={filter.search}
                        onEdit={() => setSearching(true)}
                        onClear={clearSearch}
                    />
                ) : null}

                {/* Pinned under the selection title, outside the scroll region, so it stays in reach. */}
                {activity && selecting && selectableRows.length > 0 ? (
                    <SelectAllBar
                        allSelected={allVisibleSelected}
                        someSelected={someVisibleSelected}
                        onToggleAll={() => selection.toggleAll()}
                    />
                ) : null}

                <div className="relative min-h-0 flex-1">
                    <div
                        ref={setScrollParent}
                        id="phone-register-scroll-region"
                        role="region"
                        aria-label="Transactions"
                        tabIndex={-1}
                        className="absolute inset-0 overflow-y-auto focus-visible:outline-none"
                    >
                        {isInvestment ? (
                            <PortfolioBarPhone
                                ledgerId={ledgerId}
                                accountId={accountId}
                                view={view}
                                onViewChange={(next) => {
                                    setSearching(false);
                                    if (next === 'holdings') exitSelecting();
                                    setView(next);
                                }}
                                onNoRate={setNoRate}
                            />
                        ) : null}

                        {activity ? (
                            <>
                                <MatchChips
                                    filter={filter}
                                    onChange={setFilter}
                                    accounts={accounts ?? []}
                                    securities={securities ?? []}
                                    currency={currency}
                                    resultCount={resultCount}
                                />
                                <RegisterStates
                                    initialLoaded={listLoaded}
                                    initialError={listError}
                                    isEmpty={isEmpty}
                                    filterActive={filterActive}
                                    emptyHint="Import a statement on the desktop layout, or wait for the next sync."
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
                                        renderSentinel={renderPhoneSentinel}
                                        endSpacer={showPill ? PILL_END_SPACER : undefined}
                                        renderRow={(_index, row) => {
                                            // The list renders only once the currency is known,
                                            // so this is never taken; every row is flat.
                                            if (factsCtx === null || row.kind !== 'txn') return null;
                                            const txn = row.txn;
                                            return (
                                                <TransactionCard
                                                    txn={txn}
                                                    ctx={factsCtx}
                                                    ringed={
                                                        focusedRowId === displayRowId(row)
                                                        || contextMenu?.target.id === txn.id
                                                    }
                                                    canEdit={canEdit}
                                                    selecting={selecting}
                                                    selected={selection.isSelected(txn.headerId, txn.createdAt)}
                                                    onOpen={openRow}
                                                    onToggleSelected={onToggleSelected}
                                                    onLongPress={onLongPress}
                                                    onCycleStatus={onCycleStatus}
                                                    onNoRate={setNoRate}
                                                />
                                            );
                                        }}
                                    />
                                </RegisterStates>
                            </>
                        ) : (
                            <HoldingsCards ledgerId={ledgerId} accountId={accountId} onNoRate={setNoRate} />
                        )}
                        {/* Room under the last card, for what floats over the list's foot: the
                            New transaction button, or the bulk bar while selecting. */}
                        <div aria-hidden className={selecting ? 'h-fixed-128px' : 'h-fixed-84px'} />
                    </div>

                    {activity && listLoaded ? (
                        sort.column === 'date' ? (
                            <DateThumb
                                buckets={thumbBuckets}
                                currentYearMonth={viewportYearMonth ?? currentYearMonth}
                                scrollParent={scrollParent}
                                onSeek={seekToBucket}
                            />
                        ) : (
                            <RegisterPositionIndicator position={register.position} variant="phone" />
                        )
                    ) : null}

                    {selecting ? (
                        <PhoneBulkBar
                            canEdit={canEdit}
                            selectedCount={footerCounts.selected}
                            selectedSum={selectedSum}
                            sumRateUnavailable={selection.summary?.rateUnavailable ?? []}
                            summaryError={selection.summaryError}
                            currency={selectedSumCurrency}
                            loading={register.loadingOlder || register.loadingNewer}
                            statusFilter={statusFilter}
                            allMode={selection.selection.kind === 'all'}
                            refused={selectionHasReadOnly}
                            statusPending={actions.bulkReconStatusMutation.isPending}
                            acceptPending={recovery.bulkApprovePending}
                            unhidePending={recovery.bulkUnhidePending}
                            onSetStatus={(status) => actions.bulkReconStatusMutation.mutate(status)}
                            onAccept={recovery.onBulkApprove}
                            onUnhide={recovery.onBulkUnhide}
                            onMove={recovery.openMoveDialog}
                            onDelete={() => setPendingDelete({ kind: 'bulk' })}
                            onEdit={bulkEdit.open}
                            onNoRate={setNoRate}
                        />
                    ) : null}
                    {showPill ? (
                        <NewTransactionPill onClick={editor.startCreate} wrapperRef={pillRef} />
                    ) : null}
                </div>

                {sheet === 'show' ? (
                    <ShowSheet
                        statusFilter={statusFilter}
                        statusCounts={statusCounts}
                        onPick={(next) => {
                            setStatusFilter(next);
                            closeSheet();
                        }}
                        onClose={closeSheet}
                    />
                ) : null}
                {sheet === 'sort' ? (
                    <SortSheet
                        sort={sort}
                        onPick={(next) => {
                            setSort(next);
                            closeSheet();
                        }}
                        onClose={closeSheet}
                    />
                ) : null}
                {sheet === 'filter' ? (
                    <FilterSheet
                        filter={filter}
                        onChange={setFilter}
                        accounts={accounts ?? []}
                        tags={tags ?? []}
                        securities={securities ?? []}
                        currency={currency}
                        resultCount={filterActive ? resultCount : null}
                        onClose={closeSheet}
                    />
                ) : null}
                {sheet === 'more' ? (
                    <MoreSheet
                        title={account?.name ?? 'Account'}
                        entries={moreEntries}
                        error={syncError}
                        onClose={closeSheet}
                    />
                ) : null}
                {sheet === 'jump' ? (
                    <JumpSheet buckets={indexBuckets} onSeek={seekToBucket} onClose={closeSheet} />
                ) : null}

                {contextMenu !== null && factsCtx !== null ? (
                    <RowSheet
                        txn={contextMenu.target}
                        facts={investmentRowFacts(contextMenu.target, factsCtx)}
                        items={rowItems}
                        onChoose={chooseRowItem}
                        onClose={closeContextMenu}
                    />
                ) : null}
                {rawDataTarget !== null ? (
                    <RawDataModal
                        target={rawDataTarget}
                        legs={rawDataLegs ?? []}
                        placement="sheet"
                        onClose={() => setRawDataTarget(null)}
                    />
                ) : null}
                {noRate !== null ? <NoRateSheet missing={noRate} onClose={() => setNoRate(null)} /> : null}

                <MoveToAccountDialog
                    open={recovery.moveDialogOpen}
                    placement="sheet"
                    accounts={accounts ?? []}
                    sourceAccountId={accountId}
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
                    placement="sheet"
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
                <RegisterDeleteConfirm
                    placement="sheet"
                    pending={pendingDelete}
                    selectedCount={selectedCount}
                    allMode={selection.selection.kind === 'all'}
                    isConfirming={
                        pendingDelete?.kind === 'single'
                            ? actions.deleteMutation.isPending
                            : actions.bulkDeleteMutation.isPending
                    }
                    onConfirmSingle={(target) => actions.deleteMutation.mutate(target)}
                    onConfirmBulk={() => actions.bulkDeleteMutation.mutate()}
                    onCancel={() => setPendingDelete(null)}
                />
                <InvestmentRegisterNotices actions={actions} placement="sheet" />

                {/* The series editor draws itself for the layout: on a phone, its own full-height sheet. */}
                {editor.reminder !== null ? (
                    <ReminderEditorDialog
                        ledgerId={ledgerId}
                        reminderId={null}
                        fromInvestmentTransaction={editor.reminder}
                        onClose={editor.clearReminder}
                        onSaved={editor.clearReminder}
                    />
                ) : null}

                {account !== undefined && account !== null ? (
                    <EditorSheetHost
                        ledgerId={ledgerId}
                        accountId={accountId}
                        accounts={accounts ?? []}
                        isTradeCommission={account.isTradeCommission}
                        editor={editor}
                    />
                ) : null}

                {/* Last, so it is drawn over the editor sheet whose save it answers. */}
                {conflicts.dialog}
            </MainArea>
        </TagColorsProvider>
    );
}
