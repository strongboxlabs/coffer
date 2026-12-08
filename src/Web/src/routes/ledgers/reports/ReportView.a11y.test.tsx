import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from '@tanstack/react-router';

import { problem, requestLine, stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import type { ReportResult, ReportRow, ReturnsSeriesResult } from '@/types/report';

import { ReportView } from './ReportView';
import { groupTotalsOf } from './reportTestFixtures';

/**
 * What a screen reader is given in the two report views: tables whose rows are
 * named by a header cell, and one polite status that says when a run starts and
 * when it ends. Through the real page, the server mocked at fetch. Every name and
 * figure is invented.
 */

const LEDGER = 'ledger-1';

afterEach(() => {
    vi.unstubAllGlobals();
});

/** Category P with its child Category L, and Category R. P has a row of its own only when rolled up. */
function summary(rollup: boolean): ReportResult {
    const rows: ReportRow[] = [
        { period: '2026-03', groupId: 'cat-l', groupName: 'Category L', groupPath: ['Category P', 'Category L'], parentId: 'cat-p', amount: 40, currencyCode: 'USD' },
        { period: '2026-03', groupId: 'cat-r', groupName: 'Category R', groupPath: ['Category R'], parentId: null, amount: 10, currencyCode: 'USD' },
    ];
    if (rollup) {
        rows.push({ period: '2026-03', groupId: 'cat-p', groupName: 'Category P', groupPath: ['Category P'], parentId: null, amount: 40, currencyCode: 'USD' });
    }
    return {
        rows, total: 50, fromUtc: '2026-03-01T00:00:00Z', toUtc: '2026-04-01T00:00:00Z',
        periodTotals: [{ period: '2026-03', amount: 50 }], groupTotals: groupTotalsOf(rows), currencyCode: 'USD',
        periodCount: 1, averageTotal: 50, previous: null,
    };
}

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

/** All, plus each: the ledger and one account in another currency, over the same period ends. */
const ALL_PLUS_EACH: ReturnsSeriesResult = {
    ...SERIES,
    series: [
        SERIES.series[0]!,
        { ...SERIES.series[0]!, scope: 'account', accountId: 'acct-b', accountName: 'Account B', currencyCode: 'EUR' },
    ],
};

/** Answers to requests on a path held back while `hold` is on, so a run can be seen in flight. */
interface Hold {
    hold: () => void;
    release: () => void;
}

/**
 * The view at `search`, the report's own endpoint answered by `route`. With `held`,
 * the answers on that path wait from the first request until `release`.
 */
function renderView(search: string, route: (stub: FetchStub) => void, held?: RegExp) {
    const stub = stubFetch()
        .on('GET', /^\/api\/ledgers$/, [{ id: LEDGER, name: 'Synthetic', role: 'owner', currencyCode: 'USD' }])
        .on('GET', /\/accounts$/, []);
    route(stub);

    let gate: Promise<void> = Promise.resolve();
    let open = () => {};
    const hold: Hold = {
        hold: () => { gate = new Promise<void>((resolve) => { open = resolve; }); },
        release: () => open(),
    };
    if (held) {
        const answerNow = globalThis.fetch;
        vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
            const path = new URL(requestLine(input, init).raw, 'http://localhost').pathname;
            return held.test(path) ? gate.then(() => answerNow(input, init)) : answerNow(input, init);
        });
        hold.hold();
    }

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
    return { stub, queryClient, hold };
}

/** Every text the node takes from now on, each once in a row: what a screen reader would hear. */
function recordTexts(node: HTMLElement): { seen: string[]; stop: () => void } {
    const seen: string[] = [];
    const observer = new MutationObserver(() => {
        const text = node.textContent ?? '';
        if (seen.at(-1) !== text) seen.push(text);
    });
    observer.observe(node, { subtree: true, childList: true, characterData: true });
    return { seen, stop: () => observer.disconnect() };
}

describe('the tables name their rows', () => {
    it('heads each aggregation row with its group and the totals with Total, each looking as its plain cell did', async () => {
        renderView('groupBy=Category&bucket=Month&rollup=true', (s) => s
            .on('GET', /\/reports\/summary$/, () => summary(true)));

        const table = await screen.findByRole('table');
        const heads = within(table).getAllByRole('rowheader');
        expect(heads.map((h) => h.textContent)).toEqual(['Category P', 'Category L', 'Category R', 'Total']);
        for (const head of heads) {
            expect(head).toHaveAttribute('scope', 'row');
            // Its figures stay cells: the one period, the row's total, its average
            // per month and its share of the total.
            expect(within(head.closest('tr')!).getAllByRole('cell')).toHaveLength(4);
            // A header cell is centred by default.
            expect(head).toHaveClass('text-left');
        }
        // And bold: each keeps the weight its plain cell had.
        expect(heads[0]).toHaveClass('font-medium');
        expect(heads[1]).toHaveClass('font-normal', 'text-text-muted');
        expect(heads[3]).toHaveClass('font-semibold');
    });

    it('heads each Returns row with its period end, looking as its plain cell did', async () => {
        renderView('kind=returns&view=table', (s) => s
            .on('GET', /\/reports\/returns-series$/, () => SERIES));

        const table = await screen.findByRole('table');
        const heads = within(table).getAllByRole('rowheader');
        expect(heads.map((h) => h.textContent)).toEqual(['2026-01-31', '2026-02-28']);
        for (const head of heads) {
            expect(head).toHaveAttribute('scope', 'row');
            expect(head).toHaveClass('text-left', 'font-normal', 'font-mono');
            // Its figures stay cells: Index, Period return, Days covered, Gain, Money-weighted and Note.
            expect(within(head.closest('tr')!).getAllByRole('cell')).toHaveLength(6);
        }
    });

    it('heads each series of a Returns table with All, plus each by its name, over its own rows', async () => {
        renderView('kind=returns&view=table', (s) => s
            .on('GET', /\/reports\/returns-series$/, () => ALL_PLUS_EACH));

        const table = await screen.findByRole('table');
        // Both series list the same period ends, so a period end alone cannot say whose a
        // row is: each series heads its own row group, and is read with every row in it.
        // The account's currency is read apart from its name.
        for (const name of ['All accounts (ledger)', 'Account B, EUR']) {
            const heading = within(table).getByRole('rowheader', { name });
            expect(heading).toHaveAttribute('scope', 'rowgroup');
            expect(heading).toHaveAttribute('colspan', '7');
            // It opens its group, so it heads every row after it there, and those rows are its own.
            const heads = within(heading.closest('tbody')!).getAllByRole('rowheader');
            expect(heads[0]).toBe(heading);
            expect(heads.slice(1).map((h) => h.textContent)).toEqual(['2026-01-31', '2026-02-28']);
        }
        // And no column is headed by a series: the column headers are the table's seven.
        expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual([
            'Period end', 'Index', 'Period return', 'Days covered', 'Gain', 'Money-weighted, 12 mo', 'Note',
        ]);
    });
});

describe('a run, said in one polite status', () => {
    it('says Running while the report runs, then that it is ready, in the same region each run', async () => {
        const user = userEvent.setup();
        const { hold } = renderView('groupBy=Category&bucket=Month', (s) => s
            .on('GET', /\/reports\/summary$/, () => summary(false)), /\/reports\/summary$/);

        const status = await screen.findByRole('status');
        expect(status).toHaveTextContent(/^Running…$/);
        // While a run is out it is the line the body shows.
        expect(status).not.toHaveClass('sr-only');

        hold.release();
        expect(await screen.findByRole('table')).toBeInTheDocument();
        // The same node, so a screen reader hears its text change instead of meeting a new region.
        expect(screen.getByRole('status')).toBe(status);
        expect(status).toHaveTextContent(/^Report ready\.$/);
        expect(status).toHaveClass('sr-only');

        // A control that asks again: the same region says the run, and its end.
        hold.hold();
        await user.selectOptions(screen.getByLabelText('Period'), 'Quarter');
        await waitFor(() => expect(status).toHaveTextContent(/^Running…$/));
        hold.release();
        await waitFor(() => expect(status).toHaveTextContent(/^Report ready\.$/));
        expect(screen.getByRole('status')).toBe(status);
    });

    it('says nothing again while the report on screen is read again behind it', async () => {
        // A read the reader did not ask for (another change to the ledger, the window
        // regaining focus) shows no Running, so it is not announced either.
        const { queryClient, hold } = renderView('groupBy=Category&bucket=Month', (s) => s
            .on('GET', /\/reports\/summary$/, () => summary(false)), /\/reports\/summary$/);
        hold.release();
        expect(await screen.findByRole('table')).toBeInTheDocument();
        const status = screen.getByRole('status');
        expect(status).toHaveTextContent(/^Report ready\.$/);

        const texts = recordTexts(status);
        hold.hold();
        await act(async () => { void queryClient.invalidateQueries({ queryKey: ['report-summary'] }); });
        await waitFor(() => expect(queryClient.isFetching({ queryKey: ['report-summary'] })).toBe(1));
        expect(status).toHaveTextContent(/^Report ready\.$/);
        hold.release();
        await waitFor(() => expect(queryClient.isFetching({ queryKey: ['report-summary'] })).toBe(0));
        texts.stop();
        expect(texts.seen).toEqual([]);
        expect(screen.getByRole('status')).toBe(status);
    });

    it('leaves a failed run to its alert, and says nothing is ready', async () => {
        renderView('groupBy=Category&bucket=Month', (s) => s
            .on('GET', /\/reports\/summary$/, () => problem(500, 'The report could not be run.')));

        expect(await screen.findByRole('alert')).toHaveTextContent('The report could not be run.');
        expect(screen.getByRole('status')).toBeEmptyDOMElement();
    });

    it('says the same in the Returns view', async () => {
        const user = userEvent.setup();
        const { hold } = renderView('kind=returns&view=table', (s) => s
            .on('GET', /\/reports\/returns-series$/, () => SERIES), /\/reports\/returns-series$/);

        const status = await screen.findByRole('status');
        expect(status).toHaveTextContent(/^Running…$/);
        expect(status).not.toHaveClass('sr-only');

        hold.release();
        expect(await screen.findByRole('table')).toBeInTheDocument();
        expect(screen.getByRole('status')).toBe(status);
        expect(status).toHaveTextContent(/^Report ready\.$/);
        expect(status).toHaveClass('sr-only');

        hold.hold();
        await user.selectOptions(screen.getByLabelText('Period'), 'Quarter');
        await waitFor(() => expect(status).toHaveTextContent(/^Running…$/));
        hold.release();
        await waitFor(() => expect(status).toHaveTextContent(/^Report ready\.$/));
        expect(screen.getByRole('status')).toBe(status);
    });
});
