import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from '@tanstack/react-router';

import { problem, stubFetch, type FetchStub, type StubbedCall } from '@/lib/annotations/fetchStub';
import { formatCurrency, formatSignedChange } from '@/lib/money';
import type { AccountSummary } from '@/lib/types';
import { createAppRouter } from '@/router';
import type { ReportLine, ReportSpec } from '@/types/report';

import { CATALOG, findCatalogReport } from './catalog';
import { ReportsPage } from './ReportsPage';
import { ReportView } from './ReportView';
import {
    ACCOUNTS, ACCOUNT_A, CARD_B, DINING, EXPORT_TOO_LARGE_DETAIL, LEDGER, READER, RENT, SALARY, SAVINGS_C, account,
    exportTooLarge, line, page,
} from './reportLinesTestFixtures';

// The Transactions report (ADR-0117 D5): every transaction in a range, filtered and
// sorted, the range's totals from the server above it, ready to export, saved like
// any report. Through the real page and the app's own reading of the URL, the
// server mocked at fetch. Every name and figure is invented.

/** A transfer between two of the ledger's accounts (both sides), an expense, a foreign expense and a salary. */
const LINES: ReportLine[] = [
    line({ postedAt: '2026-11-24T00:00:00Z', payee: 'Payee G', amount: -86.14, convertedAmount: -86.14, status: 'uncleared' }),
    line({
        headerId: 'hdr-xfer', legId: 'leg-xfer-out', postedAt: '2026-11-20T00:00:00Z', payee: 'Transfer', kind: 'Transfer',
        counterpartyAccountId: SAVINGS_C, counterpartyAccountName: 'Savings C', amount: -500, convertedAmount: -500,
    }),
    line({
        headerId: 'hdr-xfer', legId: 'leg-xfer-in', postedAt: '2026-11-20T00:00:00Z', payee: 'Transfer', kind: 'Transfer',
        accountId: SAVINGS_C, accountName: 'Savings C', counterpartyAccountId: ACCOUNT_A, counterpartyAccountName: 'Account A',
        amount: 500, convertedAmount: 500,
    }),
    line({ postedAt: '2026-11-15T00:00:00Z', payee: 'Payee P', kind: 'Income', counterpartyAccountId: SALARY, counterpartyAccountName: 'Salary', amount: 3715, convertedAmount: 3715 }),
    line({
        postedAt: '2026-11-09T00:00:00Z', accountId: CARD_B, accountName: 'Card B', payee: 'Payee E', isPending: true, status: 'uncleared',
        amount: -54, currencyCode: 'EUR', convertedAmount: -58.32,
    }),
];
const TOTALS = { moneyIn: 14860, moneyOut: -13402.61, net: 1457.39 };

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

function appValidateSearch() {
    const router = createAppRouter(new QueryClient());
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (router.routesByPath as any)['/ledgers/$ledgerId/reports/view'].options.validateSearch;
}

/**
 * The report view at `search`, or the Reports page when `search` is null, with the
 * lines and the saved reports the server answers.
 */
function renderList(
    search: string | null,
    lines: (call: StubbedCall) => unknown = () => page(LINES, { ...TOTALS, count: 312, hasMore: false }),
    savedReports: unknown[] = [],
    accounts: AccountSummary[] = ACCOUNTS,
) {
    const stub = stubFetch()
        .on('GET', /^\/api\/ledgers$/, [{ id: LEDGER, name: 'Synthetic', role: 'owner', currencyCode: 'USD' }])
        .on('GET', /^\/api\/auth\/me$/, READER)
        .on('GET', /\/accounts$/, accounts)
        .on('GET', /\/tags$/, [])
        .on('GET', /\/payees$/, [])
        .on('GET', /\/reports\/saved$/, savedReports)
        .on('GET', /\/reports\/pins$/, [])
        .on('GET', /\/reports\/lines$/, lines)
        .on('GET', /\/reports\/lines\.csv$/, 'csv')
        .on('POST', /\/reports\/saved$/, (call: StubbedCall) => ({
            id: 'saved-1', name: 'List A', description: null, visibility: 'private', ownerUserId: READER.id, ownerName: READER.displayName,
            spec: (call.body as { spec: ReportSpec }).spec, createdAt: '2026-04-01T00:00:00Z', updatedAt: '2026-04-01T00:00:00Z',
        }));
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = createRootRoute();
    const router = createRouter({
        routeTree: root.addChildren([
            createRoute({ getParentRoute: () => root, path: '/ledgers/$ledgerId/reports', component: ReportsPage }),
            createRoute({
                getParentRoute: () => root,
                path: '/ledgers/$ledgerId/reports/view',
                component: ReportView,
                validateSearch: appValidateSearch(),
            }),
        ]),
        history: createMemoryHistory({ initialEntries: [`/ledgers/${LEDGER}/reports${search === null ? '' : `/view?${search}`}`] }),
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

const LAST_3 = 'kind=transactions&dateMode=Sliding&windowCount=3&windowUnit=Month&windowAlign=true';
const lastAsked = (stub: FetchStub) => stub.callsTo('GET', /\/reports\/lines$/).at(-1)!.search;
const listTable = () => screen.findByRole('table');

describe('the catalog entry', () => {
    it('lists Transactions after Income and Expenses, with its blurb, opening on the last 3 months', async () => {
        expect(CATALOG.map((r) => r.name).slice(0, 2)).toEqual(['Income and Expenses', 'Transactions']);
        const entry = findCatalogReport('transactions')!;
        expect(entry.blurb).toBe('Every transaction in a range, filtered and sorted, ready to export.');
        expect(entry.spec).toMatchObject({ kind: 'transactions', dateMode: 'Sliding', windowCount: 3, windowUnit: 'Month', windowAlign: true });

        const user = userEvent.setup();
        const { stub } = renderList(null);
        const card = await screen.findByRole('link', { name: /^Transactions/ });
        expect(card).toHaveTextContent('Every transaction in a range, filtered and sorted, ready to export.');
        await user.click(card);
        expect(await screen.findByRole('heading', { level: 1, name: 'Transactions' })).toBeInTheDocument();
        await listTable();
        expect(lastAsked(stub).get('kind')).toBe('transactions');
    });
});

describe('the page', () => {
    it('has the list\'s own controls, no aggregation control, and says what it lists', async () => {
        renderList(LAST_3);
        await listTable();
        expect(screen.getByText('Every transaction · last 3 months')).toBeInTheDocument();
        expect(screen.getAllByText(/^(Range|Dates|Sort)$/).map((e) => e.textContent)).toEqual(['Range', 'Dates', 'Sort']);
        expect(screen.getByRole('button', { name: 'Kinds: All' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Filter' })).toBeInTheDocument();
        for (const gone of ['Measure', 'Group by', 'Period', 'Compare', 'Show']) expect(screen.queryByLabelText(gone)).toBeNull();
        // A transaction list is never a chart (ADR-0104 D4).
        expect(screen.queryByRole('button', { name: 'Chart' })).toBeNull();
        expect(screen.getAllByRole('option', { name: /↓|↑|A–Z|Z–A/ }).map((o) => o.textContent))
            .toEqual(['Date ↓', 'Date ↑', 'Amount ↓', 'Amount ↑', 'Payee A–Z', 'Payee Z–A']);
    });

    it('asks for the list newest first, every kind, with the range and the user\'s today', async () => {
        const { stub } = renderList(LAST_3);
        await listTable();
        const q = lastAsked(stub);
        expect(q.get('kind')).toBe('transactions');
        expect([q.get('dateMode'), q.get('windowCount'), q.get('windowUnit')]).toEqual(['Sliding', '3', 'Month']);
        expect([q.get('sortBy'), q.get('sortDir')]).toEqual(['Date', 'desc']);
        expect(q.has('kinds')).toBe(false);
        expect(q.get('dateBasis')).toBe('Posted');
        expect([q.get('offset'), q.get('limit')]).toEqual(['0', '100']);
        expect(q.get('today')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        for (const k of ['measure', 'groupBy', 'bucket', 'rollup', 'topN', 'compare']) expect(q.has(k)).toBe(false);
    });

    it('sends each control\'s change: dates, sort, range and the filters', async () => {
        const user = userEvent.setup();
        const { stub } = renderList(LAST_3);
        await listTable();

        await user.selectOptions(screen.getByLabelText('Dates'), 'Tax');
        await waitFor(() => expect(lastAsked(stub).get('dateBasis')).toBe('Tax'));
        await waitFor(() => expect(screen.getByText('Every transaction · last 3 months · by tax date')).toBeInTheDocument());

        await user.selectOptions(screen.getByLabelText('Sort'), 'Amount:asc');
        await waitFor(() => expect([lastAsked(stub).get('sortBy'), lastAsked(stub).get('sortDir')]).toEqual(['Amount', 'asc']));
        await user.selectOptions(screen.getByLabelText('Sort'), 'Payee:asc');
        await waitFor(() => expect([lastAsked(stub).get('sortBy'), lastAsked(stub).get('sortDir')]).toEqual(['Payee', 'asc']));

        await user.click(screen.getByRole('button', { name: /^Range:/ }));
        await user.click(screen.getByRole('button', { name: 'Last 12 months' }));
        await waitFor(() => expect(lastAsked(stub).get('windowCount')).toBe('12'));

        await user.click(screen.getByRole('button', { name: 'Filter' }));
        await user.click(within(screen.getByRole('group', { name: 'Filters' })).getByRole('button', { name: 'Not cleared' }));
        await waitFor(() => expect(lastAsked(stub).get('cleared')).toBe('NotCleared'));
        expect(screen.getByRole('button', { name: 'Filter, 1 on' })).toBeInTheDocument();
        await user.keyboard('{Escape}');
        expect(await screen.findByRole('button', { name: /Not cleared/ })).toBeInTheDocument();
    });

    it('takes Kinds as any of Expense, Income and Transfer, all three being every line, adjustments too', async () => {
        const user = userEvent.setup();
        const { stub, router } = renderList(LAST_3);
        await listTable();
        const kinds = () => screen.getByRole('group', { name: 'Kinds' });

        await user.click(screen.getByRole('button', { name: 'Kinds: All' }));
        expect(within(kinds()).getAllByRole('checkbox').map((c) => (c as HTMLInputElement).checked)).toEqual([true, true, true]);

        await user.click(within(kinds()).getByRole('checkbox', { name: 'Transfer' }));
        await waitFor(() => expect(lastAsked(stub).getAll('kinds')).toEqual(['Expense', 'Income']));
        await user.click(within(kinds()).getByRole('checkbox', { name: 'Income' }));
        await waitFor(() => expect(lastAsked(stub).getAll('kinds')).toEqual(['Expense']));
        expect(screen.getByRole('button', { name: 'Kinds: Expense' })).toBeInTheDocument();
        expect(screen.getByText('Expenses · last 3 months')).toBeInTheDocument();

        // The last one stays on.
        const asked = stub.callsTo('GET', /\/reports\/lines$/).length;
        await user.click(within(kinds()).getByRole('checkbox', { name: 'Expense' }));
        expect(within(kinds()).getByRole('checkbox', { name: 'Expense' })).toBeChecked();
        expect((router.state.location.search as Record<string, unknown>).kinds).toEqual(['Expense']);
        expect(stub.callsTo('GET', /\/reports\/lines$/)).toHaveLength(asked);

        // All three again is the absence of a choice.
        await user.click(within(kinds()).getByRole('checkbox', { name: 'Income' }));
        await user.click(within(kinds()).getByRole('checkbox', { name: 'Transfer' }));
        await waitFor(() => expect(lastAsked(stub).has('kinds')).toBe(false));
        expect((router.state.location.search as Record<string, unknown>).kinds).toBeUndefined();

        await user.keyboard('{Escape}');
        expect(screen.queryByRole('group', { name: 'Kinds' })).toBeNull();
        expect(screen.getByRole('button', { name: 'Kinds: All' })).toHaveFocus();
    });

    it('lists each line with its account, payee, category, status and the register\'s signed amount', async () => {
        renderList(LAST_3);
        const table = await listTable();
        expect(within(table).getAllByRole('columnheader').map((h) => h.textContent))
            .toEqual(['Date', 'Account', 'Payee', 'Category', 'Status', 'Amount']);
        const rows = within(table).getAllByRole('row').slice(1);
        expect(rows).toHaveLength(5);

        const expense = rows[0]!;
        expect(within(expense).getByText('-$86.14')).toHaveClass('text-state-danger');
        expect(within(expense).getByRole('img', { name: 'Uncleared' })).toBeInTheDocument();
        const income = rows[3]!;
        expect(within(income).getByText('$3,715.00')).not.toHaveClass('text-state-danger');
        expect(within(income).getByRole('img', { name: 'Cleared' })).toBeInTheDocument();
        // A pending line says so, whatever its stored status.
        const foreign = rows[4]!;
        expect(within(foreign).getByRole('img', { name: 'Pending' })).toBeInTheDocument();
        expect(within(foreign).getByText('-$58.32 counted')).toBeInTheDocument();
    });

    it('draws a transfer\'s two sides as a pair, each naming the account the money went to or came from', async () => {
        renderList(LAST_3);
        const table = await listTable();
        const rows = within(table).getAllByRole('row').slice(1);
        expect(rows.map((r) => r.getAttribute('data-transfer-pair'))).toEqual([null, 'first', 'second', null, null]);
        expect(within(rows[1]!).getByText('Transfer → Savings C')).toBeInTheDocument();
        expect(within(rows[2]!).getByText('Transfer ← Account A')).toBeInTheDocument();
    });

    it('names a subcategory\'s line by its whole path, its parents giving way before its own name', async () => {
        // As the server sends it: the view's account_path, the whole path joined with "/".
        renderList(LAST_3, () => page([
            line({ payee: 'Payee R', counterpartyAccountId: RENT, counterpartyAccountName: 'Housing/Rent', amount: -900, convertedAmount: -900 }),
        ], { ...TOTALS, count: 1 }));
        const table = await listTable();
        const name = within(table).getByTitle('Housing/Rent');
        expect(name).toHaveTextContent(/^Housing\/Rent$/);
        expect(within(name).getByText('Housing')).toHaveClass('truncate');
        expect(within(name).getByText('/Rent')).toHaveClass('shrink-0');
    });

    it('draws no pair where the sort puts a transfer\'s sides apart', async () => {
        const [a, out, into, ...rest] = LINES;
        renderList(LAST_3, () => page([out!, a!, into!, ...rest], { ...TOTALS }));
        const table = await listTable();
        const rows = within(table).getAllByRole('row').slice(1);
        expect(rows.every((r) => !r.hasAttribute('data-transfer-pair'))).toBe(true);
    });

    describe('a transfer split two ways: one account to two others in one transaction', () => {
        const leg = (accountId: string, accountName: string, otherId: string, otherName: string, amount: number) => line({
            headerId: 'hdr-split', legId: `leg-${accountId}-${amount}`, postedAt: '2026-11-20T00:00:00Z', payee: 'Transfer',
            kind: 'Transfer', isSplit: true, accountId, accountName, counterpartyAccountId: otherId, counterpartyAccountName: otherName,
            amount, convertedAmount: amount,
        });
        const toSavings = leg(ACCOUNT_A, 'Account A', SAVINGS_C, 'Savings C', -100);
        const intoSavings = leg(SAVINGS_C, 'Savings C', ACCOUNT_A, 'Account A', 100);
        const toCard = leg(ACCOUNT_A, 'Account A', CARD_B, 'Card B', -50);
        const intoCard = leg(CARD_B, 'Card B', ACCOUNT_A, 'Account A', 50);
        const pairsOf = async (lines: ReportLine[]) => {
            renderList(LAST_3, () => page(lines, { ...TOTALS }));
            const table = await listTable();
            return within(table).getAllByRole('row').slice(1).map((r) => r.getAttribute('data-transfer-pair'));
        };

        it('pairs each posting\'s own two sides where they sit together', async () => {
            expect(await pairsOf([toSavings, intoSavings, toCard, intoCard])).toEqual(['first', 'second', 'first', 'second']);
        });

        it('pairs no two lines of different postings that an amount sort puts together', async () => {
            // Amount ↓: the two inflows, then the two outflows. Neither two inflows nor two
            // outflows are a pair; the card posting's own two sides, in the middle, are.
            expect(await pairsOf([intoSavings, intoCard, toCard, toSavings])).toEqual([null, 'first', 'second', null]);
        });

        it('pairs no two outflows of one account, as a filter on that account lists them', async () => {
            expect(await pairsOf([toSavings, toCard])).toEqual([null, null]);
        });

        it('pairs no two outflows between the same two accounts, one each way', async () => {
            // One transaction moves money from one account to another and some back. Amount ↑
            // puts the two outflows first: each names the other's account, yet both went out.
            const outOfSavings = leg(SAVINGS_C, 'Savings C', ACCOUNT_A, 'Account A', -40);
            const backIntoA = leg(ACCOUNT_A, 'Account A', SAVINGS_C, 'Savings C', 40);
            expect(await pairsOf([toSavings, outOfSavings, backIntoA, intoSavings])).toEqual([null, 'first', 'second', null]);
        });
    });
});

// A brokerage's buy or sell moves money between the brokerage's cash and its system
// Holdings sibling, which no list shows. The brokerage's register names no other side
// for it (the sibling is structural, ADR-0028), and the server sends such a line with
// no other side either (counterpartyAccountId and counterpartyAccountName null). The
// report shows the register's empty slot for it; the lines stay listed, and the totals
// stay the sums of the lines listed. Which side a line names is the server's rule alone.
describe('a brokerage\'s buy and sell', () => {
    const BROKERAGE = 'acct-0000-e';
    const HOLDINGS = 'acct-0000-f';
    const WITH_BROKERAGE: AccountSummary[] = [
        ...ACCOUNTS,
        account(BROKERAGE, 'Brokerage E', { accountType: 'investment', holdingsAccountId: HOLDINGS }),
        account(HOLDINGS, 'Brokerage E Holdings', { accountType: 'investment', isSystem: true }),
    ];
    const onBrokerage = (over: Partial<ReportLine>) => line({
        accountId: BROKERAGE, accountName: 'Brokerage E', kind: 'Transfer', ...over, convertedAmount: over.amount,
    });
    const noOtherSide = { counterpartyAccountId: null, counterpartyAccountName: null };
    const BUY = onBrokerage({ payee: 'Payee B', ...noOtherSide, amount: -250 });
    const SELL = onBrokerage({ payee: 'Payee S', ...noOtherSide, amount: 100 });
    // Money in from one of the ledger's own accounts: a real account, named as any transfer is.
    const FUNDING = onBrokerage({ payee: 'Transfer', counterpartyAccountId: ACCOUNT_A, counterpartyAccountName: 'Account A', amount: 400 });
    const LISTED = [BUY, SELL, FUNDING];
    const moneyIn = LISTED.filter((l) => l.amount > 0).reduce((s, l) => s + l.amount, 0);
    const moneyOut = LISTED.filter((l) => l.amount < 0).reduce((s, l) => s + l.amount, 0);
    const category = (row: HTMLElement) => within(row).getAllByRole('cell')[3]!;
    const rowsOf = (table: HTMLElement) => within(table).getAllByRole('row').slice(1);

    it('shows a buy or a sell that names no other side as the empty slot, and keeps both in the list and the totals', async () => {
        renderList(LAST_3, () => page(LISTED, { moneyIn, moneyOut, net: moneyIn + moneyOut, count: LISTED.length }), [], WITH_BROKERAGE);
        const table = await listTable();

        expect(table).not.toHaveTextContent('Holdings');
        const rows = rowsOf(table);
        expect(rows).toHaveLength(3);
        // The empty slot alone: no "Transfer →" or "Transfer ←" naming nothing.
        expect(category(rows[0]!)).toHaveTextContent(/^—$/);
        expect(category(rows[1]!)).toHaveTextContent(/^—$/);
        expect(within(rows[0]!).getByText('-$250.00')).toBeInTheDocument();
        expect(within(rows[1]!).getByText('$100.00')).toBeInTheDocument();
        expect(within(category(rows[2]!)).getByText('Transfer ← Account A')).toBeInTheDocument();

        const strip = screen.getByLabelText('Totals');
        expect(strip).toHaveTextContent(`Money in${formatCurrency(moneyIn, 'USD')}`);
        expect(strip).toHaveTextContent(`Money out${formatCurrency(-moneyOut, 'USD')}`);
        expect(strip).toHaveTextContent(`Net${formatSignedChange(moneyIn + moneyOut, 'USD')}`);
    });

    it('shows the other side the server names, keeping no rule of its own about which side that is', async () => {
        // Leaving the Holdings sibling off is the server's rule (the test above); the
        // report draws what a line names, so the rule is not kept in two places.
        const named = onBrokerage({ payee: 'Payee B', counterpartyAccountId: HOLDINGS, counterpartyAccountName: 'Brokerage E Holdings', amount: -250 });
        renderList(LAST_3, () => page([named], { moneyIn: 0, moneyOut: -250, net: -250, count: 1 }), [], WITH_BROKERAGE);
        const table = await listTable();

        expect(within(category(rowsOf(table)[0]!)).getByText('Transfer → Brokerage E Holdings')).toBeInTheDocument();
    });

    it('pairs no two lines that name no other side, though they are one transaction\'s, one in and one out', async () => {
        const out = onBrokerage({ headerId: 'hdr-trade', legId: 'leg-trade-out', ...noOtherSide, amount: -250 });
        const into = onBrokerage({ headerId: 'hdr-trade', legId: 'leg-trade-in', ...noOtherSide, amount: 250 });
        renderList(LAST_3, () => page([out, into, FUNDING], { moneyIn: 650, moneyOut: -250, net: 400, count: 3 }), [], WITH_BROKERAGE);
        const rows = rowsOf(await listTable());

        expect(rows).toHaveLength(3);
        expect(rows.map((r) => r.getAttribute('data-transfer-pair'))).toEqual([null, null, null]);
        expect(rows.map((r) => category(r).textContent)).toEqual(['—', '—', 'Transfer ← Account A']);
    });
});

describe('a report a figure opened (ADR-0117 D6)', () => {
    // As "Open as Transactions report" opens it: unsaved, named for the figure, a way back.
    const back = encodeURIComponent(JSON.stringify({ groupBy: 'Category', name: 'Report A' }));
    const OPENED = `kind=transactions&dateMode=Static&from=2026-07-01T00%3A00%3A00Z&to=2026-10-01T00%3A00%3A00Z`
        + `&categoryIds=${DINING}&kinds=Expense&name=${encodeURIComponent('Dining · 2026-Q3')}&back=${back}`;
    const title = () => screen.getByRole('heading', { level: 1 });

    it('is named for the figure until a control changes which lines it lists, the range here', async () => {
        const user = userEvent.setup();
        const { router } = renderList(OPENED);
        await listTable();
        expect(title()).toHaveTextContent('Dining · 2026-Q3');

        await user.click(screen.getByRole('button', { name: /^Range:/ }));
        await user.click(screen.getByRole('button', { name: 'Last 12 months' }));
        await waitFor(() => expect(title()).toHaveTextContent(/^Transactions$/));
        expect((router.state.location.search as Record<string, unknown>).name).toBeUndefined();
        // The way back is navigation, not the question: it stays.
        expect(screen.getByRole('link', { name: 'Back to Report A' })).toBeInTheDocument();
        // Save as starts from nothing, not from the figure's name.
        await user.click(screen.getByRole('button', { name: 'Save as…' }));
        expect(screen.getByLabelText('Name')).toHaveValue('');
    });

    it('lets the name go when a filter it was opened with is removed', async () => {
        const user = userEvent.setup();
        renderList(OPENED);
        await listTable();
        await user.click(await screen.findByTitle('Remove filter'));
        await waitFor(() => expect(title()).toHaveTextContent(/^Transactions$/));
    });

    it('keeps the name through a sort, which lists the same lines', async () => {
        const user = userEvent.setup();
        const { stub } = renderList(OPENED);
        await listTable();
        await user.selectOptions(screen.getByLabelText('Sort'), 'Amount:desc');
        await waitFor(() => expect(lastAsked(stub).get('sortBy')).toBe('Amount'));
        expect(title()).toHaveTextContent('Dining · 2026-Q3');
    });

    it('a saved report keeps its own name through a change, which marks it Edited', async () => {
        const user = userEvent.setup();
        const spec = { kind: 'transactions', dateMode: 'Sliding', windowCount: 3, windowUnit: 'Month', windowAlign: true };
        renderList(`${LAST_3}&saved=saved-1&name=List%20A`, undefined, [{
            id: 'saved-1', name: 'List A', description: null, visibility: 'private', ownerUserId: READER.id, ownerName: READER.displayName,
            spec, createdAt: '2026-04-01T00:00:00Z', updatedAt: '2026-04-01T00:00:00Z',
        }]);
        await listTable();
        await user.click(screen.getByRole('button', { name: /^Range:/ }));
        await user.click(screen.getByRole('button', { name: 'Last 12 months' }));
        expect(await screen.findByText('Edited')).toBeInTheDocument();
        expect(title()).toHaveTextContent('List A');
    });
});

describe('the totals strip', () => {
    it('is the server\'s money in, money out and net over every line, converted', async () => {
        renderList(LAST_3);
        await listTable();
        const strip = screen.getByLabelText('Totals');
        expect(strip).toHaveTextContent('Money in$14,860.00');
        expect(strip).toHaveTextContent('Money out$13,402.61');
        expect(strip).toHaveTextContent('Net+$1,457.39');
        expect(strip).toHaveTextContent('All 312 transactions, converted to USD');
    });

    it('signs a net that went out', async () => {
        renderList(LAST_3, () => page(LINES, { moneyIn: 0, moneyOut: -611.75, net: -611.75, count: 14 }));
        await listTable();
        expect(screen.getByLabelText('Totals')).toHaveTextContent('Net-$611.75');
        expect(screen.getByLabelText('Totals')).toHaveTextContent('All 14 transactions, converted to USD');
    });

    it('is withheld, saying which rate is missing, when a line needs one', async () => {
        renderList(LAST_3, () => page(LINES, {
            moneyIn: null, moneyOut: null, net: null, count: 5,
            rateUnavailable: [{ fromCurrency: 'EUR', toCurrency: 'USD', date: '2026-11-09', reason: 'rate_unavailable' }],
        }));
        await listTable();
        expect(screen.queryByLabelText('Totals')).toBeNull();
        expect(screen.getByText(/Money in, money out and net are withheld: No EUR to USD rate for Nov 9, 2026\./)).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Exchange rates →' })).toBeInTheDocument();
        expect(screen.queryByText('$14,860.00')).toBeNull();
    });
});

describe('paging', () => {
    it('reads a hundred more at a time and says how many of how many it shows', async () => {
        const user = userEvent.setup();
        const many = (from: number, n: number) => Array.from({ length: n }, (_, i) => line({ payee: `Payee ${from + i + 1}` }));
        const { stub } = renderList(LAST_3, (call) => (call.search.get('offset') === '0'
            ? page(many(0, 100), { ...TOTALS, count: 150, hasMore: true })
            : page(many(100, 50), { ...TOTALS, count: 150, offset: 100, hasMore: false })));
        await listTable();
        expect(screen.getByText('Showing 100 of 150')).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Load more' }));
        expect(await screen.findByText('Showing all 150')).toBeInTheDocument();
        expect(lastAsked(stub).get('offset')).toBe('100');
        expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(151);
    });

    it('says when nothing is in range, or nothing matches the filters', async () => {
        renderList(LAST_3, () => page([], { ...TOTALS, count: 0 }));
        expect(await screen.findByText('Nothing in this range. Widen the range.')).toBeInTheDocument();
    });

    it('says when nothing matches the kinds and filters', async () => {
        renderList(`${LAST_3}&kinds=Transfer`, () => page([], { ...TOTALS, count: 0 }));
        expect(await screen.findByText('Nothing in this range matches the filters. Widen the range, or change the filters.')).toBeInTheDocument();
    });
});

describe('saving', () => {
    it('saves the list as a report of its kind, with its sort and kinds', async () => {
        const user = userEvent.setup();
        const { stub, router } = renderList(`${LAST_3}&kinds=Expense&sortBy=Amount&sortDir=asc`);
        await listTable();
        await user.click(screen.getByRole('button', { name: 'Save as…' }));
        await user.type(screen.getByLabelText('Name'), 'List A');
        await user.click(screen.getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(stub.callsTo('POST', /\/reports\/saved$/)).toHaveLength(1));
        const saved = (stub.callsTo('POST', /\/reports\/saved$/)[0]!.body as { spec: ReportSpec }).spec;
        expect(saved).toMatchObject({ kind: 'transactions', kinds: ['Expense'], sortBy: 'Amount', sortDir: 'asc', windowCount: 3 });
        await waitFor(() => expect((router.state.location.search as Record<string, unknown>).saved).toBe('saved-1'));
        expect(await screen.findByRole('heading', { level: 1, name: 'List A' })).toBeInTheDocument();
    });
});

describe('export and print', () => {
    it('offers the transactions as CSV, all of them, and Print; its table is its transactions', async () => {
        const user = userEvent.setup();
        renderList(LAST_3);
        await listTable();
        await user.click(screen.getByRole('button', { name: 'Export' }));
        const menu = screen.getByRole('menu', { name: 'Export' });
        expect(within(menu).getAllByRole('menuitem').map((i) => i.firstChild?.textContent)).toEqual(['Transactions as CSV', 'Print']);
        expect(within(menu).getByText('all 312')).toBeInTheDocument();
    });

    it('downloads every line as the server\'s file, named for the report and its range', async () => {
        const user = userEvent.setup();
        Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:fake') });
        Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
        const saved: string[] = [];
        vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { saved.push(this.download); });

        const { stub } = renderList(`${LAST_3}&accountIds=${CARD_B}`);
        await listTable();
        await user.click(screen.getByRole('button', { name: 'Export' }));
        await user.click(screen.getByRole('menuitem', { name: 'Transactions as CSV' }));

        await waitFor(() => expect(saved).toEqual(['Transactions Last 3 months transactions.csv']));
        const csv = stub.callsTo('GET', /\/reports\/lines\.csv$/)[0]!.search;
        expect(csv.get('kind')).toBe('transactions');
        expect(csv.getAll('accountIds')).toEqual([CARD_B]);
        expect(csv.has('offset')).toBe(false);
        expect([...csv.keys()].some((k) => k.startsWith('drill'))).toBe(false);
    });

    it('says why an export failed, beside the menu', async () => {
        const user = userEvent.setup();
        const { stub } = renderList(LAST_3);
        stub.on('GET', /\/reports\/lines\.csv$/, problem(500, 'The export could not be built.'));
        await listTable();
        await user.click(screen.getByRole('button', { name: 'Export' }));
        await user.click(screen.getByRole('menuitem', { name: 'Transactions as CSV' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('The export could not be built.');
    });

    // The server holds the file in memory while it builds it, up to a cap, and refuses a
    // larger one before sending any of it. The menu says the server's words where it says
    // any export's failure, and saves nothing.
    it('says the server\'s refusal of a file too large beside the menu, and saves nothing', async () => {
        const user = userEvent.setup();
        const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
        const { stub } = renderList(LAST_3);
        stub.on('GET', /\/reports\/lines\.csv$/, exportTooLarge());
        await listTable();
        await user.click(screen.getByRole('button', { name: 'Export' }));
        await user.click(screen.getByRole('menuitem', { name: 'Transactions as CSV' }));

        const alert = await screen.findByRole('alert');
        expect(alert.textContent).toBe(EXPORT_TOO_LARGE_DETAIL);
        expect(alert.parentElement).toContainElement(screen.getByRole('button', { name: 'Export' }));
        expect(stub.callsTo('GET', /\/reports\/lines\.csv$/)).toHaveLength(1);
        expect(click).not.toHaveBeenCalled();
    });

    // The refusal asks the reader to narrow the range or the filters. Once they have, the
    // refusal was of another file, and the menu no longer says it.
    it('drops the server\'s refusal of a file too large once the range is narrowed, as it asks', async () => {
        const user = userEvent.setup();
        vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
        const { stub } = renderList(LAST_3);
        stub.on('GET', /\/reports\/lines\.csv$/, exportTooLarge());
        await listTable();
        await user.click(screen.getByRole('button', { name: 'Export' }));
        await user.click(screen.getByRole('menuitem', { name: 'Transactions as CSV' }));
        expect((await screen.findByRole('alert')).textContent).toBe(EXPORT_TOO_LARGE_DETAIL);

        await user.click(screen.getByRole('button', { name: /^Range:/ }));
        await user.click(screen.getByRole('button', { name: 'Last month' }));

        await waitFor(() => expect(lastAsked(stub).get('windowCount')).toBe('1'));
        expect(screen.getByRole('button', { name: 'Export' })).toBeInTheDocument();
        expect(screen.queryByRole('alert')).toBeNull();
    });

    // An export holds the button until it settles, whatever changes on screen meanwhile,
    // so one press is one file. Its failure is of the question it was asked of: one that
    // arrives once the reader has asked another is not said.
    it('keeps the Export button busy across a change of range until the file settles, and does not say a refusal of the range left', async () => {
        const user = userEvent.setup();
        vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
        const { stub } = renderList(LAST_3);
        let refuse: (() => void) | null = null;
        stub.on('GET', /\/reports\/lines\.csv$/, () => new Promise((resolve) => {
            refuse = () => resolve(exportTooLarge());
        }));
        const exportButton = () => screen.getByRole('button', { name: 'Export' });
        await listTable();
        await user.click(exportButton());
        await user.click(screen.getByRole('menuitem', { name: 'Transactions as CSV' }));
        await waitFor(() => expect(stub.callsTo('GET', /\/reports\/lines\.csv$/)).toHaveLength(1));
        await waitFor(() => expect(exportButton()).toHaveAttribute('aria-busy', 'true'));

        await user.click(screen.getByRole('button', { name: /^Range:/ }));
        await user.click(screen.getByRole('button', { name: 'Last month' }));
        await waitFor(() => expect(lastAsked(stub).get('windowCount')).toBe('1'));

        // The first file is still being built: the button is held, and a press opens nothing.
        expect(exportButton()).toHaveAttribute('aria-busy', 'true');
        expect(exportButton()).toHaveAttribute('aria-disabled', 'true');
        await user.click(exportButton());
        expect(screen.queryByRole('menu', { name: 'Export' })).toBeNull();

        act(() => refuse!());
        await waitFor(() => expect(exportButton()).not.toHaveAttribute('aria-busy'));
        // The refusal was of the last 3 months; the last month is on screen.
        expect(screen.queryByRole('alert')).toBeNull();
        expect(stub.callsTo('GET', /\/reports\/lines\.csv$/)).toHaveLength(1);
    });

    it('prints the title, describer, filters line, totals and the list, without the controls', async () => {
        const user = userEvent.setup();
        const print = vi.spyOn(window, 'print').mockImplementation(() => {});
        renderList(`${LAST_3}&cleared=Cleared`);
        const table = await listTable();
        const region = table.closest('[data-print="report"]')!;
        expect(region).not.toBeNull();
        expect(within(region as HTMLElement).getByRole('heading', { level: 1, name: 'Transactions' })).toBeInTheDocument();
        expect(within(region as HTMLElement).getByLabelText('Totals')).toBeInTheDocument();
        // The chips do not print; the filters line does, and only on paper.
        const filters = within(region as HTMLElement).getByText('Filters: Cleared');
        expect(filters).toHaveAttribute('data-print', 'only');
        expect(screen.getByRole('button', { name: /^Filter/ }).closest('[data-print="hide"]')).not.toBeNull();
        expect(screen.getByLabelText('Sort').closest('[data-print="hide"]')).not.toBeNull();
        expect(screen.getByRole('button', { name: 'Export' }).closest('[data-print="hide"]')).not.toBeNull();

        await user.click(screen.getByRole('button', { name: 'Export' }));
        await user.click(screen.getByRole('menuitem', { name: 'Print' }));
        expect(print).toHaveBeenCalledOnce();
    });
});

describe('a saved list on the Reports page', () => {
    it('is described by what it lists', async () => {
        renderList(null, undefined, [{
            id: 'saved-2', name: 'List B', description: null, visibility: 'private', ownerUserId: READER.id, ownerName: READER.displayName,
            spec: { kind: 'transactions', measure: 'Spending', groupBy: 'Category', bucket: 'Month', dateMode: 'Sliding', windowCount: 3, windowUnit: 'Month', windowAlign: true, kinds: ['Transfer'], categoryIds: [DINING] },
            createdAt: '2026-04-01T00:00:00Z', updatedAt: '2026-04-01T00:00:00Z',
        }]);
        expect(await screen.findByText('Transfers · in Dining · last 3 months')).toBeInTheDocument();
    });
});
