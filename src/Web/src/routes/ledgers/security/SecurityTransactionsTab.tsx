import { useMemo, useState } from 'react';
import { Link } from '@tanstack/react-router';

import { formatLedgerDate as formatDate } from '@/lib/dates';
import { errorMessage } from '@/lib/errorMessage';
import { formatCurrency, formatPrice, formatQuantity } from '@/lib/money';
import { sortRows, type SortState } from '@/lib/tableSort';
import type { SecurityTransaction } from '@/lib/types';
import { EmptyStateInline } from '@/components/ui/EmptyState';
import { LinkButton } from '@/components/ui/CheckList';
import { PanelBody } from '@/components/ui/Panel';
import { SortableTh } from '@/components/ui/SortableTh';
import { TableFilter } from '@/components/ui/TableFilter';

import { formatInvestmentAction } from '../register/strategies/investmentStrategy';
import {
    NO_TXN_FILTER,
    filterTransactions,
    hasDates,
    rowsSummary,
    txnSortValue,
    type TxnFilter,
    type TxnSortKey,
} from './securityTableModel';

/**
 * The security's trades, every one loaded: sorted by any column (newest first until a
 * header is pressed) and filtered by date range, account and action. The toolbar says how
 * far the load has come while pages are still arriving, and how many rows a filter keeps.
 */
export function SecurityTransactionsTab({
    ledgerId, rows, total, isPending, isError, error, loading, onRetry,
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
}) {
    const [filter, setFilter] = useState<TxnFilter>(NO_TXN_FILTER);
    // Newest first, as the server sends them, with the arrow to say so.
    const [sort, setSort] = useState<SortState<TxnSortKey> | null>({ key: 'date', dir: 'desc' });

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

    if (isPending) return <PanelBody><p className="text-sm text-text-subtle">Loading…</p></PanelBody>;
    if (isError && rows.length === 0) {
        return (
            <PanelBody>
                <p role="alert" className="text-sm text-state-danger">
                    {errorMessage(error, 'Could not load this security.')}
                </p>
            </PanelBody>
        );
    }
    if (rows.length === 0 && !loading) return <EmptyStateInline message="No transactions touch this security yet." />;

    return (
        <>
            <TableFilter
                dates={filter.dates}
                onDates={(dates) => setFilter({ ...filter, dates })}
                onClearAll={() => setFilter(NO_TXN_FILTER)}
                lists={[
                    {
                        key: 'accounts', label: 'Accounts', options: accountOptions, selected: filter.accountIds,
                        onChange: (accountIds) => setFilter({ ...filter, accountIds }),
                    },
                    {
                        key: 'actions', label: 'Actions', options: actionOptions, selected: filter.actions,
                        onChange: (actions) => setFilter({ ...filter, actions }),
                    },
                ]}
                summary={rowsSummary({ loaded: rows.length, total, matching: kept.length, filtered, loading })}
            />
            {isError ? (
                <div role="alert" className="flex items-center gap-3 border-b border-border px-4 py-2 text-xs text-state-danger">
                    {errorMessage(error, 'Could not load the rest of the transactions.')}
                    <LinkButton onClick={onRetry}>Try again</LinkButton>
                </div>
            ) : null}
            {kept.length === 0 ? (
                <EmptyStateInline
                    message="No transactions match the filter."
                    hint="Take a filter off, or Clear all."
                />
            ) : (
                <table className="w-full text-sm">
                    <thead className="border-b border-border text-[0.6875rem] uppercase tracking-wider text-text-muted">
                        <tr>
                            <SortableTh label="Date" column="date" sort={sort} onSort={setSort} firstDir="desc" />
                            <SortableTh label="Account" column="account" sort={sort} onSort={setSort} />
                            <SortableTh label="Action" column="action" sort={sort} onSort={setSort} />
                            <SortableTh label="Qty" column="quantity" sort={sort} onSort={setSort} firstDir="desc" align="right" />
                            <SortableTh label="Price" column="price" sort={sort} onSort={setSort} firstDir="desc" align="right" />
                            <SortableTh label="Amount" column="amount" sort={sort} onSort={setSort} firstDir="desc" align="right" />
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-border/60">
                        {shown.map((t) => (
                            <tr key={`${t.headerId}-${t.accountId}`} className="hover:bg-surface-hover">
                                <td className="px-4 py-2 font-mono text-[0.75rem] tabular-nums">
                                    {formatDate(t.postedAt)}
                                </td>
                                <td className="px-4 py-2">
                                    <Link
                                        to="/ledgers/$ledgerId/accounts/$accountId"
                                        params={{ ledgerId, accountId: t.accountId }}
                                        search={{ focus: t.headerId }}
                                        className="text-accent hover:underline"
                                    >
                                        {t.accountName}
                                    </Link>
                                </td>
                                {/* Not uppercased or letter-spaced, unlike the column heads: the
                                    word reads as the register's chip prints it (Reinvest, not
                                    REINVEST), in the column's small muted type. */}
                                <td className="px-4 py-2 text-[0.6875rem] text-text-muted">
                                    {t.action ? formatInvestmentAction(t.action) : '—'}
                                </td>
                                <td
                                    className={
                                        'px-4 py-2 text-right font-mono tabular-nums '
                                        + (t.quantity !== null && t.quantity < 0 ? 'text-state-danger' : '')
                                    }
                                >
                                    {t.quantity !== null ? formatQuantity(t.quantity) : '—'}
                                </td>
                                <td className="px-4 py-2 text-right font-mono tabular-nums">
                                    {t.unitPrice !== null ? formatPrice(t.unitPrice, t.currencyCode) : '—'}
                                </td>
                                <td
                                    className={
                                        'px-4 py-2 text-right font-mono tabular-nums '
                                        + (t.amount < 0 ? 'text-state-danger' : '')
                                    }
                                >
                                    {formatCurrency(t.amount, t.currencyCode)}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            )}
        </>
    );
}
