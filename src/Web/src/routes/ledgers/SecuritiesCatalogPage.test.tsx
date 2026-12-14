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

import { stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import { POSITIONS, SHAPE_CURRENCIES } from '@/lib/boundaryTestFixtures';
import { formatCurrency, formatPrice } from '@/lib/money';
import type { QuoteRunOutcome, SecuritySummary } from '@/lib/types';

import { SecuritiesCatalogPage } from './SecuritiesCatalogPage';

/** The securities catalog against the wire, answered by the stub. */

const LEDGER = '00000000-0000-0000-0000-0000000000aa';

const OUTCOME: QuoteRunOutcome = {
    providerKeys: ['provider-a'], pricesInserted: 1, pricesUpdated: 0, securitiesUnresolved: [], errors: [],
    currenciesConfirmed: 0, rowsRestamped: 0, ratesInserted: 0, benchmarkDaysInserted: 0,
};

let stub: FetchStub;

function renderPage() {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidated = vi.spyOn(queryClient, 'invalidateQueries');
    const root = createRootRoute();
    const page = createRoute({
        getParentRoute: () => root,
        path: '/ledgers/$ledgerId/securities',
        component: SecuritiesCatalogPage,
    });
    const ledger = createRoute({
        getParentRoute: () => root,
        path: '/ledgers/$ledgerId',
        component: () => <main>ledger</main>,
    });
    const detail = createRoute({
        getParentRoute: () => root,
        path: '/ledgers/$ledgerId/securities/$securityId',
        component: () => <main>detail</main>,
    });
    const router = createRouter({
        routeTree: root.addChildren([page, ledger, detail]),
        history: createMemoryHistory({ initialEntries: [`/ledgers/${LEDGER}/securities`] }),
        context: { queryClient },
    });
    render(
        <QueryClientProvider client={queryClient}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <RouterProvider router={router as any} />
        </QueryClientProvider>,
    );
    return { keys: () => invalidated.mock.calls.map((c) => c[0]?.queryKey) };
}

beforeEach(() => {
    stub = stubFetch();
    vi.stubGlobal('scrollTo', () => {});
});
afterEach(() => {
    vi.unstubAllGlobals();
});

const security = (over: Partial<SecuritySummary> & { id: string; name: string }): SecuritySummary => ({
    ticker: null, cusip: null, assetClass: null, exchange: null, isActive: true,
    totalQuantity: 0, latestPrice: null, latestPriceAsOf: null, priceCurrencyCode: 'USD', shareDecimals: 4, ...over,
});

describe('SecuritiesCatalogPage: the amount is worked out exactly', () => {
    // A share count times a price the doubles land just under a midpoint of: the product
    // of the decimals rounds half away from zero at the price currency's places, 0, 2 and
    // 3 of them. Each row is the figure its double product misses by one minor unit.
    it.each([
        { currency: 'USD', quantity: 3, price: 0.145, amount: 0.44, double: 0.43 },
        { currency: 'JPY', quantity: 15, price: 4.1, amount: 62, double: 61 },
        { currency: 'KWD', quantity: 3, price: 0.0045, amount: 0.014, double: 0.013 },
    ])('prints $quantity at $price in $currency as $amount, not $double', async ({
        currency, quantity, price, amount, double,
    }) => {
        stub
            .on('GET', /^\/api\/ledgers$/, [{ id: LEDGER, name: 'Ledger A', role: 'owner' }])
            .on('GET', /\/securities$/, [
                security({ id: 's1', name: 'Security A', totalQuantity: quantity, latestPrice: price, priceCurrencyCode: currency }),
            ]);
        renderPage();

        const row = (await screen.findByText('Security A')).closest('tr')!;
        // The text as the DOM matcher reads it: a code-prefixed currency (KWD) puts a
        // no-break space between code and figure, which the matcher folds to a space.
        const printed = (n: number) => formatCurrency(n, currency).replace(/\s/g, ' ');
        expect(within(row).getByText(printed(amount))).toBeInTheDocument();
        expect(printed(double)).not.toBe(printed(amount));
    });
});

describe('SecuritiesCatalogPage: the amount over the boundary positions, in 0, 2 and 3 places', () => {
    // The shared matrix (engineering standards 5.2.1, lib/boundaryTestFixtures): each
    // position's share count times its price, rounded once at the currency's places. The
    // large-fractional product runs past every currency's places, so each currency rounds a
    // different digit. Worked out by hand, not by the code.
    const EXPECTED: Record<string, Record<string, number>> = {
        typical: { JPY: 1800, USD: 1800, KWD: 1800 },
        'large-fractional': { JPY: 1000000, USD: 999999.99, KWD: 999999.991 },
    };
    const rows = POSITIONS.flatMap((p) => Object.keys(SHAPE_CURRENCIES).map((currency) => ({
        position: p.name, currency, quantity: Number(p.quantity), price: Number(p.buyPrice),
        amount: EXPECTED[p.name]![currency]!,
    })));

    it.each(rows)('prints the $position position in $currency as $amount', async ({
        currency, quantity, price, amount,
    }) => {
        stub
            .on('GET', /^\/api\/ledgers$/, [{ id: LEDGER, name: 'Ledger A', role: 'owner' }])
            .on('GET', /\/securities$/, [
                security({ id: 's1', name: 'Security A', totalQuantity: quantity, latestPrice: price, priceCurrencyCode: currency }),
            ]);
        renderPage();

        const row = (await screen.findByText('Security A')).closest('tr')!;
        expect(within(row).getByText(formatCurrency(amount, currency).replace(/\s/g, ' '))).toBeInTheDocument();
    });
});

describe('SecuritiesCatalogPage: figures', () => {
    it('prints each row\'s price and amount in that security\'s price currency', async () => {
        stub
            .on('GET', /^\/api\/ledgers$/, [{ id: LEDGER, name: 'Ledger A', role: 'owner' }])
            .on('GET', /\/securities$/, [
                security({ id: 's1', name: 'Security A', totalQuantity: 10, latestPrice: 12.5, priceCurrencyCode: 'EUR' }),
                security({ id: 's2', name: 'Security B', totalQuantity: 4, latestPrice: 3, priceCurrencyCode: 'GBP' }),
            ]);
        renderPage();

        const a = (await screen.findByText('Security A')).closest('tr')!;
        expect(within(a).getByText(formatPrice(12.5, 'EUR'))).toBeInTheDocument();
        expect(within(a).getByText(formatCurrency(125, 'EUR'))).toBeInTheDocument();
        const b = screen.getByText('Security B').closest('tr')!;
        expect(within(b).getByText(formatPrice(3, 'GBP'))).toBeInTheDocument();
        expect(within(b).getByText(formatCurrency(12, 'GBP'))).toBeInTheDocument();
        // Neither security is priced in dollars, so no figure wears the dollar sign.
        expect(screen.getByRole('table').textContent).not.toContain('$');
    });
});

describe('SecuritiesCatalogPage: opening a security', () => {
    it('opens a security from the keyboard through its name, as a click on the row does', async () => {
        stub
            .on('GET', /^\/api\/ledgers$/, [{ id: LEDGER, name: 'Ledger A', role: 'owner' }])
            .on('GET', /\/securities$/, [security({ id: 's1', name: 'Security A' })]);
        renderPage();
        const user = userEvent.setup();

        const link = await screen.findByRole('link', { name: 'Security A' });
        expect(link).toHaveAttribute('href', `/ledgers/${LEDGER}/securities/s1`);
        link.focus();
        await user.keyboard('{Enter}');

        expect(await screen.findByText('detail')).toBeInTheDocument();
    });
});

describe('SecuritiesCatalogPage: Refresh prices', () => {
    it('refreshes the catalog, the accounts, the home screen\'s reads and the converted reads', async () => {
        stub
            .on('GET', /^\/api\/ledgers$/, [{ id: LEDGER, name: 'Ledger A', role: 'owner' }])
            .on('GET', /\/securities$/, [])
            .on('POST', /\/quotes\/refresh$/, OUTCOME);
        const { keys } = renderPage();

        await userEvent.click(await screen.findByRole('button', { name: 'Refresh prices' }));

        await waitFor(() => expect(stub.callsTo('POST', /\/quotes\/refresh$/)).toHaveLength(1));
        await waitFor(() => expect(keys()).toContainEqual(['securities', LEDGER]));
        for (const key of [
            ['accounts', LEDGER], ['home', LEDGER], ['overview', LEDGER], ['budget-progress', LEDGER],
            // The run fetches rates and benchmark history too (ADR-0114 D11), which the
            // converted reads, the rates view and the benchmark list's availability read.
            ['fx-rates', LEDGER], ['benchmarks', LEDGER], ['returns-series', LEDGER],
        ]) {
            expect(keys()).toContainEqual(key);
        }
        expect(stub.unrouted).toEqual([]);
    });

    it('says what a run stored when it stored rates and benchmark days but no prices (ADR-0114 D11)', async () => {
        stub
            .on('GET', /^\/api\/ledgers$/, [{ id: LEDGER, name: 'Ledger A', role: 'owner' }])
            .on('GET', /\/securities$/, [])
            .on('POST', /\/quotes\/refresh$/, { ...OUTCOME, pricesInserted: 0, ratesInserted: 12, benchmarkDaysInserted: 1 });
        renderPage();

        await userEvent.click(await screen.findByRole('button', { name: 'Refresh prices' }));

        expect(await screen.findByText('No prices updated. Stored 12 rate days · 1 benchmark day.')).toBeInTheDocument();
        expect(screen.queryByText('Prices are already up to date.')).toBeNull();
    });
});

describe('SecuritiesCatalogPage: by role (ADR-0023 §L)', () => {
    const serveAs = (role: string, rows: SecuritySummary[]) => stub
        .on('GET', /^\/api\/ledgers$/, [{ id: LEDGER, name: 'Ledger A', role }])
        .on('GET', /\/securities$/, rows);

    it('gives a viewer the catalog and no refresh or new security', async () => {
        serveAs('viewer', [security({ id: 's1', name: 'Security A' })]);
        renderPage();
        await screen.findByText('Ledger A');
        expect(await screen.findByText('Security A')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Refresh prices' })).toBeNull();
        expect(screen.queryByRole('button', { name: '+ Add security' })).toBeNull();
    });

    it('tells a viewer of an empty catalog nothing to add', async () => {
        serveAs('viewer', []);
        renderPage();
        await screen.findByText('Ledger A');
        expect(await screen.findByText('No securities yet.')).toBeInTheDocument();
        expect(screen.queryByText('Add one manually or import from Moneydance.')).toBeNull();
    });

    it.each(['owner', 'editor'])('keeps refresh and new security for an %s', async (role) => {
        serveAs(role, [security({ id: 's1', name: 'Security A' })]);
        renderPage();
        expect(await screen.findByText('Security A')).toBeInTheDocument();
        expect(await screen.findByRole('button', { name: 'Refresh prices' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: '+ Add security' })).toBeInTheDocument();
    });
});

describe('SecuritiesCatalogPage: share decimals in Add security (ADR-0120)', () => {
    async function openAdd() {
        stub
            .on('GET', /^\/api\/ledgers$/, [{ id: LEDGER, name: 'Ledger A', role: 'owner' }])
            .on('GET', /\/securities$/, [security({ id: 's1', name: 'Security A' })])
            .on('POST', /\/securities$/, { securityId: 's2' });
        renderPage();
        const user = userEvent.setup();
        await user.click(await screen.findByRole('button', { name: '+ Add security' }));
        const dialog = await screen.findByRole('dialog', { name: 'Add security' });
        return { user, dialog };
    }
    const decimalsField = (dialog: HTMLElement) => within(dialog).getByLabelText(/^Share decimals/);

    it('offers the field at four places and no note about imported trades', async () => {
        const { dialog } = await openAdd();

        expect(decimalsField(dialog)).toHaveValue('4');
        expect(within(dialog).queryByText(/Check consistency/)).toBeNull();
    });

    it.each([['0', 0], ['12', 12]])('sends %s places as typed', async (typed, sent) => {
        const { user, dialog } = await openAdd();

        await user.type(within(dialog).getByLabelText(/^Name/), 'Fund A');
        await user.clear(decimalsField(dialog));
        await user.type(decimalsField(dialog), typed);
        await user.click(within(dialog).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(stub.callsTo('POST', /\/securities$/)).toHaveLength(1));
        expect(stub.callsTo('POST', /\/securities$/)[0]!.body).toMatchObject({ shareDecimals: sent });
    });

    it.each(['13', '-1', '', '1.5'])('holds Save back for %j, which is not a whole number from 0 to 12', async (typed) => {
        const { user, dialog } = await openAdd();

        await user.type(within(dialog).getByLabelText(/^Name/), 'Fund A');
        await user.clear(decimalsField(dialog));
        if (typed !== '') await user.type(decimalsField(dialog), typed);

        expect(within(dialog).getByRole('button', { name: 'Save' })).toBeDisabled();
        expect(within(dialog).getByRole('alert')).toHaveTextContent('Enter a whole number from 0 to 12.');
    });
});

describe('SecuritiesCatalogPage: inactive securities and the header sort', () => {
    function serve(rows: SecuritySummary[]) {
        stub
            .on('GET', /^\/api\/ledgers$/, [{ id: LEDGER, name: 'Ledger A', role: 'owner' }])
            .on('GET', /\/securities$/, rows);
    }
    const names = () => within(screen.getByRole('table')).getAllByRole('link').map((l) => l.textContent);

    it('lists inactive securities until Show inactive securities is unticked, and says how many it hides', async () => {
        serve([
            security({ id: 's1', name: 'Alpha Fund', totalQuantity: 10, latestPrice: 5 }),
            security({ id: 's2', name: 'Beta Fund', isActive: false, totalQuantity: 20, latestPrice: 5 }),
            security({ id: 's3', name: 'Gamma Fund', totalQuantity: 1, latestPrice: 5 }),
        ]);
        renderPage();
        const user = userEvent.setup();

        await screen.findByText('Alpha Fund');
        const box = screen.getByRole('checkbox', { name: 'Show inactive securities' });
        expect(box).toBeChecked();
        expect(names()).toEqual(['Beta Fund', 'Alpha Fund', 'Gamma Fund']);
        expect(screen.getByText('3 securities')).toBeInTheDocument();

        await user.click(box);
        expect(names()).toEqual(['Alpha Fund', 'Gamma Fund']);
        expect(screen.getByText('2 of 3 securities')).toBeInTheDocument();

        await user.click(box);
        expect(names()).toHaveLength(3);
        expect(screen.getByText('3 securities')).toBeInTheDocument();
    });

    it('says every security is inactive, with the way back, rather than the catalog being empty', async () => {
        serve([security({ id: 's1', name: 'Alpha Fund', isActive: false })]);
        renderPage();
        const user = userEvent.setup();

        await user.click(await screen.findByRole('checkbox', { name: 'Show inactive securities' }));

        expect(screen.getByText('Every security is inactive.')).toBeInTheDocument();
        expect(screen.getByText('Tick Show inactive securities to list them.')).toBeInTheDocument();
        expect(screen.queryByText('No securities yet.')).toBeNull();
    });

    it('opens by amount, largest first, and sorts by any column on a header press, reversing on a second', async () => {
        serve([
            security({ id: 's1', name: 'Beta Fund', ticker: 'BBB', totalQuantity: 10, latestPrice: 5 }),
            security({ id: 's2', name: 'Alpha Fund', ticker: null, totalQuantity: 100, latestPrice: 1 }),
            security({ id: 's3', name: 'Gamma Fund', ticker: 'AAA', totalQuantity: 1, latestPrice: 1000 }),
        ]);
        renderPage();
        const user = userEvent.setup();
        await screen.findByText('Alpha Fund');
        const head = (name: string) => screen.getByRole('columnheader', { name });

        expect(head('Amount')).toHaveAttribute('aria-sort', 'descending');
        expect(names()).toEqual(['Gamma Fund', 'Alpha Fund', 'Beta Fund']);

        await user.click(within(head('Ticker')).getByRole('button'));
        // A security with no ticker stands last, in either direction.
        expect(names()).toEqual(['Gamma Fund', 'Beta Fund', 'Alpha Fund']);
        expect(head('Ticker')).toHaveAttribute('aria-sort', 'ascending');
        expect(head('Amount')).not.toHaveAttribute('aria-sort');
        await user.click(within(head('Ticker')).getByRole('button'));
        expect(names()).toEqual(['Beta Fund', 'Gamma Fund', 'Alpha Fund']);

        await user.click(within(head('Name')).getByRole('button'));
        expect(names()).toEqual(['Alpha Fund', 'Beta Fund', 'Gamma Fund']);

        await user.click(within(head('Total qty')).getByRole('button'));
        expect(names()).toEqual(['Alpha Fund', 'Beta Fund', 'Gamma Fund']);
        await user.click(within(head('Latest price')).getByRole('button'));
        expect(names()).toEqual(['Gamma Fund', 'Beta Fund', 'Alpha Fund']);
    });

    it('stands a security that is not held after the held ones when sorting by shares, never among them as a zero', async () => {
        serve([
            security({ id: 's1', name: 'Alpha Fund', totalQuantity: 0 }),
            security({ id: 's2', name: 'Beta Fund', totalQuantity: 2 }),
            security({ id: 's3', name: 'Gamma Fund', totalQuantity: 30 }),
        ]);
        renderPage();
        const user = userEvent.setup();
        await screen.findByText('Alpha Fund');

        await user.click(within(screen.getByRole('columnheader', { name: 'Total qty' })).getByRole('button'));
        expect(names()).toEqual(['Gamma Fund', 'Beta Fund', 'Alpha Fund']);
        await user.click(within(screen.getByRole('columnheader', { name: 'Total qty' })).getByRole('button'));
        expect(names()).toEqual(['Beta Fund', 'Gamma Fund', 'Alpha Fund']);
    });
});
