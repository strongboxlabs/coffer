import { afterEach, beforeEach, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    type AnyRoute,
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    RouterProvider,
} from '@tanstack/react-router';

import { stubFetch, type FetchStub, type StubbedCall } from '@/lib/annotations/fetchStub';
import { LAYOUT_STORAGE_KEY } from '@/lib/layoutMode';
import type {
    Benchmark, FxPair, FxRate, FxRatePage, FxRatesView, QuoteProvider, SnapshotSummary,
} from '@/lib/types';

import { ExchangeRatesPanel } from '../ExchangeRatesPanel';
import { MarketDataPanel } from '../MarketDataPanel';
import { SnapshotsPanel } from '../SnapshotsPanel';
import { ExchangeRatesPhone } from './ExchangeRatesPhone';
import { QuotesPhone } from './QuotesPhone';
import { SnapshotsPhone } from './SnapshotsPhone';

/**
 * What the phone Settings sections' tests share (Snapshots, Quotes, Exchange rates): one synthetic
 * ledger (Ledger A), the records to give it, one answer for every read and write the three sections
 * make, mocked at `fetch`, and a router mounting either the desktop panel or the phone section. A test
 * file calls `installSettingsHarness()` once at its top. Every name, symbol and figure is synthetic.
 */

export const LEDGER_ID = '00000000-0000-0000-0000-0000000000a1';

export type Role = 'owner' | 'editor' | 'viewer';
export type Layout = 'desktop' | 'phone';
export type Section = 'snapshots' | 'quotes' | 'rates';

let stub: FetchStub;

/** The fetch stub of the running test, for a test that adds an answer of its own. */
export const currentStub = (): FetchStub => stub;

/** A fresh stub per test, taken down after it with the layout preference. */
export function installSettingsHarness(): void {
    beforeEach(() => {
        stub = stubFetch();
        vi.stubGlobal('scrollTo', () => {});
    });
    afterEach(async () => {
        window.localStorage.removeItem(LAYOUT_STORAGE_KEY);
        vi.unstubAllGlobals();
        // A closed sheet gives its history entry back a moment later.
        await act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 30)); });
        window.history.replaceState(null, '', '/');
    });
}

// ---- Snapshots ------------------------------------------------------------------------------------

export const LIVE_SCHEMA = '230_flip_header_overrides_to_originals.sql';
export const OLD_SCHEMA = '226_register_scopes_to_many_accounts.sql';

export const snap = (id: string, over: Partial<SnapshotSummary> = {}): SnapshotSummary => ({
    id,
    createdAt: '2026-09-25T03:05:00Z',
    createdByUserId: 'user-1',
    kind: 'auto',
    description: null,
    schemaVersion: LIVE_SCHEMA,
    contentSizeStored: 23_400_000,
    restorable: true,
    ...over,
});

/** Snapshots in a spread of states: an auto one, a manual one with a note, one a schema change retired. */
export const SAMPLE_SNAPSHOTS: SnapshotSummary[] = [
    snap('s-auto', { createdAt: '2026-09-25T03:05:00Z', kind: 'auto' }),
    snap('s-note', { createdAt: '2026-09-20T14:30:00Z', kind: 'manual', description: 'before import', contentSizeStored: 1_500_000 }),
    snap('s-old', { createdAt: '2026-08-01T09:00:00Z', kind: 'manual', schemaVersion: OLD_SCHEMA, restorable: false }),
];

// ---- Quotes ---------------------------------------------------------------------------------------

export const PROVIDERS: QuoteProvider[] = [
    { key: 'yahoo', displayName: 'Yahoo Finance', host: 'query1.finance.yahoo.com' },
    { key: 'frankfurter', displayName: 'Frankfurter exchange rates', host: 'rates.example.test' },
];

export const bench = (id: string, symbol: string, over: Partial<Benchmark> = {}): Benchmark => ({
    id, symbol, name: `Fund ${symbol}`, currencyCode: 'USD', position: 1, availability: null, ...over,
});

// ---- Exchange rates -------------------------------------------------------------------------------

export const pair = (from: string, to: string, over: Partial<FxPair> = {}): FxPair => ({
    fromCurrency: from, toCurrency: to, neededFor: ['net-worth'],
    neededFrom: '2026-03-03', fetchedFromDate: '2026-03-03', fetchedThroughDate: '2026-11-10',
    latestManualDate: null, coveredThroughDate: '2026-11-10', rateCount: 3,
    firstRateDate: '2026-03-03', missingDays: [],
    neededBy: [{
        neededFor: 'net-worth', id: `acct-${from.toLowerCase()}`, name: `Checking ${from}`,
        symbol: null, accountId: null, accountName: null,
    }],
    ...over,
});

export const rate = (date: string, value: number, source: FxRate['source'] = 'frankfurter'): FxRate =>
    ({ date, rate: value, source, upstream: source === 'frankfurter' ? 'SRC' : null, enteredByUserId: null });

export const EUR_USD = pair('EUR', 'USD', { rateCount: 3, latestManualDate: '2026-11-07' });
export const JPY_USD = pair('JPY', 'USD', {
    neededFor: ['position'], rateCount: 0, firstRateDate: null, coveredThroughDate: null,
    fetchedFromDate: null, fetchedThroughDate: null,
    missingDays: [{ fromDate: '2026-11-01', throughDate: '2026-11-12' }],
    neededBy: [{
        neededFor: 'position', id: 'sec-1', name: 'Security A', symbol: 'SECA',
        accountId: 'acct-b', accountName: 'Brokerage A',
    }],
});
export const KWD_USD = pair('KWD', 'USD', { rateCount: 1 });

/** Each pair's stored rates, newest first, by `FROM-TO`. */
export const STORED: Record<string, FxRate[]> = {
    'EUR-USD': [rate('2026-11-09', 1.0842), rate('2026-11-07', 1.0815, 'manual'), rate('2026-11-06', 1.0801)],
    'JPY-USD': [],
    'KWD-USD': [rate('2026-11-09', 3.25)],
};

/** The server's paging: rates before `before`, newest first, `limit` of them. */
export function ratePage(
    from: string, to: string, stored: Record<string, FxRate[]>,
    opts: { before?: string | null; limit?: number } = {},
): FxRatePage {
    const all = (stored[`${from}-${to}`] ?? []).filter((r) => opts.before == null || r.date < opts.before);
    const take = opts.limit ?? 100;
    const rates = all.slice(0, take);
    return {
        fromCurrency: from, toCurrency: to, rates,
        nextBefore: all.length > take ? rates[rates.length - 1]!.date : null,
    };
}

// ---- The server -----------------------------------------------------------------------------------

const ledgerPath = String.raw`^/api/ledgers/${LEDGER_ID}`;
export const ROUTES = {
    ledgers: /^\/api\/ledgers$/,
    snapshots: new RegExp(`${ledgerPath}/snapshots$`),
    snapshot: new RegExp(`${ledgerPath}/snapshots/[^/]+$`),
    restore: new RegExp(`${ledgerPath}/snapshots/[^/]+/restore$`),
    schedule: new RegExp(`${ledgerPath}/schedules/[^/]+$`),
    providers: new RegExp(`${ledgerPath}/quote-providers$`),
    quotes: new RegExp(`${ledgerPath}/preferences/quotes$`),
    benchmarks: new RegExp(`${ledgerPath}/benchmarks$`),
    benchmark: new RegExp(`${ledgerPath}/benchmarks/[^/]+$`),
    fxView: new RegExp(`${ledgerPath}/fx-rates$`),
    fxPair: new RegExp(`${ledgerPath}/fx-rates/[A-Z]{3}/[A-Z]{3}$`),
} as const;

export interface Served {
    role?: Role;
    snapshots?: SnapshotSummary[];
    providers?: QuoteProvider[];
    /** The reader's enabled providers. */
    enabled?: string[];
    benchmarks?: Benchmark[];
    view?: FxRatesView;
    stored?: Record<string, FxRate[]>;
}

/** Answers every read the three sections make, and the writes with the shape the server answers. */
export function serveSettings({
    role = 'owner', snapshots = SAMPLE_SNAPSHOTS, providers = PROVIDERS, enabled = ['yahoo', 'frankfurter'],
    benchmarks = [], view = { reportingCurrency: 'USD', pairs: [EUR_USD, JPY_USD, KWD_USD] }, stored = STORED,
}: Served = {}): FetchStub {
    return stub
        .on('GET', ROUTES.ledgers, [{ id: LEDGER_ID, name: 'Ledger A', role, currencyCode: 'USD' }])
        .on('GET', ROUTES.snapshots, snapshots)
        .on('POST', ROUTES.snapshots, () => ({ snapshot: snap('s-new', { kind: 'manual' }) }))
        .on('POST', ROUTES.restore, undefined)
        .on('DELETE', ROUTES.snapshot, undefined)
        .on('GET', ROUTES.schedule, (call: StubbedCall) => schedule(call.path, false))
        .on('PUT', ROUTES.schedule, (call: StubbedCall) => schedule(call.path, true, call.body as Record<string, unknown>))
        .on('GET', ROUTES.providers, providers)
        .on('GET', ROUTES.quotes, { enabledProviders: enabled })
        .on('PUT', ROUTES.quotes, (call: StubbedCall) => call.body)
        .on('GET', ROUTES.benchmarks, benchmarks)
        .on('POST', ROUTES.benchmarks, (call: StubbedCall) => bench('b-new', String((call.body as { symbol: string }).symbol).trim().toUpperCase()))
        .on('DELETE', ROUTES.benchmark, undefined)
        .on('GET', ROUTES.fxView, view)
        .on('GET', ROUTES.fxPair, (call: StubbedCall) => {
            const [, from, to] = /\/fx-rates\/([A-Z]{3})\/([A-Z]{3})$/.exec(call.path)!;
            const limit = call.search.get('limit');
            return ratePage(from!, to!, stored, { before: call.search.get('before'), limit: limit === null ? undefined : Number(limit) });
        })
        .on('POST', ROUTES.fxView, (call: StubbedCall) => {
            const body = call.body as { date: string; rate: number };
            return rate(body.date, body.rate, 'manual');
        });
}

function schedule(path: string, saved: boolean, body: Record<string, unknown> = {}) {
    return {
        enabled: saved ? body.enabled ?? false : false,
        hourLocal: saved ? body.hourLocal ?? 3 : 3,
        minuteLocal: saved ? body.minuteLocal ?? 1 : 1,
        timezone: 'UTC', lastRunAt: null, nextRunAt: null, consecutiveFailures: 0,
        lastError: null, lastFailureAt: null, disabledReason: null,
        jobType: path.split('/').pop(),
    };
}

// ---- Rendering ------------------------------------------------------------------------------------

function newClient() {
    return new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
}

const DESKTOP = {
    snapshots: () => <SnapshotsPanel ledgerId={LEDGER_ID} />,
    quotes: () => <MarketDataPanel ledgerId={LEDGER_ID} />,
    rates: () => <ExchangeRatesPanel ledgerId={LEDGER_ID} />,
} as const;
const PHONE = { snapshots: SnapshotsPhone, quotes: QuotesPhone, rates: ExchangeRatesPhone } as const;

/**
 * One Settings section at `/ledgers/:ledgerId/settings`: the desktop panel or the phone section, in a
 * router with a marker at the places a link in it leads to.
 */
export function renderSection(layout: Layout, section: Section): { queryClient: QueryClient } {
    window.localStorage.setItem(LAYOUT_STORAGE_KEY, layout);
    const queryClient = newClient();
    const root = createRootRoute();
    const settings = createRoute({
        getParentRoute: () => root, path: '/ledgers/$ledgerId/settings',
        component: layout === 'phone' ? PHONE[section] : DESKTOP[section],
    });
    const marker = (path: string, text: string): AnyRoute =>
        createRoute({ getParentRoute: () => root, path, component: () => <div>{text}</div> });
    const router = createRouter({
        routeTree: root.addChildren([
            settings,
            marker('/ledgers/$ledgerId/accounts/$accountId', 'register page'),
            marker('/ledgers/$ledgerId/securities/$securityId', 'security page'),
        ]),
        history: createMemoryHistory({ initialEntries: [`/ledgers/${LEDGER_ID}/settings`] }),
        context: { queryClient },
    });
    render(
        <QueryClientProvider client={queryClient}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <RouterProvider router={router as any} />
        </QueryClientProvider>,
    );
    return { queryClient };
}

/** The writes the stub saw, in order: method, path, and body. */
export function writes(s: FetchStub): Array<{ method: string; path: string; body: unknown }> {
    return s.calls
        .filter((c) => c.method !== 'GET')
        .map((c) => ({ method: c.method, path: c.path.replace(LEDGER_ID, ':ledger'), body: c.body }));
}
