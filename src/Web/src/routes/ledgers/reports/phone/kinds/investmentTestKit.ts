import { createElement } from 'react';
import { afterEach, beforeEach, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    Outlet, createBrowserHistory, createRootRoute, createRoute, createRouter, RouterProvider, type RouteComponent,
} from '@tanstack/react-router';

import type { FetchStub } from '@/lib/annotations/fetchStub';
import { createAppRouter } from '@/router';
import type { AccountSummary } from '@/lib/types';

import { LEDGER, serve } from '../frameTestKit';

/**
 * What the phone report kinds' tests share: one kind view (`PortfolioPhone` and the rest, which take their
 * spec from the URL like the desktop's views and draw their own frame) mounted on the report view route, over
 * the browser's own history, with the frame's server (the ledger, the reader, the lists the Filter reads) and
 * the kind's own endpoints answered at fetch by `routes`. Every name and figure is invented. A test file calls
 * `installKindHarness()` once at its top.
 */

export { LEDGER };

export function installKindHarness(): void {
    beforeEach(() => {
        sessionStorage.clear();
        localStorage.clear();
        window.scrollTo = vi.fn();
        // The report's own default dates read today.
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date(2026, 10, 28, 15, 0, 0));
    });
    afterEach(async () => {
        cleanup();
        vi.useRealTimers();
        // Let what the sheets gave back arrive before the next test reads the history.
        await act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 60)); });
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });
}

/** The report view route's own reading of the URL, as the app's router has it. */
function appValidateSearch() {
    const router = createAppRouter(new QueryClient());
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (router.routesByPath as any)['/ledgers/$ledgerId/reports/view'].options.validateSearch;
}

export function renderKind(
    View: RouteComponent,
    search: string,
    routes: (stub: FetchStub) => void,
    opts: { accounts?: AccountSummary[]; role?: 'owner' | 'editor' | 'viewer'; currency?: string } = {},
) {
    const stub = serve({ accounts: opts.accounts, role: opts.role, currency: opts.currency });
    routes(stub);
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
            createRoute({ getParentRoute: () => root, path: '/ledgers/$ledgerId/reports', component: () => createElement('main', null, 'Reports list') }),
            createRoute({ getParentRoute: () => root, path: '/ledgers/$ledgerId/settings', component: () => createElement('main', null, 'Settings page') }),
            createRoute({ getParentRoute: () => root, path: '/ledgers/$ledgerId', component: () => createElement('main', null, 'Overview page') }),
        ]),
        history: createBrowserHistory(),
        context: { queryClient },
    });
    render(
        createElement(
            QueryClientProvider,
            { client: queryClient },
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            createElement(RouterProvider, { router: router as any }),
        ),
    );
    const searchOf = () => router.state.location.search as Record<string, unknown>;
    return { stub, router, searchOf, queryClient };
}

/** What a saved blob holds as text, read as a browser reads it. */
export function readBlob(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsText(blob);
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
