import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from '@tanstack/react-router';

import { stubFetch, type FetchStub, type StubbedCall } from '@/lib/annotations/fetchStub';
import { createAppRouter } from '@/router';
import type { ReportResult, ReportSpec } from '@/types/report';

import { ReportView } from './ReportView';
import { groupTotal } from './reportTestFixtures';

// The report's table and chart on the page (ADR-0104 D4): totals from the server,
// a sort that saves with the report and is never asked of the server, and the
// figure whose transactions are open. Through the real page and the app's own
// reading of the URL, the server mocked at fetch. Every name and figure is invented.

const LEDGER = 'ledger-1';
const READER = { id: 'user-1', username: 'reader', displayName: 'Reader', isAdmin: false };

afterEach(() => {
    vi.unstubAllGlobals();
});

/**
 * Two categories over three months. Category A's cells are a third each, rounded
 * one by one, so they add up to less than its own total, which the server rounds
 * once.
 */
const SUMMARY: ReportResult = {
    rows: [
        ...['2026-01', '2026-02', '2026-03'].map((period) => ({
            period, groupId: 'cat-a', groupName: 'Category A', groupPath: ['Category A'], parentId: null, amount: 33.33, currencyCode: 'USD',
        })),
        { period: '2026-02', groupId: 'cat-b', groupName: 'Category B', groupPath: ['Category B'], parentId: null, amount: 250, currencyCode: 'USD' },
    ],
    total: 350,
    fromUtc: '2026-01-01T00:00:00Z', toUtc: '2026-04-01T00:00:00Z',
    periodTotals: [{ period: '2026-01', amount: 33.33 }, { period: '2026-02', amount: 283.33 }, { period: '2026-03', amount: 33.34 }],
    groupTotals: [
        groupTotal({ groupId: 'cat-b', groupName: 'Category B', amount: 250, average: 83.33, percent: 71.4 }),
        groupTotal({ groupId: 'cat-a', groupName: 'Category A', amount: 100, average: 33.33, percent: 28.6 }),
    ],
    currencyCode: 'USD', periodCount: 3, averageTotal: 116.67, previous: null,
};

/** The summary with a comparison, as the server answers `compare`. */
const COMPARED: ReportResult = {
    ...SUMMARY,
    groupTotals: [
        groupTotal({ groupId: 'cat-b', groupName: 'Category B', amount: 250, previous: 200, change: 50, changePercent: 25 }),
        groupTotal({ groupId: 'cat-a', groupName: 'Category A', amount: 100, previous: 0, change: 100, changePercent: null, isNew: true }),
    ],
    previous: { fromUtc: '2025-10-01T00:00:00Z', toUtc: '2026-01-01T00:00:00Z', total: 200, change: 150, changePercent: 75 },
};

/** The report view route's own reading of the URL, as the app's router has it. */
function appValidateSearch() {
    const router = createAppRouter(new QueryClient());
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (router.routesByPath as any)['/ledgers/$ledgerId/reports/view'].options.validateSearch;
}

function renderView(search: string, answer = (call: StubbedCall) => (call.search.has('compare') ? COMPARED : SUMMARY)) {
    const stub = stubFetch()
        .on('GET', /^\/api\/ledgers$/, [{ id: LEDGER, name: 'Synthetic', role: 'owner', currencyCode: 'USD' }])
        .on('GET', /^\/api\/auth\/me$/, READER)
        .on('GET', /\/accounts$/, [])
        .on('GET', /\/reports\/summary$/, answer)
        .on('POST', /\/reports\/saved$/, (call: StubbedCall) => ({
            id: 'saved-1', name: 'Report A', description: null, visibility: 'private', ownerUserId: READER.id, ownerName: READER.displayName,
            spec: (call.body as { spec: ReportSpec }).spec, createdAt: '2026-04-01T00:00:00Z', updatedAt: '2026-04-01T00:00:00Z',
        }));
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
    return { stub, router };
}

const summaries = (stub: FetchStub) => stub.callsTo('GET', /\/reports\/summary$/);
const rowOf = (name: string) => screen.getByRole('rowheader', { name }).closest('tr')!;
const LAST_3 = 'dateMode=Sliding&windowCount=3&windowUnit=Month&windowAlign=true';

describe('a row\'s total is the server\'s, never a sum of its cells', () => {
    it('is the server\'s group total, not its rounded cells added up', async () => {
        renderView(`groupBy=Category&bucket=Month&${LAST_3}`);
        const table = await screen.findByRole('table');
        const cells = within(rowOf('Category A')).getAllByRole('cell').map((c) => c.textContent);
        expect(cells).toEqual(['$33.33', '$33.33', '$33.33', '$100.00', '$33.33', '28.6%']);
        expect(within(table).queryByText('$99.99')).toBeNull();
    });
});

describe('a sort', () => {
    it('goes into the link and into a save, and never into the question asked of the server', async () => {
        const user = userEvent.setup();
        const { stub, router } = renderView(`groupBy=Category&bucket=Month&${LAST_3}`);
        await screen.findByRole('table');
        expect(screen.getAllByRole('rowheader').map((h) => h.textContent)).toEqual(['Category A', 'Category B', 'Total']);

        await user.click(within(screen.getByRole('columnheader', { name: 'Total' })).getByRole('button'));
        await waitFor(() => expect(screen.getAllByRole('rowheader').map((h) => h.textContent)).toEqual(['Category B', 'Category A', 'Total']));
        const search = router.state.location.search as Record<string, unknown>;
        expect([search.sortBy, search.sortDir]).toEqual(['Total', 'desc']);
        // The same question: answered once, and never with a sort in it.
        expect(summaries(stub)).toHaveLength(1);
        expect(summaries(stub).every((c) => !c.search.has('sortBy') && !c.search.has('sortDir'))).toBe(true);

        await user.click(screen.getByRole('button', { name: 'Save as…' }));
        await user.type(screen.getByLabelText('Name'), 'Report A');
        await user.click(screen.getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(stub.callsTo('POST', /\/reports\/saved$/)).toHaveLength(1));
        const saved = (stub.callsTo('POST', /\/reports\/saved$/)[0]!.body as { spec: ReportSpec }).spec;
        expect([saved.sortBy, saved.sortDir]).toEqual(['Total', 'desc']);
    });

    it('opens a link that carries one in that order', async () => {
        renderView(`groupBy=Category&bucket=Month&${LAST_3}&sortBy=Percent&sortDir=desc`);
        await screen.findByRole('table');
        expect(screen.getAllByRole('rowheader').map((h) => h.textContent)).toEqual(['Category B', 'Category A', 'Total']);
        expect(screen.getByRole('columnheader', { name: '% of total' })).toHaveAttribute('aria-sort', 'descending');
    });
});

describe('the figure whose transactions are open', () => {
    it('stays outlined through a sort, and closes when the question changes', async () => {
        const user = userEvent.setup();
        renderView(`groupBy=Category&bucket=Month&${LAST_3}`);
        await screen.findByRole('table');
        const open = () => document.querySelectorAll('[aria-current="true"]');

        // Category B's total; its February is the same figure.
        const total = () => within(rowOf('Category B')).getAllByRole('button', { name: '$250.00' }).at(-1)!;
        await user.click(total());
        expect(open()).toHaveLength(1);
        expect(open()[0]).toBe(total());

        await user.click(within(screen.getByRole('columnheader', { name: 'Total' })).getByRole('button'));
        await waitFor(() => expect(screen.getAllByRole('rowheader')[0]).toHaveTextContent('Category B'));
        expect(open()).toHaveLength(1);
        expect(open()[0]).toBe(total());

        await user.selectOptions(screen.getByLabelText('Period'), 'Quarter');
        await waitFor(() => expect(open()).toHaveLength(0));
        expect(screen.getByRole('table')).toBeInTheDocument();
    });
});

describe('a comparison on the page', () => {
    it('shows Previous, Change and Change % for the window, hiding Average and % of total', async () => {
        renderView(`groupBy=Category&bucket=Month&${LAST_3}&compare=PreviousPeriod`);
        await screen.findByRole('table');
        expect(screen.getAllByRole('columnheader').map((h) => h.textContent))
            .toEqual(['Category', '2026-01', '2026-02', '2026-03', 'Total', 'Previous period', 'Change', 'Change %']);
        expect(within(rowOf('Category B')).getAllByRole('cell').map((c) => c.textContent).slice(-3)).toEqual(['$200.00', '+$50.00', '+25.0%']);
        expect(within(rowOf('Category A')).getAllByRole('cell').map((c) => c.textContent).slice(-3)).toEqual(['—', '+$100.00', 'new']);
    });
});

describe('the chart on the page', () => {
    it('asks for no comparison, and draws the server\'s totals', async () => {
        const { stub } = renderView(`groupBy=Category&bucket=Month&${LAST_3}&compare=PreviousPeriod&view=chart`);
        const plot = await screen.findByRole('group', { name: /series/ });
        expect(summaries(stub).at(-1)!.search.has('compare')).toBe(false);
        const figure = plot.closest('figure')!;
        expect(figure.querySelector('[data-period-total="2026-03"]')).toHaveTextContent('$33.34');
        expect(figure.querySelector('[data-legend-total]')).toHaveTextContent('$350.00');
    });

    it('outlines the segment whose transactions are open', async () => {
        const user = userEvent.setup();
        renderView(`groupBy=Category&bucket=Month&${LAST_3}&view=chart`);
        const segment = await screen.findByRole('button', { name: 'Category B · 2026-02 · $250.00' });
        await user.click(segment);
        expect(segment.getAttribute('class')).toMatch(/(^| )stroke-accent( |$)/);
    });

    it('keeps Table one press away when the chart has nothing to draw', async () => {
        const user = userEvent.setup();
        const { router } = renderView(`groupBy=Category&bucket=Month&${LAST_3}&view=chart`, () => ({
            ...SUMMARY, rows: [], groupTotals: [], total: 0, periodTotals: [],
        }));
        await screen.findByText('Nothing in this range. Widen the range, or change the measure.');
        await user.click(screen.getByRole('button', { name: 'Table' }));
        await waitFor(() => expect((router.state.location.search as Record<string, unknown>).view).toBe('table'));
        // On the table, with nothing to show, there is no second view to offer.
        await waitFor(() => expect(screen.queryByRole('button', { name: 'Chart' })).toBeNull());
    });
});
