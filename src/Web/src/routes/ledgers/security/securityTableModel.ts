import { toDateInputValue } from '@/lib/dates';
import type { SortValue } from '@/lib/tableSort';
import type { SecurityPriceRow, SecurityTransaction } from '@/lib/types';

import { formatInvestmentAction } from '../register/strategies/investmentStrategy';

/**
 * The rules under the security page's Transactions and Prices tables: what a filter
 * keeps, what a column sorts by, and what the toolbar says of the rows. Every row is
 * loaded, so each is a plain function over them.
 */

/** A range of days, `yyyy-MM-dd` each, '' for an open end; both ends are in it. */
export interface DateRange {
    from: string;
    to: string;
}

export const NO_DATES: DateRange = { from: '', to: '' };

export const hasDates = (r: DateRange) => r.from !== '' || r.to !== '';

/** Whether `day` (`yyyy-MM-dd`) is in the range. */
export function inRange(day: string, r: DateRange): boolean {
    return (r.from === '' || day >= r.from) && (r.to === '' || day <= r.to);
}

// Transactions

export type TxnSortKey = 'date' | 'account' | 'action' | 'quantity' | 'price' | 'amount';

export interface TxnFilter {
    dates: DateRange;
    /** Accounts kept; none is every account. */
    accountIds: readonly string[];
    /** Stored action values kept; none is every action. */
    actions: readonly string[];
}

export const NO_TXN_FILTER: TxnFilter = { dates: NO_DATES, accountIds: [], actions: [] };

export function filterTransactions(rows: readonly SecurityTransaction[], f: TxnFilter): readonly SecurityTransaction[] {
    if (!hasDates(f.dates) && f.accountIds.length === 0 && f.actions.length === 0) return rows;
    return rows.filter((t) =>
        inRange(toDateInputValue(t.postedAt), f.dates)
        && (f.accountIds.length === 0 || f.accountIds.includes(t.accountId))
        && (f.actions.length === 0 || (t.action !== null && f.actions.includes(t.action))));
}

export function txnSortValue(t: SecurityTransaction, key: TxnSortKey): SortValue {
    switch (key) {
        case 'date': return t.postedAt;
        case 'account': return t.accountName;
        case 'action': return t.action ? formatInvestmentAction(t.action) : null;
        case 'quantity': return t.quantity;
        case 'price': return t.unitPrice;
        case 'amount': return t.amount;
    }
}

// Prices

export type PriceSortKey = 'asOf' | 'price' | 'high' | 'low' | 'volume' | 'source';

export interface PriceFilter {
    dates: DateRange;
    /** Stored sources kept; none is every source. */
    sources: readonly string[];
}

export const NO_PRICE_FILTER: PriceFilter = { dates: NO_DATES, sources: [] };

export function filterPrices(rows: readonly SecurityPriceRow[], f: PriceFilter): readonly SecurityPriceRow[] {
    if (!hasDates(f.dates) && f.sources.length === 0) return rows;
    return rows.filter((p) =>
        inRange(toDateInputValue(p.asOf), f.dates)
        && (f.sources.length === 0 || f.sources.includes(p.source)));
}

/** Human label for a price's origin (security_prices.source, ADR-0070). */
const PRICE_SOURCE_LABELS: Record<string, string> = {
    simplefin: 'SimpleFIN',
    fetch: 'Market data',
    manual: 'Manual',
    import: 'Imported',
    trade: 'From a trade',
};

export function priceSourceLabel(source: string): string {
    return PRICE_SOURCE_LABELS[source] ?? source;
}

export function priceSortValue(p: SecurityPriceRow, key: PriceSortKey): SortValue {
    switch (key) {
        case 'asOf': return p.asOf;
        case 'price': return p.price;
        case 'high': return p.high;
        case 'low': return p.low;
        case 'volume': return p.volume;
        case 'source': return priceSourceLabel(p.source);
    }
}

// The toolbar

/**
 * What a table's toolbar says of its rows: how far the load has come while pages are
 * still arriving, else how many rows a filter keeps of all of them; nothing for the
 * whole list (the tab names the count).
 */
export function rowsSummary(o: {
    loaded: number;
    total: number;
    matching: number;
    filtered: boolean;
    loading: boolean;
}): string | null {
    const n = (v: number) => v.toLocaleString('en-US');
    if (o.loading) return `Loading… ${n(o.loaded)} / ${n(o.total)}`;
    if (o.filtered) return `${n(o.matching)} of ${n(o.total)} match`;
    return null;
}
