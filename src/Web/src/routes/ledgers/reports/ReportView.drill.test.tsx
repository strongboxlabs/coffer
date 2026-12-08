import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from '@tanstack/react-router';

import { stubFetch, type FetchStub, type StubbedCall } from '@/lib/annotations/fetchStub';
import { createAppRouter } from '@/router';
import type { ReportLine, ReportResult, ReportRow } from '@/types/report';

import { ReportView } from './ReportView';
import {
    ACCOUNTS, ACCOUNT_A, CARD_B, DINING, EXPORT_TOO_LARGE_DETAIL, HOUSING, LEDGER, READER, RENT, TAG_A, TAG_B,
    exportTooLarge, line, page,
} from './reportLinesTestFixtures';
import { groupTotal } from './reportTestFixtures';

// The drill-down (ADR-0117 D1): a figure's transactions in a panel at the right of
// the report, read with the request that drew the figure, adding up to exactly the
// figure the server computed; Load more, close and replace; "Open as Transactions
// report" (ADR-0117 D6). Through the real page and the app's own reading of the URL, the
// server mocked at fetch. Every name and figure is invented.

const cell = (period: string | null, groupId: string | null, path: string[], amount: number, over: Partial<ReportRow> = {}): ReportRow => ({
    period, groupId, groupName: path[path.length - 1]!, groupPath: path, parentId: null, amount, currencyCode: 'USD', ...over,
});

/** Year to date on 25 November, quarterly and rolled up: a category, and a parent over its child. */
const SUMMARY: ReportResult = {
    rows: [
        cell('2026-Q2', DINING, ['Dining'], 50),
        cell('2026-Q3', DINING, ['Dining'], 61.75),
        cell('2026-Q3', HOUSING, ['Housing'], 300),
        cell('2026-Q3', RENT, ['Housing', 'Rent'], 300, { parentId: HOUSING }),
    ],
    total: 411.75,
    fromUtc: '2026-01-01T00:00:00Z', toUtc: '2026-11-26T00:00:00Z',
    periodTotals: [
        { period: '2026-Q1', amount: 0 }, { period: '2026-Q2', amount: 50 },
        { period: '2026-Q3', amount: 361.75 }, { period: '2026-Q4', amount: 0 },
    ],
    groupTotals: [
        groupTotal({ groupId: DINING, groupName: 'Dining', amount: 111.75, average: 27.94, percent: 27.1 }),
        groupTotal({ groupId: HOUSING, groupName: 'Housing', amount: 300, average: 75, percent: 72.9 }),
        groupTotal({ groupId: RENT, groupName: 'Rent', groupPath: ['Housing', 'Rent'], amount: 300, average: 75, percent: 72.9 }),
    ],
    currencyCode: 'USD', periodCount: 4, averageTotal: 102.94, previous: null,
};

/** The same report compared with the year before. */
const COMPARED: ReportResult = {
    ...SUMMARY,
    groupTotals: [
        groupTotal({ groupId: DINING, groupName: 'Dining', amount: 111.75, previous: 80, change: 31.75, changePercent: 39.7 }),
        groupTotal({ groupId: HOUSING, groupName: 'Housing', amount: 300, previous: 290, change: 10, changePercent: 3.4 }),
        groupTotal({ groupId: RENT, groupName: 'Rent', groupPath: ['Housing', 'Rent'], amount: 300, previous: 290, change: 10, changePercent: 3.4 }),
    ],
    previous: { fromUtc: '2025-01-01T00:00:00Z', toUtc: '2025-11-26T00:00:00Z', total: 370, change: 41.75, changePercent: 11.3 },
};

/** A chart's answer: the first category drawn, two groups folded into Other. */
const CHARTED: ReportResult = {
    ...SUMMARY,
    rows: [cell('2026-Q2', DINING, ['Dining'], 50, { drawn: true }), cell('2026-Q3', DINING, ['Dining'], 61.75, { drawn: true })],
    rest: { count: 2, total: 300, byPeriod: [{ period: '2026-Q3', amount: 300 }], only: null },
};

/** The first category's 2026-Q3: two lines, one in euros. Their converted amounts add
 *  up to less than the figure the server computed, which is the one the panel shows. */
const DINING_Q3: ReportLine[] = [
    line({ postedAt: '2026-09-27T00:00:00Z', taxDate: '2026-09-27', accountId: CARD_B, accountName: 'Card B', payee: 'Payee A', amount: 18.4, convertedAmount: 18.4 }),
    line({
        postedAt: '2026-08-29T00:00:00Z', transactedAt: '2026-08-27', taxDate: '2026-08-27', accountId: CARD_B, accountName: 'Card B',
        payee: 'Payee C', memo: 'Memo C', tags: ['Tag A'], isSplit: true, amount: 54, currencyCode: 'EUR', convertedAmount: 43.34,
    }),
];

const YTD = 'measure=Spending&groupBy=Category&bucket=Quarter&dateMode=Sliding&windowCount=1&windowUnit=Year&windowAlign=true&rollup=true';

let scrolled: Element[] = [];
beforeEach(() => {
    scrolled = [];
    Element.prototype.scrollIntoView = function scrollIntoView(this: Element) { scrolled.push(this); };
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

function renderView(
    search: string,
    {
        summary = (call: StubbedCall) => (call.search.has('topN') ? CHARTED : call.search.has('compare') ? COMPARED : SUMMARY),
        lines = () => page(DINING_Q3, { total: 61.75 }),
    }: { summary?: (call: StubbedCall) => unknown; lines?: (call: StubbedCall) => unknown } = {},
) {
    const stub = stubFetch()
        .on('GET', /^\/api\/ledgers$/, [{ id: LEDGER, name: 'Synthetic', role: 'owner', currencyCode: 'USD' }])
        .on('GET', /^\/api\/auth\/me$/, READER)
        .on('GET', /\/accounts$/, ACCOUNTS)
        .on('GET', /\/tags$/, [])
        .on('GET', /\/payees$/, [])
        .on('GET', /\/reports\/summary$/, summary)
        .on('GET', /\/reports\/saved$/, [])
        .on('GET', /\/reports\/lines$/, lines)
        .on('GET', /\/reports\/lines\.csv$/, 'Posted date');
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
    return { stub, router };
}

const linesAsked = (stub: FetchStub) => stub.callsTo('GET', /\/reports\/lines$/);
const lastLines = (stub: FetchStub) => linesAsked(stub).at(-1)!.search;
/** The figure's own lines parameters, as the last request named them. */
const drillParams = (stub: FetchStub) =>
    Object.fromEntries([...lastLines(stub).entries()].filter(([k]) => k.startsWith('drill')));
const rowOf = (name: string) => screen.getByRole('rowheader', { name }).closest('tr')!;
const figure = (row: string, amount: string, index = 0) => within(rowOf(row)).getAllByRole('button', { name: amount })[index]!;

describe('a figure opens the transactions behind it', () => {
    it('in a panel naming what was clicked, with the server\'s figure and the count', async () => {
        const user = userEvent.setup();
        const { stub } = renderView(YTD);
        await screen.findByRole('table');

        await user.click(figure('Dining', '$61.75'));
        const aside = await screen.findByRole('complementary', { name: 'Dining · 2026-Q3' });
        expect(within(aside).getByRole('heading', { level: 2 })).toHaveTextContent('Dining · 2026-Q3');
        await within(aside).findByText('2 transactions');
        // The server's total for the figure, never the lines added up in the browser.
        expect(within(aside).getByText('$61.75')).toBeInTheDocument();
        expect(within(aside).queryByText('$61.74')).toBeNull();

        // Read with the request that drew the figure, plus the figure.
        const asked = lastLines(stub);
        expect(asked.get('measure')).toBe('Spending');
        expect(asked.get('groupBy')).toBe('Category');
        expect(asked.get('rollup')).toBe('true');
        expect(asked.get('offset')).toBe('0');
        expect(asked.get('limit')).toBe('100');
        expect(drillParams(stub)).toEqual({ drillGroupId: DINING, drillPeriod: '2026-Q3' });
    });

    it('lists each line: date with the tax date entered, account, payee and memo, category, Split, tags, amount and what was counted', async () => {
        const user = userEvent.setup();
        renderView(YTD);
        await screen.findByRole('table');
        await user.click(figure('Dining', '$61.75'));
        const aside = await screen.findByRole('complementary', { name: 'Dining · 2026-Q3' });
        await within(aside).findByText('2 transactions');

        expect(within(aside).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Date', 'Account', 'Payee', 'Category', 'Amount']);
        const rows = within(aside).getAllByRole('row').slice(1);
        expect(rows).toHaveLength(2);
        const euro = rows[1]!;
        expect(euro).toHaveTextContent(/tax Aug 27, 2026/);
        expect(within(euro).getByText('Card B')).toBeInTheDocument();
        expect(within(euro).getByText('Memo C')).toBeInTheDocument();
        expect(within(euro).getByText('Split')).toBeInTheDocument();
        expect(within(euro).getByText('Dining')).toBeInTheDocument();
        expect(within(euro).getByTitle('Tag A')).toBeInTheDocument();
        // Its own amount, and under it what the report counted in dollars.
        expect(within(euro).getByText(/€54\.00/)).toBeInTheDocument();
        expect(within(euro).getByText('$43.34 counted')).toBeInTheDocument();
        // A dollar line says nothing more.
        expect(rows[0]).not.toHaveTextContent('counted');

        // The payee opens its account's register on the row.
        const href = new URL(within(euro).getByRole('link', { name: 'Payee C' }).getAttribute('href')!, 'http://x');
        expect(href.pathname).toBe(`/ledgers/${LEDGER}/accounts/${CARD_B}`);
        expect(href.searchParams.get('focus')).toBe(DINING_Q3[1]!.headerId);
    });

    it('names a line\'s category by its whole path, keeping the leaf whole when the name is cut', async () => {
        const user = userEvent.setup();
        // As the server sends a subcategory's line: its whole path, joined with "/".
        renderView(YTD, {
            lines: () => page([line({ counterpartyAccountId: RENT, counterpartyAccountName: 'Housing/Rent', amount: 300, convertedAmount: 300 })], { total: 300 }),
        });
        await screen.findByRole('table');
        await user.click(figure('Housing', '$300.00'));
        const aside = await screen.findByRole('complementary', { name: 'Housing · 2026-Q3' });
        await within(aside).findByText('1 transaction');

        const name = within(aside).getByTitle('Housing/Rent');
        expect(name).toHaveTextContent(/^Housing\/Rent$/);
        // The parents give way first, as a chart's label's do: they truncate, the leaf does not shrink.
        expect(within(name).getByText('Housing')).toHaveClass('truncate');
        expect(within(name).getByText('/Rent')).toHaveClass('shrink-0');
    });

    it('names the filters it was read under', async () => {
        const user = userEvent.setup();
        renderView(`${YTD}&accountIds=${ACCOUNT_A}&accountIds=${CARD_B}`);
        await screen.findByRole('table');
        await user.click(figure('Dining', '$61.75'));
        const aside = await screen.findByRole('complementary', { name: 'Dining · 2026-Q3' });
        expect(await within(aside).findByText('Accounts: Account A, Card B')).toBeInTheDocument();
    });

    it('opens a Total for the whole range, and the Total row for every posting the report counts', async () => {
        const user = userEvent.setup();
        const { stub } = renderView(YTD);
        await screen.findByRole('table');

        await user.click(figure('Dining', '$111.75'));
        expect(await screen.findByRole('complementary', { name: 'Dining · Year to date' })).toBeInTheDocument();
        expect(drillParams(stub)).toEqual({ drillGroupId: DINING });

        await user.click(figure('Total', '$361.75'));
        expect(await screen.findByRole('complementary', { name: 'Total · 2026-Q3' })).toBeInTheDocument();
        expect(drillParams(stub)).toEqual({ drillPeriod: '2026-Q3' });
    });

    it('opens a rolled-up parent\'s figure as its subtree, the request saying it rolls up', async () => {
        const user = userEvent.setup();
        const { stub } = renderView(YTD);
        await screen.findByRole('table');
        await user.click(figure('Housing', '$300.00'));
        await screen.findByRole('complementary', { name: 'Housing · 2026-Q3' });
        expect(drillParams(stub)).toEqual({ drillGroupId: HOUSING, drillPeriod: '2026-Q3' });
        expect(lastLines(stub).get('rollup')).toBe('true');
    });

    it('opens a Previous figure in the compared window', async () => {
        const user = userEvent.setup();
        const { stub } = renderView(`${YTD}&compare=PreviousYear`);
        await screen.findByRole('table');
        await user.click(figure('Dining', '$80.00'));
        expect(await screen.findByRole('complementary', { name: 'Dining · Previous (2025-01-01 → 2025-11-25)' })).toBeInTheDocument();
        expect(drillParams(stub)).toEqual({ drillGroupId: DINING, drillWindow: 'previous' });
        expect(lastLines(stub).get('compare')).toBe('PreviousYear');
    });

    it('opens a payee and the no-payee group by their own parameters', async () => {
        const user = userEvent.setup();
        const byPayee: ReportResult = {
            ...SUMMARY,
            rows: [cell(null, null, ['Payee A'], 30), cell(null, null, ['(no payee)'], 20, { noPayee: true })],
            periodTotals: [], periodCount: null, averageTotal: null, total: 50,
            groupTotals: [
                groupTotal({ groupId: null, groupName: 'Payee A', amount: 30 }),
                groupTotal({ groupId: null, groupName: '(no payee)', amount: 20, noPayee: true }),
            ],
        };
        const { stub } = renderView(`${YTD.replace('groupBy=Category', 'groupBy=Payee').replace('bucket=Quarter', 'bucket=None')}`, { summary: () => byPayee });
        await screen.findByRole('table');

        await user.click(figure('Payee A', '$30.00'));
        await screen.findByRole('complementary', { name: 'Payee A · Year to date' });
        expect(drillParams(stub)).toEqual({ drillPayee: 'Payee A' });

        await user.click(figure('(no payee)', '$20.00'));
        await screen.findByRole('complementary', { name: '(no payee) · Year to date' });
        expect(drillParams(stub)).toEqual({ drillNoPayee: 'true' });
    });

    it('opens an account\'s figure in the account\'s own currency, its lines needing no conversion', async () => {
        const user = userEvent.setup();
        const byAccount: ReportResult = {
            ...SUMMARY,
            rows: [cell(null, CARD_B, ['Card B'], 54, { currencyCode: 'EUR' })],
            periodTotals: [], periodCount: null, averageTotal: null, total: 58.32,
            groupTotals: [groupTotal({ groupId: CARD_B, groupName: 'Card B', amount: 54, currencyCode: 'EUR', percent: 100 })],
        };
        const { stub } = renderView(YTD.replace('groupBy=Category', 'groupBy=Account').replace('bucket=Quarter', 'bucket=None'), {
            summary: () => byAccount,
            lines: () => page([DINING_Q3[1]!], { total: 54, currencyCode: 'EUR' }),
        });
        await screen.findByRole('table');
        await user.click(figure('Card B', '€54.00'));
        const aside = await screen.findByRole('complementary', { name: 'Card B · Year to date' });
        await within(aside).findByText('1 transaction');
        expect(drillParams(stub)).toEqual({ drillGroupId: CARD_B });
        // The figure and the line are the account's euros; nothing was converted to count them.
        expect(within(aside).getAllByText('€54.00')).toHaveLength(2);
        expect(within(aside).queryByText(/counted/)).toBeNull();
    });

    it('opens Other on the chart as everything the cut did not draw, with the chart\'s own request, and offers no Transactions report for it', async () => {
        const user = userEvent.setup();
        const { stub } = renderView(`${YTD}&view=chart`);
        const other = await screen.findByRole('button', { name: 'Other (2) · 2026-Q3 · $300.00' });
        await user.click(other);
        const aside = await screen.findByRole('complementary', { name: 'Other (2) · 2026-Q3' });
        await within(aside).findByText('2 transactions');

        expect(drillParams(stub)).toEqual({ drillRest: 'true', drillPeriod: '2026-Q3' });
        // The chart is flat and cut: that is what Other means.
        expect(lastLines(stub).get('rollup')).toBe('false');
        expect(lastLines(stub).has('topN')).toBe(true);
        // A complement no filter can say.
        expect(within(aside).queryByRole('link', { name: /Open as Transactions report/ })).toBeNull();
        expect(within(aside).getByRole('button', { name: /Export CSV/ })).toBeInTheDocument();
    });
});

describe('the panel over the report', () => {
    it('leaves the table room and scrolls the clicked figure into view to its left', async () => {
        const user = userEvent.setup();
        renderView(YTD);
        const table = await screen.findByRole('table');
        const scroller = table.parentElement!;
        expect(scroller.className).not.toMatch(/lg:mr-fixed-480px/);

        const clicked = figure('Dining', '$61.75');
        await user.click(clicked);
        await screen.findByRole('complementary');
        expect(scroller.className).toMatch(/lg:mr-fixed-480px/);
        expect(scrolled).toContain(clicked);
    });

    it('closes on ✕ and on Esc, giving focus back to the figure that opened it', async () => {
        const user = userEvent.setup();
        renderView(YTD);
        await screen.findByRole('table');

        const opened = figure('Dining', '$61.75');
        await user.click(opened);
        await user.click(await within(await screen.findByRole('complementary')).findByRole('button', { name: 'Close transactions' }));
        expect(screen.queryByRole('complementary')).toBeNull();
        expect(opened).toHaveFocus();
        expect(opened).not.toHaveAttribute('aria-current');

        await user.click(opened);
        await screen.findByRole('complementary');
        await user.keyboard('{Escape}');
        await waitFor(() => expect(screen.queryByRole('complementary')).toBeNull());
    });

    it('is replaced by the next figure clicked, never stacked', async () => {
        const user = userEvent.setup();
        const { stub } = renderView(YTD);
        await screen.findByRole('table');
        await user.click(figure('Dining', '$61.75'));
        await screen.findByRole('complementary', { name: 'Dining · 2026-Q3' });

        await user.click(figure('Dining', '$50.00'));
        await screen.findByRole('complementary', { name: 'Dining · 2026-Q2' });
        expect(screen.getAllByRole('complementary')).toHaveLength(1);
        expect(drillParams(stub)).toEqual({ drillGroupId: DINING, drillPeriod: '2026-Q2' });
    });

    it('loads a hundred more lines at a time, and says how many of how many it shows', async () => {
        const user = userEvent.setup();
        const many = (from: number, n: number) => Array.from({ length: n }, (_, i) => line({ payee: `Payee ${from + i + 1}` }));
        const { stub } = renderView(YTD, {
            lines: (call) => (call.search.get('offset') === '0'
                ? page(many(0, 100), { count: 150, total: 61.75, hasMore: true })
                : page(many(100, 50), { count: 150, total: 61.75, offset: 100, hasMore: false })),
        });
        await screen.findByRole('table');
        await user.click(figure('Dining', '$61.75'));
        const aside = await screen.findByRole('complementary');
        expect(await within(aside).findByText('Showing 100 of 150')).toBeInTheDocument();
        expect(within(aside).getByText('150 transactions')).toBeInTheDocument();

        await user.click(within(aside).getByRole('button', { name: 'Load more' }));
        expect(await within(aside).findByText('Showing all 150')).toBeInTheDocument();
        expect(within(aside).getAllByRole('row')).toHaveLength(151);
        expect(lastLines(stub).get('offset')).toBe('100');
        expect(within(aside).queryByRole('button', { name: 'Load more' })).toBeNull();
    });

    it('exports the figure\'s every line as the server\'s CSV, named for the report and the figure', async () => {
        const user = userEvent.setup();
        const createUrl = vi.fn((_blob: Blob) => 'blob:fake');
        Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createUrl });
        Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
        const saved: string[] = [];
        vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { saved.push(this.download); });

        const { stub } = renderView(YTD);
        await screen.findByRole('table');
        await user.click(figure('Dining', '$61.75'));
        const aside = await screen.findByRole('complementary');
        await user.click(within(aside).getByRole('button', { name: 'Export CSV' }));

        await waitFor(() => expect(saved).toEqual(['Income and Expenses Dining 2026-Q3 transactions.csv']));
        const csv = stub.callsTo('GET', /\/reports\/lines\.csv$/)[0]!.search;
        expect(csv.get('drillGroupId')).toBe(DINING);
        expect(csv.get('drillPeriod')).toBe('2026-Q3');
        expect(csv.get('filename')).toBe('Income and Expenses Dining 2026-Q3 transactions.csv');
        expect(csv.has('offset')).toBe(false);
        expect(createUrl).toHaveBeenCalledOnce();
    });

    // The server holds the file in memory while it builds it, up to a cap, and refuses a
    // larger one before sending any of it. The panel says the server's words in its footer,
    // where it says any export's failure, and saves nothing.
    it('says the server\'s refusal of a file too large in its footer, and saves nothing', async () => {
        const user = userEvent.setup();
        const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
        const { stub } = renderView(YTD);
        stub.on('GET', /\/reports\/lines\.csv$/, exportTooLarge());
        await screen.findByRole('table');
        await user.click(figure('Dining', '$61.75'));
        const aside = await screen.findByRole('complementary');
        await user.click(within(aside).getByRole('button', { name: 'Export CSV' }));

        const alert = await within(aside).findByRole('alert');
        expect(alert.textContent).toBe(EXPORT_TOO_LARGE_DETAIL);
        expect(alert.parentElement).toContainElement(within(aside).getByRole('button', { name: 'Export CSV' }));
        expect(stub.callsTo('GET', /\/reports\/lines\.csv$/)).toHaveLength(1);
        expect(click).not.toHaveBeenCalled();
    });

    it('prints with the report, its loaded lines under the table', async () => {
        const user = userEvent.setup();
        renderView(YTD);
        const table = await screen.findByRole('table');
        await user.click(figure('Dining', '$61.75'));
        const aside = await screen.findByRole('complementary');
        expect(aside).toHaveAttribute('data-print', 'drill');
        expect(aside.closest('[data-print="report"]')).toBe(table.closest('[data-print="report"]'));
        // Its controls do not print.
        expect(within(aside).getByRole('button', { name: 'Close transactions' }).closest('[data-print="hide"]')).not.toBeNull();
        expect(within(aside).getByRole('button', { name: 'Export CSV' }).closest('[data-print="hide"]')).not.toBeNull();
    });

    it('lays its lines out on paper by what each column holds, so no column runs over the next', async () => {
        const user = userEvent.setup();
        renderView(YTD);
        await screen.findByRole('table');
        await user.click(figure('Dining', '$61.75'));
        const aside = await screen.findByRole('complementary', { name: 'Dining · 2026-Q3' });
        await within(aside).findByText('2 transactions');
        const lines = within(aside).getByRole('table');

        // On screen its columns are fixed widths, and some of what they hold never
        // wraps (a date, an amount), so a column can hold more than its width.
        expect(lines.className).toMatch(/(^| )table-fixed( |$)/);
        expect(lines.querySelectorAll('tbody td [class*="whitespace-nowrap"]').length).toBeGreaterThan(0);
        // On paper the table lays out by its content instead: a column is never
        // narrower than the least it holds, so nothing in it can run over the next.
        const css = readFileSync(join(import.meta.dirname, '..', '..', '..', 'index.css'), 'utf8');
        const print = css.slice(css.indexOf('[data-print="only"] { display: none; }'));
        expect(print).toMatch(/\[data-print="drill"\] table \{[^}]*table-layout: auto !important;/);
    });
});

describe('Open as Transactions report', () => {
    it('opens the figure as an unsaved Transactions report with its filters, and a way back', async () => {
        const user = userEvent.setup();
        const { stub, router } = renderView(`${YTD}&accountIds=${CARD_B}&name=Report%20A&saved=saved-1`);
        await screen.findByRole('table');
        await user.click(figure('Dining', '$61.75'));
        const aside = await screen.findByRole('complementary');
        await user.click(await within(aside).findByRole('link', { name: 'Open as Transactions report' }));

        expect(await screen.findByRole('heading', { level: 1, name: 'Dining · 2026-Q3' })).toBeInTheDocument();
        const search = router.state.location.search as Record<string, unknown>;
        expect(search).toMatchObject({
            kind: 'transactions', dateMode: 'Static',
            from: '2026-07-01T00:00:00Z', to: '2026-10-01T00:00:00Z',
            categoryIds: [DINING], accountIds: [CARD_B], kinds: ['Expense'],
            name: 'Dining · 2026-Q3',
        });
        // Unsaved: Save as is the one save, and its name starts from the figure's.
        expect(search.saved).toBeUndefined();
        expect(screen.getByRole('button', { name: 'Save as…' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();

        // The Transactions report asks for those lines.
        await waitFor(() => expect(lastLines(stub).get('kind')).toBe('transactions'));
        const asked = lastLines(stub);
        expect(asked.getAll('categoryIds')).toEqual([DINING]);
        expect(asked.getAll('accountIds')).toEqual([CARD_B]);
        expect(asked.getAll('kinds')).toEqual(['Expense']);
        expect([asked.get('dateMode'), asked.get('from'), asked.get('to')]).toEqual(['Static', '2026-07-01T00:00:00Z', '2026-10-01T00:00:00Z']);
        expect(screen.getByRole('button', { name: 'Kinds: Expense' })).toBeInTheDocument();

        // Back to the report it came from, as it was.
        await user.click(screen.getByRole('link', { name: 'Back to Report A' }));
        expect(await screen.findByRole('heading', { level: 1, name: 'Report A' })).toBeInTheDocument();
        const back = router.state.location.search as Record<string, unknown>;
        expect(back).toMatchObject({ saved: 'saved-1', groupBy: 'Category', accountIds: [CARD_B] });
        expect(back.kind).toBeUndefined();
        expect(back.back).toBeUndefined();
    });

    it('is not offered for a category\'s own postings apart from its subcategories', async () => {
        const user = userEvent.setup();
        renderView(YTD.replace('rollup=true', 'rollup=false'));
        await screen.findByRole('table');
        await user.click(figure('Housing', '$300.00'));
        const aside = await screen.findByRole('complementary', { name: 'Housing · 2026-Q3' });
        await within(aside).findByText('2 transactions');
        expect(within(aside).queryByRole('link', { name: /Open as Transactions report/ })).toBeNull();
    });

    it('is offered for a tag the report\'s own tag filter holds, and not for one outside it', async () => {
        // Filtered to Tag B, a transaction tagged A and B still counts under A, so A's
        // figure is "A and B", which no one tag filter says.
        const user = userEvent.setup();
        const { stub, router } = renderView(`${BY_TAG_YTD}&tagIds=${TAG_B}`, { summary: () => BY_TAG });
        stub.on('GET', /\/tags$/, TAGS);
        await screen.findByRole('table');

        await user.click(figure('Tag A', '$60.00'));
        const outside = await screen.findByRole('complementary', { name: 'Tag A · 2026-Q3' });
        await within(outside).findByText('2 transactions');
        expect(within(outside).queryByRole('link', { name: /Open as Transactions report/ })).toBeNull();

        await user.click(figure('Tag B', '$50.00'));
        const inside = await screen.findByRole('complementary', { name: 'Tag B · 2026-Q3' });
        await user.click(await within(inside).findByRole('link', { name: 'Open as Transactions report' }));
        await screen.findByRole('heading', { level: 1, name: 'Tag B · 2026-Q3' });
        expect((router.state.location.search as Record<string, unknown>).tagIds).toEqual([TAG_B]);
    });
});

/** Year to date by tag, quarterly: a transaction carrying both tags counts under each, so the Total row is the tags' cells added up. */
const BY_TAG_YTD = YTD.replace('groupBy=Category', 'groupBy=Tag').replace('&rollup=true', '');
const BY_TAG: ReportResult = {
    rows: [cell('2026-Q3', TAG_A, ['Tag A'], 60), cell('2026-Q3', TAG_B, ['Tag B'], 50)],
    total: 110,
    fromUtc: '2026-01-01T00:00:00Z', toUtc: '2026-11-26T00:00:00Z',
    periodTotals: [
        { period: '2026-Q1', amount: 0 }, { period: '2026-Q2', amount: 0 },
        { period: '2026-Q3', amount: 110 }, { period: '2026-Q4', amount: 0 },
    ],
    groupTotals: [
        groupTotal({ groupId: TAG_A, groupName: 'Tag A', amount: 60 }),
        groupTotal({ groupId: TAG_B, groupName: 'Tag B', amount: 50 }),
    ],
    currencyCode: 'USD', periodCount: 4, averageTotal: 27.5, previous: null,
};
/** The same on a chart cut to one: Tag A drawn, Tag B and Tag C folded into Other. */
const BY_TAG_CHARTED: ReportResult = {
    ...BY_TAG,
    rows: [cell('2026-Q3', TAG_A, ['Tag A'], 60, { drawn: true })],
    total: 140,
    periodTotals: [
        { period: '2026-Q1', amount: 0 }, { period: '2026-Q2', amount: 0 },
        { period: '2026-Q3', amount: 140 }, { period: '2026-Q4', amount: 0 },
    ],
    rest: { count: 2, total: 80, byPeriod: [{ period: '2026-Q3', amount: 80 }], only: null },
};
const TAGS = [
    { id: TAG_A, name: 'Tag A', color: null, usageCount: 2, transactionCount: 2 },
    { id: TAG_B, name: 'Tag B', color: null, usageCount: 1, transactionCount: 1 },
];
/** A transaction carrying both tags is a line under each; one carrying Tag A alone, one line. */
const both = { headerId: 'hdr-both', legId: 'leg-both', payee: 'Payee A', tags: ['Tag A', 'Tag B'], amount: 50, convertedAmount: 50 };
const PER_TAG: ReportLine[] = [
    line({ ...both, countedTag: { id: TAG_A, name: 'Tag A' } }),
    line({ ...both, countedTag: { id: TAG_B, name: 'Tag B' } }),
    line({ payee: 'Payee B', tags: ['Tag A'], amount: 10, convertedAmount: 10, countedTag: { id: TAG_A, name: 'Tag A' } }),
];
const PER_TAG_NOTE = 'A transaction with several tags is listed once under each, as this figure counts it.';

describe('a Tag report\'s Total and Other, which count a transaction once for each tag it carries', () => {
    it('lists a transaction once under each tag the Total counts it under, names the tag, and counts lines', async () => {
        const user = userEvent.setup();
        const errors = vi.spyOn(console, 'error');
        const { stub } = renderView(BY_TAG_YTD, { summary: () => BY_TAG, lines: () => page(PER_TAG, { total: 110 }) });
        await screen.findByRole('table');

        await user.click(figure('Total', '$110.00'));
        const aside = await screen.findByRole('complementary', { name: 'Total · 2026-Q3' });
        expect(drillParams(stub)).toEqual({ drillPeriod: '2026-Q3' });
        // The server's count is of lines here, and so is what the panel says.
        expect(await within(aside).findByText('3 lines')).toBeInTheDocument();
        expect(within(aside).getByText(PER_TAG_NOTE)).toBeInTheDocument();
        expect(within(aside).getByText('Showing all 3')).toBeInTheDocument();

        const rows = within(aside).getAllByRole('row').slice(1);
        expect(rows.map((r) => within(r).getByText(/^Counted under /).textContent))
            .toEqual(['Counted under Tag A', 'Counted under Tag B', 'Counted under Tag A']);
        // One transaction on two lines is still two rows, never one key twice.
        expect(errors.mock.calls.some((args) => args.some((a) => /same key/.test(String(a))))).toBe(false);

        // Its Transactions report would list that transaction once, so its totals could not be the figure.
        expect(within(aside).queryByRole('link', { name: /Open as Transactions report/ })).toBeNull();
    });

    it('says the same of Other on the chart, under which the tag note is printed as under the table', async () => {
        const user = userEvent.setup();
        const folded = { headerId: 'hdr-folded', legId: 'leg-folded', tags: ['Tag B', 'Tag C'], amount: 30, convertedAmount: 30 };
        renderView(`${BY_TAG_YTD}&view=chart&topN=5`, {
            summary: () => BY_TAG_CHARTED,
            lines: () => page([
                line({ ...folded, countedTag: { id: TAG_B, name: 'Tag B' } }),
                line({ ...folded, countedTag: { id: 'tag-0000-c', name: 'Tag C' } }),
                line({ tags: ['Tag C'], amount: 20, convertedAmount: 20, countedTag: { id: 'tag-0000-c', name: 'Tag C' } }),
            ], { total: 80 }),
        });
        const chart = await screen.findByRole('group', { name: /series/ });
        // The chart's figures count a transaction once per tag as the table's do, and say so.
        const note = screen.getByText(/^A transaction tagged more than once is counted under each of its tags/);
        expect(note.closest('[data-print="report"]')).not.toBeNull();
        expect(chart.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

        await user.click(screen.getByRole('button', { name: 'Other (2) · 2026-Q3 · $80.00' }));
        const aside = await screen.findByRole('complementary', { name: 'Other (2) · 2026-Q3' });
        expect(await within(aside).findByText('3 lines')).toBeInTheDocument();
        expect(within(aside).getByText(PER_TAG_NOTE)).toBeInTheDocument();
        expect(within(aside).getAllByText(/^Counted under /).map((e) => e.textContent))
            .toEqual(['Counted under Tag B', 'Counted under Tag C', 'Counted under Tag C']);
    });

    it('counts a tag\'s own figure in transactions, each listed once, with no tag named and no note', async () => {
        const user = userEvent.setup();
        renderView(BY_TAG_YTD, { summary: () => BY_TAG, lines: () => page(DINING_Q3, { total: 60 }) });
        await screen.findByRole('table');
        await user.click(figure('Tag A', '$60.00'));
        const aside = await screen.findByRole('complementary', { name: 'Tag A · 2026-Q3' });
        expect(await within(aside).findByText('2 transactions')).toBeInTheDocument();
        expect(within(aside).queryByText(/^Counted under /)).toBeNull();
        expect(within(aside).queryByText(PER_TAG_NOTE)).toBeNull();
        expect(await within(aside).findByRole('link', { name: 'Open as Transactions report' })).toBeInTheDocument();
    });
});
