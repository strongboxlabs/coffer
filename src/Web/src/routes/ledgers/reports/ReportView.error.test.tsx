import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from '@tanstack/react-router';

import { problem, stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import type { ReportResult, ReturnsSeriesResult } from '@/types/report';

import { ReportView } from './ReportView';

/**
 * A report that fails to run says so and offers Try again, which asks again,
 * in both views. Through the real page, the server mocked at fetch. Every name
 * and figure is invented.
 */

const LEDGER = 'ledger-1';

afterEach(() => {
    vi.unstubAllGlobals();
});

const SUMMARY: ReportResult = {
    rows: [{ period: '2026-03', groupId: 'cat-a', groupName: 'Category A', groupPath: ['Category A'], parentId: null, amount: 70, currencyCode: 'USD' }],
    total: 70, fromUtc: '2026-03-01T00:00:00Z', toUtc: '2026-04-01T00:00:00Z',
    periodTotals: [{ period: '2026-03', amount: 70 }], groupTotals: [], currencyCode: 'USD',
    periodCount: 1, averageTotal: 70, previous: null,
};

const SERIES: ReturnsSeriesResult = {
    from: '2026-01-01T00:00:00Z', to: '2026-02-28T00:00:00Z', interval: 'month', benchmark: null,
    computedAt: '2026-03-01T00:00:00Z', engineVersion: 'test', summary: null,
    series: [{
        scope: 'ledger', accountIds: null, accountId: null, accountName: null, currencyCode: 'USD',
        points: ['2026-01-31', '2026-02-28'].map((d, i) => ({
            periodEnd: `${d}T00:00:00Z`, index: 100 + i, indexUnavailableReason: null,
            periodReturn: null, periodReturnUnavailableReason: 'before_first_funding' as const, coveredDays: 30,
            gain: i, gainUnavailableReason: null, mwrTrailingYear: null, mwrUnavailableReason: 'under_a_year_covered' as const,
            rateUnavailable: [], benchmark: null, benchmarkUnavailableReason: null, benchmarkUnavailableDate: null,
            benchmarkRateUnavailable: [],
        })),
    }],
};

/** The view at `search`, the report's own endpoint answered by `route`. */
function renderView(search: string, route: (stub: FetchStub) => void): FetchStub {
    const stub = stubFetch()
        .on('GET', /^\/api\/ledgers$/, [{ id: LEDGER, name: 'Synthetic', role: 'owner', currencyCode: 'USD' }])
        .on('GET', /\/accounts$/, []);
    route(stub);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = createRootRoute();
    const router = createRouter({
        routeTree: root.addChildren([
            createRoute({ getParentRoute: () => root, path: '/ledgers/$ledgerId/reports/view', component: ReportView }),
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

describe('an aggregation report that fails to run', () => {
    it('says why with Try again, and Try again runs it again', async () => {
        let failing = true;
        const stub = renderView('groupBy=Category&bucket=Month', (s) => s
            .on('GET', /\/reports\/summary$/, () => (failing ? problem(500, 'The report could not be run.') : SUMMARY)));
        const user = userEvent.setup();

        expect(await screen.findByRole('alert')).toHaveTextContent('The report could not be run.');

        failing = false;
        await user.click(screen.getByRole('button', { name: 'Try again' }));

        expect(await screen.findByRole('table')).toHaveTextContent('Category A');
        expect(stub.callsTo('GET', /\/reports\/summary$/)).toHaveLength(2);
    });
});

describe('a Returns report that fails to run', () => {
    it('says why with Try again, and Try again runs it again', async () => {
        let failing = true;
        const stub = renderView('kind=returns&view=table', (s) => s
            .on('GET', /\/reports\/returns-series$/, () => (failing ? problem(500, 'The returns could not be worked out.') : SERIES)));
        const user = userEvent.setup();

        expect(await screen.findByRole('alert')).toHaveTextContent('The returns could not be worked out.');

        failing = false;
        await user.click(screen.getByRole('button', { name: 'Try again' }));

        expect(await screen.findByRole('table')).toBeInTheDocument();
        expect(stub.callsTo('GET', /\/reports\/returns-series$/)).toHaveLength(2);
    });
});
