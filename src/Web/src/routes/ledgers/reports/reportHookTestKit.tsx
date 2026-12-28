import { act, render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from '@tanstack/react-router';

import { createAppRouter } from '@/router';
import type { ReportSpec, SavedReport } from '@/types/report';

/**
 * Test support for the report hooks: a bare host calls the hook at the real router's own
 * reading of the URL (so the search a hook sees is the one the app gives it), the server
 * mocked at `fetch` by the caller (`stubFetch`). Nothing here asserts anything.
 */

export const REPORT_LEDGER = 'ledger-1';
export const REPORT_OWNER = { id: 'user-1', username: 'owner', displayName: 'Owner A', isAdmin: false };
export const REPORT_OTHER = { id: 'user-2', username: 'member', displayName: 'Member B', isAdmin: false };

/** A saved report as the server lists it: its owner is `REPORT_OWNER` unless said. */
export function savedReportFixture(over: Partial<SavedReport> = {}): SavedReport {
    return {
        id: 'rep-1', name: 'Report A', description: 'What report A is for.',
        spec: { measure: 'Spending', groupBy: 'Category', bucket: 'Month', rollup: true } as unknown as ReportSpec,
        visibility: 'private', ownerUserId: REPORT_OWNER.id, ownerName: REPORT_OWNER.displayName,
        createdAt: '2026-10-01T00:00:00Z', updatedAt: '2026-10-01T00:00:00Z', ...over,
    };
}
export const REPORT_VIEW_PATH = '/ledgers/$ledgerId/reports/view';
export const REPORT_CATALOG_PATH = '/ledgers/$ledgerId/reports';

/** The route's own reading of the URL, as the app's router has it. */
function appValidateSearch(path: string) {
    const router = createAppRouter(new QueryClient());
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (router.routesByPath as any)[path].options.validateSearch;
}

export interface MountedHook<T> {
    /** The hook's latest return value. */
    current: () => T;
    queryClient: QueryClient;
    /** Where the URL is now, as the app reads it. */
    location: () => { pathname: string; search: Record<string, unknown> };
    /** How many entries the history holds: a replace leaves it as it was. */
    historyLength: () => number;
}

export async function mountReportHook<T>(
    hook: () => T,
    { path = REPORT_VIEW_PATH, search = '' }: { path?: string; search?: string } = {},
): Promise<MountedHook<T>> {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const held: { value?: T } = {};
    function Host() {
        held.value = hook();
        return null;
    }
    const root = createRootRoute();
    const route = createRoute({
        getParentRoute: () => root,
        path,
        component: Host,
        validateSearch: appValidateSearch(path),
    });
    const concrete = path.replace('$ledgerId', REPORT_LEDGER);
    const router = createRouter({
        routeTree: root.addChildren([route]),
        history: createMemoryHistory({ initialEntries: [`${concrete}${search === '' ? '' : `?${search}`}`] }),
        context: { queryClient },
    });
    // The router resolves the URL before it draws a route, so the hook has run once when this returns.
    await act(async () => {
        render(
            <QueryClientProvider client={queryClient}>
                {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                <RouterProvider router={router as any} />
            </QueryClientProvider>,
        );
        await router.load();
    });
    return {
        current: () => held.value as T,
        queryClient,
        historyLength: () => router.history.length,
        location: () => ({
            pathname: router.state.location.pathname,
            search: router.state.location.search as Record<string, unknown>,
        }),
    };
}
