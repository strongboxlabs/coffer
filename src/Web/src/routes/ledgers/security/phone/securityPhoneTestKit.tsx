import { afterEach, beforeEach, vi } from 'vitest';
import { render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    createMemoryHistory,
    createRootRoute,
    createRoute,
    Outlet,
    createRouter,
    RouterProvider,
    type AnyRoute,
} from '@tanstack/react-router';

import { stubFetch, type FetchStub, type StubbedCall } from '@/lib/annotations/fetchStub';
import { LAYOUT_STORAGE_KEY } from '@/lib/layoutMode';
import type {
    SecurityDetail, SecurityHolding, SecurityHoldings, SecurityPriceRow, SecuritySummary, SecurityTransaction,
} from '@/lib/types';

import { SecuritiesRouter } from '../SecuritiesRouter';
import { SecurityRouter } from '../SecurityRouter';

/**
 * What the securities phone pages' tests share: synthetic ledger and security ids, builders for the
 * server's shapes (every name, id and figure synthetic), a stub that answers the catalog's and the
 * page's reads, a router mounting a dispatcher with the stored Layout preference, and a BigInt
 * oracle for the boundary matrix (standards 5.2.1) that is independent of lib/decimal. A test
 * file calls `installSecurityHarness()` once at its top.
 */

export const LEDGER = '00000000-0000-0000-0000-0000000000aa';
export const SECURITY = '00000000-0000-0000-0000-0000000000f1';
export const BROKERAGE_A = '00000000-0000-0000-0000-0000000000b1';
export const BROKERAGE_B = '00000000-0000-0000-0000-0000000000b2';

export type Role = 'owner' | 'editor' | 'viewer';
export type Layout = 'desktop' | 'phone';

let stub: FetchStub;

/** The fetch stub of the running test, for a test that adds an answer of its own. */
export const currentStub = (): FetchStub => stub;

/** Registers the stub for each test, with `scrollTo` and the stored layout cleaned up after. */
export function installSecurityHarness(): void {
    beforeEach(() => {
        stub = stubFetch();
        vi.stubGlobal('scrollTo', () => {});
    });
    afterEach(() => {
        window.localStorage.removeItem(LAYOUT_STORAGE_KEY);
        vi.unstubAllGlobals();
    });
}

// ---- The server's shapes ---------------------------------------------------------------------

export const summary = (over: Partial<SecuritySummary> & { id: string; name: string }): SecuritySummary => ({
    ticker: null, cusip: null, assetClass: null, exchange: null, isActive: true,
    totalQuantity: 0, latestPrice: null, latestPriceAsOf: null, priceCurrencyCode: 'USD', shareDecimals: 4, ...over,
});

export const detail = (over: Partial<SecurityDetail> = {}): SecurityDetail => ({
    id: SECURITY, version: 3, ticker: 'FNDA', cusip: null, name: 'Fund A', assetClass: 'equity',
    exchange: null, isActive: true, totalQuantity: 100, totalCostBasis: 11000, latestPrice: 123.45,
    latestPriceAsOf: '2026-12-24', recentPrices: [], quoteSymbol: null, autoPrice: true,
    quoteSymbolPublic: true, vehicleType: null, region: null, equitySize: null, equityStyle: null,
    fiDuration: null, fiCredit: null, taxCharacter: null, classificationSource: null,
    classificationConfidence: null, priceCurrencyCode: 'USD', holdingsCurrencyCode: 'USD',
    shareDecimals: 4, hasMoneydanceImportedTrades: false,
    costBasisCurrencyCode: 'USD', costBasisRateUnavailable: [],
    marketValue: 12345, marketValueCurrencyCode: 'USD', marketValueRateUnavailable: [],
    unrealizedGain: 1345, unrealizedGainCurrencyCode: 'USD', unrealizedGainRateUnavailable: [],
    ...over,
});

export const holding = (over: Partial<SecurityHolding> = {}): SecurityHolding => ({
    accountId: BROKERAGE_A, accountName: 'Brokerage A', currencyCode: 'USD', quantity: 80, costBasis: 8800,
    value: 9876, unrealizedGain: 1076,
    lots: [
        { acquiredOn: '2026-01-02', quantity: 50, unitCost: 110, cost: 5500, value: 6172.5, unrealizedGain: 672.5, term: 'Short' },
        { acquiredOn: '2025-03-04', quantity: 30, unitCost: 110, cost: 3300, value: 3703.5, unrealizedGain: 403.5, term: 'Long' },
    ],
    ...over,
});

export const holdings = (over: Partial<SecurityHoldings> = {}): SecurityHoldings => ({
    accounts: [
        holding(),
        holding({
            accountId: BROKERAGE_B, accountName: 'Brokerage B', quantity: 20, costBasis: 2200, value: 2469, unrealizedGain: 269,
            lots: [{ acquiredOn: '2026-02-03', quantity: 20, unitCost: 110, cost: 2200, value: 2469, unrealizedGain: 269, term: 'Short' }],
        }),
    ],
    totalQuantity: 100, totalCostBasis: 11000, totalValue: 12345, totalUnrealizedGain: 1345, currencyCode: 'USD',
    ...over,
});

export const trade = (i: number, over: Partial<SecurityTransaction> = {}): SecurityTransaction => ({
    headerId: `00000000-0000-0000-0000-00000000e${String(i).padStart(3, '0')}`,
    accountId: BROKERAGE_A, accountName: 'Brokerage A', postedAt: `2026-09-${String(Math.min(i, 28)).padStart(2, '0')}T00:00:00Z`,
    action: 'buy', amount: -100, quantity: 10, unitPrice: 10, payee: null, currencyCode: 'USD', ...over,
});

export const priceRow = (i: number, over: Partial<SecurityPriceRow> = {}): SecurityPriceRow => ({
    id: `00000000-0000-0000-0000-00000000f${String(i).padStart(3, '0')}`,
    asOf: '2026-12-24', price: 123.45, currencyCode: 'USD', high: 124.56, low: 122.34, volume: 12345,
    source: 'fetch', unbacked: false, ...over,
});

// ---- The stub --------------------------------------------------------------------------------

export const ROUTES = {
    list: /\/securities$/,
    detail: /\/securities\/[^/]+$/,
    holdings: /\/securities\/[^/]+\/holdings$/,
    transactions: /\/securities\/[^/]+\/transactions$/,
    prices: /\/securities\/[^/]+\/prices$/,
    refresh: /\/quotes\/refresh$/,
} as const;

/** One page of a paged read: `items`, and the cursor to the next page when there is one. */
const page = <T,>(items: readonly T[], total: number, cursor: string | null) =>
    ({ items, cursorForOlder: cursor, totalCount: total });

/** Answers the ledger list and the catalog. */
export function serveCatalog(rows: SecuritySummary[] = [], role: Role = 'owner'): FetchStub {
    return stub
        .on('GET', /^\/api\/ledgers$/, [{ id: LEDGER, name: 'Ledger A', role, currencyCode: 'USD' }])
        .on('GET', ROUTES.list, rows);
}

/** Answers a security page's reads. `txns` and `prices` are whole lists, served in pages of `pageSize` when it is set. */
export function serveSecurity({
    role = 'owner', security = detail(), held = holdings(), txns = [], prices = [], pageSize,
}: {
    role?: Role;
    security?: SecurityDetail;
    held?: SecurityHoldings;
    txns?: readonly SecurityTransaction[];
    prices?: readonly SecurityPriceRow[];
    pageSize?: number;
} = {}): FetchStub {
    const paged = <T,>(all: readonly T[]) => ({ search }: StubbedCall) => {
        if (pageSize === undefined) return page(all, all.length, null);
        const start = Number(search.get('cursor') ?? '0');
        const end = Math.min(start + pageSize, all.length);
        return page(all.slice(start, end), all.length, end < all.length ? String(end) : null);
    };
    return stub
        .on('GET', /^\/api\/ledgers$/, [{ id: LEDGER, name: 'Ledger A', role, currencyCode: 'USD' }])
        .on('GET', ROUTES.detail, security)
        .on('GET', ROUTES.holdings, held)
        .on('GET', ROUTES.transactions, paged(txns))
        .on('GET', ROUTES.prices, (call: StubbedCall) => ({
            ...(paged(prices)(call)),
            defaultCurrencyCode: security.priceCurrencyCode,
        }));
}

// ---- The router ------------------------------------------------------------------------------

/** The routes a security page links to, drawn as plain markers. */
function others(root: AnyRoute) {
    return ['/', '/ledgers/$ledgerId', '/ledgers/$ledgerId/accounts/$accountId', '/system'].map((path) => (
        createRoute({ getParentRoute: () => root, path, component: () => <main>{`elsewhere ${path}`}</main> })
    ));
}

/** The dispatcher at `path`, with the Layout preference stored as `layout` (none stored for null, so the device decides). */
function mount(path: string, layout: Layout | null, build: (root: AnyRoute) => unknown[]) {
    if (layout !== null) window.localStorage.setItem(LAYOUT_STORAGE_KEY, layout);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidated = vi.spyOn(queryClient, 'invalidateQueries');
    const root = createRootRoute({ component: Outlet });
    const router = createRouter({
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        routeTree: root.addChildren(build(root) as any),
        history: createMemoryHistory({ initialEntries: [path] }),
        context: { queryClient },
    });
    const result = render(
        <QueryClientProvider client={queryClient}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <RouterProvider router={router as any} />
        </QueryClientProvider>,
    );
    return {
        ...result,
        router,
        queryClient,
        keys: () => invalidated.mock.calls.map((c) => c[0]?.queryKey),
        here: () => `${router.state.location.pathname}${router.state.location.searchStr}`,
    };
}

/** The Securities catalog through its dispatcher. */
export function renderCatalog(layout: Layout | null) {
    return mount(`/ledgers/${LEDGER}/securities`, layout, (root) => [
        createRoute({ getParentRoute: () => root, path: '/ledgers/$ledgerId/securities', component: SecuritiesRouter }),
        createRoute({
            getParentRoute: () => root, path: '/ledgers/$ledgerId/securities/$securityId',
            component: () => <main>security page</main>,
        }),
        ...others(root),
    ]);
}

/** A security's page through its dispatcher, on `?tab=` when asked (Holdings when absent). */
export function renderSecurity(layout: Layout | null, tab?: 'transactions' | 'prices') {
    return mount(`/ledgers/${LEDGER}/securities/${SECURITY}${tab ? `?tab=${tab}` : ''}`, layout, (root) => [
        createRoute({
            getParentRoute: () => root, path: '/ledgers/$ledgerId/securities/$securityId', component: SecurityRouter,
            // The real route's rule (router.ts): Holdings is the bare path.
            validateSearch: (s: Record<string, unknown>): { tab?: 'transactions' | 'prices' } =>
                s.tab === 'transactions' || s.tab === 'prices' ? { tab: s.tab } : {},
        }),
        createRoute({
            getParentRoute: () => root, path: '/ledgers/$ledgerId/securities',
            component: () => <main>catalog page</main>,
        }),
        ...others(root),
    ]);
}

// ---- The boundary oracle ---------------------------------------------------------------------

const QS = 12;

/** `text` as units at `scale` decimals; throws if it has more. */
function units(text: string, scale: number): bigint {
    const [whole = '0', fraction = ''] = text.split('.');
    if (fraction.length > scale) throw new Error(`${text} has more than ${scale} places`);
    return BigInt(whole + fraction.padEnd(scale, '0'));
}

/** Units at `scale` as plain decimal text with exactly `scale` places. */
function plain(u: bigint, scale: number): string {
    const digits = u.toString().padStart(scale + 1, '0');
    return scale === 0 ? digits : `${digits.slice(0, -scale)}.${digits.slice(-scale)}`;
}

/** a x b rounded to `places`, half away from zero, for non-negative decimal texts, worked out on BigInt. */
export function product(a: string, b: string, places: number): string {
    const u = units(a, QS) * units(b, QS);
    const d = 10n ** BigInt(2 * QS - places);
    return plain((u * 2n + d) / (d * 2n), places);
}

/** The text of a node as a matcher reads it: no-break spaces (a code-prefixed currency) folded to spaces. */
export const flat = (text: string | null | undefined): string => (text ?? '').replace(/\s/g, ' ');
