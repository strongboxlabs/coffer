import { useMemo, useState } from 'react';
import { Link } from '@tanstack/react-router';

import { Chip } from '@/components/ui/Chip';
import { EmptyState } from '@/components/ui/EmptyState';
import { cn } from '@/lib/cn';
import { formatLedgerDate as formatDate } from '@/lib/dates';
import { formatCurrency, formatPrice, formatQuantity } from '@/lib/money';
import { sortRows, type SortState } from '@/lib/tableSort';
import type { SecurityTransaction } from '@/lib/types';

import { WindowedList } from '../../phone/useWindowedList';
import { TableFilterSheet } from '../../phone/TableFilterSheet';
import { tableFilterCount } from '../../phone/tableFilterModel';
import { formatInvestmentAction } from '../../register/strategies/investmentStrategy';
import { SortSheet } from '../../register/investment/phone/ViewSheets';
import {
    hasDates, rowsSummary, filterTransactions, txnSortValue, type TxnFilter, type TxnSortKey,
} from '../securityTableModel';
import { FilterControl, SortControl } from './SecurityControls';
import {
    CardFrame, LoadingMore, PagingError, PhoneLoading, PhoneReadError,
} from './securityPhoneParts';
import {
    ACCOUNTS_LIST, ACTIONS_LIST, txnFilterFromValue, txnFilterToValue,
} from './securityTableFilters';

const DASH = '—';

/** The columns the Sort sheet offers, in the order and words of the desktop's table heads. */
const COLUMNS: readonly TxnSortKey[] = ['date', 'account', 'action', 'quantity', 'price', 'amount'];

const COLUMN_LABEL: Readonly<Record<TxnSortKey, string>> = {
    date: 'Date',
    account: 'Account',
    action: 'Action',
    quantity: 'Qty',
    price: 'Price',
    amount: 'Amount',
};

/** Dates and figures start newest or largest first, text A to Z, as the desktop's heads do. */
const firstDir = (column: TxnSortKey): 'asc' | 'desc' =>
    column === 'account' || column === 'action' ? 'asc' : 'desc';

/**
 * The security's trades on a phone (ADR-0135), every one loaded: the desktop tab's drawing as
 * line cards over the same rules (`securityTableModel`: what the filter keeps, what a column
 * sorts by, what the toolbar says of the rows).
 *
 * A Filter button (the table filter sheet: date range, Accounts, Actions; nothing applies until
 * its Done) and a Sort button (the generalised sort sheet over the desktop's columns) sit above the
 * cards. A card is one trade: the action as a chip, the account as a link to its register at that
 * transaction, the amount in the account's currency (red when negative), the date, and Qty and
 * Price. The list is windowed against the page's scroll container, so a long history draws what is
 * in view; while pages are still arriving "Loading more…" stands at its end.
 *
 * The filter and the sort are the page's (`filter`, `sort`), so they outlive a switch to another
 * tab, as the desktop's do. The empty, filtered-empty and failed wordings are the desktop's.
 */
export function TransactionsTabPhone({
    ledgerId, rows, total, isPending, isError, error, loading, onRetry,
    filter, onFilter, sort, onSort, scrollParent,
}: {
    ledgerId: string;
    /** Each carries its account's currency, which its price and amount are in. */
    rows: readonly SecurityTransaction[];
    /** Every row there is, as the first page counted them. */
    total: number;
    isPending: boolean;
    isError: boolean;
    error: unknown;
    /** Pages are still arriving. */
    loading: boolean;
    onRetry: () => void;
    filter: TxnFilter;
    onFilter: (next: TxnFilter) => void;
    sort: SortState<TxnSortKey>;
    onSort: (next: SortState<TxnSortKey>) => void;
    scrollParent: HTMLElement | null;
}) {
    const [sheet, setSheet] = useState<'filter' | 'sort' | null>(null);

    const filtered = hasDates(filter.dates) || filter.accountIds.length > 0 || filter.actions.length > 0;
    const kept = useMemo(() => filterTransactions(rows, filter), [rows, filter]);
    const shown = useMemo(() => sortRows(kept, sort, txnSortValue), [kept, sort]);

    // The accounts and actions the trades have, each once, by name.
    const accountOptions = useMemo(() => {
        const seen = new Map<string, string>();
        for (const t of rows) seen.set(t.accountId, t.accountName);
        return [...seen].map(([id, label]) => ({ id, label })).sort((a, b) => a.label.localeCompare(b.label));
    }, [rows]);
    const actionOptions = useMemo(() => {
        const seen = new Set<string>();
        for (const t of rows) if (t.action) seen.add(t.action);
        return [...seen].map((id) => ({ id, label: formatInvestmentAction(id) })).sort((a, b) => a.label.localeCompare(b.label));
    }, [rows]);

    if (isPending) return <PhoneLoading />;
    if (isError && rows.length === 0) return <PhoneReadError error={error} fallback="Could not load this security." />;
    if (rows.length === 0 && !loading) return <EmptyState message="No transactions touch this security yet." />;

    // The desktop's toolbar line for a filter ("3 of 24 match"). While pages arrive it would count
    // the rows loaded so far, so the list's own foot ("Loading more…") speaks then instead.
    const summary = loading ? null : rowsSummary({ loaded: rows.length, total, matching: kept.length, filtered, loading });

    return (
        <div className="space-y-2">
            <div className="flex items-center gap-2">
                <SortControl column={COLUMN_LABEL[sort.key]} dir={sort.dir} onClick={() => setSheet('sort')} />
                <FilterControl
                    count={tableFilterCount(txnFilterToValue(filter))}
                    onClick={() => setSheet('filter')}
                />
            </div>
            {summary !== null ? (
                <p className="font-mono text-[0.8125rem] tabular-nums text-text-muted">{summary}</p>
            ) : null}
            {isError ? (
                <PagingError error={error} fallback="Could not load the rest of the transactions." onRetry={onRetry} />
            ) : null}

            {kept.length === 0 ? (
                <EmptyState message="No transactions match the filter." hint="Take a filter off, or Clear all." />
            ) : (
                <>
                    <WindowedList
                        rows={shown}
                        getRowKey={(t) => `${t.headerId}-${t.accountId}`}
                        renderRow={(t) => (
                            <div className="pb-2">
                                <TransactionCard ledgerId={ledgerId} transaction={t} />
                            </div>
                        )}
                        scrollParent={scrollParent}
                    />
                    {loading ? <LoadingMore /> : null}
                </>
            )}

            {sheet === 'sort' ? (
                <SortSheet
                    sort={{ column: sort.key, dir: sort.dir }}
                    columns={COLUMNS}
                    labelOf={(c) => COLUMN_LABEL[c]}
                    firstDir={firstDir}
                    onPick={(next) => {
                        onSort({ key: next.column, dir: next.dir });
                        setSheet(null);
                    }}
                    onClose={() => setSheet(null)}
                />
            ) : null}
            {sheet === 'filter' ? (
                <TableFilterSheet
                    value={txnFilterToValue(filter)}
                    onApply={(next) => {
                        onFilter(txnFilterFromValue(next));
                        setSheet(null);
                    }}
                    onClose={() => setSheet(null)}
                    lists={[
                        { id: ACCOUNTS_LIST, title: 'Accounts', rows: accountOptions },
                        { id: ACTIONS_LIST, title: 'Actions', rows: actionOptions },
                    ]}
                />
            ) : null}
        </div>
    );
}

/** One trade: the action chip and the account at the top with the amount, the date, Qty and Price under. */
function TransactionCard({ ledgerId, transaction: t }: { ledgerId: string; transaction: SecurityTransaction }) {
    return (
        <CardFrame>
            <div className="flex items-center gap-2">
                <Chip className="flex-none text-[0.8125rem]">{t.action ? formatInvestmentAction(t.action) : DASH}</Chip>
                <Link
                    to="/ledgers/$ledgerId/accounts/$accountId"
                    params={{ ledgerId, accountId: t.accountId }}
                    search={{ focus: t.headerId }}
                    className="inline-flex min-h-control-44px min-w-0 flex-1 items-center rounded text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                    <span className="truncate">{t.accountName}</span>
                </Link>
                <span className={cn('flex-none font-mono tabular-nums', t.amount < 0 && 'text-state-danger')}>
                    {formatCurrency(t.amount, t.currencyCode)}
                </span>
            </div>
            <div className="flex items-baseline justify-between gap-3 text-[0.8125rem] text-text-muted">
                <span className="font-mono tabular-nums">{formatDate(t.postedAt)}</span>
                <span>
                    Qty{' '}
                    <span className={cn('font-mono tabular-nums', t.quantity !== null && t.quantity < 0 && 'text-state-danger')}>
                        {t.quantity !== null ? formatQuantity(t.quantity) : DASH}
                    </span>
                    {' · '}
                    Price{' '}
                    <span className="font-mono tabular-nums">
                        {t.unitPrice !== null ? formatPrice(t.unitPrice, t.currencyCode) : DASH}
                    </span>
                </span>
            </div>
        </CardFrame>
    );
}
