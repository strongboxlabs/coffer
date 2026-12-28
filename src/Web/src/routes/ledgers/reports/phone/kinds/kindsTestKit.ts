import { createElement } from 'react';
import { vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    Outlet, createBrowserHistory, createRootRoute, createRoute, createRouter, RouterProvider, type RouteComponent,
} from '@tanstack/react-router';

import type { FetchStub, StubbedCall } from '@/lib/annotations/fetchStub';
import { createAppRouter } from '@/router';
import type { AccountSummary } from '@/lib/types';
import type { BoundaryPosition } from '@/lib/boundaryTestFixtures';
import type { ReportResult, ReportRow } from '@/types/report';

import { ACCOUNTS, DINING, HOUSING, LEDGER, RENT, page } from '../../reportLinesTestFixtures';
import { groupTotal } from '../../reportTestFixtures';
import { serve } from '../frameTestKit';

/**
 * What the phone kind views' tests share: the report frame's server (`serve`: the ledger, a reader, the saved
 * reports, the lists a Filter reads) with the report reads added, mocked at `fetch`; and a router on the
 * browser's own history (the one the sheets push their entries to) mounting a view at the report view
 * route, read by the app's own `validateSearch`, with the account register and the ledger's other paths
 * standing by as pages. Every name and figure is invented. A module of its own (not a component file), so a
 * test file takes what it needs from here without a component module exporting more than components.
 */

export { LEDGER };

export const CLEAR = 'measure=Spending&groupBy=Category&bucket=None&dateMode=Sliding&windowCount=1&windowUnit=Year&windowAlign=true';
export const QUARTERLY = 'measure=Spending&groupBy=Category&bucket=Quarter&dateMode=Sliding&windowCount=1&windowUnit=Year&windowAlign=true&rollup=true';

/** The report view route's own reading of the URL, as the app's router has it. */
function appValidateSearch() {
    const router = createAppRouter(new QueryClient());
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (router.routesByPath as any)['/ledgers/$ledgerId/reports/view'].options.validateSearch;
}

export interface ViewOptions {
    summary?: (call: StubbedCall) => unknown;
    lines?: (call: StubbedCall) => unknown;
    csv?: (call: StubbedCall) => unknown;
    netWorth?: (call: StubbedCall) => unknown;
    balances?: (call: StubbedCall) => unknown;
    accounts?: AccountSummary[];
    currency?: string;
    /** More reads the view makes, added before it renders. */
    routes?: (stub: FetchStub) => void;
}

/** A cell of the summary: a group's figure in a period (or the range, with a null period). */
export const cell = (
    period: string | null, groupId: string | null, path: string[], amount: number, over: Partial<ReportRow> = {},
): ReportRow => ({
    period, groupId, groupName: path[path.length - 1]!, groupPath: path, parentId: null, amount, currencyCode: 'USD', ...over,
});

/** A summary answer around its rows: the range, the periods, every total the server would send. */
export function summaryOf(over: Partial<ReportResult> & Pick<ReportResult, 'rows'>): ReportResult {
    return {
        total: 0, fromUtc: '2026-01-01T00:00:00Z', toUtc: '2026-11-26T00:00:00Z', periodTotals: [], groupTotals: [],
        currencyCode: 'USD', periodCount: 1, averageTotal: 0, previous: null, ...over,
    };
}

/** The view at `search`, over the browser's history, with the server of `opts`. */
export function renderView(View: RouteComponent, search: string, opts: ViewOptions = {}) {
    const stub = serve({ currency: opts.currency ?? 'USD', accounts: opts.accounts ?? ACCOUNTS })
        .on('GET', /\/reports\/summary$/, opts.summary ?? (() => summaryOf({ rows: [] })))
        .on('GET', /\/reports\/lines$/, opts.lines ?? (() => page([], { total: 0 })))
        .on('GET', /\/reports\/lines\.csv$/, opts.csv ?? 'Posted date')
        .on('GET', /\/reports\/net-worth-history$/, opts.netWorth ?? (() => ({})))
        .on('GET', /\/reports\/balances$/, opts.balances ?? (() => ({})));
    opts.routes?.(stub);
    window.history.replaceState(null, '', `/ledgers/${LEDGER}/reports/view?${search}`);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const root = createRootRoute({ component: Outlet });
    const router = createRouter({
        routeTree: root.addChildren([
            createRoute({
                getParentRoute: () => root,
                path: '/ledgers/$ledgerId/reports/view',
                component: View,
                validateSearch: appValidateSearch(),
            }),
            createRoute({ getParentRoute: () => root, path: '/ledgers/$ledgerId/accounts/$accountId', component: () => createElement('main', null, 'Register page') }),
            createRoute({ getParentRoute: () => root, path: '/ledgers/$ledgerId/reports', component: () => createElement('main', null, 'Reports list') }),
            createRoute({ getParentRoute: () => root, path: '/ledgers/$ledgerId/settings', component: () => createElement('main', null, 'Settings page') }),
            createRoute({ getParentRoute: () => root, path: '/ledgers/$ledgerId', component: () => createElement('main', null, 'Overview page') }),
        ]),
        history: createBrowserHistory(),
        context: { queryClient },
    });
    const navigate = vi.spyOn(router, 'navigate');
    render(
        createElement(
            QueryClientProvider,
            { client: queryClient },
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            createElement(RouterProvider, { router: router as any }),
        ),
    );
    return { stub, router, navigate, queryClient };
}

/** What a saved blob holds as text, read as a browser reads it. */
export function readBlob(blob: Blob): Promise<string> {
    // A file the server wrote is the runtime's own Blob, which reads itself; one built here is the page's.
    if (typeof blob.text === 'function') return blob.text();
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsText(blob);
    });
}

/** What a saved blob holds as bytes, a byte-order mark included (reading it as text drops the mark). */
export function readBytes(blob: Blob): Promise<number[]> {
    if (typeof blob.arrayBuffer === 'function') return blob.arrayBuffer().then((b) => [...new Uint8Array(b)]);
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve([...new Uint8Array(reader.result as ArrayBuffer)]);
        reader.onerror = () => reject(reader.error);
        reader.readAsArrayBuffer(blob);
    });
}

/** Catches what a CSV export saves: the blobs handed to the download and the names they are saved under. */
export function captureDownloads() {
    const blobs: Blob[] = [];
    const names: string[] = [];
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: (b: Blob) => { blobs.push(b); return 'blob:fake'; } });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download); });
    return { blobs, names };
}

/** Year to date, quarterly and rolled up: a category, and a parent over its child. */
export const YTD_SUMMARY: ReportResult = summaryOf({
    rows: [
        cell('2026-Q2', DINING, ['Dining'], 50),
        cell('2026-Q3', DINING, ['Dining'], 61.75),
        cell('2026-Q3', HOUSING, ['Housing'], 300),
        cell('2026-Q3', RENT, ['Housing', 'Rent'], 300, { parentId: HOUSING }),
    ],
    total: 411.75,
    periodTotals: [
        { period: '2026-Q1', amount: 0 }, { period: '2026-Q2', amount: 50 },
        { period: '2026-Q3', amount: 361.75 }, { period: '2026-Q4', amount: 0 },
    ],
    groupTotals: [
        groupTotal({ groupId: DINING, groupName: 'Dining', amount: 111.75, average: 27.94, percent: 27.1 }),
        groupTotal({ groupId: HOUSING, groupName: 'Housing', amount: 300, average: 75, percent: 72.9 }),
        groupTotal({ groupId: RENT, groupName: 'Rent', groupPath: ['Housing', 'Rent'], amount: 300, average: 75, percent: 72.9 }),
    ],
    periodCount: 4, averageTotal: 102.94,
});

/** A chart's answer: the first category drawn, two groups folded into Other. */
export const YTD_CHARTED: ReportResult = {
    ...YTD_SUMMARY,
    rows: [cell('2026-Q2', DINING, ['Dining'], 50, { drawn: true }), cell('2026-Q3', DINING, ['Dining'], 61.75, { drawn: true })],
    rest: { count: 2, total: 300, byPeriod: [{ period: '2026-Q3', amount: 300 }], only: null },
};


/** A table row by its group's name. */
export const rowOf = (name: string) => screen.getAllByRole('row').find((r) => within(r).queryByRole('rowheader', { name }) !== null)!;
/** A figure of a table row: the button that opens it. */
export const figure = (row: string, amount: string | ((name: string) => boolean), index = 0) => within(rowOf(row)).getAllByRole('button', { name: amount })[index]!;

/** The basis of a position at a currency's places, half away from zero, from the exact texts: no float. */
export function basisText({ quantity, buyPrice }: BoundaryPosition, places: number): string {
    const parts = (t: string) => {
        const [whole = '0', fraction = ''] = t.split('.');
        return { units: BigInt(whole + fraction), scale: fraction.length };
    };
    const q = parts(quantity);
    const p = parts(buyPrice);
    const product = q.units * p.units;
    const drop = q.scale + p.scale - places;
    // Fewer decimals than the currency takes: the figure is exact, scaled up. More: rounded, half away from zero.
    const rounded = drop <= 0
        ? product * 10n ** BigInt(-drop)
        : (product * 2n + 10n ** BigInt(drop)) / (10n ** BigInt(drop) * 2n);
    const digits = rounded.toString().padStart(places + 1, '0');
    return places === 0 ? digits : `${digits.slice(0, -places)}.${digits.slice(-places)}`;
}

/** A figure's text with every kind of space a locale prints as a plain one, as a name is compared. */
export const spaced = (text: string) => text.replace(/\s/g, ' ');
export const named = (expected: string) => (name: string) => spaced(name) === expected;
