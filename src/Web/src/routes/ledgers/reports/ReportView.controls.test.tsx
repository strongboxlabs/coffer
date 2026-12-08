import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from '@tanstack/react-router';

import { stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import type { AccountSummary } from '@/lib/types';
import { createAppRouter } from '@/router';
import type { ReportResult } from '@/types/report';

import { ReportView } from './ReportView';

// The report view's two rows of controls (ADR-0104 D4 and D5, ADR-0117 D4): what each control offers,
// when it is unavailable and why, and the Filter popover through the spec, the
// query the server is sent and the chips back to nothing. Through the real page
// and the app's own reading of the URL, the server mocked at fetch. Every name
// and figure is invented.

const LEDGER = 'ledger-1';
const READER = { id: 'user-1', username: 'reader', displayName: 'Reader', isAdmin: false };

const account = (id: string, name: string, over: Partial<AccountSummary> = {}): AccountSummary => ({
    id, ledgerId: LEDGER, parentId: null, name, accountType: 'bank', categoryKind: null, currencyCode: 'USD',
    isActive: true, isSystem: false, feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null,
    isTradeCommission: false, ...over,
} as AccountSummary);

const ACCOUNT_A = 'acct-0000-a';
const CARD_B = 'acct-0000-b';
const DINING = 'cat-0000-d';
const HOUSING = 'cat-0000-h';
const UTILITIES = 'cat-0000-u';
const ACCOUNTS: AccountSummary[] = [
    account(ACCOUNT_A, 'Account A'),
    account(CARD_B, 'Card B', { accountType: 'credit_card', isActive: false }),
    account('acct-0000-h', 'Holdings', { accountType: 'holding', isSystem: true }),
    account(DINING, 'Dining', { accountType: 'category', categoryKind: 'expense' }),
    account(HOUSING, 'Housing', { accountType: 'category', categoryKind: 'expense' }),
    account(UTILITIES, 'Utilities', { accountType: 'category', categoryKind: 'expense', parentId: HOUSING }),
];
const TRIPS = 'tag-0000-t';
const TAGS = [
    { id: TRIPS, name: 'Trips', color: null, usageCount: 3, transactionCount: 3 },
    { id: 'tag-0000-w', name: 'Work', color: null, usageCount: 1, transactionCount: 1 },
];
const PAYEES = [
    { name: 'Payee A', count: 4, lastUsedAt: '2026-03-01T00:00:00Z' },
    { name: 'Payee B', count: 2, lastUsedAt: '2026-02-01T00:00:00Z' },
];

const SUMMARY: ReportResult = {
    rows: [{ period: '2026-03', groupId: DINING, groupName: 'Dining', groupPath: ['Dining'], parentId: null, amount: 70, currencyCode: 'USD' }],
    total: 70, fromUtc: '2026-03-01T00:00:00Z', toUtc: '2026-04-01T00:00:00Z',
    periodTotals: [{ period: '2026-03', amount: 70 }],
    groupTotals: [{
        groupId: DINING, groupName: 'Dining', groupPath: ['Dining'], amount: 70, currencyCode: 'USD',
        average: 70, percent: 100, previous: null, change: null, changePercent: null,
    }],
    currencyCode: 'USD', periodCount: 1, averageTotal: 70, previous: null,
};
const NOTHING: ReportResult = { ...SUMMARY, rows: [], total: 0, periodTotals: [], groupTotals: [], averageTotal: 0 };

afterEach(() => {
    vi.unstubAllGlobals();
});

/** The report view route's own reading of the URL, as the app's router has it. */
function appValidateSearch() {
    const router = createAppRouter(new QueryClient());
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (router.routesByPath as any)['/ledgers/$ledgerId/reports/view'].options.validateSearch;
}

function renderView(search: string, options: { accounts?: AccountSummary[]; summary?: ReportResult } = {}) {
    const stub = stubFetch()
        .on('GET', /^\/api\/ledgers$/, [{ id: LEDGER, name: 'Synthetic', role: 'owner', currencyCode: 'USD' }])
        .on('GET', /^\/api\/auth\/me$/, READER)
        .on('GET', /\/accounts$/, options.accounts ?? ACCOUNTS)
        .on('GET', /\/tags$/, TAGS)
        .on('GET', /\/payees$/, PAYEES)
        .on('GET', /\/reports\/summary$/, options.summary ?? SUMMARY);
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

/** What the last summary request asked. */
const lastAsked = (stub: FetchStub) => stub.callsTo('GET', /\/reports\/summary$/).at(-1)!.search;

const optionTexts = (select: HTMLElement) => within(select).getAllByRole('option').map((o) => o.textContent);

const LAST_12 = 'dateMode=Sliding&windowCount=12&windowUnit=Month&windowAlign=true';
const LAST_3 = 'dateMode=Sliding&windowCount=3&windowUnit=Month&windowAlign=true';

describe('the first row: what the report asks', () => {
    it('holds Measure, Group by, Period, Range, Compare, Dates and Show, in that order', async () => {
        renderView(`measure=Spending&groupBy=Category&bucket=Quarter&${LAST_12}`);
        await screen.findByRole('table');

        expect(screen.getAllByText(/^(Measure|Group by|Period|Range|Compare|Dates|Show)$/).map((e) => e.textContent))
            .toEqual(['Measure', 'Group by', 'Period', 'Range', 'Compare', 'Dates', 'Show']);
        expect(optionTexts(screen.getByLabelText('Period'))).toEqual(['None', 'Day', 'Month', 'Quarter', 'Year']);
        expect(optionTexts(screen.getByLabelText('Compare'))).toEqual(['Off', 'Previous period', 'Previous year']);
        expect(optionTexts(screen.getByLabelText('Dates'))).toEqual(['Posted', 'Tax date']);
    });

    it('turns Day off for a range longer than three months, and says why', async () => {
        renderView(`bucket=Month&${LAST_12}`);
        await screen.findByRole('table');

        const day = within(screen.getByLabelText('Period')).getByRole('option', { name: 'Day' });
        expect(day).toBeDisabled();
        expect(day).toHaveAttribute('title', 'Day needs a range of 3 months or less');
        expect(screen.getByLabelText('Period')).toHaveAttribute('title', 'Day needs a range of 3 months or less');
    });

    it('offers Day for every grouping over three months or less, and asks for it', async () => {
        const user = userEvent.setup();
        const stub = renderView(`groupBy=Payee&bucket=Month&${LAST_3}`);
        await screen.findByRole('table');
        const day = within(screen.getByLabelText('Period')).getByRole('option', { name: 'Day' });
        expect(day).toBeEnabled();
        expect(screen.getByLabelText('Period')).not.toHaveAttribute('title');

        await user.selectOptions(screen.getByLabelText('Period'), 'Day');

        await waitFor(() => expect(lastAsked(stub).get('bucket')).toBe('Day'));
        expect(lastAsked(stub).get('groupBy')).toBe('Payee');
    });

    it('moves Day to Month when the range grows past three months, so the report never asks for it', async () => {
        const user = userEvent.setup();
        const stub = renderView(`bucket=Day&${LAST_3}`);
        await screen.findByRole('table');
        expect(screen.getByLabelText('Period')).toHaveValue('Day');

        await user.click(screen.getByRole('button', { name: 'Range: Last 3 months' }));
        await user.click(screen.getByRole('button', { name: 'Year to date' }));

        await waitFor(() => expect(screen.getByLabelText('Period')).toHaveValue('Month'));
        expect(lastAsked(stub).get('bucket')).toBe('Month');
        expect(lastAsked(stub).get('windowUnit')).toBe('Year');
        expect(stub.callsTo('GET', /\/reports\/summary$/).every((c) => !(c.search.get('bucket') === 'Day' && c.search.get('windowUnit') === 'Year')))
            .toBe(true);
    });

    it('compares with the previous year, and says so after the range', async () => {
        const user = userEvent.setup();
        const stub = renderView(`bucket=Month&${LAST_12}`);
        await screen.findByRole('table');
        expect(lastAsked(stub).has('compare')).toBe(false);

        await user.selectOptions(screen.getByLabelText('Compare'), 'PreviousYear');

        await waitFor(() => expect(lastAsked(stub).get('compare')).toBe('PreviousYear'));
        expect(screen.getByText('Expenses · by category · monthly · last 12 months · vs previous year')).toBeInTheDocument();

        await user.selectOptions(screen.getByLabelText('Compare'), 'Off');
        await waitFor(() => expect(lastAsked(stub).has('compare')).toBe(false));
    });

    it('turns Compare off for a range with no start, and says why', async () => {
        renderView('bucket=Month&dateMode=Static');
        await screen.findByRole('table');

        const compare = screen.getByLabelText('Compare');
        expect(compare).toBeDisabled();
        expect(compare).toHaveValue('Off');
        expect(compare).toHaveAttribute('title', 'Compare needs a range with a start');
    });

    it('drops a comparison when the range loses its start, rather than asking the server for one', async () => {
        const stub = renderView(`bucket=Month&dateMode=Static&from=2026-01-01T00:00:00Z&to=2026-04-01T00:00:00Z&compare=PreviousPeriod`);
        await screen.findByRole('table');
        expect(lastAsked(stub).get('compare')).toBe('PreviousPeriod');
        expect(screen.getByLabelText('Compare')).toBeEnabled();

        const user = userEvent.setup();
        await user.click(screen.getByRole('button', { name: /^Range: / }));
        await user.click(screen.getByRole('button', { name: 'Custom dates…' }));
        fireEvent.change(screen.getByLabelText('Range from'), { target: { value: '' } });

        await waitFor(() => expect(screen.getByLabelText('Compare')).toBeDisabled());
        expect(screen.getByLabelText('Compare')).toHaveValue('Off');
        expect(lastAsked(stub).has('compare')).toBe(false);
        expect(lastAsked(stub).has('from')).toBe(false);
    });

    it('reads the dates as tax dates when asked, and says so', async () => {
        const user = userEvent.setup();
        const stub = renderView(`bucket=Month&${LAST_12}`);
        await screen.findByRole('table');
        expect(lastAsked(stub).get('dateBasis')).toBe('Posted');

        await user.selectOptions(screen.getByLabelText('Dates'), 'Tax');

        await waitFor(() => expect(lastAsked(stub).get('dateBasis')).toBe('Tax'));
        expect(screen.getByText('Expenses · by category · monthly · last 12 months · by tax date')).toBeInTheDocument();
    });
});

describe('the second row: Filter and its chips, and how the answer is drawn', () => {
    it('holds the Filter button on the left, and Table or Chart and Roll up on the right', async () => {
        renderView(`bucket=Month&${LAST_12}`);
        await screen.findByRole('table');

        const filter = screen.getByRole('button', { name: 'Filter' });
        expect(filter).toHaveTextContent(/^Filter▾$/);
        const row = filter.parentElement!.parentElement!;
        expect(within(row).getByRole('group', { name: 'View' })).toBeInTheDocument();
        expect(within(row).getByRole('checkbox', { name: 'Roll up' })).toBeInTheDocument();
        // The first row holds none of them.
        expect(within(screen.getByLabelText('Measure').parentElement!.parentElement!).queryByRole('group', { name: 'View' })).toBeNull();
    });

    /** The report, then its Filter popover open. */
    async function openFilters(search = `bucket=Month&${LAST_12}`) {
        const user = userEvent.setup();
        const stub = renderView(search);
        await screen.findByRole('table');
        await user.click(screen.getByRole('button', { name: /^Filter/ }));
        return { user, stub, popover: screen.getByRole('group', { name: 'Filters' }) };
    }

    it('adds accounts and a category from their pickers, each value its own pill and its own key', async () => {
        const { user, stub, popover } = await openFilters();
        expect(within(popover).getByText('No filters')).toBeInTheDocument();

        // Accounts: the real accounts, a closed one among them; no categories, no Holdings.
        await user.click(within(popover).getByRole('searchbox', { name: 'Search accounts' }));
        expect(screen.queryByRole('checkbox', { name: /Dining/ })).toBeNull();
        expect(screen.queryByRole('checkbox', { name: /Holdings/ })).toBeNull();
        await user.click(screen.getByRole('checkbox', { name: 'Card B' }));
        // The list stays open after a tick; typing narrows it again.
        await user.type(within(popover).getByRole('searchbox', { name: 'Search accounts' }), 'Acc');
        expect(screen.queryByRole('checkbox', { name: 'Card B' })).toBeNull();
        await user.click(screen.getByRole('checkbox', { name: 'Account A' }));
        await waitFor(() => expect(lastAsked(stub).getAll('accountIds')).toEqual([CARD_B, ACCOUNT_A]));

        // Categories: a subcategory by its path.
        await user.click(within(popover).getByRole('searchbox', { name: 'Search categories' }));
        await user.click(screen.getByRole('checkbox', { name: 'Housing/Utilities' }));
        await waitFor(() => expect(lastAsked(stub).getAll('categoryIds')).toEqual([UTILITIES]));

        expect(within(popover).getByRole('list', { name: 'Accounts' })).toHaveTextContent('Card BAccount A');
        expect(within(popover).getByRole('list', { name: 'Categories · includes subcategories' }))
            .toHaveTextContent('Housing/Utilities');
        expect(within(popover).getByText('2 filters')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Filter, 2 on' })).toHaveTextContent('Filter · 2');
        expect(screen.getAllByTitle('Remove filter').map((c) => c.textContent))
            .toEqual(['Accounts: Card B, Account A✕', 'Category: Housing/Utilities✕']);
    });

    it('adds payees and tags, "(no payee)" and Untagged among them', async () => {
        const { user, stub, popover } = await openFilters();

        // Payees: "(no payee)" first in the list, then the ledger's, each with its count.
        await user.click(within(popover).getByRole('searchbox', { name: 'Search payees' }));
        const payees = within(popover).getByRole('group', { name: 'Payees' });
        expect(within(payees).getAllByRole('checkbox').map((c) => c.getAttribute('aria-label')))
            .toEqual(['(no payee)', 'Payee A', 'Payee B']);
        await user.click(within(payees).getByRole('checkbox', { name: 'Payee B' }));
        await user.click(within(payees).getByRole('checkbox', { name: '(no payee)' }));
        await waitFor(() => expect(lastAsked(stub).getAll('payees')).toEqual(['Payee B']));
        expect(lastAsked(stub).get('noPayee')).toBe('true');

        // Tags: by name to its id, and Untagged.
        await user.click(within(popover).getByRole('searchbox', { name: 'Search tags' }));
        const tags = within(popover).getByRole('group', { name: 'Tags' });
        await user.click(within(tags).getByRole('checkbox', { name: 'Trips' }));
        await waitFor(() => expect(lastAsked(stub).getAll('tagIds')).toEqual([TRIPS]));
        await user.click(within(tags).getByRole('checkbox', { name: 'Untagged' }));
        await waitFor(() => expect(lastAsked(stub).get('untagged')).toBe('true'));

        expect(within(popover).getByRole('list', { name: 'Payees' })).toHaveTextContent('Payee B(no payee)');
        expect(within(popover).getByRole('list', { name: 'Tags' })).toHaveTextContent('TripsUntagged');
        expect(screen.getAllByTitle('Remove filter').map((c) => c.textContent))
            .toEqual(['Payees: Payee B, (no payee)✕', 'Tags: Trips, Untagged✕']);
    });

    it('sets the amount, the text once typing pauses, and the cleared status', async () => {
        const { user, stub, popover } = await openFilters();

        // Amount, text (when typing pauses) and cleared status.
        await user.type(within(popover).getByRole('spinbutton', { name: 'Amount min' }), '25');
        await waitFor(() => expect(lastAsked(stub).get('minAmount')).toBe('25'));
        await user.type(within(popover).getByRole('textbox', { name: 'Text' }), 'refund');
        await waitFor(() => expect(lastAsked(stub).get('text')).toBe('refund'), { timeout: 2000 });
        await user.click(within(popover).getByRole('button', { name: 'Not cleared' }));
        await waitFor(() => expect(lastAsked(stub).get('cleared')).toBe('NotCleared'));

        expect(within(popover).getByText('3 filters')).toBeInTheDocument();
        expect(screen.getAllByTitle('Remove filter').map((c) => c.textContent))
            .toEqual(['Amount: $25.00 – ∞✕', '"refund"✕', 'Not cleared✕']);
    });

    it('keeps a space typed before a pause, so the next word is a word of its own', async () => {
        const { user, stub, popover } = await openFilters();
        const field = within(popover).getByRole('textbox', { name: 'Text' });

        await user.type(field, 'word ');
        // The pause applies the text, trimmed; the field keeps what was typed.
        await waitFor(() => expect(lastAsked(stub).get('text')).toBe('word'), { timeout: 2000 });
        await waitFor(() => expect(screen.getByTitle('Remove filter')).toHaveTextContent('"word"'));
        expect(field).toHaveValue('word ');
        await user.type(field, 'two');

        await waitFor(() => expect(lastAsked(stub).get('text')).toBe('word two'), { timeout: 2000 });
        expect(field).toHaveValue('word two');
    });

    it('applies text typed just before Esc closes the popover, without waiting for a pause', async () => {
        const { user, stub } = await openFilters();
        const field = within(screen.getByRole('group', { name: 'Filters' })).getByRole('textbox', { name: 'Text' });

        await user.type(field, 'word');
        await user.keyboard('{Escape}');

        expect(screen.queryByRole('group', { name: 'Filters' })).toBeNull();
        expect(await screen.findByTitle('Remove filter')).toHaveTextContent('"word"');
        await waitFor(() => expect(lastAsked(stub).get('text')).toBe('word'));
    });

    it('applies text typed just before a press outside closes the popover', async () => {
        const { user } = await openFilters();
        await user.type(within(screen.getByRole('group', { name: 'Filters' })).getByRole('textbox', { name: 'Text' }), 'word');
        await user.click(screen.getByRole('heading', { level: 1 }));

        expect(screen.queryByRole('group', { name: 'Filters' })).toBeNull();
        expect(await screen.findByTitle('Remove filter')).toHaveTextContent('"word"');
    });

    // The server refuses a text longer than 500 characters (ReportsEndpoints.MaxSpecTextLength),
    // so the field takes no more: a longer paste is cut to it, and the report still runs.
    it('takes at most the 500 characters of text the server reads', async () => {
        const { user, stub, popover } = await openFilters();
        const field = within(popover).getByRole('textbox', { name: 'Text' });

        await user.click(field);
        await user.paste('x'.repeat(501));

        expect(field).toHaveValue('x'.repeat(500));
        await user.keyboard('{Enter}');
        await waitFor(() => expect(lastAsked(stub).get('text')).toBe('x'.repeat(500)));
    });

    it('applies the text at once on Enter', async () => {
        const { user, stub, popover } = await openFilters();
        const field = within(popover).getByRole('textbox', { name: 'Text' });

        // Typing on straight after Enter leaves no pause: only Enter can have sent the first word.
        await user.type(field, 'word{Enter} two');

        await waitFor(() => expect(lastAsked(stub).get('text')).toBe('word two'), { timeout: 2000 });
        expect(stub.callsTo('GET', /\/reports\/summary$/).map((c) => c.search.get('text'))).toContain('word');
        expect(screen.getByRole('group', { name: 'Filters' })).toBeInTheDocument();
    });

    it('shows every filter as a chip in the popover\'s order, says each in the subtitle, and clears them', async () => {
        const list = (v: string[]) => encodeURIComponent(JSON.stringify(v));
        const { user, stub } = await openFilters(`bucket=Month&${LAST_12}`
            + `&accountIds=${list([CARD_B, ACCOUNT_A])}&categoryIds=${list([UTILITIES])}&payees=${list(['Payee B'])}`
            + `&noPayee=true&tagIds=${list([TRIPS])}&untagged=true&minAmount=25&text=refund&cleared=NotCleared`);
        await screen.findByRole('button', { name: /^Tags: Trips/ });

        // The chips, in the popover's order, and the button's count.
        await user.keyboard('{Escape}');
        const filter = screen.getByRole('button', { name: 'Filter, 7 on' });
        expect(filter).toHaveTextContent('Filter · 7');
        expect(filter).toHaveFocus();
        const chips = screen.getAllByTitle('Remove filter').map((c) => c.textContent);
        expect(chips).toEqual([
            'Accounts: Card B, Account A✕',
            'Category: Housing/Utilities✕',
            'Payees: Payee B, (no payee)✕',
            'Tags: Trips, Untagged✕',
            'Amount: $25.00 – ∞✕',
            '"refund"✕',
            'Not cleared✕',
        ]);
        expect(screen.getByText(
            'Expenses · in Housing/Utilities · from Card B or Account A · payee Payee B or no payee'
            + ' · tagged Trips or untagged · amount $25.00 or more · matching "refund" · not cleared'
            + ' · by category · monthly · last 12 months',
        )).toBeInTheDocument();

        // A chip clears its whole filter; focus goes on to the next chip.
        await user.click(screen.getByRole('button', { name: /^Payees: / }));
        await waitFor(() => expect(lastAsked(stub).has('noPayee')).toBe(false));
        expect(lastAsked(stub).has('payees')).toBe(false);
        expect(lastAsked(stub).getAll('accountIds')).toEqual([CARD_B, ACCOUNT_A]);
        expect(screen.getByRole('button', { name: /^Tags: / })).toHaveFocus();

        // Clear all clears every filter and nothing else; focus goes to the Filter button.
        await user.click(screen.getByRole('button', { name: 'Clear all' }));
        await waitFor(() => expect(lastAsked(stub).has('accountIds')).toBe(false));
        const after = lastAsked(stub);
        for (const k of ['categoryIds', 'tagIds', 'untagged', 'minAmount', 'text', 'cleared']) expect(after.has(k)).toBe(false);
        expect(after.get('windowCount')).toBe('12');
        expect(screen.queryAllByTitle('Remove filter')).toEqual([]);
        expect(screen.getByRole('button', { name: 'Filter' })).toHaveFocus();
    });

    it('takes a value off with its pill, and hands focus to the next pill, then to the field', async () => {
        const user = userEvent.setup();
        const stub = renderView(`bucket=Month&${LAST_12}&accountIds=${encodeURIComponent(JSON.stringify([ACCOUNT_A, CARD_B]))}`);
        await screen.findByRole('table');
        await user.click(screen.getByRole('button', { name: 'Filter, 1 on' }));

        await user.click(screen.getByRole('button', { name: 'Remove Account A' }));

        await waitFor(() => expect(lastAsked(stub).getAll('accountIds')).toEqual([CARD_B]));
        expect(screen.getByRole('button', { name: 'Remove Card B' })).toHaveFocus();

        await user.click(screen.getByRole('button', { name: 'Remove Card B' }));
        await waitFor(() => expect(lastAsked(stub).has('accountIds')).toBe(false));
        expect(screen.getByRole('searchbox', { name: 'Search accounts' })).toHaveFocus();
    });

    it('clears every filter from the popover\'s footer and keeps focus in the popover', async () => {
        const user = userEvent.setup();
        const stub = renderView(`bucket=Month&${LAST_12}&cleared=Cleared&text=rent`);
        await screen.findByRole('table');
        await user.click(screen.getByRole('button', { name: 'Filter, 2 on' }));
        const popover = screen.getByRole('group', { name: 'Filters' });
        expect(within(popover).getByText('2 filters')).toBeInTheDocument();
        expect(within(popover).getByRole('textbox', { name: 'Text' })).toHaveValue('rent');

        await user.click(within(popover).getByRole('button', { name: 'Clear filters' }));

        await waitFor(() => expect(lastAsked(stub).has('cleared')).toBe(false));
        expect(lastAsked(stub).has('text')).toBe(false);
        expect(within(popover).getByText('No filters')).toBeInTheDocument();
        expect(within(popover).getByRole('textbox', { name: 'Text' })).toHaveValue('');
        expect(popover).toHaveFocus();
    });

    it('says how the amount compares only when the ledger holds several currencies, and prints it bare then', async () => {
        const user = userEvent.setup();
        renderView(`bucket=Month&${LAST_12}&minAmount=100`, {
            accounts: [...ACCOUNTS, account('acct-0000-e', 'Account E', { currencyCode: 'EUR' })],
        });
        await screen.findByRole('table');
        await screen.findByRole('button', { name: 'Amount: 100 – ∞' });
        await user.click(screen.getByRole('button', { name: 'Filter, 1 on' }));

        expect(screen.getByText('Compared in each transaction\'s own currency.')).toBeInTheDocument();
    });

    it('says nothing of currencies on a ledger that holds one', async () => {
        const user = userEvent.setup();
        renderView(`bucket=Month&${LAST_12}&minAmount=100`);
        await screen.findByRole('table');
        await screen.findByRole('button', { name: 'Amount: $100.00 – ∞' });
        await user.click(screen.getByRole('button', { name: 'Filter, 1 on' }));

        // Anchored on the amount field the note would sit under.
        expect(screen.getByRole('spinbutton', { name: 'Amount min' })).toHaveValue(100);
        expect(screen.queryByText('Compared in each transaction\'s own currency.')).toBeNull();
    });

    it('says why nothing matches a filter on an account that no longer exists', async () => {
        renderView(`bucket=Month&${LAST_12}&accountIds=${encodeURIComponent(JSON.stringify(['acct-gone']))}`, { summary: NOTHING });

        expect(await screen.findByText('Nothing matches: the account this report is filtered on no longer exists.')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Account: (no longer exists)' })).toBeInTheDocument();
        expect(screen.getByText(/filtered on an account that no longer exists/)).toBeInTheDocument();
        expect(screen.queryByText(/Widen the range/)).toBeNull();
    });

    it('reads an old link\'s one tag as the list it meant, and asks for it so', async () => {
        const stub = renderView(`bucket=Month&${LAST_12}&tagId=${TRIPS}`);

        expect(await screen.findByText('Expenses · tagged Trips · by category · monthly · last 12 months')).toBeInTheDocument();
        expect(lastAsked(stub).getAll('tagIds')).toEqual([TRIPS]);
        expect(lastAsked(stub).has('tagId')).toBe(false);
    });
});
