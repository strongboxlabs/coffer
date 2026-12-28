import { render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from '@tanstack/react-router';

import { stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import { createAppRouter } from '@/router';
import type { AccountSummary } from '@/lib/types';

// Test support for a report kind's page model (a `use<Kind>Report` hook): the hook runs
// in a probe component on the one /reports/view route, with the app's own reading of the
// URL, and the server is mocked at fetch. The probe records what the hook returned on its
// latest render, so a test reads the page model without drawing a page.
// Every name and figure is invented.

export const LEDGER = 'ledger-1';

/** The report view route's own reading of the URL, as the app's router has it. */
function appValidateSearch() {
    const router = createAppRouter(new QueryClient());
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (router.routesByPath as any)['/ledgers/$ledgerId/reports/view'].options.validateSearch;
}

export const accountOf = (
    over: Partial<AccountSummary> & Pick<AccountSummary, 'id' | 'name' | 'accountType'>,
): AccountSummary => ({
    ledgerId: LEDGER, parentId: null, categoryKind: null, currencyCode: 'USD', isActive: true, isSystem: false,
    feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null, version: 1, isTradeCommission: false, ...over,
});

export interface MountedKindHook<T> {
    stub: FetchStub;
    router: ReturnType<typeof createRouter>;
    queryClient: QueryClient;
    /** What the hook returned on its latest render. */
    current: () => T;
}

/**
 * Renders `useHook` at `/ledgers/ledger-1/reports/view?<search>` with the ledger list and
 * its accounts answered; `routes` adds the report's own endpoints before anything renders,
 * so no request goes out unrouted.
 */
export function mountKindHook<T>(
    useHook: () => T,
    search: string,
    options: { accounts?: AccountSummary[]; routes?: (stub: FetchStub) => void; role?: string } = {},
): MountedKindHook<T> {
    const stub = stubFetch()
        .on('GET', /^\/api\/ledgers$/, [{ id: LEDGER, name: 'Synthetic', role: options.role ?? 'owner', currencyCode: 'USD' }])
        .on('GET', /\/reports\/saved$/, [])
        .on('GET', /\/accounts$/, options.accounts ?? []);
    options.routes?.(stub);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    let latest: { value: T } | undefined;
    function Probe() {
        latest = { value: useHook() };
        return null;
    }
    const root = createRootRoute();
    const router = createRouter({
        routeTree: root.addChildren([
            createRoute({
                getParentRoute: () => root,
                path: '/ledgers/$ledgerId/reports/view',
                component: Probe,
                validateSearch: appValidateSearch(),
            }),
            createRoute({ getParentRoute: () => root, path: '/ledgers/$ledgerId/reports', component: () => <main>reports</main> }),
        ]),
        history: createMemoryHistory({ initialEntries: [`/ledgers/${LEDGER}/reports/view?${search}`] }),
        context: { queryClient },
    });
    render(
        <QueryClientProvider client={queryClient}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <RouterProvider router={router as any} />
        </QueryClientProvider>,
    );
    return {
        stub,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        router: router as any,
        queryClient,
        current: () => {
            if (latest === undefined) throw new Error('The hook has not rendered yet.');
            return latest.value;
        },
    };
}
