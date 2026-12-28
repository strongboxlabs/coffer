import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { problem, type StubbedCall } from '@/lib/annotations/fetchStub';
import { POSITIONS, SHAPE_CURRENCIES } from '@/lib/boundaryTestFixtures';
import { formatCurrency, formatPrice, formatQuantity } from '@/lib/money';
import type { QuoteRunOutcome } from '@/lib/types';

import {
    LEDGER, ROUTES, currentStub, flat, installSecurityHarness, product, renderCatalog, serveCatalog, summary,
} from './securityPhoneTestKit';

/** The Securities catalog drawn for a phone, against the wire: the cards, the sort, the states and the role gates. */

installSecurityHarness();

const OUTCOME: QuoteRunOutcome = {
    providerKeys: ['provider-a'], pricesInserted: 1, pricesUpdated: 0, securitiesUnresolved: [], errors: [],
    currenciesConfirmed: 0, rowsRestamped: 0, ratesInserted: 0, benchmarkDaysInserted: 0,
};

const card = async (name: string) => (await screen.findByRole('link', { name: new RegExp(name) }));
const order = () => screen.getAllByRole('link').filter((l) => l.getAttribute('href')?.includes('/securities/'))
    .map((l) => /(Fund|Security) [A-Z]\d*/.exec(l.textContent ?? '')![0]);

describe('SecuritiesPhone: a card\'s figures over the boundary positions, in 0, 2 and 3 places', () => {
    // The shared matrix (engineering standards 5.2.1, lib/boundaryTestFixtures): each position's
    // share count times its price, rounded once at the currency's places. The large-fractional
    // product runs past every currency's places, so each currency rounds a different digit. The
    // expected amounts are worked out by hand, then checked against a BigInt product.
    const EXPECTED: Record<string, Record<string, string>> = {
        typical: { JPY: '1800', USD: '1800.00', KWD: '1800.000' },
        'large-fractional': { JPY: '1000000', USD: '999999.99', KWD: '999999.991' },
    };
    const rows = POSITIONS.flatMap((p) => (Object.keys(SHAPE_CURRENCIES) as (keyof typeof SHAPE_CURRENCIES)[]).map((currency) => ({
        position: p.name, currency, quantity: p.quantity, price: p.buyPrice, amount: EXPECTED[p.name]![currency]!,
        places: SHAPE_CURRENCIES[currency],
    })));

    it.each(rows)('prints the $position position in $currency as the quantity, the price and $amount', async ({
        currency, quantity, price, amount, places,
    }) => {
        expect(product(quantity, price, places)).toBe(amount);
        serveCatalog([summary({
            id: 's1', name: 'Security A', ticker: 'SECA', totalQuantity: Number(quantity), latestPrice: Number(price),
            priceCurrencyCode: currency,
        })]);
        renderCatalog('phone');

        const link = await card('Security A');
        // The text as the DOM matcher reads it: a code-prefixed currency puts a no-break space
        // between code and figure.
        const text = flat(link.textContent);
        expect(text).toContain(flat(formatCurrency(Number(amount), currency)));
        expect(text).toContain(flat(formatPrice(Number(price), currency)));
        expect(text).toContain(formatQuantity(Number(quantity)));
        // Not cut: the amount's own node is not truncated, and it never wraps.
        const figure = within(link).getByText(flat(formatCurrency(Number(amount), currency)), { normalizer: (t) => flat(t) });
        expect(figure.className).not.toContain('truncate');
    });

    it('prints a negative figure whole and a missing one as the dash', async () => {
        serveCatalog([
            summary({ id: 's1', name: 'Security A', ticker: 'SECA', totalQuantity: -12345.67, latestPrice: 1, priceCurrencyCode: 'USD' }),
            summary({ id: 's2', name: 'Security B', totalQuantity: 0, latestPrice: null }),
        ]);
        renderCatalog('phone');

        expect(flat((await card('Security A')).textContent)).toContain('-$12,345.67');
        const b = flat((await card('Security B')).textContent);
        expect(b).toContain('Qty —');
        expect(b).toContain('Price —');
    });
});

describe('SecuritiesPhone: one card per security', () => {
    it('draws the ticker, name, asset class and CUSIP, and links to the security\'s page', async () => {
        serveCatalog([summary({
            id: 's1', name: 'Security A', ticker: 'SECA', cusip: '000000AA1', assetClass: 'fixed_income',
            totalQuantity: 4, latestPrice: 3, priceCurrencyCode: 'USD',
        })]);
        renderCatalog('phone');

        const link = await card('Security A');
        expect(link).toHaveAttribute('href', `/ledgers/${LEDGER}/securities/s1`);
        const text = flat(link.textContent);
        for (const part of ['SECA', 'Security A', 'fixed income', '000000AA1', 'Qty 4', 'Price $3.00', '$12.00']) {
            expect(text).toContain(part);
        }
    });

    it('opens the security\'s page on a tap', async () => {
        serveCatalog([summary({ id: 's1', name: 'Security A' })]);
        const { here } = renderCatalog('phone');

        await userEvent.click(await card('Security A'));

        expect(await screen.findByText('security page')).toBeInTheDocument();
        expect(here()).toBe(`/ledgers/${LEDGER}/securities/s1`);
    });

    it('mutes an inactive security, as the desktop\'s row is', async () => {
        serveCatalog([
            summary({ id: 's1', name: 'Security A' }),
            summary({ id: 's2', name: 'Security B', isActive: false }),
        ]);
        renderCatalog('phone');

        expect((await card('Security B')).className).toContain('text-text-subtle');
        expect((await card('Security A')).className).not.toContain('text-text-subtle');
    });
});

describe('SecuritiesPhone: the sort', () => {
    const serve = () => serveCatalog([
        summary({ id: 's1', name: 'Fund B', ticker: 'BBB', totalQuantity: 10, latestPrice: 5 }),
        summary({ id: 's2', name: 'Fund A', ticker: null, totalQuantity: 100, latestPrice: 1 }),
        summary({ id: 's3', name: 'Fund C', ticker: 'AAA', totalQuantity: 1, latestPrice: 1000 }),
    ]);

    it('opens by amount, largest first, and says so on the Sort button', async () => {
        serve();
        renderCatalog('phone');

        await card('Fund A');
        expect(order()).toEqual(['Fund C', 'Fund A', 'Fund B']);
        expect(screen.getByRole('button', { name: 'Sort: Amount' })).toHaveTextContent(/^SortAmount↓/);
    });

    it('offers the desktop\'s seven columns in the desktop\'s words', async () => {
        serve();
        renderCatalog('phone');
        await card('Fund A');

        await userEvent.click(screen.getByRole('button', { name: 'Sort: Amount' }));

        const labels = within(await screen.findByRole('radiogroup', { name: 'Sort' })).getAllByRole('radio')
            .map((r) => r.textContent?.replace(/[↑↓]$/, ''));
        expect(labels).toEqual(['Ticker', 'CUSIP', 'Name', 'Asset class', 'Total qty', 'Latest price', 'Amount']);
        expect(screen.getByRole('radio', { name: /^Amount/ })).toBeChecked();
    });

    it('draws the same column words as the desktop\'s headers', async () => {
        serve();
        const desktop = renderCatalog('desktop');
        await screen.findByRole('columnheader', { name: 'Ticker' });
        const heads = screen.getAllByRole('columnheader').map((h) => h.textContent?.trim()).filter(Boolean);
        desktop.unmount();

        renderCatalog('phone');
        await card('Fund A');
        await userEvent.click(screen.getByRole('button', { name: 'Sort: Amount' }));
        const labels = within(await screen.findByRole('radiogroup', { name: 'Sort' })).getAllByRole('radio')
            .map((r) => r.textContent?.replace(/[↑↓]$/, ''));
        expect(labels).toEqual(heads);
    });

    it('re-orders on a pick, a text column from A to Z and a figure largest first, and reverses on a second pick', async () => {
        serve();
        renderCatalog('phone');
        await card('Fund A');
        const pick = async (name: string) => {
            await userEvent.click(screen.getByRole('button', { name: /^Sort: / }));
            await userEvent.click(await screen.findByRole('radio', { name }));
        };

        await pick('Name');
        expect(order()).toEqual(['Fund A', 'Fund B', 'Fund C']);
        expect(screen.getByRole('button', { name: 'Sort: Name' })).toHaveTextContent(/^SortName↑/);
        // The sheet closes on a pick.
        expect(screen.queryByRole('radiogroup', { name: 'Sort' })).toBeNull();

        await pick('Name');
        expect(order()).toEqual(['Fund C', 'Fund B', 'Fund A']);

        await pick('Ticker');
        // A security with no ticker stands last, in either direction.
        expect(order()).toEqual(['Fund C', 'Fund B', 'Fund A']);

        await pick('Latest price');
        expect(order()).toEqual(['Fund C', 'Fund B', 'Fund A']);
        await pick('Total qty');
        expect(order()).toEqual(['Fund A', 'Fund B', 'Fund C']);
    });

    it('stands a security that is not held after the held ones when sorting by shares', async () => {
        serveCatalog([
            summary({ id: 's1', name: 'Fund A', totalQuantity: 0 }),
            summary({ id: 's2', name: 'Fund B', totalQuantity: 2 }),
            summary({ id: 's3', name: 'Fund C', totalQuantity: 30 }),
        ]);
        renderCatalog('phone');
        await card('Fund A');

        await userEvent.click(screen.getByRole('button', { name: /^Sort: / }));
        await userEvent.click(await screen.findByRole('radio', { name: 'Total qty' }));
        expect(order()).toEqual(['Fund C', 'Fund B', 'Fund A']);
        await userEvent.click(screen.getByRole('button', { name: /^Sort: / }));
        await userEvent.click(await screen.findByRole('radio', { name: 'Total qty' }));
        expect(order()).toEqual(['Fund B', 'Fund C', 'Fund A']);
    });

    it('draws no Sort button when there is nothing to sort', async () => {
        serveCatalog([]);
        renderCatalog('phone');

        expect(await screen.findByText('No securities yet.')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /^Sort: / })).toBeNull();
    });
});

describe('SecuritiesPhone: search and inactive securities', () => {
    it('sends what is typed as the search and says when nothing matches', async () => {
        serveCatalog([summary({ id: 's1', name: 'Fund A' })]);
        renderCatalog('phone');
        await card('Fund A');
        currentStub().on('GET', ROUTES.list, ({ search }: StubbedCall) => (search.get('q') === 'zzz' ? [] : [summary({ id: 's1', name: 'Fund A' })]));

        await userEvent.type(screen.getByRole('searchbox', { name: 'Search securities' }), 'zzz');

        expect(await screen.findByText('No securities match "zzz".')).toBeInTheDocument();
        expect(screen.getByText('Try a different search.')).toBeInTheDocument();
        expect(currentStub().callsTo('GET', ROUTES.list).some((c) => c.search.get('q') === 'zzz')).toBe(true);
    });

    it('lists inactive securities until Show inactive securities is unticked, and says how many it hides', async () => {
        serveCatalog([
            summary({ id: 's1', name: 'Fund A', totalQuantity: 10, latestPrice: 5 }),
            summary({ id: 's2', name: 'Fund B', isActive: false, totalQuantity: 20, latestPrice: 5 }),
            summary({ id: 's3', name: 'Fund C', totalQuantity: 1, latestPrice: 5 }),
        ]);
        renderCatalog('phone');
        await card('Fund A');
        const box = screen.getByRole('checkbox', { name: 'Show inactive securities' });

        expect(box).toBeChecked();
        expect(order()).toEqual(['Fund B', 'Fund A', 'Fund C']);
        expect(screen.getByText('3 securities')).toBeInTheDocument();

        await userEvent.click(box);
        expect(order()).toEqual(['Fund A', 'Fund C']);
        expect(screen.getByText('2 of 3 securities')).toBeInTheDocument();
    });

    it('says every security is inactive, with the way back, rather than the catalog being empty', async () => {
        serveCatalog([summary({ id: 's1', name: 'Fund A', isActive: false })]);
        renderCatalog('phone');

        await userEvent.click(await screen.findByRole('checkbox', { name: 'Show inactive securities' }));

        expect(await screen.findByText('Every security is inactive.')).toBeInTheDocument();
        expect(screen.getByText('Tick Show inactive securities to list them.')).toBeInTheDocument();
        expect(screen.queryByText('No securities yet.')).toBeNull();
    });
});

describe('SecuritiesPhone: the states', () => {
    it('says the catalog is empty, and offers an editor the way to add', async () => {
        serveCatalog([], 'owner');
        renderCatalog('phone');

        expect(await screen.findByText('No securities yet.')).toBeInTheDocument();
        expect(screen.getByText('Add one manually or import from Moneydance.')).toBeInTheDocument();
    });

    it('tells a viewer of an empty catalog nothing to add', async () => {
        serveCatalog([], 'viewer');
        renderCatalog('phone');

        expect(await screen.findByText('No securities yet.')).toBeInTheDocument();
        expect(screen.queryByText('Add one manually or import from Moneydance.')).toBeNull();
    });

    it('says it is loading while the read is out', async () => {
        serveCatalog([]);
        currentStub().on('GET', ROUTES.list, () => new Promise(() => {}));
        renderCatalog('phone');

        expect(await screen.findByText('Loading…')).toBeInTheDocument();
        expect(screen.queryByText('No securities yet.')).toBeNull();
    });

    it('says the read failed and does not also say the catalog is empty', async () => {
        serveCatalog([]);
        currentStub().on('GET', ROUTES.list, () => problem(500, 'The securities are out.'));
        renderCatalog('phone');

        expect(await screen.findByText('The securities are out.')).toBeInTheDocument();
        // Anchored on the settled error panel: the empty wording is absent beside it.
        expect(screen.queryByText('No securities yet.')).toBeNull();
        expect(screen.queryByText('Loading…')).toBeNull();
    });
});

describe('SecuritiesPhone: Refresh prices', () => {
    it('posts the refresh, repaints the catalog and the reads that move with prices, and says what it stored', async () => {
        serveCatalog([]);
        currentStub().on('POST', ROUTES.refresh, OUTCOME);
        const { keys } = renderCatalog('phone');

        await userEvent.click(await screen.findByRole('button', { name: 'Refresh prices' }));

        await waitFor(() => expect(currentStub().callsTo('POST', ROUTES.refresh)).toHaveLength(1));
        await waitFor(() => expect(keys()).toContainEqual(['securities', LEDGER]));
        for (const key of [
            ['accounts', LEDGER], ['home', LEDGER], ['overview', LEDGER], ['budget-progress', LEDGER],
            ['fx-rates', LEDGER], ['benchmarks', LEDGER], ['returns-series', LEDGER],
        ]) {
            expect(keys()).toContainEqual(key);
        }
        expect(await screen.findByText('Refreshed prices: 1 new.')).toBeInTheDocument();
    });

    it('sends the request the desktop sends', async () => {
        serveCatalog([]);
        currentStub().on('POST', ROUTES.refresh, OUTCOME);

        const desktop = renderCatalog('desktop');
        await userEvent.click(await screen.findByRole('button', { name: 'Refresh prices' }));
        await waitFor(() => expect(currentStub().callsTo('POST', ROUTES.refresh)).toHaveLength(1));
        desktop.unmount();

        renderCatalog('phone');
        await userEvent.click(await screen.findByRole('button', { name: 'Refresh prices' }));
        await waitFor(() => expect(currentStub().callsTo('POST', ROUTES.refresh)).toHaveLength(2));

        const [a, b] = currentStub().callsTo('POST', ROUTES.refresh);
        expect(b!.path).toBe(a!.path);
        expect(b!.body).toEqual(a!.body);
    });

    it('says why a refresh failed, in a red line', async () => {
        serveCatalog([]);
        currentStub().on('POST', ROUTES.refresh, () => problem(502, 'The provider is down.'));
        renderCatalog('phone');

        await userEvent.click(await screen.findByRole('button', { name: 'Refresh prices' }));

        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent('Could not refresh prices: The provider is down.');
        expect(alert.className).toContain('text-state-danger');
    });

    it('holds the button while the refresh is out, and says so', async () => {
        serveCatalog([]);
        let release!: (v: QuoteRunOutcome) => void;
        currentStub().on('POST', ROUTES.refresh, () => new Promise<QuoteRunOutcome>((r) => { release = r; }));
        renderCatalog('phone');

        await userEvent.click(await screen.findByRole('button', { name: 'Refresh prices' }));

        const busy = await screen.findByRole('button', { name: 'Refreshing…' });
        // The pending button holds with aria-disabled, so a press does nothing yet it keeps focus.
        expect(busy).toHaveAttribute('aria-disabled', 'true');
        release(OUTCOME);
        expect(await screen.findByRole('button', { name: 'Refresh prices' })).not.toHaveAttribute('aria-disabled', 'true');
    });
});

describe('SecuritiesPhone: by role (ADR-0023 §L)', () => {
    it('gives a viewer the catalog and no refresh or new security', async () => {
        serveCatalog([summary({ id: 's1', name: 'Fund A' })], 'viewer');
        renderCatalog('phone');

        expect(await card('Fund A')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Refresh prices' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Add security' })).toBeNull();
    });

    it.each(['owner', 'editor'] as const)('keeps refresh and new security for an %s', async (role) => {
        serveCatalog([summary({ id: 's1', name: 'Fund A' })], role);
        renderCatalog('phone');

        expect(await card('Fund A')).toBeInTheDocument();
        expect(await screen.findByRole('button', { name: 'Refresh prices' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Add security' })).toBeInTheDocument();
    });
});

describe('SecuritiesPhone: Add security', () => {
    it('opens the Add security sheet, and goes to the new security\'s page once it is saved', async () => {
        serveCatalog([summary({ id: 's1', name: 'Fund A' })]);
        currentStub().on('POST', ROUTES.list, { securityId: 's2' });
        const { here, keys } = renderCatalog('phone');
        await card('Fund A');

        await userEvent.click(screen.getByRole('button', { name: 'Add security' }));
        const dialog = await screen.findByRole('dialog', { name: 'Add security' });
        await userEvent.type(within(dialog).getByLabelText(/^Name/), 'Fund B');
        await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(currentStub().callsTo('POST', ROUTES.list)).toHaveLength(1));
        expect(currentStub().callsTo('POST', ROUTES.list)[0]!.body).toMatchObject({ name: 'Fund B' });
        await waitFor(() => expect(here()).toBe(`/ledgers/${LEDGER}/securities/s2`));
        expect(keys()).toContainEqual(['securities', LEDGER]);
    });
});

describe('SecuritiesPhone: a long catalog', () => {
    it('draws every card when the rows are few, in one scroll region', async () => {
        serveCatalog(Array.from({ length: 30 }, (_, i) => summary({
            id: `s${i}`, name: `Security ${String.fromCharCode(65 + (i % 26))}${i}`, totalQuantity: i + 1, latestPrice: 1,
        })));
        renderCatalog('phone');

        await card('Security A0');
        expect(screen.getAllByRole('region', { name: 'Securities' })).toHaveLength(1);
        expect(screen.getAllByRole('link').filter((l) => l.getAttribute('href')?.includes('/securities/s'))).toHaveLength(30);
    });
});
