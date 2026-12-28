import { render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from '@tanstack/react-router';

import { stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import { createAppRouter } from '@/router';
import type { AccountSummary } from '@/lib/types';

import { ReportView } from '../ReportView';

// Test support for a report view of its own kind (ADR-0118): the one /reports/view
// route with the app's own reading of the URL, the register and Reports routes its
// links point at, and the server mocked at fetch. Every name and figure is invented.

export const LEDGER = 'ledger-1';

/** The report view route's own reading of the URL, as the app's router has it. */
function appValidateSearch() {
    const router = createAppRouter(new QueryClient());
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (router.routesByPath as any)['/ledgers/$ledgerId/reports/view'].options.validateSearch;
}

export const account = (over: Partial<AccountSummary> & Pick<AccountSummary, 'id' | 'name' | 'accountType'>): AccountSummary => ({
    ledgerId: LEDGER, parentId: null, categoryKind: null, currencyCode: 'USD', isActive: true, isSystem: false,
    feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null, version: 1, isTradeCommission: false, ...over,
});

/**
 * Renders `/ledgers/ledger-1/reports/view?<search>` with the ledger list, its accounts
 * and no saved reports answered; the caller routes the report's own endpoints.
 */
export function renderReportView(
    search: string, accounts: AccountSummary[] = [], role = 'owner',
): { stub: FetchStub; router: ReturnType<typeof createRouter> } {
    const stub = stubFetch()
        .on('GET', /^\/api\/ledgers$/, [{ id: LEDGER, name: 'Synthetic', role, currencyCode: 'USD' }])
        .on('GET', /\/reports\/saved$/, [])
        .on('GET', /\/accounts$/, accounts);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = createRootRoute();
    const router = createRouter({
        routeTree: root.addChildren([
            createRoute({
                getParentRoute: () => root,
                path: '/ledgers/$ledgerId/reports/view',
                component: ReportView,
                validateSearch: appValidateSearch(),
            }),
            createRoute({ getParentRoute: () => root, path: '/ledgers/$ledgerId/reports', component: () => <main>reports</main> }),
            createRoute({ getParentRoute: () => root, path: '/ledgers/$ledgerId/accounts/$accountId', component: () => <main>register</main> }),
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
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { stub, router: router as any };
}
