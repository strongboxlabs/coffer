import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    RouterProvider,
} from '@tanstack/react-router';

import { stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import type { ReportResult, ReportSpec, ReturnsSeriesResult, SavedReport } from '@/types/report';

import { ReportsPage } from './ReportsPage';
import { ReportView } from './ReportView';

/**
 * What a saved report says about itself: its card on the landing and its
 * subtitle once open read the same, in the controls' words, and both name the
 * tag the report is filtered on. Through the real pages, the server mocked at
 * fetch. Every name and figure is invented.
 */

const LEDGER = 'ledger-1';
const READER = { id: 'user-1', username: 'reader', displayName: 'Reader', isAdmin: false };
const TRIPS = '6f1c2a9e-0000-4000-8000-0000000000aa';
const GONE = '6f1c2a9e-0000-4000-8000-0000000000cc';

const LAST_12: Pick<ReportSpec, 'dateMode' | 'windowCount' | 'windowUnit' | 'windowAlign'> = {
    dateMode: 'Sliding', windowCount: 12, windowUnit: 'Month', windowAlign: true,
};

function report(id: string, name: string, spec: ReportSpec): SavedReport {
    return {
        id, name, description: null, spec, visibility: 'private', ownerUserId: READER.id, ownerName: READER.displayName,
        createdAt: '2026-10-01T00:00:00Z', updatedAt: '2026-10-01T00:00:00Z',
    };
}

const SUMMARY: ReportResult = {
    rows: [{ period: '2026-Q1', groupId: null, groupName: 'expense', groupPath: ['expense'], parentId: null, amount: 70, currencyCode: 'USD' }],
    total: 70, fromUtc: '2026-01-01T00:00:00Z', toUtc: '2026-04-01T00:00:00Z',
    periodTotals: [{ period: '2026-Q1', amount: 70 }], groupTotals: [], currencyCode: 'USD',
    periodCount: 1, averageTotal: 70, previous: null,
};

/** As the server answers a filter on a tag no posting carries: nothing. */
const NOTHING: ReportResult = {
    rows: [], total: 0, fromUtc: '2025-11-01T00:00:00Z', toUtc: '2026-11-01T00:00:00Z',
    periodTotals: [], groupTotals: [], currencyCode: 'USD',
    periodCount: 12, averageTotal: 0, previous: null,
};

/** A returns series with nothing in it: what the subtitle says does not depend on it. */
const NO_SERIES: ReturnsSeriesResult = {
    from: '2025-01-01T00:00:00Z', to: '2025-12-31T23:59:59.999999Z', interval: 'month', series: [], benchmark: null,
    computedAt: '2026-01-01T00:00:00Z', engineVersion: 'test', summary: null,
};

afterEach(() => {
    vi.unstubAllGlobals();
});

function renderLanding(saved: SavedReport[], summary: ReportResult = SUMMARY, initial = `/ledgers/${LEDGER}/reports`): FetchStub {
    const stub = stubFetch()
        .on('GET', /^\/api\/ledgers$/, [{ id: LEDGER, name: 'Synthetic', role: 'owner', currencyCode: 'USD' }])
        .on('GET', /^\/api\/auth\/me$/, READER)
        .on('GET', /\/reports\/saved$/, saved)
        .on('GET', /\/reports\/pins$/, [])
        .on('GET', /\/accounts$/, [])
        .on('GET', /\/ledgers\/ledger-1\/tags$/, [
            { id: TRIPS, name: 'Trips', color: null, usageCount: 2, transactionCount: 2 },
        ])
        .on('GET', /\/reports\/summary$/, summary)
        .on('GET', /\/reports\/returns-series$/, NO_SERIES)
        .on('GET', /\/benchmarks$/, []);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = createRootRoute();
    const router = createRouter({
        routeTree: root.addChildren([
            createRoute({ getParentRoute: () => root, path: '/ledgers/$ledgerId/reports', component: ReportsPage }),
            createRoute({ getParentRoute: () => root, path: '/ledgers/$ledgerId/reports/view', component: ReportView }),
            createRoute({ getParentRoute: () => root, path: '/ledgers/$ledgerId', component: () => <main>ledger</main> }),
        ]),
        history: createMemoryHistory({ initialEntries: [initial] }),
        context: { queryClient: qc },
    });
    render(
        <QueryClientProvider client={qc}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <RouterProvider router={router as any} />
        </QueryClientProvider>,
    );
    return stub;
}

const savedRegion = () => screen.getByRole('group', { name: 'Saved reports' });

describe('a saved report\'s card and its open view', () => {
    it('say the same thing, in the controls\' words, with the tag it is filtered on', async () => {
        const described = 'Both · tagged Trips · by income vs expense · quarterly · last 12 months';
        renderLanding([report('rep-1', 'Trips by kind', {
            measure: 'Net', groupBy: 'CategoryKind', bucket: 'Quarter', ...LAST_12, tagIds: [TRIPS],
        })]);
        const user = userEvent.setup();

        const card = await within(await screen.findByRole('group', { name: 'Saved reports' }))
            .findByRole('link', { name: /Trips by kind/ });
        await within(card).findByText(described);

        await user.click(card);

        expect(await screen.findByRole('heading', { level: 1, name: 'Trips by kind' })).toBeInTheDocument();
        expect(await screen.findByText(described)).toBeInTheDocument();
    });

    it('name the tag of a report stored with the legacy one-tag filter, as its view does', async () => {
        // A tab older than the tags list saved `tagId`; the server and the view read it as the one tag.
        const legacy = { measure: 'Net', groupBy: 'CategoryKind', bucket: 'Quarter', ...LAST_12, tagId: TRIPS } as unknown as ReportSpec;
        renderLanding([report('rep-1', 'Report A', legacy)]);

        const card = await within(await screen.findByRole('group', { name: 'Saved reports' }))
            .findByRole('link', { name: /Report A/ });
        expect(await within(card).findByText('Both · tagged Trips · by income vs expense · quarterly · last 12 months'))
            .toBeInTheDocument();
    });

    it('name no tag when the report has no filter, beside one that does', async () => {
        renderLanding([
            report('rep-1', 'Trips by kind', { measure: 'Net', groupBy: 'CategoryKind', bucket: 'Quarter', ...LAST_12, tagIds: [TRIPS] }),
            report('rep-2', 'Expenses by category', { measure: 'Spending', groupBy: 'Category', bucket: 'Month', ...LAST_12 }),
        ]);
        const user = userEvent.setup();

        // The tags are read once the filtered card names its tag.
        const tagged = await within(await screen.findByRole('group', { name: 'Saved reports' }))
            .findByRole('link', { name: /Trips by kind/ });
        await within(tagged).findByText(/tagged Trips/);

        // Anchored on the plain card's own description, which it draws in the same
        // render as its name.
        const plain = within(savedRegion()).getByRole('link', { name: /Expenses by category/ });
        expect(within(plain).getByText('Expenses · by category · monthly · last 12 months')).toBeInTheDocument();
        expect(plain.textContent).not.toMatch(/tagged|filtered on/);

        await user.click(plain);

        // Anchored on the subtitle, unique to the open report.
        const subtitle = await screen.findByText('Expenses · by category · monthly · last 12 months');
        expect(subtitle.textContent).not.toMatch(/tagged|filtered on/);
        expect(screen.queryByText(/tagged|filtered on a tag/)).toBeNull();
    });
});

describe('a saved Returns report kept as its table', () => {
    // A whole calendar year, as the stored exclusive bound has it.
    const YEAR = { dateMode: 'Static', from: '2025-01-01T00:00:00Z', to: '2026-01-01T00:00:00Z' } as const;

    it.each([
        ['of the index', {}, 'Returns · monthly · 2025'],
        // The chart's measure is Gain, which draws no benchmark; the table shows one.
        ['of the gain, compared with a benchmark', { returnsShow: 'gain', benchmark: 'VT' }, 'Returns · monthly · 2025 · vs VT'],
    ] as const)('reads the same on its card and once open, %s', async (_, over, described) => {
        renderLanding([report('rep-1', 'Yearly returns', {
            kind: 'returns', measure: 'Net', groupBy: 'Account', bucket: 'Month', ...YEAR,
            returnsShow: 'index', view: 'table', ...over,
        })]);
        const user = userEvent.setup();

        const card = await within(await screen.findByRole('group', { name: 'Saved reports' }))
            .findByRole('link', { name: /Yearly returns/ });
        expect(within(card).getByText(described)).toBeInTheDocument();

        await user.click(card);

        expect(await screen.findByRole('heading', { level: 1, name: 'Yearly returns' })).toBeInTheDocument();
        expect(await screen.findByText(described)).toBeInTheDocument();
    });
});

describe('a report opened straight from its link', () => {
    it('names the tag it is filtered on, read by the view itself', async () => {
        // As a rail pin or a sent link opens it: nothing on the landing has read the tags.
        // The tags filter is a list, which the router writes as a JSON array.
        const stub = renderLanding([], SUMMARY, `/ledgers/${LEDGER}/reports/view?measure=Spending&groupBy=Payee&bucket=None`
            + `&tagIds=${encodeURIComponent(JSON.stringify([TRIPS]))}`);

        expect(await screen.findByText('Expenses · tagged Trips · by payee · last 12 months')).toBeInTheDocument();
        expect(stub.callsTo('GET', /\/ledgers\/ledger-1\/tags$/)).toHaveLength(1);
    });
});

describe('a fixed range', () => {
    it('reads by the last day it includes on the card, in the subtitle and on the range control', async () => {
        const described = 'Expenses · by category · monthly · 2025-01-15 → 2025-03-31';
        renderLanding([report('rep-1', 'First quarter', {
            measure: 'Spending', groupBy: 'Category', bucket: 'Month', dateMode: 'Static',
            from: '2025-01-15T00:00:00Z', to: '2025-04-01T00:00:00Z',
        })]);
        const user = userEvent.setup();

        const card = await within(await screen.findByRole('group', { name: 'Saved reports' }))
            .findByRole('link', { name: /First quarter/ });
        await within(card).findByText(described);

        await user.click(card);

        expect(await screen.findByText(described)).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Range: 2025-01-15 → 2025-03-31' })).toBeInTheDocument();
    });

    it('opened from the Overview\'s cash-flow chart, reads as its month and asks for it with the bound as stored', async () => {
        const stub = renderLanding([], SUMMARY, `/ledgers/${LEDGER}/reports/view?measure=Net&groupBy=Category&bucket=None`
            + '&dateMode=Static&from=2025-03-01T00%3A00%3A00Z&to=2025-04-01T00%3A00%3A00Z&rollup=true');

        expect(await screen.findByText('Both · by category · 2025-03')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Range: 2025-03' })).toBeInTheDocument();
        // Only what is shown converts: the request carries the exclusive bound.
        expect(stub.callsTo('GET', /\/reports\/summary$/)[0]!.search.get('to')).toBe('2025-04-01T00:00:00Z');
    });
});

describe('a saved report filtered on a tag that no longer exists', () => {
    it('says so on its card and in its view, and the empty report says why, not to widen the range', async () => {
        const described = 'Expenses · filtered on a tag that no longer exists · by category · monthly · last 12 months';
        renderLanding([report('rep-1', 'Old trips', {
            measure: 'Spending', groupBy: 'Category', bucket: 'Month', ...LAST_12, tagIds: [GONE],
        })], NOTHING);
        const user = userEvent.setup();

        const card = await within(await screen.findByRole('group', { name: 'Saved reports' }))
            .findByRole('link', { name: /Old trips/ });
        await within(card).findByText(described);

        await user.click(card);

        expect(await screen.findByText(described)).toBeInTheDocument();
        expect(await screen.findByText('Nothing matches: the tag this report is filtered on no longer exists.'))
            .toBeInTheDocument();
        expect(screen.queryByText(/Widen the range/)).toBeNull();
    });
});
