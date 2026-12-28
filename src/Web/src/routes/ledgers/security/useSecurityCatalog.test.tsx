import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

import { problem, stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import type { QuoteRunOutcome, SecuritySummary } from '@/lib/types';

import {
    DEFAULT_CATALOG_SORT,
    catalogCountText,
    catalogSortValue,
    emptyCatalogWords,
    sortKey,
    summarizeRefresh,
    useSecurityCatalog,
} from './useSecurityCatalog';

// The securities catalog's hook, which the desktop table and the phone's cards both draw: the
// search, the inactive box, the server's list, the on-demand refresh and the words around them.
// Mocked at `fetch`. The refresh writes no money: it is a bodiless POST.

const LEDGER = 'ledger-1';
const LIST = /\/securities$/;
const REFRESH = /\/quotes\/refresh$/;

const security = (over: Partial<SecuritySummary> = {}): SecuritySummary => ({
    id: 'sec-1', ticker: 'FNDA', cusip: '000AAA001', name: 'Fund A', assetClass: 'equity', exchange: null,
    isActive: true, totalQuantity: 100, latestPrice: 123.45, latestPriceAsOf: '2026-10-01',
    priceCurrencyCode: 'USD', shareDecimals: 4, ...over,
});

const outcome = (over: Partial<QuoteRunOutcome> = {}): QuoteRunOutcome => ({
    providerKeys: ['provider-a'], pricesInserted: 0, pricesUpdated: 0, securitiesUnresolved: [], errors: [],
    currenciesConfirmed: 0, rowsRestamped: 0, ratesInserted: 0, benchmarkDaysInserted: 0, ...over,
});

let stub: FetchStub;
let queryClient: QueryClient;

function wrapper() {
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    return ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

beforeEach(() => { stub = stubFetch(); });
afterEach(() => { vi.unstubAllGlobals(); });

const SECURITIES = [
    security({ id: 'a' }),
    security({ id: 'b', name: 'Fund B', ticker: 'FNDB', isActive: false }),
];

describe('useSecurityCatalog: the list', () => {
    beforeEach(() => { stub.on('GET', LIST, SECURITIES); });

    it('lists every security, inactive ones included, until the box is unticked', async () => {
        const { result } = renderHook(() => useSecurityCatalog(LEDGER), { wrapper: wrapper() });
        await waitFor(() => expect(result.current.rows).toHaveLength(2));
        expect(result.current.showInactive).toBe(true);
        expect(result.current.countText).toBe('2 securities');

        act(() => result.current.setShowInactive(false));

        expect(result.current.rows!.map((s) => s.id)).toEqual(['a']);
        expect(result.current.all).toHaveLength(2);
        expect(result.current.countText).toBe('1 of 2 securities');
    });

    it('asks the server for what is typed, and keys the read by it', async () => {
        const { result } = renderHook(() => useSecurityCatalog(LEDGER), { wrapper: wrapper() });
        await waitFor(() => expect(result.current.securitiesQuery.isSuccess).toBe(true));

        act(() => result.current.setSearch('  fnd  '));
        await waitFor(() => expect(stub.callsTo('GET', LIST).some((c) => c.search.get('q') === 'fnd')).toBe(true));
        expect(queryClient.getQueryState(['securities', LEDGER, '  fnd  '])).toBeDefined();
    });
});

describe('useSecurityCatalog: Refresh prices', () => {
    beforeEach(() => { stub.on('GET', LIST, SECURITIES); });

    it('sends a bodiless POST, says what it did, and refreshes every figure a price moves', async () => {
        stub.on('POST', REFRESH, outcome({ pricesInserted: 2, pricesUpdated: 1 }));
        const { result } = renderHook(() => useSecurityCatalog(LEDGER), { wrapper: wrapper() });
        await waitFor(() => expect(result.current.securitiesQuery.isSuccess).toBe(true));
        expect(result.current.refreshLine).toBeNull();
        const invalidated = vi.spyOn(queryClient, 'invalidateQueries');

        act(() => result.current.refresh());
        await waitFor(() => expect(result.current.refreshLine).not.toBeNull());

        expect(stub.callsTo('POST', REFRESH)).toHaveLength(1);
        expect(stub.callsTo('POST', REFRESH)[0]!.body).toBeUndefined();
        expect(result.current.refreshLine).toEqual({ failed: false, text: 'Refreshed prices: 2 new · 1 updated.' });
        const keys = invalidated.mock.calls.map((c) => c[0]?.queryKey);
        for (const key of [
            ['securities', LEDGER], ['accounts', LEDGER], ['home', LEDGER], ['overview', LEDGER],
            // The run also stores rates and benchmark days, which every converted figure reads.
            ['fx-rates', LEDGER], ['benchmarks', LEDGER], ['report-summary', LEDGER],
        ]) {
            expect(keys).toContainEqual(key);
        }
    });

    it('says why a refresh failed, and the line is the failure until another succeeds', async () => {
        stub.on('POST', REFRESH, problem(502, 'The provider did not answer.'));
        const { result } = renderHook(() => useSecurityCatalog(LEDGER), { wrapper: wrapper() });
        await waitFor(() => expect(result.current.securitiesQuery.isSuccess).toBe(true));

        act(() => result.current.refresh());

        await waitFor(() => expect(result.current.refreshLine).toEqual({
            failed: true, text: 'Could not refresh prices: The provider did not answer.',
        }));
        expect(result.current.isRefreshing).toBe(false);
    });

    it('is in flight while the request is held', async () => {
        let release!: (o: QuoteRunOutcome) => void;
        stub.on('POST', REFRESH, new Promise<QuoteRunOutcome>((resolve) => { release = resolve; }));
        const { result } = renderHook(() => useSecurityCatalog(LEDGER), { wrapper: wrapper() });
        await waitFor(() => expect(result.current.securitiesQuery.isSuccess).toBe(true));

        act(() => result.current.refresh());
        await waitFor(() => expect(result.current.isRefreshing).toBe(true));

        release(outcome());
        await waitFor(() => expect(result.current.isRefreshing).toBe(false));
        expect(result.current.refreshLine).toEqual({ failed: false, text: 'Prices are already up to date.' });
    });
});

describe('summarizeRefresh', () => {
    it.each([
        ['nothing changed', outcome(), 'Prices are already up to date.'],
        ['one unresolved', outcome({ securitiesUnresolved: ['x'] }), 'No prices updated — 1 security had no available quote.'],
        ['two unresolved', outcome({ securitiesUnresolved: ['x', 'y'] }), 'No prices updated — 2 securities had no available quote.'],
        ['only series stored', outcome({ ratesInserted: 3, benchmarkDaysInserted: 1 }), 'No prices updated. Stored 3 rate days · 1 benchmark day.'],
        ['series and an unresolved', outcome({ ratesInserted: 1, securitiesUnresolved: ['x'] }), 'No prices updated. Stored 1 rate day · 1 unresolved.'],
        ['new and updated', outcome({ pricesInserted: 4, pricesUpdated: 2 }), 'Refreshed prices: 4 new · 2 updated.'],
        ['new, unresolved and series', outcome({ pricesInserted: 1, securitiesUnresolved: ['x'], ratesInserted: 2 }), 'Refreshed prices: 1 new · 1 unresolved · 2 rate days.'],
    ])('%s', (_, o, line) => {
        expect(summarizeRefresh(o)).toBe(line);
    });
});

describe('the catalog\'s words and order', () => {
    it('counts "N of M" only while the box hides some', () => {
        expect(catalogCountText(undefined, undefined)).toBe('0 securities');
        expect(catalogCountText([], [])).toBe('0 securities');
        expect(catalogCountText(SECURITIES, SECURITIES)).toBe('2 securities');
        expect(catalogCountText([SECURITIES[0]!], SECURITIES)).toBe('1 of 2 securities');
    });

    it.each([
        ['a search with no match', { search: 'zz', all: [], canEdit: true }, 'No securities match "zz".', 'Try a different search.'],
        ['only inactive securities', { search: '', all: SECURITIES, canEdit: false }, 'Every security is inactive.', 'Tick Show inactive securities to list them.'],
        ['none yet, for an editor', { search: '', all: [], canEdit: true }, 'No securities yet.', 'Add one manually or import from Moneydance.'],
        ['none yet, for a viewer', { search: '', all: [], canEdit: false }, 'No securities yet.', undefined],
        ['none yet, still loading', { search: '', all: undefined, canEdit: true }, 'No securities yet.', 'Add one manually or import from Moneydance.'],
    ])('says %s', (_, args, message, hint) => {
        expect(emptyCatalogWords(args)).toEqual({ message, hint });
    });

    it('opens in market value descending, the hub\'s order', () => {
        expect(DEFAULT_CATALOG_SORT).toEqual({ key: 'amount', dir: 'desc' });
        // Value when priced, else shares, never null; never held sorts last at zero.
        expect(sortKey(security({ totalQuantity: -10, latestPrice: 2 }))).toBe(20);
        expect(sortKey(security({ totalQuantity: 7, latestPrice: null }))).toBe(7);
        expect(sortKey(security({ totalQuantity: 0 }))).toBe(0);
        expect(catalogSortValue(security({ totalQuantity: 10, latestPrice: 2 }), 'amount')).toBe(20);
    });

    it('sorts each column by what it shows, a dash as null', () => {
        const s = security({ totalQuantity: 0, latestPrice: null, ticker: null, cusip: null, assetClass: null });
        expect(catalogSortValue(s, 'ticker')).toBeNull();
        expect(catalogSortValue(s, 'cusip')).toBeNull();
        expect(catalogSortValue(s, 'assetClass')).toBeNull();
        expect(catalogSortValue(s, 'quantity')).toBeNull();
        expect(catalogSortValue(s, 'price')).toBeNull();
        expect(catalogSortValue(security(), 'name')).toBe('Fund A');
        expect(catalogSortValue(security(), 'quantity')).toBe(100);
        expect(catalogSortValue(security(), 'price')).toBe(123.45);
    });
});
