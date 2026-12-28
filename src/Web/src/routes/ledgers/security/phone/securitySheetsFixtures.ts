import { createElement, Fragment, useState, type ReactNode } from 'react';
import { vi } from 'vitest';
import { render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    RouterProvider,
} from '@tanstack/react-router';

import { problem, type FetchStub, type StubbedCall } from '@/lib/annotations/fetchStub';
import type { SecurityComponent, SecurityDetail, SecurityPriceRow } from '@/lib/types';

import { SecurityDetailPage } from '../../SecurityDetailPage';
import { EditSecuritySheet } from './EditSecuritySheet';
import { PriceEditorSheet } from './PriceEditorSheet';

// What the security editors' phone suites share: one security and its routes served over `fetch`, the
// phone sheets drawn in a client that already holds the security (as the page leaves it when an editor
// opens), and the desktop page drawn over the same stub so a request body can be held equal. Every name
// and figure is synthetic.
//
// A `.ts` module, not a `.tsx` one: it exports no component, and the elements it renders are made with
// `createElement`, so the fast-refresh rule has nothing to object to.

export const LEDGER = '00000000-0000-0000-0000-0000000000aa';
export const SECURITY = '00000000-0000-0000-0000-0000000000f1';
export const PRICE = '00000000-0000-0000-0000-0000000000f2';

export const ONE_SECURITY = /\/securities\/[^/]+$/;
export const COMPONENTS = /\/securities\/[^/]+\/components$/;
export const PRICES = /\/securities\/[^/]+\/prices$/;
export const ONE_PRICE = /\/securities\/[^/]+\/prices\/[^/]+$/;

export const SECURITY_KEY = ['security', LEDGER, SECURITY];
export const PRICES_KEY = ['security-prices', LEDGER, SECURITY];

export const detail = (over: Partial<SecurityDetail> = {}): SecurityDetail => ({
    id: SECURITY, version: 3, ticker: 'SECA', cusip: null, name: 'Security A', assetClass: 'equity',
    exchange: null, isActive: true, totalQuantity: 10, totalCostBasis: 100, latestPrice: 12,
    latestPriceAsOf: '2026-10-01', recentPrices: [], quoteSymbol: null, autoPrice: true,
    quoteSymbolPublic: true, vehicleType: null, region: null, equitySize: null, equityStyle: null,
    fiDuration: null, fiCredit: null, taxCharacter: null, classificationSource: null,
    classificationConfidence: null, priceCurrencyCode: 'USD', holdingsCurrencyCode: 'USD',
    shareDecimals: 4, hasMoneydanceImportedTrades: false,
    costBasisCurrencyCode: 'USD', costBasisRateUnavailable: [],
    marketValue: 120, marketValueCurrencyCode: 'USD', marketValueRateUnavailable: [],
    unrealizedGain: 20, unrealizedGainCurrencyCode: 'USD', unrealizedGainRateUnavailable: [],
    ...over,
});

/** The multi-asset security of the boards: its sleeves add up to 100%. */
export const MULTI = (over: Partial<SecurityDetail> = {}): SecurityDetail =>
    detail({ ticker: 'FNDC', name: 'Fund C', assetClass: 'multi_asset', ...over });

export const SLEEVES: SecurityComponent[] = [
    { assetClass: 'equity', region: 'us', weight: 60 },
    { assetClass: 'fixed_income', region: null, weight: 30 },
    { assetClass: 'cash', region: null, weight: 10 },
];

export const PRICE_ROW: SecurityPriceRow = {
    id: PRICE, asOf: '2026-10-01', price: 12, currencyCode: 'USD', high: 13, low: 11,
    volume: 1000, source: 'manual', unbacked: false,
};

export const CONFLICT = 'securities-version-conflict';
export const conflictOf = (current: SecurityDetail | null, currentVersion = 9) => problem(
    409, 'This security was changed by someone else.', CONFLICT,
    { entity: 'securities', entityId: SECURITY, currentVersion, current },
);

export function newClient() {
    return new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
}

/** The security as the server holds it: a write that goes through moves its version on by one. */
export interface Served { live: SecurityDetail }

/**
 * Routes for the security page (desktop) and for what the sheets write. The server's security is
 * `served.live`; every write reads the version it names and moves the security on from it.
 */
export function serve(stub: FetchStub, opts: {
    security?: SecurityDetail;
    components?: unknown;
    prices?: readonly SecurityPriceRow[];
    defaultCurrencyCode?: string | null;
} = {}): Served {
    const served: Served = { live: opts.security ?? detail() };
    const bump = (call: StubbedCall) => {
        served.live = { ...served.live, version: (call.body as { version: number }).version + 1 };
        return undefined;
    };
    stub
        .on('GET', /^\/api\/ledgers$/, [{ id: LEDGER, name: 'Ledger A', role: 'owner', currencyCode: 'USD' }])
        .on('GET', ONE_SECURITY, () => served.live)
        .on('GET', /\/securities\/[^/]+\/holdings$/, {
            accounts: [], totalQuantity: 0, totalCostBasis: 0, totalValue: 0, totalUnrealizedGain: 0, currencyCode: 'USD',
        })
        .on('GET', /\/securities\/[^/]+\/transactions$/, { items: [], cursorForOlder: null, totalCount: 0 })
        .on('GET', PRICES, {
            items: opts.prices ?? [PRICE_ROW], cursorForOlder: null, totalCount: (opts.prices ?? [PRICE_ROW]).length,
            defaultCurrencyCode: opts.defaultCurrencyCode === undefined ? 'USD' : opts.defaultCurrencyCode,
        })
        .on('GET', COMPONENTS, opts.components ?? [])
        .on('PATCH', ONE_SECURITY, bump)
        .on('PUT', COMPONENTS, bump)
        .on('POST', PRICES, (call: StubbedCall) => { bump(call); return { priceId: 'price-new' }; })
        .on('PATCH', ONE_PRICE, bump)
        .on('DELETE', ONE_PRICE, (call: StubbedCall) => {
            served.live = { ...served.live, version: Number(call.headers.get('If-Match')?.replaceAll('"', '')) + 1 };
            return undefined;
        });
    return served;
}

/** The routes the sheets' links name, so a link has its real address. */
function routed(Host: () => ReactNode, queryClient: QueryClient) {
    window.scrollTo = (() => {}) as typeof window.scrollTo;
    const root = createRootRoute();
    const here = createRoute({
        getParentRoute: () => root, path: '/', component: () => createElement(Fragment, null, Host()),
    });
    const system = createRoute({
        getParentRoute: () => root, path: '/system', component: () => createElement('main', null, 'system'),
    });
    const router = createRouter({
        routeTree: root.addChildren([here, system]),
        history: createMemoryHistory({ initialEntries: ['/'] }),
        context: { queryClient },
    });
    return createElement(
        QueryClientProvider,
        { client: queryClient },
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        createElement(RouterProvider, { router: router as any }),
    );
}

/** A host that closes the sheet when it asks to, as the page does, and reports it. */
function Closing({ children, onClose }: { children: (close: () => void) => ReactNode; onClose: () => void }) {
    const [open, setOpen] = useState(true);
    return open
        ? createElement(Fragment, null, children(() => { onClose(); setOpen(false); }))
        : createElement('p', null, 'closed');
}

/**
 * The price sheet over a client holding the security, as the page leaves it when an editor opens. With
 * `prices` the client holds the page's prices too (the sheet reads the default currency from them).
 */
export function renderPriceSheet(price: SecurityPriceRow | null, opts: {
    security?: SecurityDetail | null;
    defaultCurrencyCode?: string | null | undefined;
} = {}) {
    const onClose = vi.fn();
    const queryClient = newClient();
    const security = opts.security === undefined ? detail() : opts.security;
    if (security !== null) queryClient.setQueryData(SECURITY_KEY, security);
    if (opts.defaultCurrencyCode !== undefined) {
        queryClient.setQueryData(PRICES_KEY, {
            pages: [{ items: [], cursorForOlder: null, totalCount: 0, defaultCurrencyCode: opts.defaultCurrencyCode }],
            pageParams: [null],
        });
    }
    const result = render(routed(() => createElement(
        Closing,
        { onClose, children: (close: () => void) => createElement(PriceEditorSheet, {
            ledgerId: LEDGER, securityId: SECURITY, price, onClose: close,
        }) },
    ), queryClient));
    return { onClose, queryClient, ...result };
}

/** Edit security over a client holding the security (null: a cold cache the sheet reads from). */
export function renderEditSheet(opts: { security?: SecurityDetail | null } = {}) {
    const onClose = vi.fn();
    const queryClient = newClient();
    const security = opts.security === undefined ? detail() : opts.security;
    if (security !== null) queryClient.setQueryData(SECURITY_KEY, security);
    const result = render(routed(() => createElement(
        Closing,
        { onClose, children: (close: () => void) => createElement(EditSecuritySheet, {
            ledgerId: LEDGER, securityId: SECURITY, onClose: close,
        }) },
    ), queryClient));
    return { onClose, queryClient, ...result };
}

/** The desktop page, at the Prices tab when asked: its dialogs are the ones a body is held equal to. */
export function renderDesktopPage(tab?: 'prices') {
    const queryClient = newClient();
    const root = createRootRoute();
    const page = createRoute({
        getParentRoute: () => root,
        path: '/ledgers/$ledgerId/securities/$securityId',
        component: SecurityDetailPage,
    });
    const other = (path: string) => createRoute({
        getParentRoute: () => root, path, component: () => createElement('main', null, 'elsewhere'),
    });
    const router = createRouter({
        routeTree: root.addChildren([
            page,
            other('/ledgers/$ledgerId/securities'),
            other('/ledgers/$ledgerId'),
            other('/ledgers/$ledgerId/accounts/$accountId'),
        ]),
        history: createMemoryHistory({
            initialEntries: [`/ledgers/${LEDGER}/securities/${SECURITY}${tab ? `?tab=${tab}` : ''}`],
        }),
        context: { queryClient },
    });
    window.scrollTo = (() => {}) as typeof window.scrollTo;
    const result = render(
        createElement(
            QueryClientProvider,
            { client: queryClient },
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            createElement(RouterProvider, { router: router as any }),
        ),
    );
    return { queryClient, ...result };
}
