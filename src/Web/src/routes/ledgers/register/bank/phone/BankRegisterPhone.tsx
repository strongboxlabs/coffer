import { useCallback, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from '@tanstack/react-router';
import { CalendarClock, CalendarDays, RefreshCw } from 'lucide-react';

import { TagColorsProvider } from '@/components/tags/TagColorsContext';
import { useEffectiveLedger } from '@/components/useEffectiveLedger';
import type { ContextMenuItem } from '@/components/ui/ContextMenu';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { MainArea } from '@/components/ui/SidebarLayout';
import { ToastProvider } from '@/components/ui/Toast';
import { counterpartyWords, type CounterpartyKind } from '@/lib/counterparty';
import { useHideRail } from '@/lib/shellChrome';
import type { BankRow, RateUnavailable } from '@/lib/types';

import { ReminderEditorDialog } from '../../../reminders/ReminderEditorDialog';
import { RegisterPositionIndicator } from '../../RegisterPositionIndicator';
import { BulkEditDialog } from '../../shell/BulkEditDialog';
import { BANK_BULK_REFUSALS } from '../../shell/bulkRefusals';
import { bulkEditEntries } from '../../shell/bulkEditEntries';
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
import { bankRowFacts, type BankRowFactsCtx } from '../../strategies/bankRowFacts';
import { PhoneBulkBar } from '../../investment/phone/BulkBar';
import { DateThumb } from '../../investment/phone/DateThumb';
import { FilterSheet } from '../../investment/phone/FilterSheet';
import { JumpSheet, type MoreEntry } from '../../investment/phone/MoreSheets';
import { NewTransactionPill } from '../../investment/phone/NewTransactionPill';
import { PILL_END_SPACER } from '../../investment/phone/pillEndSpacer';
import { NoRateSheet } from '../../investment/phone/NoRate';
import {
    ControlRow,
    MatchChips,
    PhoneTitleBar,
    PinnedSearch,
    SearchField,
} from '../../investment/phone/PhoneControls';
import { PhoneSentinel } from '../../investment/phone/PhoneSentinel';
import { pillCoverage } from '../../investment/phone/pillCoverage';
import { SelectAllBar, SelectionTitleBar } from '../../investment/phone/SelectionChrome';
import { useClearOnInteraction } from '../../investment/phone/useClearOnInteraction';
import { useStableCallback } from '../../investment/phone/useStableCallback';
import { ShowSheet, SortSheet } from '../../investment/phone/ViewSheets';
import { displayRowId, displayRowPostedAt, splitParentRow } from '../bankRegisterModel';
import { useBankRegister } from '../useBankRegister';
import { BankEditorSheetHost } from './BankEditorSheetHost';
import { BankMoreSheet } from './BankMoreSheet';
import { BankRowSheet } from './BankRowSheet';
import { BankSplitLineCard, BankSplitParentCard, BankTransactionCard } from './BankTransactionCard';

/** Which of the page's own sheets is open. The row's sheet and the raw-data dump are the
 *  register's dialog state (`contextMenu`, `rawDataTarget`), so they are not here. */
type Sheet = 'show' | 'sort' | 'filter' | 'more' | 'jump' | null;

/** A module constant, so the list's edges are not rebuilt on every render. */
const renderPhoneSentinel: SentinelRenderer = (text) => <PhoneSentinel text={text} />;

/**
 * The bank register on a phone, for every account type the bank register serves: bank,
 * credit card, cash, asset, liability, loan and category. It is the desktop page's other
 * drawing of the same `useBankRegister`: the reads, the view, filter, status and sort
 * state, the window, the arrival focus, the row menu, every write and the editor's session
 * are the hook's, and none of them is copied here. What it adds is the layout: a 56px title
 * bar, a control row, cards for rows (a split is a parent card with its lines nested under
 * it), and sheets for every choice the desktop makes in a popover or a menu.
 *
 * Writes are the same operations the desktop offers, reached differently. The status glyph
 * cycles the status. Select (or a hold on a card) starts selecting: a tap on a card toggles
 * it, the title bar counts the selection and its X leaves, and a docked bar offers the
 * desktop bar's actions (a refused one says why in a toast). The row's sheet offers the row
 * menu's items, and More offers Jump to date, Loan schedule, Sync account and, on a category
 * with sub-categories, the Include sub-categories switch. Every dialog the register opens
 * is a sheet.
 *
 * New transaction, Edit and Duplicate open the editor's sheet (`BankEditorSheetHost`) over the
 * register, through the hook's editor session, so a save is the desktop row's own write. A
 * stale-version refusal opens the register's conflict dialog as a sheet over it.
 *
 * Create reminder opens the series editor (`ReminderEditorDialog`, its phone sheet on this layout)
 * seeded from the row, through the same editor session.
 */
export function BankRegisterPhone() {
    return (
        <ToastProvider>
            <PhoneRegister />
        </ToastProvider>
    );
}

function PhoneRegister() {
    useHideRail();
    // The rail is what remembers the last ledger on the desktop, and it is not drawn here: the
    // same hook writes the memory, so a reload of the tab comes back to this ledger.
    useEffectiveLedger();
    const { ledgerId, accountId } = useParams({ strict: false }) as {
        ledgerId: string;
        accountId: string;
    };
    const navigate = useNavigate();
    const pillRef = useRef<HTMLDivElement>(null);
    const {
        ledger,
        canEdit,
        account,
        currency,
        isCategory,
        hasSubcategories,
        categoryTrail,
        subtreeIncluded,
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
        setViewportYearMonth,
        viewportYearMonth,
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
    } = useBankRegister({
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

    // A category's register faces money accounts, so its counterparty column, chips, filter
    // and sort name the other account, not a category.
    const counterpartyKind: CounterpartyKind = isCategory ? 'account' : 'category';

    const exitSelecting = () => {
        selection.clear();
        setSelecting(false);
    };
    const { toggleId } = selection;
    const onToggleSelected = useCallback((row: BankRow) => toggleId(row.headerId), [toggleId]);
    // A hold on a card starts selecting with that card chosen.
    const onLongPress = useCallback((row: BankRow) => {
        setSelecting(true);
        toggleId(row.headerId);
    }, [toggleId]);
    const onCycleStatus = useStableCallback(cycleReconStatus);
    const onToggleExpanded = useStableCallback(toggleGroupExpanded);

    // Search is held in the box and reaches the filter after a pause, or at once on Enter.
    const search = useDebouncedSearch(filter, handleFilterChange);

    // The outline an arrival drew ends with the next touch.
    const { focusedRowId, setFocusedRowId } = focus;
    const clearRing = useCallback(() => setFocusedRowId(null), [setFocusedRowId]);
    useClearOnInteraction(focusedRowId !== null, clearRing);

    const factsCtx = useMemo<BankRowFactsCtx | null>(
        () => (currency === null
            ? null
            : {
                accountPaths,
                systemCategoryIds: systemIds,
                rollupRootId: subtreeIncluded && isCategory ? accountId : null,
                today,
                canEdit,
            }),
        [currency, accountPaths, systemIds, subtreeIncluded, isCategory, accountId, today, canEdit],
    );

    const statusView = REGISTER_STATUS_VIEWS.find((v) => v.value === statusFilter);

    const moreEntries: MoreEntry[] = [];
    if (indexBuckets.length >= 2) {
        moreEntries.push({
            id: 'jump',
            label: 'Jump to date',
            icon: <CalendarDays className="size-icon-lg" aria-hidden />,
            onSelect: () => setSheet('jump'),
        });
    }
    // A loan's payments still to come: its Loan schedule report. Reading it writes nothing,
    // so every reader is offered it.
    if (account?.accountType === 'loan') {
        moreEntries.push({
            id: 'loan-schedule',
            label: 'Loan schedule',
            hint: 'This loan\'s payments still to come, and when it is paid off',
            icon: <CalendarClock className="size-icon-lg" aria-hidden />,
            onSelect: () => {
                void navigate({
                    to: '/ledgers/$ledgerId/reports/view',
                    params: { ledgerId },
                    search: { kind: 'loan-schedule', loanAccountId: accountId },
                });
            },
        });
    }
    // Per-account sync, as on the desktop: only for an active account bound to a feed
    // connection. The sheet stays open while it runs and closes when it succeeds; a failure
    // is printed in the sheet.
    if (canEdit
        && account?.isActive
        && account.feedConnectionId !== null
        && account.feedConnectionId !== undefined) {
        moreEntries.push({
            id: 'sync',
            label: 'Sync account',
            hint: 'Sync this account from SimpleFIN',
            icon: <RefreshCw className="size-icon-lg" aria-hidden />,
            // The desktop's Sync account turns the same arrows while it runs.
            runningIcon: <RefreshCw className="size-icon-lg animate-spin" aria-hidden />,
            pending: syncAccountMutation.isPending,
            pendingLabel: 'Syncing…',
            onSelect: () => syncAccountMutation.mutate(undefined, { onSuccess: closeSheet }),
        });
    }
    const syncError = syncAccountMutation.isError ? syncFailureWords(syncAccountMutation.error) : null;
    const subcategoryScope = isCategory && hasSubcategories;
    const openMore = () => {
        syncAccountMutation.reset();
        setSheet('more');
    };
    // The sheet's title is the account; on a category, the whole trail down to it.
    const moreTitle = categoryTrail !== null
        ? [ledger?.name ?? 'Ledger', 'Categories', ...categoryTrail.map((a) => a.name), account?.name ?? 'Category']
            .join(' / ')
        : account?.name ?? 'Account';

    // What a tap on a card opens: the row's own sheet. A split's parent opens the
    // transaction's (its legs go with it, as on the desktop); one of its lines opens the
    // line's, which offers Show other side only.
    const openRow = useCallback((txn: BankRow) => {
        setContextMenu({ anchor: { x: 0, y: 0 }, target: txn });
    }, [setContextMenu]);
    const openParent = useCallback((legs: readonly BankRow[]) => {
        const canonical = legs[0]!;
        setContextMenu({
            anchor: { x: 0, y: 0 },
            target: canonical,
            originatingSplit: !canonical.isReadOnly,
            splitLegs: legs,
        });
    }, [setContextMenu]);
    const openLine = useCallback((leg: BankRow) => {
        setContextMenu({ anchor: { x: 0, y: 0 }, target: leg, splitLine: true });
    }, [setContextMenu]);

    // The row sheet's items: the row menu's own, in its order, gated as the desktop gates them.
    const rowItems = contextMenu !== null
        ? rowActionsFor(buildRowMenuItems(contextMenu), canEdit)
        : [];
    const chooseRowItem = (item: ContextMenuItem) => {
        closeContextMenu();
        item.onSelect();
    };
    const rowSheetFacts = contextMenu !== null && factsCtx !== null
        ? bankRowFacts(
            contextMenu.splitLegs !== undefined
                ? splitParentRow(contextMenu.splitLegs)
                : contextMenu.target,
            factsCtx,
        )
        : null;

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
        if (next !== null) handleFilterChange(next);
        setSearching(false);
    };

    // The floating New transaction pill, and the room the list keeps at its end for it.
    const showPill = canEdit && !isCategory && !selecting && listLoaded && !editor.isEditing;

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
                        crumb={isCategory ? 'categories' : 'ledger'}
                        // Select needs loaded rows: a failed read of the list offers none.
                        onSelect={listLoaded && !listError ? () => setSelecting(true) : null}
                        onMore={moreEntries.length > 0 || subcategoryScope ? openMore : null}
                    />
                )}

                {searching && !selecting ? (
                    <SearchField
                        text={search.searchText}
                        onText={search.setSearchText}
                        onSubmit={() => {
                            search.applySearch();
                            closeSearch();
                        }}
                        onClear={clearSearch}
                        helper={`Search payee, memo, check #, ${counterpartyWords(counterpartyKind).noun.toLowerCase()}, or tag`}
                    />
                ) : null}
                {!searching && !selecting ? (
                    <ControlRow
                        statusLabel={statusView?.label ?? 'All'}
                        statusCount={statusCountFor(statusCounts, statusFilter)}
                        sortLabel={sortColumnLabel(sort.column, counterpartyKind)}
                        sortArrow={sort.dir === 'asc' ? '↑' : '↓'}
                        searchApplied={filter.search !== undefined && filter.search !== ''}
                        filterCount={filterDimensionCount(filter)}
                        onShow={() => setSheet('show')}
                        onSort={() => setSheet('sort')}
                        onSearch={() => setSearching(true)}
                        onFilter={() => setSheet('filter')}
                    />
                ) : null}
                {!searching && !selecting && filter.search ? (
                    <PinnedSearch
                        query={filter.search}
                        onEdit={() => setSearching(true)}
                        onClear={clearSearch}
                    />
                ) : null}

                {/* Pinned under the selection title, outside the scroll region, so it stays in reach. */}
                {selecting && selectableRows.length > 0 ? (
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
                        <MatchChips
                            filter={filter}
                            onChange={handleFilterChange}
                            accounts={accounts ?? []}
                            counterpartyKind={counterpartyKind}
                            currency={isCategory ? null : currency}
                            resultCount={resultCount}
                        />
                        <RegisterStates
                            initialLoaded={listLoaded}
                            initialError={listError}
                            isEmpty={isEmpty}
                            filterActive={filterActive}
                            isCategory={isCategory}
                            hasSubcategories={hasSubcategories}
                            subtreeIncluded={filter.includeSubcategories === true}
                            onIncludeSubcategories={() =>
                                handleFilterChange({ ...filter, includeSubcategories: true })}
                            emptyHint="Import a statement on the desktop layout, or wait for the next sync."
                            size="touch"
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
                                    // The list renders only once the currency is known, so
                                    // this is never taken.
                                    if (factsCtx === null) return null;
                                    const menuTarget = contextMenu?.target;
                                    if (row.kind === 'split-parent') {
                                        const canonical = row.legs[0]!;
                                        return (
                                            <BankSplitParentCard
                                                groupId={row.groupId}
                                                legs={row.legs}
                                                expanded={row.expanded}
                                                ctx={factsCtx}
                                                ringed={
                                                    focusedRowId === displayRowId(row)
                                                    || (contextMenu?.splitLegs !== undefined
                                                        && menuTarget?.id === canonical.id)
                                                }
                                                selecting={selecting}
                                                selected={selection.isSelected(
                                                    canonical.headerId,
                                                    canonical.createdAt,
                                                )}
                                                onOpen={openParent}
                                                onToggleSelected={onToggleSelected}
                                                onLongPress={onLongPress}
                                                onToggleExpanded={onToggleExpanded}
                                                onCycleStatus={onCycleStatus}
                                                onNoRate={setNoRate}
                                            />
                                        );
                                    }
                                    if (row.kind === 'split-leg') {
                                        return (
                                            <BankSplitLineCard
                                                leg={row.leg}
                                                ctx={factsCtx}
                                                ringed={
                                                    focusedRowId === displayRowId(row)
                                                    || (contextMenu?.splitLine === true
                                                        && menuTarget?.id === row.leg.id)
                                                }
                                                selecting={selecting}
                                                onOpen={openLine}
                                            />
                                        );
                                    }
                                    const txn = row.txn;
                                    return (
                                        <BankTransactionCard
                                            txn={txn}
                                            ctx={factsCtx}
                                            ringed={
                                                focusedRowId === displayRowId(row)
                                                || (contextMenu !== null
                                                    && contextMenu.splitLegs === undefined
                                                    && contextMenu.splitLine !== true
                                                    && menuTarget?.id === txn.id)
                                            }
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
                        {/* Room under the last card, for what floats over the list's foot: the
                            New transaction button, or the bulk bar while selecting. */}
                        <div aria-hidden className={selecting ? 'h-fixed-128px' : 'h-fixed-84px'} />
                    </div>

                    {listLoaded ? (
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
                            moveRefused={moveRefusal !== null}
                            refusals={BANK_BULK_REFUSALS}
                            moveLabel={isCategory ? 'Move to category…' : 'Move to account…'}
                            editEntries={bulkEditEntries(!isCategory)}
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
                        investment={false}
                        counterpartyKind={counterpartyKind}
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
                        onChange={handleFilterChange}
                        accounts={accounts ?? []}
                        tags={tags ?? []}
                        counterpartyKind={counterpartyKind}
                        currency={isCategory ? null : currency}
                        resultCount={filterActive ? resultCount : null}
                        onClose={closeSheet}
                    />
                ) : null}
                {sheet === 'more' ? (
                    <BankMoreSheet
                        title={moreTitle}
                        entries={moreEntries}
                        subcategories={subcategoryScope
                            ? {
                                included: filter.includeSubcategories === true,
                                onChange: (included) =>
                                    handleFilterChange({ ...filter, includeSubcategories: included }),
                            }
                            : undefined}
                        error={syncError}
                        onClose={closeSheet}
                    />
                ) : null}
                {sheet === 'jump' ? (
                    <JumpSheet buckets={indexBuckets} onSeek={seekToBucket} onClose={closeSheet} />
                ) : null}

                {contextMenu !== null && rowSheetFacts !== null ? (
                    <BankRowSheet
                        facts={rowSheetFacts}
                        splitCount={contextMenu.splitLegs?.length}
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
                {actions.deleteError !== null ? (
                    <ConfirmDialog
                        open
                        title="Couldn't delete this row"
                        body={actions.deleteError}
                        confirmLabel="OK"
                        variant="neutral"
                        placement="sheet"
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
                        placement="sheet"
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
                        placement="sheet"
                        onConfirm={recovery.dismissAcceptNotice}
                        onCancel={recovery.dismissAcceptNotice}
                    />
                ) : null}

                {/* New, Edit and Duplicate: the editor's own full-height sheet over the register. */}
                <BankEditorSheetHost
                    ledgerId={ledgerId}
                    accountId={accountId}
                    accounts={accounts}
                    accountPaths={accountPaths}
                    payees={payees}
                    currency={currency}
                    isCategory={isCategory}
                    displayRows={displayRows}
                    editor={editor}
                    patchPending={actions.patchMutation.isPending}
                    createPending={actions.createMutation.isPending}
                />

                {/* Create reminder: the series editor, seeded from the row, which is its own sheet on this layout. */}
                {editor.reminderFrom !== null ? (
                    <ReminderEditorDialog
                        ledgerId={ledgerId}
                        reminderId={null}
                        fromTransaction={editor.reminderFrom}
                        onClose={editor.clearReminder}
                        onSaved={editor.clearReminder}
                    />
                ) : null}

                {/* Last, so it is drawn over the editor sheet whose save it answers. */}
                {conflicts.dialog}
            </MainArea>
        </TagColorsProvider>
    );
}
