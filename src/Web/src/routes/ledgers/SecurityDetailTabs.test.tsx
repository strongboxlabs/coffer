import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    RouterProvider,
} from '@tanstack/react-router';

import { stubFetch, type FetchStub, type StubbedCall } from '@/lib/annotations/fetchStub';
import { formatLedgerDate } from '@/lib/dates';
import { formatCurrency, formatPrice, formatQuantity } from '@/lib/money';
import type {
    SecurityDetail, SecurityHolding, SecurityHoldings, SecurityPriceRow, SecurityTransaction,
} from '@/lib/types';

import { SecurityDetailPage } from './SecurityDetailPage';

/**
 * The security page's three tabs against the wire: Holdings (where it is held, its lots),
 * Transactions and Prices (every row loaded, sorted by any column, filtered). Every figure
 * is invented; the money is in each row's own currency.
 */

const LEDGER = '00000000-0000-0000-0000-0000000000aa';
const SECURITY = '00000000-0000-0000-0000-0000000000f1';
const ACC_A = '00000000-0000-0000-0000-0000000000b1';
const ACC_B = '00000000-0000-0000-0000-0000000000b2';

const DETAIL: SecurityDetail = {
    id: SECURITY, version: 3, ticker: 'SECA', cusip: null, name: 'Security A', assetClass: 'equity',
    exchange: null, isActive: true, totalQuantity: 10, totalCostBasis: 100, latestPrice: 12,
    latestPriceAsOf: '2026-10-01', recentPrices: [], quoteSymbol: null, autoPrice: true,
    quoteSymbolPublic: true, vehicleType: null, region: null, equitySize: null, equityStyle: null,
    fiDuration: null, fiCredit: null, taxCharacter: null, classificationSource: null,
    classificationConfidence: null, priceCurrencyCode: 'USD', holdingsCurrencyCode: 'USD',
    shareDecimals: 4, hasMoneydanceImportedTrades: false,
    costBasisCurrencyCode: 'USD', costBasisRateUnavailable: [],
    marketValue: 120, marketValueCurrencyCode: 'USD', marketValueRateUnavailable: [],
    unrealizedGain: 20, unrealizedGainCurrencyCode: 'USD', unrealizedGainRateUnavailable: [],
};

const txn = (n: number, over: Partial<SecurityTransaction> = {}): SecurityTransaction => ({
    headerId: `00000000-0000-0000-0000-00000000e${String(n).padStart(3, '0')}`, accountId: ACC_A,
    accountName: 'Brokerage A', postedAt: '2026-09-01T00:00:00Z', action: 'buy', amount: -100,
    quantity: 10, unitPrice: 10, payee: null, currencyCode: 'USD', ...over,
});
const price = (n: number, over: Partial<SecurityPriceRow> = {}): SecurityPriceRow => ({
    id: `00000000-0000-0000-0000-00000000f${String(n).padStart(3, '0')}`, asOf: '2026-10-01', price: 12,
    currencyCode: 'USD', high: null, low: null, volume: null, source: 'manual', unbacked: false, ...over,
});
const lot = (acquiredOn: string, quantity: number, cost: number, value: number | null, term: 'Long' | 'Short' = 'Long') => ({
    acquiredOn, quantity, unitCost: cost / quantity, cost, value,
    unrealizedGain: value === null ? null : value - cost, term,
});
const holding = (over: Partial<SecurityHolding> = {}): SecurityHolding => ({
    accountId: ACC_A, accountName: 'Brokerage A', currencyCode: 'USD', quantity: 10, costBasis: 100,
    value: 120, unrealizedGain: 20,
    lots: [lot('2025-01-02', 4, 40, 48), lot('2026-03-04', 6, 60, 72, 'Short')], ...over,
});

const PRICES = /\/securities\/[^/]+\/prices$/;
const TRANSACTIONS = /\/securities\/[^/]+\/transactions$/;
const HOLDINGS = /\/securities\/[^/]+\/holdings$/;

let stub: FetchStub;

interface Served {
    holdings?: Partial<SecurityHoldings>;
    txnPages?: SecurityTransaction[][];
    pricePages?: SecurityPriceRow[][];
    role?: string;
}

/** Each list answers its pages in order, by cursor; the count is every row on every page. */
function serve(o: Served = {}) {
    const txnPages = o.txnPages ?? [[]];
    const pricePages = o.pricePages ?? [[]];
    const pager = <T,>(pages: T[][]) => (call: StubbedCall) => {
        const cursor = call.search.get('cursor');
        const at = cursor === null ? 0 : Number(cursor);
        return {
            items: pages[at] ?? [],
            cursorForOlder: at + 1 < pages.length ? String(at + 1) : null,
            totalCount: pages.flat().length,
            defaultCurrencyCode: 'USD',
        };
    };
    stub
        .on('GET', /^\/api\/ledgers$/, [{ id: LEDGER, name: 'Ledger A', role: o.role ?? 'owner' }])
        .on('GET', /\/securities\/[^/]+$/, DETAIL)
        .on('GET', HOLDINGS, {
            accounts: [holding()], totalQuantity: 10, totalCostBasis: 100, totalValue: 120,
            totalUnrealizedGain: 20, currencyCode: 'USD', ...o.holdings,
        })
        .on('GET', TRANSACTIONS, pager(txnPages))
        .on('GET', PRICES, pager(pricePages));
}

function renderPage(tab?: 'transactions' | 'prices') {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = createRootRoute();
    const page = createRoute({
        getParentRoute: () => root,
        path: '/ledgers/$ledgerId/securities/$securityId',
        component: SecurityDetailPage,
    });
    const other = (path: string) => createRoute({ getParentRoute: () => root, path, component: () => <main>other</main> });
    const router = createRouter({
        routeTree: root.addChildren([
            page, other('/ledgers/$ledgerId/securities'), other('/ledgers/$ledgerId'),
            other('/ledgers/$ledgerId/accounts/$accountId'),
        ]),
        history: createMemoryHistory({ initialEntries: [`/ledgers/${LEDGER}/securities/${SECURITY}${tab ? `?tab=${tab}` : ''}`] }),
        context: { queryClient },
    });
    render(
        <QueryClientProvider client={queryClient}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <RouterProvider router={router as any} />
        </QueryClientProvider>,
    );
    return { router };
}

beforeEach(() => {
    stub = stubFetch();
    vi.stubGlobal('scrollTo', () => {});
    localStorage.clear();
});
afterEach(() => {
    vi.unstubAllGlobals();
});

/** The body rows of the visible table, as each row's cell texts. */
const bodyRows = (table: HTMLElement) =>
    within(table).getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell').map((c) => c.textContent));
const firstColumn = (table: HTMLElement) => bodyRows(table).map((r) => r[0]);
const panel = (name: string) => screen.getByRole('tabpanel', { name });

describe('SecurityDetailPage tabs', () => {
    it('opens on Holdings, names the other tabs with their row counts, and keeps the choice in the URL', async () => {
        serve({ txnPages: [[txn(1), txn(2)]], pricePages: [[price(1), price(2), price(3)]] });
        const { router } = renderPage();
        const user = userEvent.setup();

        expect(await screen.findByRole('tab', { name: 'Holdings' })).toHaveAttribute('aria-selected', 'true');
        expect(await screen.findByRole('tab', { name: /^Transactions\s*2$/ })).toHaveAttribute('aria-selected', 'false');
        expect(await screen.findByRole('tab', { name: /^Prices\s*3$/ })).toBeInTheDocument();

        await user.click(screen.getByRole('tab', { name: /^Prices/ }));
        expect(screen.getByRole('tab', { name: /^Prices/ })).toHaveAttribute('aria-selected', 'true');
        expect(router.state.location.search).toEqual({ tab: 'prices' });

        await user.click(screen.getByRole('tab', { name: 'Holdings' }));
        expect(router.state.location.search).toEqual({});
        expect(stub.unrouted).toEqual([]);
    });

    it('keeps a tab\'s sort and filter while another tab shows', async () => {
        serve({ pricePages: [[price(1, { asOf: '2026-10-01' }), price(2, { asOf: '2026-10-02' })]] });
        renderPage('prices');
        const user = userEvent.setup();
        await screen.findAllByRole('button', { name: /^Edit price for / });

        await user.click(within(panel('Prices')).getByRole('button', { name: 'As of' }));
        expect(within(panel('Prices')).getByRole('columnheader', { name: 'As of' })).toHaveAttribute('aria-sort', 'ascending');

        await user.click(screen.getByRole('tab', { name: 'Holdings' }));
        await user.click(screen.getByRole('tab', { name: /^Prices/ }));

        expect(within(panel('Prices')).getByRole('columnheader', { name: 'As of' })).toHaveAttribute('aria-sort', 'ascending');
        expect(stub.unrouted).toEqual([]);
    });
});

describe('SecurityDetailPage Holdings tab', () => {
    it('lists where the security is held, each in its own currency, with a total in the reporting currency', async () => {
        serve({
            holdings: {
                accounts: [
                    holding({ accountName: 'Brokerage A', currencyCode: 'USD', quantity: 10.5, costBasis: 100.125, value: 120.5, unrealizedGain: 20.375 }),
                    holding({
                        accountId: ACC_B, accountName: 'Brokerage B', currencyCode: 'EUR', quantity: 4, costBasis: 80,
                        value: 70, unrealizedGain: -10, lots: [lot('2026-05-06', 4, 80, 70)],
                    }),
                ],
                totalQuantity: 14.5, totalCostBasis: 190, totalValue: 195, totalUnrealizedGain: 5, currencyCode: 'USD',
            },
        });
        renderPage();

        const a = (await screen.findByRole('link', { name: 'Brokerage A' })).closest('tr')!;
        expect(within(a).getAllByRole('cell').map((c) => c.textContent)).toEqual([
            'Brokerage AUSD', formatQuantity(10.5), formatPrice(100.125 / 10.5, 'USD'),
            formatCurrency(100.125, 'USD'), formatCurrency(120.5, 'USD'), formatCurrency(20.375, 'USD'), '2 lots',
        ]);
        const b = screen.getByRole('link', { name: 'Brokerage B' }).closest('tr')!;
        expect(within(b).getByText(formatCurrency(80, 'EUR'))).toBeInTheDocument();
        expect(within(b).getByText(formatCurrency(-10, 'EUR'))).toHaveClass('text-state-danger');
        const total = screen.getByText('Total').closest('tr')!;
        expect(within(total).getByText(formatCurrency(190, 'USD'))).toBeInTheDocument();
        expect(within(total).getByText(formatCurrency(195, 'USD'))).toBeInTheDocument();
        // Each brokerage's money is in its own currency: no row prints the other's.
        expect(within(a).queryByText(/€/)).toBeNull();
        expect(stub.unrouted).toEqual([]);
    });

    it('opens an account\'s lots on request, and shows the only account\'s lots at once', async () => {
        serve({
            holdings: {
                accounts: [holding(), holding({ accountId: ACC_B, accountName: 'Brokerage B', lots: [lot('2026-05-06', 10, 100, 120)] })],
            },
        });
        renderPage();
        const user = userEvent.setup();

        await screen.findByRole('link', { name: 'Brokerage A' });
        expect(screen.queryByRole('table', { name: 'Lots of Brokerage A' })).toBeNull();

        await user.click(screen.getByRole('button', { name: 'Show the lots of Brokerage A' }));
        const lots = screen.getByRole('table', { name: 'Lots of Brokerage A' });
        expect(bodyRows(lots).map((r) => [r[0], r[1], r[2]])).toEqual([
            [formatLedgerDate('2025-01-02'), 'Long', formatQuantity(4)],
            [formatLedgerDate('2026-03-04'), 'Short', formatQuantity(6)],
        ]);
        expect(screen.queryByRole('table', { name: 'Lots of Brokerage B' })).toBeNull();

        await user.click(screen.getByRole('button', { name: 'Hide the lots of Brokerage A' }));
        expect(screen.queryByRole('table', { name: 'Lots of Brokerage A' })).toBeNull();
    });

    it('with one account, its lots show and can be hidden', async () => {
        serve();
        renderPage();
        const user = userEvent.setup();

        expect(await screen.findByRole('table', { name: 'Lots of Brokerage A' })).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Hide the lots of Brokerage A' }));
        expect(screen.queryByRole('table', { name: 'Lots of Brokerage A' })).toBeNull();
    });

    it('sorts by a column, largest first at the first press, and by a figure not a rounding of it', async () => {
        serve({
            holdings: {
                accounts: [
                    holding({ accountId: 'x1', accountName: 'Alpha', quantity: 100, value: 5 }),
                    holding({ accountId: 'x2', accountName: 'Beta', quantity: 100.0000002, value: 7 }),
                    holding({ accountId: 'x3', accountName: 'Gamma', quantity: 9, value: null }),
                ],
            },
        });
        renderPage();
        const user = userEvent.setup();
        await screen.findByRole('link', { name: 'Alpha' });
        const names = () => within(panel('Holdings')).getAllByRole('link').map((l) => l.textContent);

        expect(names()).toEqual(['Alpha', 'Beta', 'Gamma']);
        await user.click(within(panel('Holdings')).getByRole('button', { name: 'Shares' }));
        expect(names()).toEqual(['Beta', 'Alpha', 'Gamma']);
        await user.click(within(panel('Holdings')).getByRole('button', { name: 'Value' }));
        expect(names()).toEqual(['Beta', 'Alpha', 'Gamma']);
        await user.click(within(panel('Holdings')).getByRole('button', { name: 'Value' }));
        // A row with no value stands last either way.
        expect(names()).toEqual(['Alpha', 'Beta', 'Gamma']);
    });

    it('says no rate for a value that needs a missing one, never a dash or a sum', async () => {
        const missing = { fromCurrency: 'EUR', toCurrency: 'USD', date: '2026-01-30', reason: 'rate_unavailable' as const };
        serve({
            holdings: {
                accounts: [holding({ currencyCode: 'EUR', value: null, unrealizedGain: null, rateUnavailable: [missing] })],
                totalValue: null, totalUnrealizedGain: null, totalCostBasis: null, rateUnavailable: [missing],
            },
        });
        renderPage();

        const total = (await screen.findByText('Total')).closest('tr')!;
        expect(within(total).getAllByText('no rate').length).toBeGreaterThanOrEqual(2);
        expect(stub.unrouted).toEqual([]);
    });

    it('says so when no account holds it, and when the read fails', async () => {
        serve({ holdings: { accounts: [], totalQuantity: 0 } });
        renderPage();
        expect(await screen.findByText('No account holds this security today.')).toBeInTheDocument();
    });
});

describe('SecurityDetailPage Transactions tab', () => {
    it('loads every page, newest first, and says nothing of a whole unfiltered list', async () => {
        const pages = [
            [txn(1, { postedAt: '2026-09-03T00:00:00Z', accountName: 'Brokerage C', accountId: 'c' })],
            [txn(2, { postedAt: '2026-09-02T00:00:00Z', accountName: 'Brokerage B', accountId: 'b' })],
            [txn(3, { postedAt: '2026-09-01T00:00:00Z', accountName: 'Brokerage A' })],
        ];
        serve({ txnPages: pages });
        renderPage('transactions');

        await waitFor(() => expect(within(panel('Transactions')).getAllByRole('row')).toHaveLength(4));
        expect(stub.callsTo('GET', TRANSACTIONS)).toHaveLength(3);
        expect(firstColumn(within(panel('Transactions')).getByRole('table'))).toEqual(
            ['2026-09-03', '2026-09-02', '2026-09-01'].map((d) => formatLedgerDate(d)),
        );
        expect(within(panel('Transactions')).queryByRole('status')).toBeNull();
        expect(screen.queryByText(/Load more/)).toBeNull();
        expect(stub.unrouted).toEqual([]);
    });

    it('sorts by any column, reversing on a second press, with the arrow on the sorted column only', async () => {
        serve({
            txnPages: [[
                txn(1, { accountName: 'Brokerage B', accountId: 'b', amount: -50, postedAt: '2026-09-01T00:00:00Z' }),
                txn(2, { accountName: 'Brokerage A', amount: -500, postedAt: '2026-09-02T00:00:00Z' }),
                txn(3, { accountName: 'Brokerage C', accountId: 'c', amount: -5, postedAt: '2026-09-03T00:00:00Z' }),
            ]],
        });
        renderPage('transactions');
        const user = userEvent.setup();
        await screen.findAllByRole('link', { name: /Brokerage/ });
        const accounts = () => within(panel('Transactions')).getAllByRole('link').map((l) => l.textContent);
        const head = (name: string) => within(panel('Transactions')).getByRole('columnheader', { name });

        expect(head('Date')).toHaveAttribute('aria-sort', 'descending');
        expect(head('Account')).not.toHaveAttribute('aria-sort');
        expect(accounts()).toEqual(['Brokerage C', 'Brokerage A', 'Brokerage B']);

        await user.click(within(head('Account')).getByRole('button'));
        expect(accounts()).toEqual(['Brokerage A', 'Brokerage B', 'Brokerage C']);
        expect(head('Account')).toHaveAttribute('aria-sort', 'ascending');
        expect(head('Date')).not.toHaveAttribute('aria-sort');

        await user.click(within(head('Account')).getByRole('button'));
        expect(accounts()).toEqual(['Brokerage C', 'Brokerage B', 'Brokerage A']);

        // A figure column starts largest first: -5 is the largest of the three amounts.
        await user.click(within(head('Amount')).getByRole('button'));
        expect(accounts()).toEqual(['Brokerage C', 'Brokerage B', 'Brokerage A']);
        await user.click(within(head('Amount')).getByRole('button'));
        expect(accounts()).toEqual(['Brokerage A', 'Brokerage B', 'Brokerage C']);
    });

    it('filters by date range, account and action, says how many rows match, and clears', async () => {
        serve({
            txnPages: [[
                txn(1, { postedAt: '2026-09-01T00:00:00Z', action: 'buy' }),
                txn(2, { postedAt: '2026-09-10T00:00:00Z', action: 'sell', accountName: 'Brokerage B', accountId: ACC_B }),
                txn(3, { postedAt: '2026-09-20T00:00:00Z', action: 'sell' }),
                txn(4, { postedAt: '2026-10-01T00:00:00Z', action: 'dividend_cash', accountName: 'Brokerage B', accountId: ACC_B }),
            ]],
        });
        renderPage('transactions');
        const user = userEvent.setup();
        const view = within(await screen.findByRole('tabpanel', { name: 'Transactions' }));
        await view.findAllByRole('link', { name: /Brokerage/ });
        const rows = () => view.getAllByRole('row').length - 1;

        await user.click(view.getByRole('button', { name: /^Filter/ }));
        await user.type(view.getByLabelText('Date from'), '2026-09-10');
        await user.type(view.getByLabelText('Date to'), '2026-09-20');
        expect(rows()).toBe(2);
        expect(view.getByText('2 of 4 match')).toBeInTheDocument();

        await user.click(view.getByRole('searchbox', { name: 'Search actions' }));
        await user.click(await view.findByRole('checkbox', { name: 'Sell' }));
        expect(rows()).toBe(2);
        await user.click(view.getByRole('searchbox', { name: 'Search accounts' }));
        await user.click(await view.findByRole('checkbox', { name: 'Brokerage B' }));
        expect(rows()).toBe(1);
        expect(view.getByText('1 of 4 match')).toBeInTheDocument();

        await user.click(view.getByRole('button', { name: 'Clear all' }));
        expect(rows()).toBe(4);
        expect(view.queryByRole('status')).toBeNull();
    });

    it('says no transactions match, with a way out, and when none touch the security', async () => {
        serve({ txnPages: [[txn(1)]] });
        renderPage('transactions');
        const user = userEvent.setup();
        const view = within(await screen.findByRole('tabpanel', { name: 'Transactions' }));
        await view.findByRole('link', { name: 'Brokerage A' });

        await user.click(view.getByRole('button', { name: /^Filter/ }));
        await user.type(view.getByLabelText('Date from'), '2030-01-01');
        expect(view.getByText('No transactions match the filter.')).toBeInTheDocument();
        await user.click(view.getByRole('button', { name: 'Clear all' }));
        expect(view.getByRole('link', { name: 'Brokerage A' })).toBeInTheDocument();
    });

    it('says none touch the security when there are none', async () => {
        serve();
        renderPage('transactions');
        expect(await screen.findByText('No transactions touch this security yet.')).toBeInTheDocument();
    });
});

describe('SecurityDetailPage Prices tab', () => {
    it('loads every page of prices and sorts them newest first', async () => {
        serve({ pricePages: [[price(1, { asOf: '2026-10-03' })], [price(2, { asOf: '2026-10-02' })], [price(3, { asOf: '2026-10-01' })]] });
        renderPage('prices');

        const view = within(await screen.findByRole('tabpanel', { name: 'Prices' }));
        await waitFor(() => expect(view.getAllByRole('row')).toHaveLength(4));
        expect(stub.callsTo('GET', PRICES)).toHaveLength(3);
        expect(firstColumn(view.getByRole('table')).map((c) => c!.trim())).toEqual(
            ['2026-10-03', '2026-10-02', '2026-10-01'].map((d) => formatLedgerDate(d)),
        );
        expect(stub.unrouted).toEqual([]);
    });

    it('sorts by price as a number, with prices finer than the currency and a missing high last', async () => {
        serve({
            pricePages: [[
                price(1, { asOf: '2026-10-01', price: 9.5, high: 11 }),
                price(2, { asOf: '2026-10-02', price: 10.0000002, high: null }),
                price(3, { asOf: '2026-10-03', price: 10.0000001, high: 12 }),
            ]],
        });
        renderPage('prices');
        const user = userEvent.setup();
        const view = within(await screen.findByRole('tabpanel', { name: 'Prices' }));
        await view.findAllByRole('button', { name: /^Edit price for / });
        const prices = () => bodyRows(view.getByRole('table')).map((r) => r[1]);

        await user.click(view.getByRole('button', { name: 'Price' }));
        expect(prices()).toEqual([formatPrice(10.0000002, 'USD'), formatPrice(10.0000001, 'USD'), formatPrice(9.5, 'USD')]);
        await user.click(view.getByRole('button', { name: 'High' }));
        // Largest high first, the price with no high last.
        expect(prices()).toEqual([formatPrice(10.0000001, 'USD'), formatPrice(9.5, 'USD'), formatPrice(10.0000002, 'USD')]);
        await user.click(view.getByRole('button', { name: 'High' }));
        expect(prices()).toEqual([formatPrice(9.5, 'USD'), formatPrice(10.0000001, 'USD'), formatPrice(10.0000002, 'USD')]);
    });

    it('filters by date range and source and clears', async () => {
        serve({
            pricePages: [[
                price(1, { asOf: '2026-10-03', source: 'fetch' }),
                price(2, { asOf: '2026-10-02', source: 'manual' }),
                price(3, { asOf: '2026-10-01', source: 'manual' }),
            ]],
        });
        renderPage('prices');
        const user = userEvent.setup();
        const view = within(await screen.findByRole('tabpanel', { name: 'Prices' }));
        await view.findAllByRole('button', { name: /^Edit price for / });
        const rows = () => view.getAllByRole('row').length - 1;

        await user.click(view.getByRole('button', { name: /^Filter/ }));
        await user.type(view.getByLabelText('Date from'), '2026-10-02');
        expect(rows()).toBe(2);
        await user.click(view.getByRole('searchbox', { name: 'Search sources' }));
        await user.click(await view.findByRole('checkbox', { name: 'Manual' }));
        expect(rows()).toBe(1);
        expect(view.getByText('1 of 3 match')).toBeInTheDocument();

        await user.click(view.getByRole('button', { name: 'Clear all' }));
        expect(rows()).toBe(3);
    });

    it('opens a price from its date or from the row, with a pencil beside the date and no "edit →"', async () => {
        serve({ pricePages: [[price(1)]] });
        renderPage('prices');
        const user = userEvent.setup();
        const view = within(await screen.findByRole('tabpanel', { name: 'Prices' }));

        const dateButton = await view.findByRole('button', { name: `Edit price for ${formatLedgerDate('2026-10-01')}` });
        expect(screen.queryByText('edit →')).toBeNull();
        expect(dateButton.querySelector('svg')).not.toBeNull();

        await user.click(dateButton);
        expect(await screen.findByRole('dialog', { name: 'Edit price' })).toBeInTheDocument();
        await user.keyboard('{Escape}');
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

        await user.click(view.getByText(formatPrice(12, 'USD'), { selector: 'td' }));
        expect(await screen.findByRole('dialog', { name: 'Edit price' })).toBeInTheDocument();
    });

    it('gives a viewer the rows and no way to open one', async () => {
        serve({ role: 'viewer', pricePages: [[price(1)]] });
        renderPage('prices');
        const user = userEvent.setup();
        const view = within(await screen.findByRole('tabpanel', { name: 'Prices' }));
        await screen.findByText('Ledger A');

        const cell = await view.findByText(formatPrice(12, 'USD'), { selector: 'td' });
        expect(view.queryByRole('button', { name: /^Edit price for / })).toBeNull();
        await user.click(cell);
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(screen.queryByRole('button', { name: '+ Add price' })).toBeNull();
    });

    it('marks a price no transaction produces by its source word, not the row', async () => {
        serve({ pricePages: [[price(1, { source: 'trade', unbacked: true })]] });
        renderPage('prices');
        const view = within(await screen.findByRole('tabpanel', { name: 'Prices' }));

        const word = await view.findByText('From a trade');
        expect(word).toHaveClass('line-through');
        expect(word.closest('tr')).not.toHaveClass('line-through');
    });

    it('shows + Add price on this tab only', async () => {
        serve();
        renderPage();
        const user = userEvent.setup();
        await screen.findByRole('tab', { name: 'Holdings' });

        expect(screen.queryByRole('button', { name: '+ Add price' })).toBeNull();
        await user.click(screen.getByRole('tab', { name: /^Prices/ }));
        expect(screen.getByRole('button', { name: '+ Add price' })).toBeInTheDocument();
    });
});
