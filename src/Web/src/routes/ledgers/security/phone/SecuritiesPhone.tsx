import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from '@tanstack/react-router';

import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import { EmptyState } from '@/components/ui/EmptyState';
import { Input } from '@/components/ui/Input';
import { MainArea } from '@/components/ui/SidebarLayout';
import { useEffectiveLedger } from '@/components/useEffectiveLedger';
import { cn } from '@/lib/cn';
import { errorMessage } from '@/lib/errorMessage';
import { useHideRail } from '@/lib/shellChrome';
import { sortRows, type SortState } from '@/lib/tableSort';
import { useLedgerRole } from '@/lib/useLedgerRole';
import type { SecuritySummary } from '@/lib/types';

import { GoToMenu } from '../../phone/GoToMenu';
import { PhoneFieldScope } from '../../phone/PhoneFieldScope';
import { WindowedList, useWindowedList } from '../../phone/useWindowedList';
import { AddSecuritySheet } from '../../register/investment/phone/editor/AddSecuritySheet';
import { PhoneTitleBar } from '../../register/investment/phone/PhoneControls';
import { SortSheet, type SortSheetState } from '../../register/investment/phone/ViewSheets';
import {
    DEFAULT_CATALOG_SORT, catalogSortValue, emptyCatalogWords, useSecurityCatalog, type CatalogSort,
} from '../useSecurityCatalog';
import { CatalogCard } from './CatalogCard';
import { SortControl } from './SecurityControls';
import { PhoneLoading } from './securityPhoneParts';

/** The catalog's sortable columns, in the order the desktop's headers run, in the desktop's words. */
const COLUMNS: readonly CatalogSort[] = ['ticker', 'cusip', 'name', 'assetClass', 'quantity', 'price', 'amount'];

const COLUMN_LABEL: Readonly<Record<CatalogSort, string>> = {
    ticker: 'Ticker',
    cusip: 'CUSIP',
    name: 'Name',
    assetClass: 'Asset class',
    quantity: 'Total qty',
    price: 'Latest price',
    amount: 'Amount',
};

/** A figure's column starts largest first, a text column A to Z, as the desktop's headers do. */
const firstDir = (column: CatalogSort): 'asc' | 'desc' =>
    column === 'quantity' || column === 'price' || column === 'amount' ? 'desc' : 'asc';

/**
 * `/ledgers/:ledgerId/securities` on a phone (ADR-0135): the desktop catalog's other drawing over
 * the same hook (`useSecurityCatalog`: the server search, the "Show inactive securities" box, the
 * on-demand price refresh and the words around them) and the same figures (`catalogCardFigures`).
 *
 * What it draws: the Menu button and "Securities"; for an editor, Refresh prices at 48px with the
 * outcome line or the red failure line under it; the search; the Show inactive securities row with
 * the count ("4 of 5 securities"); a Sort button that opens the generalised sort sheet over the
 * desktop's seven columns, Amount descending until changed; one three-line card per security, each
 * a link to its page, windowed against the page's one scroll container; and, for an editor, the
 * floating "+ Add security" pill, which opens the shipped `AddSecuritySheet` and then goes to the
 * new security as the desktop does. The states are the desktop's: loading, the failed read, and
 * the three empty wordings.
 *
 * A viewer reads the catalog and changes nothing in it: no Refresh prices, no Add security (the
 * API refuses a viewer both).
 */
export function SecuritiesPhone() {
    useHideRail();
    // The rail is what remembers the last ledger on the desktop, and it is not drawn here: the
    // same hook writes the memory, so a reload of the tab comes back to this ledger.
    useEffectiveLedger();
    const { ledgerId } = useParams({ strict: false }) as { ledgerId: string };
    const navigate = useNavigate();
    const queryClient = useQueryClient();
    const { canEdit } = useLedgerRole(ledgerId);
    const catalog = useSecurityCatalog(ledgerId);
    const { search, setSearch, showInactive, setShowInactive, securitiesQuery, all, rows } = catalog;
    const { scrollParent, scrollRef } = useWindowedList();

    // Until a column is chosen, the Ledger Hub's Securities-section order (market value descending),
    // so a reader bouncing between the hub and the catalog sees the same sequence.
    const [sort, setSort] = useState<SortState<CatalogSort>>(DEFAULT_CATALOG_SORT);
    const [sortOpen, setSortOpen] = useState(false);
    const [addOpen, setAddOpen] = useState(false);

    const sorted = useMemo(
        () => sortRows<SecuritySummary, CatalogSort>(
            [...(rows ?? [])].sort((a, b) => a.name.localeCompare(b.name)),
            sort,
            catalogSortValue,
        ),
        [rows, sort],
    );
    const empty = emptyCatalogWords({ search, all, canEdit });
    const sheetSort: SortSheetState<CatalogSort> = { column: sort.key, dir: sort.dir };

    return (
        <MainArea>
            <PhoneTitleBar
                ledgerId={ledgerId}
                ledgerName={null}
                accountName="Securities"
                leading={<GoToMenu />}
                onSelect={null}
                onMore={null}
            />
            <div className="relative min-h-0 flex-1">
                <div
                    ref={scrollRef}
                    role="region"
                    aria-label="Securities"
                    tabIndex={-1}
                    className="absolute inset-0 overflow-y-auto focus-visible:outline-none"
                >
                    <PhoneFieldScope>
                        <div className="space-y-2 px-4 pt-3">
                            {canEdit ? (
                                <Button
                                    type="button"
                                    variant="secondary"
                                    size="touch"
                                    className="w-full"
                                    onClick={catalog.refresh}
                                    pending={catalog.isRefreshing}
                                    pendingLabel="Refreshing…"
                                >
                                    Refresh prices
                                </Button>
                            ) : null}

                            {catalog.refreshLine?.failed ? (
                                <p role="alert" className="text-[0.8125rem] text-state-danger">
                                    {catalog.refreshLine.text}
                                </p>
                            ) : catalog.refreshLine ? (
                                <p className="text-[0.8125rem] text-text-muted">{catalog.refreshLine.text}</p>
                            ) : null}

                            <Input
                                type="search"
                                aria-label="Search securities"
                                placeholder="Search by ticker, CUSIP, or name…"
                                value={search}
                                onChange={(e) => setSearch(e.target.value)}
                            />
                            <div className="flex items-center justify-between gap-3">
                                <Checkbox
                                    boxSize="lg"
                                    label="Show inactive securities"
                                    checked={showInactive}
                                    onChange={(e) => setShowInactive(e.target.checked)}
                                    wrapperClassName="min-h-control-44px min-w-0 gap-3 text-[0.9375rem] text-text"
                                />
                                <span className="flex-none font-mono text-[0.8125rem] tabular-nums text-text-muted">
                                    {catalog.countText}
                                </span>
                            </div>
                            {sorted.length > 0 ? (
                                <div className="flex">
                                    <SortControl column={COLUMN_LABEL[sort.key]} dir={sort.dir} onClick={() => setSortOpen(true)} />
                                </div>
                            ) : null}
                        </div>

                        <div className={cn(sorted.length > 0 ? 'pt-3' : 'px-4 pt-3')}>
                            {securitiesQuery.isError ? (
                                <div className={cn('mb-2 rounded border border-state-danger/40 bg-state-danger-soft px-3 py-2.5', sorted.length > 0 && 'mx-4')}>
                                    <p role="alert" className="text-sm text-state-danger">
                                        {errorMessage(securitiesQuery.error, 'Could not load securities.')}
                                    </p>
                                </div>
                            ) : null}
                            {securitiesQuery.isError && !rows ? null : securitiesQuery.isPending ? (
                                <PhoneLoading />
                            ) : sorted.length === 0 ? (
                                <EmptyState message={empty.message} hint={empty.hint} />
                            ) : (
                                <WindowedList
                                    rows={sorted}
                                    getRowKey={(s) => s.id}
                                    renderRow={(s) => (
                                        <div className="px-4 pb-2">
                                            <CatalogCard ledgerId={ledgerId} security={s} />
                                        </div>
                                    )}
                                    scrollParent={scrollParent}
                                />
                            )}
                        </div>
                    </PhoneFieldScope>
                    {/* The end spacer, so the last card clears the floating pill. */}
                    <div aria-hidden className="h-fixed-96px" />
                </div>

                {canEdit ? (
                    <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 pb-safe">
                        <div className="flex px-4 pb-fixed-12px">
                            <Button
                                type="button"
                                size="touch"
                                onClick={() => setAddOpen(true)}
                                className="pointer-events-auto ml-auto rounded-full text-[0.9375rem] shadow-xl"
                            >
                                <span aria-hidden>+</span>
                                Add security
                            </Button>
                        </div>
                    </div>
                ) : null}
            </div>

            {sortOpen ? (
                <SortSheet
                    sort={sheetSort}
                    columns={COLUMNS}
                    labelOf={(c) => COLUMN_LABEL[c]}
                    firstDir={firstDir}
                    onPick={(next) => {
                        setSort({ key: next.column, dir: next.dir });
                        setSortOpen(false);
                    }}
                    onClose={() => setSortOpen(false)}
                />
            ) : null}

            {addOpen ? (
                <AddSecuritySheet
                    ledgerId={ledgerId}
                    onClose={() => setAddOpen(false)}
                    onCreated={(newId) => {
                        setAddOpen(false);
                        // So the catalog refetches with the new row in it.
                        void queryClient.invalidateQueries({ queryKey: ['securities', ledgerId] });
                        void navigate({
                            to: '/ledgers/$ledgerId/securities/$securityId',
                            params: { ledgerId, securityId: newId },
                        });
                    }}
                />
            ) : null}
        </MainArea>
    );
}
