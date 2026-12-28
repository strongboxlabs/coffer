import { useState } from 'react';
import { useNavigate, useParams, useSearch } from '@tanstack/react-router';

import { MainArea } from '@/components/ui/SidebarLayout';
import { useEffectiveLedger } from '@/components/useEffectiveLedger';
import { useHideRail } from '@/lib/shellChrome';
import type { SortState } from '@/lib/tableSort';
import { useLedgerRole } from '@/lib/useLedgerRole';
import type { SecurityPriceRow } from '@/lib/types';

import { PhoneFieldScope } from '../../phone/PhoneFieldScope';
import { StackedTabs, type StackedTab } from '../../phone/StackedTabs';
import { useWindowedList } from '../../phone/useWindowedList';
import { PhoneTitleBar } from '../../register/investment/phone/PhoneControls';
import type { SecurityTab } from '../../SecurityDetailPage';
import {
    NO_PRICE_FILTER, NO_TXN_FILTER, type PriceFilter, type PriceSortKey, type TxnFilter, type TxnSortKey,
} from '../securityTableModel';
import { EditSecuritySheet } from './EditSecuritySheet';
import { HoldingsTabPhone } from './HoldingsTabPhone';
import { PriceEditorSheet } from './PriceEditorSheet';
import { PricesTabPhone } from './PricesTabPhone';
import { PhoneLoading, PhoneReadError } from './securityPhoneParts';
import { SecurityHeroPhone } from './SecurityHeroPhone';
import { PRICES_NEWEST_FIRST, TXN_NEWEST_FIRST } from './securityTableFilters';
import { TransactionsTabPhone } from './TransactionsTabPhone';
import { useNoRateSheet } from './useNoRateSheet';
import { useSecurityReads } from './useSecurityReads';

/** A tab's count as the board draws it: the first page's total, grouped by thousands. */
const countText = (n: number | undefined): string | undefined => n?.toLocaleString('en-US');

/** What the sheet over the page is: the editor of the security, or of one price (null: a new one). */
type Sheet = { kind: 'edit' } | { kind: 'price'; row: SecurityPriceRow | null } | null;

/**
 * `/ledgers/:ledgerId/securities/:securityId` on a phone (ADR-0135): the desktop page's other
 * drawing over the same reads (`useSecurityReads`), figures (`securityHeroFigures`, the holdings
 * figures) and table rules (`securityTableModel`).
 *
 * What it draws: a title bar with a back chevron to the catalog and the crumb "Securities / FNDA"
 * (the ticker, else the name), and, for an editor, Edit at its right; the hero (name, asset class
 * and the five figures); the Holdings, Transactions and Prices tabs as one full-width stacked
 * control on `?tab=` (a tap replaces the entry, so Back leaves the page and does not walk the tabs;
 * Holdings is the bare path), with the desktop's counts under the labels: Transactions and Prices
 * carry the first page's total once it has landed, Holdings none; then the tab. The page is one
 * scrolling region, so the hero scrolls away and the tabs' windowed lists scroll with it.
 *
 * A viewer reads a security, its trades and its prices and edits none of them (the API refuses a
 * viewer every one): no Edit, no + Add price, and a price card opens nothing. An editor's two
 * sheets are `EditSecuritySheet` and `PriceEditorSheet`, which own their writes. Transactions and
 * Prices keep their filter and sort while another tab shows, as the desktop's do, because the page
 * holds them.
 */
export function SecurityPhone() {
    useHideRail();
    // The rail is what remembers the last ledger on the desktop, and it is not drawn here: the
    // same hook writes the memory, so a reload of the tab comes back to this ledger.
    useEffectiveLedger();
    const { ledgerId, securityId } = useParams({ strict: false }) as { ledgerId: string; securityId: string };
    const { canEdit } = useLedgerRole(ledgerId);
    const { detailQuery, txnsQuery, pricesQuery, txnRows, priceRows } = useSecurityReads(ledgerId, securityId);
    const detail = detailQuery.data;

    const search = useSearch({ strict: false }) as { tab?: SecurityTab };
    const tab: SecurityTab = search.tab ?? 'holdings';
    const navigate = useNavigate();
    // Holdings is the bare path, as on the desktop; a replace, so Back leaves the page.
    const selectTab = (next: string) =>
        void navigate({
            to: '.',
            search: next === 'transactions' || next === 'prices' ? { tab: next } : {},
            replace: true,
        });

    const { scrollParent, scrollRef } = useWindowedList();
    const { openNoRate, noRateSheet } = useNoRateSheet();
    const [sheet, setSheet] = useState<Sheet>(null);
    // The Transactions tab's filter and sort live here so they outlive a switch to another tab.
    const [txnFilter, setTxnFilter] = useState<TxnFilter>(NO_TXN_FILTER);
    const [txnSort, setTxnSort] = useState<SortState<TxnSortKey>>(TXN_NEWEST_FIRST);
    // So do the Prices tab's.
    const [priceFilter, setPriceFilter] = useState<PriceFilter>(NO_PRICE_FILTER);
    const [priceSort, setPriceSort] = useState<SortState<PriceSortKey>>(PRICES_NEWEST_FIRST);

    const tabs: StackedTab[] = [
        { id: 'holdings', label: 'Holdings' },
        { id: 'transactions', label: 'Transactions', count: countText(txnsQuery.data?.pages[0]?.totalCount) },
        { id: 'prices', label: 'Prices', count: countText(pricesQuery.data?.pages[0]?.totalCount) },
    ];

    const catalog = { to: '/ledgers/$ledgerId/securities', params: { ledgerId } } as const;

    return (
        <MainArea>
            <PhoneTitleBar
                ledgerId={ledgerId}
                ledgerName={null}
                accountName={detail ? (detail.ticker ?? detail.name) : 'Security'}
                trail={[{ label: 'Securities', to: catalog }]}
                backTo={catalog}
                trailing={canEdit && detail ? (
                    <button
                        type="button"
                        aria-haspopup="dialog"
                        onClick={() => setSheet({ kind: 'edit' })}
                        className="flex h-control-44px flex-none items-center rounded px-2.5 text-[0.9375rem] font-semibold text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    >
                        Edit
                    </button>
                ) : undefined}
                onSelect={null}
                onMore={null}
            />
            <div className="relative min-h-0 flex-1">
                <div
                    ref={scrollRef}
                    role="region"
                    aria-label="Security"
                    tabIndex={-1}
                    className="absolute inset-0 overflow-y-auto focus-visible:outline-none"
                >
                    <PhoneFieldScope>
                        {detailQuery.isPending ? (
                            <div className="px-4 pt-3"><PhoneLoading /></div>
                        ) : detailQuery.isError ? (
                            <div className="px-4 pt-3">
                                <PhoneReadError error={detailQuery.error} fallback="Could not load this security." />
                            </div>
                        ) : detail ? (
                            <>
                                <SecurityHeroPhone detail={detail} onNoRate={openNoRate} />
                                <div className="px-4 pt-3">
                                    <StackedTabs label="Security views" tabs={tabs} value={tab} onChange={selectTab} />
                                </div>
                                <div role="tabpanel" aria-label={tabs.find((t) => t.id === tab)?.label} className="px-4 pt-3">
                                    {tab === 'holdings' ? (
                                        <HoldingsTabPhone ledgerId={ledgerId} securityId={securityId} onNoRate={openNoRate} />
                                    ) : tab === 'transactions' ? (
                                        <TransactionsTabPhone
                                            ledgerId={ledgerId}
                                            rows={txnRows}
                                            total={txnsQuery.data?.pages[0]?.totalCount ?? 0}
                                            isPending={txnsQuery.isPending}
                                            isError={txnsQuery.isError}
                                            error={txnsQuery.error}
                                            loading={txnsQuery.hasNextPage || txnsQuery.isFetchingNextPage}
                                            onRetry={() => void txnsQuery.fetchNextPage()}
                                            filter={txnFilter}
                                            onFilter={setTxnFilter}
                                            sort={txnSort}
                                            onSort={setTxnSort}
                                            scrollParent={scrollParent}
                                        />
                                    ) : (
                                        <PricesTabPhone
                                            rows={priceRows}
                                            isPending={pricesQuery.isPending}
                                            isError={pricesQuery.isError}
                                            error={pricesQuery.error}
                                            loading={pricesQuery.hasNextPage || pricesQuery.isFetchingNextPage}
                                            onRetry={() => void pricesQuery.fetchNextPage()}
                                            onAdd={canEdit ? () => setSheet({ kind: 'price', row: null }) : undefined}
                                            onEdit={canEdit ? (row) => setSheet({ kind: 'price', row }) : undefined}
                                            filter={priceFilter}
                                            onFilter={setPriceFilter}
                                            sort={priceSort}
                                            onSort={setPriceSort}
                                            scrollParent={scrollParent}
                                        />
                                    )}
                                </div>
                            </>
                        ) : null}
                    </PhoneFieldScope>
                    <div aria-hidden className="h-fixed-40px" />
                </div>
            </div>

            {noRateSheet}

            {sheet?.kind === 'edit' ? (
                <EditSecuritySheet ledgerId={ledgerId} securityId={securityId} onClose={() => setSheet(null)} />
            ) : null}
            {sheet?.kind === 'price' ? (
                <PriceEditorSheet
                    ledgerId={ledgerId}
                    securityId={securityId}
                    price={sheet.row}
                    onClose={() => setSheet(null)}
                />
            ) : null}
        </MainArea>
    );
}
