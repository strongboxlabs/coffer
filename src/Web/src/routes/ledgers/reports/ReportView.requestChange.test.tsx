import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from '@tanstack/react-router';

import { stubFetch, type FetchStub, type StubbedCall } from '@/lib/annotations/fetchStub';
import { createAppRouter } from '@/router';
import type { ReportResult, ReportRow, ReturnsSeriesPoint, ReturnsSeriesResult } from '@/types/report';

import { ReportView } from './ReportView';
import { ACCOUNTS, LEDGER, READER, page } from './reportLinesTestFixtures';
import { groupTotal } from './reportTestFixtures';

// What a change to the report's question does to what was open or is being saved:
// an open figure's transactions close and stay closed when the change is undone
// (ADR-0117 D1), and the table saved as CSV is the answer to the question on
// screen, never the one before it while the new one runs (ADR-0117 D7). Through the
// real page and the app's own reading of the URL, the server mocked at fetch.
// Every name and figure is invented.

const GROUP_A = 'cat-0000-a';

const cell = (period: string, amount: number, over: Partial<ReportRow> = {}): ReportRow => ({
    period, groupId: GROUP_A, groupName: 'Category A', groupPath: ['Category A'], parentId: null, amount, currencyCode: 'USD', ...over,
});

/** Year to date, quarterly: Category A in 2026-Q3. */
const QUARTERLY: ReportResult = {
    rows: [cell('2026-Q3', 40)],
    total: 40,
    fromUtc: '2026-01-01T00:00:00Z', toUtc: '2026-11-26T00:00:00Z',
    periodTotals: ['2026-Q1', '2026-Q2', '2026-Q3', '2026-Q4'].map((period) => ({ period, amount: period === '2026-Q3' ? 40 : 0 })),
    groupTotals: [groupTotal({ groupId: GROUP_A, groupName: 'Category A', amount: 40, average: 10, percent: 100 })],
    currencyCode: 'USD', periodCount: 4, averageTotal: 10, previous: null,
};

/** The same, yearly. */
const YEARLY: ReportResult = {
    ...QUARTERLY,
    rows: [cell('2026', 40)],
    periodTotals: [{ period: '2026', amount: 40 }],
    groupTotals: [groupTotal({ groupId: GROUP_A, groupName: 'Category A', amount: 40, average: 40, percent: 100 })],
    periodCount: 1, averageTotal: 40,
};

const YTD = 'measure=Spending&groupBy=Category&bucket=Quarter&dateMode=Sliding&windowCount=1&windowUnit=Year&windowAlign=true';

let saved: { name: string; blob: Blob }[] = [];
beforeEach(() => {
    saved = [];
    Element.prototype.scrollIntoView = function scrollIntoView() {};
    const blobs: Blob[] = [];
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: (b: Blob) => { blobs.push(b); return `blob:${blobs.length}`; } });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: () => undefined });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
        saved.push({ name: this.download, blob: blobs[Number(this.getAttribute('href')!.slice('blob:'.length)) - 1]! });
    });
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

/** The report view route's own reading of the URL, as the app's router has it. */
function appValidateSearch() {
    const router = createAppRouter(new QueryClient());
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (router.routesByPath as any)['/ledgers/$ledgerId/reports/view'].options.validateSearch;
}

function renderView(search: string, summary: (call: StubbedCall) => unknown): FetchStub {
    const stub = stubFetch()
        .on('GET', /^\/api\/ledgers$/, [{ id: LEDGER, name: 'Synthetic', role: 'owner', currencyCode: 'USD' }])
        .on('GET', /^\/api\/auth\/me$/, READER)
        .on('GET', /\/accounts$/, ACCOUNTS)
        .on('GET', /\/tags$/, [])
        .on('GET', /\/payees$/, [])
        .on('GET', /\/reports\/saved$/, [])
        .on('GET', /\/reports\/summary$/, summary)
        .on('GET', /\/reports\/lines$/, () => page([], { count: 0, total: 40 }));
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
    return stub;
}

const rowOf = (name: string) => screen.getByRole('rowheader', { name }).closest('tr')!;
const summaries = (stub: FetchStub) => stub.callsTo('GET', /\/reports\/summary$/);

/** A file's text as a spreadsheet would read it (the byte-order mark taken as the encoding). */
const textOf = (blob: Blob) => new Promise<string>((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.readAsText(blob);
});

describe('an open figure, when the question changes', () => {
    it('closes, and stays closed when the change is undone', async () => {
        const user = userEvent.setup();
        const stub = renderView(YTD, () => QUARTERLY);
        await screen.findByRole('table');
        await user.click(within(rowOf('Category A')).getAllByRole('button', { name: '$40.00' })[0]!);
        expect(await screen.findByRole('complementary', { name: 'Category A · 2026-Q3' })).toBeInTheDocument();

        await user.selectOptions(screen.getByLabelText('Measure'), 'Income');
        await waitFor(() => expect(summaries(stub).at(-1)!.search.get('measure')).toBe('Income'));
        expect(screen.queryByRole('complementary')).toBeNull();

        // Back to the question the figure was on: its answer is the one already read.
        await user.selectOptions(screen.getByLabelText('Measure'), 'Spending');
        await waitFor(() => expect(screen.getByLabelText('Measure')).toHaveValue('Spending'));
        expect(await screen.findByRole('rowheader', { name: 'Category A' })).toBeInTheDocument();
        expect(screen.queryByRole('complementary')).toBeNull();
    });

    it('stays closed when a cap is set and taken off again', async () => {
        const user = userEvent.setup();
        renderView(YTD, () => QUARTERLY);
        await screen.findByRole('table');
        await user.click(within(rowOf('Category A')).getAllByRole('button', { name: '$40.00' })[0]!);
        await screen.findByRole('complementary', { name: 'Category A · 2026-Q3' });

        await user.selectOptions(screen.getByLabelText('Show'), '10');
        await waitFor(() => expect(screen.queryByRole('complementary')).toBeNull());
        await user.selectOptions(screen.getByLabelText('Show'), 'all');
        await waitFor(() => expect(screen.getByLabelText('Show')).toHaveValue('all'));
        expect(await screen.findByRole('rowheader', { name: 'Category A' })).toBeInTheDocument();
        expect(screen.queryByRole('complementary')).toBeNull();
    });
});

describe('the table as CSV, while a changed question runs', () => {
    it('is the new question\'s answer, under its own columns, never the one before it', async () => {
        const user = userEvent.setup();
        // The yearly answer is held until the test lets it go.
        let answerYearly!: (r: ReportResult) => void;
        const yearly = new Promise<ReportResult>((resolve) => { answerYearly = resolve; });
        const stub = renderView(YTD, (call) => (call.search.get('bucket') === 'Year' ? yearly : QUARTERLY));
        await screen.findByRole('table');

        await user.selectOptions(screen.getByLabelText('Period'), 'Year');
        await waitFor(() => expect(summaries(stub).at(-1)!.search.get('bucket')).toBe('Year'));
        // Running: the quarterly answer is all there is so far.
        await user.click(screen.getByRole('button', { name: 'Export' }));
        await user.click(within(screen.getByRole('menu', { name: 'Export' })).getByRole('menuitem', { name: /^Table as CSV/ }));
        answerYearly(YEARLY);

        await waitFor(() => expect(saved).toHaveLength(1));
        expect((await textOf(saved[0]!.blob)).split('\r\n')).toEqual([
            'Category,2026,Total (USD),Average,% of total',
            'Category A,40.00,40.00,40.00,100.0',
            'Total,40.00,40.00,40.00,100.0',
            '',
        ]);
    });

    it('on Returns, is the new range\'s series, never the one before it', async () => {
        const point = (periodEnd: string): ReturnsSeriesPoint => ({
            periodEnd, index: 100, indexUnavailableReason: null, periodReturn: null,
            periodReturnUnavailableReason: 'before_first_funding', coveredDays: 31, gain: 0, gainUnavailableReason: null,
            mwrTrailingYear: null, mwrUnavailableReason: 'under_a_year_covered', rateUnavailable: [],
            benchmark: null, benchmarkUnavailableReason: null, benchmarkUnavailableDate: null, benchmarkRateUnavailable: [],
        });
        const seriesEnding = (periodEnd: string): ReturnsSeriesResult => ({
            from: '2025-01-01T00:00:00Z', to: periodEnd, interval: 'month', benchmark: null,
            computedAt: '2026-11-25T00:00:00Z', engineVersion: 'test', summary: null,
            series: [{ scope: 'ledger', accountIds: null, accountId: null, accountName: null, currencyCode: 'USD', points: [point(periodEnd)] }],
        });
        const user = userEvent.setup();
        let answerSliding!: (r: ReturnsSeriesResult) => void;
        const sliding = new Promise<ReturnsSeriesResult>((resolve) => { answerSliding = resolve; });
        const stub = renderView('kind=returns&returnsShow=index&view=table', () => QUARTERLY);
        stub.on('GET', /\/benchmarks$/, []).on('GET', /\/reports\/returns-series$/, (call: StubbedCall) => (
            call.search.get('dateMode') === 'Sliding' ? sliding : seriesEnding('2025-06-30T00:00:00Z')));
        await screen.findByRole('heading', { level: 1, name: 'Returns' });
        await waitFor(() => expect(screen.queryByText('Running…')).toBeNull());

        await user.click(screen.getByRole('button', { name: /^Range: / }));
        await user.click(screen.getByRole('button', { name: 'Last 12 months' }));
        await waitFor(() => expect(stub.callsTo('GET', /\/reports\/returns-series$/).at(-1)!.search.get('dateMode')).toBe('Sliding'));
        await user.click(screen.getByRole('button', { name: 'Export' }));
        await user.click(within(screen.getByRole('menu', { name: 'Export' })).getByRole('menuitem', { name: /^Table as CSV/ }));
        answerSliding(seriesEnding('2026-10-31T00:00:00Z'));

        await waitFor(() => expect(saved).toHaveLength(1));
        expect(saved[0]!.name).toBe('Returns Last 12 months.csv');
        const lines = (await textOf(saved[0]!.blob)).split('\r\n');
        expect(lines[1]).toMatch(/^All accounts \(ledger\),USD,2026-10-31,/);
        expect(lines.some((l) => l.includes('2025-06-30'))).toBe(false);
    });
});
