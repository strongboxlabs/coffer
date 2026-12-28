import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from '@tanstack/react-router';

import { stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import { createAppRouter } from '@/router';

import { ReportView } from './ReportView';

// The one /reports/view route sends each kind to its own view (ADR-0118): a new kind
// must never fall through to the aggregation, which would read it as Income and
// Expenses. Through the app's own reading of the URL, the server mocked at fetch.

const LEDGER = 'ledger-1';

afterEach(() => {
    vi.unstubAllGlobals();
});

/** The report view route's own reading of the URL, as the app's router has it. */
function appValidateSearch() {
    const router = createAppRouter(new QueryClient());
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (router.routesByPath as any)['/ledgers/$ledgerId/reports/view'].options.validateSearch;
}

function renderView(search: string): FetchStub {
    const stub = stubFetch()
        .on('GET', /^\/api\/ledgers$/, [{ id: LEDGER, name: 'Synthetic', role: 'owner', currencyCode: 'USD' }])
        .on('GET', /\/reports\/saved$/, []);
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
    return stub;
}

describe('the report view, by kind', () => {
    it.each([
        ['net-worth', 'Net worth'], ['balances', 'Account balances'], ['portfolio', 'Portfolio'], ['allocation', 'Asset allocation'],
        ['gains', 'Capital gains'], ['investment-income', 'Investment income'], ['loan-schedule', 'Loan schedule'],
        ['holdings-performance', 'Holdings performance'],
    ])('opens %s as its own report, never as the aggregation', async (kind, name) => {
        const stub = renderView(`kind=${kind}`);
        const crumbs = await screen.findByRole('navigation', { name: /breadcrumb/i });
        expect(within(crumbs).getByText(name)).toBeInTheDocument();
        expect(screen.queryByText('Income and Expenses')).toBeNull();
        expect(stub.callsTo('GET', /\/reports\/summary$/)).toEqual([]);
        // Its region is the one a printout holds.
        expect(document.querySelector('[data-print="report"]')).not.toBeNull();
    });

    it('calls a saved report by its own name', async () => {
        renderView('kind=balances&name=Month-end%20balances');
        const crumbs = await screen.findByRole('navigation', { name: /breadcrumb/i });
        expect(within(crumbs).getByText('Month-end balances')).toBeInTheDocument();
    });
});
