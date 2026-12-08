import { describe, expect, it } from 'vitest';

import type { SecurityPriceRow, SecurityTransaction } from '@/lib/types';

import {
    NO_DATES,
    NO_PRICE_FILTER,
    NO_TXN_FILTER,
    filterPrices,
    filterTransactions,
    inRange,
    priceSortValue,
    priceSourceLabel,
    rowsSummary,
    txnSortValue,
} from './securityTableModel';

const A = '00000000-0000-0000-0000-0000000000b1';
const B = '00000000-0000-0000-0000-0000000000b2';

const txn = (n: number, over: Partial<SecurityTransaction> = {}): SecurityTransaction => ({
    headerId: `00000000-0000-0000-0000-0000000000e${n}`, accountId: A, accountName: 'Brokerage A',
    postedAt: '2026-09-01T00:00:00Z', action: 'buy', amount: -100, quantity: 10, unitPrice: 10,
    payee: null, currencyCode: 'USD', ...over,
});
const price = (id: string, over: Partial<SecurityPriceRow> = {}): SecurityPriceRow => ({
    id, asOf: '2026-10-01', price: 12, currencyCode: 'USD', high: null, low: null, volume: null,
    source: 'manual', unbacked: false, ...over,
});
const idsOf = (rows: readonly { headerId?: string; id?: string }[]) => rows.map((r) => r.headerId ?? r.id);

describe('inRange', () => {
    it('keeps both ends of the range and nothing beyond them', () => {
        const r = { from: '2026-09-01', to: '2026-09-30' };
        expect(['2026-08-31', '2026-09-01', '2026-09-30', '2026-10-01'].map((d) => inRange(d, r)))
            .toEqual([false, true, true, false]);
    });

    it('leaves an open end open', () => {
        expect(inRange('1999-01-01', { from: '', to: '2026-09-30' })).toBe(true);
        expect(inRange('2031-01-01', { from: '2026-09-01', to: '' })).toBe(true);
        expect(inRange('2031-01-01', NO_DATES)).toBe(true);
    });
});

describe('filterTransactions', () => {
    const rows = [
        txn(1, { postedAt: '2026-09-01T00:00:00Z', accountId: A, action: 'buy' }),
        txn(2, { postedAt: '2026-09-15T23:59:59Z', accountId: B, accountName: 'Brokerage B', action: 'sell' }),
        txn(3, { postedAt: '2026-10-01T00:00:00Z', accountId: B, accountName: 'Brokerage B', action: null }),
    ];

    it('is the rows themselves with no filter', () => {
        expect(filterTransactions(rows, NO_TXN_FILTER)).toBe(rows);
    });

    it('keeps the rows on both end days of a date range, by the day the ledger records', () => {
        const kept = filterTransactions(rows, { ...NO_TXN_FILTER, dates: { from: '2026-09-01', to: '2026-09-15' } });
        expect(idsOf(kept)).toEqual([rows[0]!.headerId, rows[1]!.headerId]);
    });

    it('keeps the accounts ticked, and several at once', () => {
        expect(idsOf(filterTransactions(rows, { ...NO_TXN_FILTER, accountIds: [B] })))
            .toEqual([rows[1]!.headerId, rows[2]!.headerId]);
        expect(filterTransactions(rows, { ...NO_TXN_FILTER, accountIds: [A, B] })).toHaveLength(3);
    });

    it('keeps the actions ticked, and a row with no action only when none is ticked', () => {
        expect(idsOf(filterTransactions(rows, { ...NO_TXN_FILTER, actions: ['sell'] }))).toEqual([rows[1]!.headerId]);
        expect(filterTransactions(rows, { ...NO_TXN_FILTER, actions: ['buy', 'sell'] })).toHaveLength(2);
    });

    it('needs every filter at once', () => {
        const kept = filterTransactions(rows, { dates: { from: '2026-09-10', to: '' }, accountIds: [B], actions: ['sell'] });
        expect(idsOf(kept)).toEqual([rows[1]!.headerId]);
        expect(filterTransactions(rows, { dates: { from: '2026-09-10', to: '' }, accountIds: [A], actions: [] })).toEqual([]);
    });
});

describe('txnSortValue', () => {
    it('sorts the action by the word the page prints, and a missing one as no value', () => {
        expect(txnSortValue(txn(1, { action: 'dividend_reinvest' }), 'action')).toBe('Reinvest');
        expect(txnSortValue(txn(1, { action: null }), 'action')).toBeNull();
    });

    it('sorts the figures as figures, keeping a trade with no quantity or price as no value', () => {
        const t = txn(1, { quantity: null, unitPrice: null, amount: -100.1234 });
        expect([txnSortValue(t, 'quantity'), txnSortValue(t, 'price'), txnSortValue(t, 'amount')])
            .toEqual([null, null, -100.1234]);
    });
});

describe('filterPrices and priceSortValue', () => {
    const rows = [
        price('p1', { asOf: '2026-10-03', source: 'fetch' }),
        price('p2', { asOf: '2026-10-02', source: 'manual' }),
        price('p3', { asOf: '2026-10-01', source: 'trade' }),
    ];

    it('is the rows themselves with no filter', () => {
        expect(filterPrices(rows, NO_PRICE_FILTER)).toBe(rows);
    });

    it('keeps both end days of a date range, and the sources ticked', () => {
        expect(idsOf(filterPrices(rows, { ...NO_PRICE_FILTER, dates: { from: '2026-10-02', to: '2026-10-03' } })))
            .toEqual(['p1', 'p2']);
        expect(idsOf(filterPrices(rows, { ...NO_PRICE_FILTER, sources: ['trade', 'fetch'] }))).toEqual(['p1', 'p3']);
    });

    it('sorts the source by its label, and a price with no high, low or volume as no value', () => {
        const p = price('p', { source: 'trade', price: 12.000001 });
        expect([priceSortValue(p, 'source'), priceSortValue(p, 'price')]).toEqual(['From a trade', 12.000001]);
        expect([priceSortValue(p, 'high'), priceSortValue(p, 'low'), priceSortValue(p, 'volume')])
            .toEqual([null, null, null]);
    });

    it('says a source it has no label for as it is stored', () => {
        expect(priceSourceLabel('manual')).toBe('Manual');
        expect(priceSourceLabel('somewhere_new')).toBe('somewhere_new');
    });
});

describe('rowsSummary', () => {
    const base = { loaded: 41, total: 276, matching: 41, filtered: false, loading: false };

    it('says how far the load has come while pages arrive, filter or none', () => {
        expect(rowsSummary({ ...base, loaded: 100, loading: true })).toBe('Loading… 100 / 276');
        expect(rowsSummary({ ...base, loaded: 100, loading: true, filtered: true })).toBe('Loading… 100 / 276');
    });

    it('says how many rows a filter keeps of all of them, once everything is loaded', () => {
        expect(rowsSummary({ ...base, filtered: true })).toBe('41 of 276 match');
        expect(rowsSummary({ ...base, filtered: true, matching: 0 })).toBe('0 of 276 match');
    });

    it('says nothing of a whole, unfiltered list, and never an "all loaded"', () => {
        expect(rowsSummary({ ...base, loaded: 276, matching: 276 })).toBeNull();
    });

    it('groups thousands', () => {
        expect(rowsSummary({ ...base, total: 12345, matching: 1234, filtered: true })).toBe('1,234 of 12,345 match');
    });
});
