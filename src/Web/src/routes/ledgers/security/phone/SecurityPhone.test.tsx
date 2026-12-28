import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { problem, type StubbedCall } from '@/lib/annotations/fetchStub';
import { POSITIONS, SHAPE_CURRENCIES } from '@/lib/boundaryTestFixtures';
import { formatCurrency, formatPrice, formatQuantity } from '@/lib/money';

import {
    BROKERAGE_A, BROKERAGE_B, LEDGER, ROUTES, SECURITY, currentStub, detail, flat, holding, holdings,
    installSecurityHarness, priceRow, product, renderSecurity, serveSecurity, trade,
} from './securityPhoneTestKit';

/** A security's page drawn for a phone, against the wire: the hero, the three tabs, the sheets and the role gates. */

installSecurityHarness();

type Currency = keyof typeof SHAPE_CURRENCIES;

/** The element holding a labelled figure of a fact list: the `dd` next to its `dt`. */
const fact = (scope: HTMLElement, label: string) => {
    const term = within(scope).getAllByText(label, { selector: 'dt' })[0]!;
    return term.nextElementSibling as HTMLElement;
};

/** The hero's cell for a caption: the caption's box, with the figure and its note. */
const heroCell = (caption: string) => within(screen.getByRole('group', { name: 'Security figures' }))
    .getByText(caption).parentElement as HTMLElement;

/** True when nothing from `el` up to the page's scroll region can cut the text it holds. */
function neverCut(el: HTMLElement): boolean {
    const region = screen.getByRole('region', { name: 'Security' });
    for (let n: HTMLElement | null = el; n !== null && n !== region; n = n.parentElement) {
        if (/\b(truncate|overflow-hidden|text-ellipsis|line-clamp-\d)\b/.test(n.className)) return false;
    }
    return true;
}

const tab = (name: string) => screen.findByRole('tab', { name: new RegExp(`^${name}`) });

describe('SecurityPhone: the hero', () => {
    it('opens with the name, the asset class and the five figures in the desktop\'s words', async () => {
        serveSecurity({ security: detail({ name: 'Fund A', assetClass: 'fixed_income' }) });
        renderSecurity('phone');

        expect(await screen.findByRole('heading', { name: 'Fund A' })).toBeInTheDocument();
        expect(screen.getByText('fixed income')).toBeInTheDocument();
        const grid = screen.getByRole('group', { name: 'Security figures' });
        for (const caption of ['Latest price', 'Total quantity', 'Cost basis', 'Market value', 'Unrealized']) {
            expect(within(grid).getByText(caption)).toBeInTheDocument();
        }
        expect(flat(heroCell('Latest price').textContent)).toContain('as of');
    });

    // The shared matrix (engineering standards 5.2.1): a position at each currency's places. The
    // server sends the market value and the cost basis rounded once; the page prints them whole.
    describe('over the boundary positions, in 0, 2 and 3 places', () => {
        const cases = POSITIONS.flatMap((p) => (Object.keys(SHAPE_CURRENCIES) as Currency[]).map((currency) => ({
            position: p.name, currency, quantity: p.quantity, price: p.buyPrice, places: SHAPE_CURRENCIES[currency],
        })));

        it.each(cases)('prints the $position position in $currency', async ({ currency, quantity, price, places }) => {
            const value = product(quantity, price, places);
            const cost = product(quantity, '0.5', places);
            serveSecurity({
                security: detail({
                    totalQuantity: Number(quantity), latestPrice: Number(price), priceCurrencyCode: currency,
                    totalCostBasis: Number(cost), costBasisCurrencyCode: currency,
                    marketValue: Number(value), marketValueCurrencyCode: currency,
                    unrealizedGain: Number(value) - Number(cost), unrealizedGainCurrencyCode: currency,
                }),
            });
            renderSecurity('phone');
            await screen.findByRole('heading', { name: 'Fund A' });

            expect(flat(heroCell('Latest price').textContent)).toContain(flat(formatPrice(Number(price), currency)));
            expect(flat(heroCell('Total quantity').textContent)).toContain(formatQuantity(Number(quantity)));
            expect(flat(heroCell('Cost basis').textContent)).toContain(flat(formatCurrency(Number(cost), currency)));
            expect(flat(heroCell('Market value').textContent)).toContain(flat(formatCurrency(Number(value), currency)));
            for (const caption of ['Latest price', 'Total quantity', 'Cost basis', 'Market value', 'Unrealized']) {
                expect(neverCut(heroCell(caption))).toBe(true);
            }
        });
    });

    it('prints a loss whole and red, and a gain in the text colour', async () => {
        serveSecurity({ security: detail({ unrealizedGain: -12345.67 }) });
        renderSecurity('phone');
        await screen.findByRole('heading', { name: 'Fund A' });

        const loss = within(heroCell('Unrealized')).getByText('-$12,345.67');
        expect(loss.className).toContain('text-state-danger');
        expect(neverCut(loss)).toBe(true);
    });

    it('prints a gain without the red', async () => {
        serveSecurity({ security: detail({ unrealizedGain: 1345.5 }) });
        renderSecurity('phone');
        await screen.findByRole('heading', { name: 'Fund A' });

        const gain = within(heroCell('Unrealized')).getByText('$1,345.50');
        expect(gain.className).not.toContain('text-state-danger');
        expect(gain.className).not.toContain('green');
    });

    it('says "no rate" where a figure waits on one, and opens the sheet that names the pair', async () => {
        serveSecurity({
            security: detail({
                marketValue: null, marketValueRateUnavailable: [{ fromCurrency: 'EUR', toCurrency: 'USD', date: '2026-03-02', reason: 'rate_unavailable' as const }],
            }),
        });
        renderSecurity('phone');
        await screen.findByRole('heading', { name: 'Fund A' });

        await userEvent.click(within(heroCell('Market value')).getByRole('button', { name: 'no rate' }));

        const sheet = await screen.findByRole('dialog', { name: 'No rate' });
        expect(sheet).toHaveTextContent('No EUR to USD rate for Mar 2, 2026.');
    });

    it('marks a deactivated security', async () => {
        serveSecurity({ security: detail({ isActive: false }) });
        renderSecurity('phone');

        expect(await screen.findByText(/deactivated/)).toBeInTheDocument();
    });
});

describe('SecurityPhone: the title bar', () => {
    it('names the security by its ticker under "Securities", and goes back to the catalog', async () => {
        serveSecurity();
        const { here } = renderSecurity('phone');

        await screen.findByRole('heading', { name: 'Fund A' });
        expect(screen.getByText('FNDA')).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Back' })).toHaveAttribute('href', `/ledgers/${LEDGER}/securities`);
        await userEvent.click(screen.getByRole('link', { name: 'Securities' }));

        expect(await screen.findByText('catalog page')).toBeInTheDocument();
        expect(here()).toBe(`/ledgers/${LEDGER}/securities`);
    });

    it('names a security with no ticker by its name', async () => {
        serveSecurity({ security: detail({ ticker: null, name: 'Fund A' }) });
        renderSecurity('phone');

        // The hero's name, and the title bar's (the name stands in for the ticker).
        expect(await screen.findAllByRole('heading', { name: 'Fund A' })).toHaveLength(2);
    });

    it('says the read failed, with the server\'s sentence', async () => {
        serveSecurity();
        currentStub().on('GET', ROUTES.detail, () => problem(500, 'The security is out.'));
        renderSecurity('phone');

        expect(await screen.findByText('The security is out.')).toBeInTheDocument();
        expect(screen.queryByRole('tab', { name: /^Holdings/ })).toBeNull();
    });
});

describe('SecurityPhone: the tabs', () => {
    it('counts the Transactions and the Prices from the first page, and Holdings not at all', async () => {
        serveSecurity({
            txns: Array.from({ length: 24 }, (_, i) => trade(i + 1)),
            prices: Array.from({ length: 5 }, (_, i) => priceRow(i + 1)),
        });
        renderSecurity('phone');

        expect(await tab('Holdings')).toHaveTextContent(/^Holdings$/);
        await waitFor(() => expect(screen.getByRole('tab', { name: /^Transactions/ })).toHaveTextContent('Transactions24'));
        expect(screen.getByRole('tab', { name: /^Prices/ })).toHaveTextContent('Prices5');
    });

    it('groups a count of a thousand or more', async () => {
        const many = (n: number) => ({ items: [], cursorForOlder: null, totalCount: n });
        serveSecurity();
        currentStub()
            .on('GET', ROUTES.transactions, many(1234))
            .on('GET', ROUTES.prices, { ...many(2500), defaultCurrencyCode: 'USD' });
        renderSecurity('phone');

        await waitFor(() => expect(screen.getByRole('tab', { name: /^Transactions/ })).toHaveTextContent('Transactions1,234'));
        expect(screen.getByRole('tab', { name: /^Prices/ })).toHaveTextContent('Prices2,500');
    });

    it('shows Holdings on the bare path and says which tab is chosen', async () => {
        serveSecurity();
        const { here } = renderSecurity('phone');

        expect(await tab('Holdings')).toHaveAttribute('aria-selected', 'true');
        expect(here()).toBe(`/ledgers/${LEDGER}/securities/${SECURITY}`);
        expect(screen.getByRole('tabpanel', { name: 'Holdings' })).toBeInTheDocument();
    });

    it('opens on ?tab= and replaces the history entry on a tap, so Back leaves the page', async () => {
        serveSecurity({ txns: [trade(1)], prices: [priceRow(1)] });
        const { here, router } = renderSecurity('phone', 'transactions');
        expect(await tab('Transactions')).toHaveAttribute('aria-selected', 'true');
        const before = router.history.length;

        await userEvent.click(screen.getByRole('tab', { name: /^Prices/ }));
        await waitFor(() => expect(here()).toBe(`/ledgers/${LEDGER}/securities/${SECURITY}?tab=prices`));
        await userEvent.click(screen.getByRole('tab', { name: /^Holdings/ }));
        await waitFor(() => expect(here()).toBe(`/ledgers/${LEDGER}/securities/${SECURITY}`));

        expect(router.history.length).toBe(before);
        // One panel at a time: the tab that is not chosen draws nothing.
        expect(screen.getAllByRole('tabpanel')).toHaveLength(1);
    });
});

describe('SecurityPhone: Holdings', () => {
    it('draws a card per brokerage and a Total card, in the desktop\'s figures', async () => {
        serveSecurity();
        renderSecurity('phone');

        const panel = await screen.findByRole('tabpanel', { name: 'Holdings' });
        expect(await within(panel).findByRole('link', { name: 'Brokerage A' })).toHaveAttribute(
            'href', `/ledgers/${LEDGER}/accounts/${BROKERAGE_A}`);
        expect(within(panel).getByRole('link', { name: 'Brokerage B' })).toHaveAttribute(
            'href', `/ledgers/${LEDGER}/accounts/${BROKERAGE_B}`);
        const a = within(panel).getByRole('link', { name: 'Brokerage A' }).closest('div.rounded')! as HTMLElement;
        expect(fact(a, 'Shares')).toHaveTextContent('80');
        expect(fact(a, 'Avg cost')).toHaveTextContent('$110.00');
        expect(fact(a, 'Cost basis')).toHaveTextContent('$8,800.00');
        expect(fact(a, 'Value')).toHaveTextContent('$9,876.00');
        expect(fact(a, 'Unrealized')).toHaveTextContent('$1,076.00');

        const total = within(panel).getByText(/^Total/).closest('div.rounded')! as HTMLElement;
        expect(total).toHaveTextContent('Total (USD)');
        expect(fact(total, 'Shares')).toHaveTextContent('100');
        expect(fact(total, 'Value')).toHaveTextContent('$12,345.00');
        expect(fact(total, 'Unrealized')).toHaveTextContent('$1,345.00');
    });

    it('draws a brokerage\'s currency code at the phone\'s note size, not the desktop\'s 11 px', async () => {
        serveSecurity();
        renderSecurity('phone');

        const panel = await screen.findByRole('tabpanel', { name: 'Holdings' });
        const a = (await within(panel).findByRole('link', { name: 'Brokerage A' })).closest('div.rounded')! as HTMLElement;
        const code = within(a).getByText('USD');
        expect(code).toHaveClass('text-[0.8125rem]', 'text-text-muted');
        expect(code).not.toHaveClass('text-[0.6875rem]');
    });

    it('draws a brokerage card with its 44px link row as the top edge, the figures flush, and Total in one weight', async () => {
        serveSecurity();
        renderSecurity('phone');

        const panel = await screen.findByRole('tabpanel', { name: 'Holdings' });
        const link = await within(panel).findByRole('link', { name: 'Brokerage A' });
        const a = link.closest('div.rounded')! as HTMLElement;
        // The link row takes the frame's top padding as its own, so the card is not 10px taller than its rows.
        expect(link.parentElement!.parentElement).toHaveClass('-mt-2.5');
        // One 20px line per figure: the list's own 2px gap between rows is not drawn.
        expect(a.querySelector('dl')!.parentElement).toHaveClass('[&_dl]:space-y-0');

        const heading = within(panel).getByText('Total (USD)');
        expect(heading).toHaveClass('font-semibold');
        expect(heading.querySelector('span')).toBeNull();
        expect(heading.closest('div.rounded')!.querySelector('dl')!.parentElement).toHaveClass('[&_dl]:space-y-0');
    });

    describe('over the boundary positions, in 0, 2 and 3 places', () => {
        const cases = POSITIONS.flatMap((p) => (Object.keys(SHAPE_CURRENCIES) as Currency[]).map((currency) => ({
            position: p.name, currency, quantity: p.quantity, price: p.buyPrice, places: SHAPE_CURRENCIES[currency],
        })));

        it.each(cases)('prints the $position position in $currency', async ({ currency, quantity, price, places }) => {
            const cost = product(quantity, price, places);
            serveSecurity({
                held: holdings({
                    accounts: [holding({
                        currencyCode: currency, quantity: Number(quantity), costBasis: Number(cost), value: Number(cost),
                        unrealizedGain: 0, lots: [],
                    })],
                    currencyCode: currency, totalQuantity: Number(quantity), totalCostBasis: Number(cost),
                    totalValue: Number(cost), totalUnrealizedGain: 0,
                }),
            });
            renderSecurity('phone');

            const panel = await screen.findByRole('tabpanel', { name: 'Holdings' });
            const a = (await within(panel).findByRole('link', { name: 'Brokerage A' })).closest('div.rounded')! as HTMLElement;
            expect(flat(fact(a, 'Shares').textContent)).toBe(formatQuantity(Number(quantity)));
            expect(flat(fact(a, 'Cost basis').textContent)).toBe(flat(formatCurrency(Number(cost), currency)));
            expect(flat(fact(a, 'Value').textContent)).toBe(flat(formatCurrency(Number(cost), currency)));
            // The cost over the shares comes back to the price it was bought at.
            expect(flat(fact(a, 'Avg cost').textContent)).toBe(flat(formatPrice(Number(price), currency)));
            expect(fact(a, 'Cost basis').className).toContain('whitespace-nowrap');
            expect(neverCut(fact(a, 'Cost basis'))).toBe(true);
        });
    });

    it('prints a loss whole and red, never cut', async () => {
        serveSecurity({ held: holdings({ accounts: [holding({ unrealizedGain: -12345.67 })] }) });
        renderSecurity('phone');

        const panel = await screen.findByRole('tabpanel', { name: 'Holdings' });
        const a = (await within(panel).findByRole('link', { name: 'Brokerage A' })).closest('div.rounded')! as HTMLElement;
        const loss = fact(a, 'Unrealized');
        expect(loss).toHaveTextContent('-$12,345.67');
        expect(loss.className).toContain('text-state-danger');
        expect(loss.className).toContain('whitespace-nowrap');
        expect(neverCut(loss)).toBe(true);
    });

    it('opens a position\'s lots in a sheet, oldest first, each with its figures', async () => {
        serveSecurity();
        renderSecurity('phone');
        const panel = await screen.findByRole('tabpanel', { name: 'Holdings' });

        await userEvent.click(await within(panel).findByRole('button', { name: '2 lots of Brokerage A' }));

        const sheet = await screen.findByRole('dialog', { name: 'Lots of Brokerage A' });
        const cards = within(sheet).getAllByRole('listitem');
        expect(cards).toHaveLength(2);
        expect(cards[0]).toHaveTextContent('Short');
        expect(fact(cards[0]!, 'Shares')).toHaveTextContent('50');
        expect(fact(cards[0]!, 'Unit cost')).toHaveTextContent('$110.00');
        expect(fact(cards[0]!, 'Cost')).toHaveTextContent('$5,500.00');
        expect(fact(cards[0]!, 'Value')).toHaveTextContent('$6,172.50');
        expect(fact(cards[0]!, 'Unrealized')).toHaveTextContent('$672.50');
        expect(cards[1]).toHaveTextContent('Long');
        // A single lot is "1 lot".
        expect(screen.queryByRole('button', { name: '1 lots of Brokerage B' })).toBeNull();
    });

    it('says "1 lot" for a single lot', async () => {
        serveSecurity();
        renderSecurity('phone');
        const panel = await screen.findByRole('tabpanel', { name: 'Holdings' });

        expect(await within(panel).findByRole('button', { name: '1 lot of Brokerage B' })).toHaveTextContent('1 lot');
    });

    it('says no account holds it', async () => {
        serveSecurity({ held: holdings({ accounts: [] }) });
        renderSecurity('phone');
        expect(await screen.findByText('No account holds this security today.')).toBeInTheDocument();
    });

    it('names a read that failed', async () => {
        serveSecurity();
        currentStub().on('GET', ROUTES.holdings, () => problem(500, 'The holdings are out.'));
        renderSecurity('phone');

        expect(await screen.findByText('The holdings are out.')).toBeInTheDocument();
        expect(screen.queryByText('No account holds this security today.')).toBeNull();
    });
});

describe('SecurityPhone: Transactions', () => {
    const trades = [
        trade(1, { accountId: BROKERAGE_A, accountName: 'Brokerage A', action: 'buy', amount: -100, quantity: 10, unitPrice: 10 }),
        trade(2, { accountId: BROKERAGE_B, accountName: 'Brokerage B', action: 'sell', amount: 250, quantity: -5, unitPrice: 50 }),
        trade(3, { accountId: BROKERAGE_A, accountName: 'Brokerage A', action: 'buy', amount: -12345.67, quantity: 1, unitPrice: 12345.67 }),
    ];
    const cards = () => within(screen.getByRole('tabpanel', { name: 'Transactions' })).getAllByRole('link');

    it('draws a card per trade, newest first, with the account as a link to its register at that transaction', async () => {
        serveSecurity({ txns: trades });
        renderSecurity('phone', 'transactions');

        await waitFor(() => expect(cards()).toHaveLength(3));
        const hrefs = cards().map((l) => l.getAttribute('href'));
        expect(hrefs[0]).toContain(`/accounts/${BROKERAGE_A}`);
        expect(hrefs[0]).toContain(`focus=${trades[2]!.headerId}`);
        expect(hrefs[1]).toContain(`/accounts/${BROKERAGE_B}`);
        const first = cards()[0]!.closest('div.rounded') as HTMLElement;
        expect(first).toHaveTextContent('Buy');
        expect(first).toHaveTextContent('-$12,345.67');
        expect(neverCut(within(first).getByText('-$12,345.67'))).toBe(true);
        expect(within(first).getByText('-$12,345.67').className).toContain('text-state-danger');
        // A sale: the quantity is negative, so red, and the price is the price.
        const second = cards()[1]!.closest('div.rounded') as HTMLElement;
        expect(second).toHaveTextContent('Sell');
        expect(within(second).getByText('-5').className).toContain('text-state-danger');
        expect(second).toHaveTextContent('$50.00');
    });

    it('sorts by a column from the Sort sheet, and says which', async () => {
        serveSecurity({ txns: trades });
        renderSecurity('phone', 'transactions');
        await waitFor(() => expect(cards()).toHaveLength(3));

        await userEvent.click(screen.getByRole('button', { name: 'Sort: Date' }));
        const names = within(await screen.findByRole('radiogroup', { name: 'Sort' })).getAllByRole('radio')
            .map((r) => r.textContent?.replace(/[↑↓]$/, ''));
        expect(names).toEqual(['Date', 'Account', 'Action', 'Qty', 'Price', 'Amount']);
        await userEvent.click(screen.getByRole('radio', { name: 'Account' }));

        expect(screen.getByRole('button', { name: 'Sort: Account' })).toBeInTheDocument();
        expect(cards().map((l) => l.textContent)).toEqual(['Brokerage A', 'Brokerage A', 'Brokerage B']);
    });

    it('filters by account, says how many match, and keeps the filter across a switch of tab', async () => {
        serveSecurity({ txns: trades, prices: [priceRow(1)] });
        renderSecurity('phone', 'transactions');
        await waitFor(() => expect(cards()).toHaveLength(3));

        await userEvent.click(screen.getByRole('button', { name: 'Filter' }));
        const sheet = await screen.findByRole('dialog', { name: 'Filter' });
        await userEvent.click(within(sheet).getByRole('button', { name: /^Accounts/ }));
        await userEvent.click(await screen.findByRole('checkbox', { name: 'Brokerage B' }));
        await userEvent.click(screen.getByRole('button', { name: /Back/ }));
        await userEvent.click(within(await screen.findByRole('dialog', { name: /^Filter/ })).getByRole('button', { name: 'Done' }));

        await waitFor(() => expect(cards()).toHaveLength(1));
        expect(screen.getByText('1 of 3 match')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Filter · 1' })).toBeInTheDocument();

        await userEvent.click(screen.getByRole('tab', { name: /^Prices/ }));
        await screen.findByRole('tabpanel', { name: 'Prices' });
        await userEvent.click(screen.getByRole('tab', { name: /^Transactions/ }));

        await waitFor(() => expect(cards()).toHaveLength(1));
        expect(screen.getByRole('button', { name: 'Filter · 1' })).toBeInTheDocument();
    });

    it('says nothing matches a filter that keeps no trade, with the way out', async () => {
        serveSecurity({ txns: [trades[0]!] });
        renderSecurity('phone', 'transactions');
        await waitFor(() => expect(cards()).toHaveLength(1));

        await userEvent.click(screen.getByRole('button', { name: 'Filter' }));
        const sheet = await screen.findByRole('dialog', { name: 'Filter' });
        await userEvent.type(within(sheet).getByLabelText('Date from'), '2030-01-01');
        await userEvent.click(within(sheet).getByRole('button', { name: 'Done' }));

        expect(await screen.findByText('No transactions match the filter.')).toBeInTheDocument();
        expect(screen.getByText('Take a filter off, or Clear all.')).toBeInTheDocument();
    });

    it('says nothing touches the security yet', async () => {
        serveSecurity({ txns: [] });
        renderSecurity('phone', 'transactions');

        expect(await screen.findByText('No transactions touch this security yet.')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /^Sort: / })).toBeNull();
    });

    it('says the read failed, in the server\'s words', async () => {
        serveSecurity();
        currentStub().on('GET', ROUTES.transactions, () => problem(500, 'The trades are out.'));
        renderSecurity('phone', 'transactions');

        expect(await screen.findByText('The trades are out.')).toBeInTheDocument();
        expect(screen.queryByText('No transactions touch this security yet.')).toBeNull();
    });

    it('stands "Loading more…" at the end while pages arrive, then draws every row', async () => {
        const all = Array.from({ length: 5 }, (_, i) => trade(i + 1));
        serveSecurity({ txns: all, pageSize: 3 });
        let release!: () => void;
        const held = new Promise<void>((r) => { release = r; });
        const stub = currentStub();
        stub.on('GET', ROUTES.transactions, async ({ search }: StubbedCall) => {
            const cursor = search.get('cursor');
            if (cursor === null) return { items: all.slice(0, 3), cursorForOlder: '3', totalCount: 5 };
            await held;
            return { items: all.slice(3), cursorForOlder: null, totalCount: 5 };
        });
        renderSecurity('phone', 'transactions');

        expect(await screen.findByText('Loading more…')).toBeInTheDocument();
        release();
        await waitFor(() => expect(cards()).toHaveLength(5));
        expect(screen.queryByText('Loading more…')).toBeNull();
    });
});

describe('SecurityPhone: Prices', () => {
    const prices = [
        priceRow(1, { asOf: '2026-12-22', price: 120, high: null, low: null, volume: null, source: 'fetch' }),
        priceRow(2, { asOf: '2026-12-24', price: 123.45, high: 124.56, low: 122.34, volume: 1234567, source: 'fetch' }),
        priceRow(3, { asOf: '2026-12-23', price: 121.5, source: 'trade', unbacked: true }),
    ];
    const panel = () => screen.findByRole('tabpanel', { name: 'Prices' });

    it('draws a card per price, newest first, with High, Low and Volume, and a dash for what is missing', async () => {
        serveSecurity({ prices });
        renderSecurity('phone', 'prices');

        const scope = await panel();
        const cards = await waitFor(() => {
            const found = within(scope).getAllByText(/^High/);
            expect(found).toHaveLength(3);
            return found.map((p) => p.closest('div.rounded') as HTMLElement);
        });
        expect(cards[0]).toHaveTextContent('$123.45');
        expect(cards[0]).toHaveTextContent('High $124.56 · Low $122.34 · Volume 1,234,567');
        expect(cards[1]).toHaveTextContent('$121.50');
        expect(cards[2]).toHaveTextContent('High — · Low — · Volume —');
    });

    it('strikes through the source word of an unbacked price only, and says why in the desktop\'s words', async () => {
        serveSecurity({ prices });
        renderSecurity('phone', 'prices');

        const struck = await within(await panel()).findByText('From a trade');
        expect(struck.className).toContain('line-through');
        // The card and the date are not struck: only the claim.
        expect(struck.closest('div.rounded')!.className).not.toContain('line-through');
        expect(within(await panel()).getByText(/^No transaction currently produces this price/)).toHaveTextContent(
            'No transaction currently produces this price — the trade behind it was deleted or edited. '
            + 'It may still be correct. Edit it to keep it as a price you set, or delete it.');
        // A backed price's source is plain.
        const backed = within(await panel()).getAllByText(/^Source: Market data/);
        expect(backed).toHaveLength(2);
        for (const line of backed) expect(line.querySelector('.line-through')).toBeNull();
    });

    it('says the same of an unbacked price to a viewer, without telling them to edit', async () => {
        serveSecurity({ role: 'viewer', prices });
        renderSecurity('phone', 'prices');

        expect(await within(await panel()).findByText(/^No transaction currently produces this price/)).toHaveTextContent(
            /It may still be correct\.$/);
    });

    it('says there are no prices yet, and still lets an editor add the first', async () => {
        serveSecurity({ prices: [] });
        renderSecurity('phone', 'prices');

        expect(await screen.findByText('No prices recorded yet.')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: '+ Add price' })).toBeInTheDocument();
    });

    it('opens the Add price sheet from + Add price, and the Edit price sheet from a card', async () => {
        serveSecurity({ prices });
        renderSecurity('phone', 'prices');

        await userEvent.click(await screen.findByRole('button', { name: '+ Add price' }));
        expect(await screen.findByRole('dialog', { name: 'Add price' })).toBeInTheDocument();
        await userEvent.click(within(screen.getByRole('dialog', { name: 'Add price' })).getByRole('button', { name: 'Close' }));
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add price' })).toBeNull());

        await userEvent.click(screen.getAllByRole('button', { name: /^Edit price for / })[0]!);
        expect(await screen.findByRole('dialog', { name: 'Edit price' })).toBeInTheDocument();
    });

    it('gives a viewer the prices and nothing to add or open', async () => {
        serveSecurity({ role: 'viewer', prices });
        renderSecurity('phone', 'prices');

        await within(await panel()).findAllByText(/^High/);
        expect(screen.queryByRole('button', { name: '+ Add price' })).toBeNull();
        expect(screen.queryByRole('button', { name: /^Edit price for / })).toBeNull();
    });

    it('keeps the filter across a switch of tab, as the desktop does', async () => {
        serveSecurity({ prices, txns: [trade(1)] });
        renderSecurity('phone', 'prices');
        const cards = () => within(screen.getByRole('tabpanel', { name: 'Prices' })).getAllByText(/^High/);
        await waitFor(() => expect(cards()).toHaveLength(3));

        await userEvent.click(screen.getByRole('button', { name: /^Filter/ }));
        const sheet = await screen.findByRole('dialog', { name: /^Filter/ });
        await userEvent.click(within(sheet).getByRole('button', { name: /^Sources/ }));
        await userEvent.click(await screen.findByRole('checkbox', { name: 'Market data' }));
        await userEvent.click(screen.getByRole('button', { name: /Back/ }));
        await userEvent.click(within(await screen.findByRole('dialog', { name: /^Filter/ })).getByRole('button', { name: 'Done' }));
        await waitFor(() => expect(cards()).toHaveLength(2));
        expect(screen.getByRole('button', { name: 'Filter · 1' })).toBeInTheDocument();

        await userEvent.click(screen.getByRole('tab', { name: /^Transactions/ }));
        await screen.findByRole('tabpanel', { name: 'Transactions' });
        await userEvent.click(screen.getByRole('tab', { name: /^Prices/ }));

        await waitFor(() => expect(cards()).toHaveLength(2));
        expect(screen.getByRole('button', { name: 'Filter · 1' })).toBeInTheDocument();
    });

    it('says the read failed, and not that there are no prices', async () => {
        serveSecurity();
        currentStub().on('GET', ROUTES.prices, () => problem(500, 'The prices are out.'));
        renderSecurity('phone', 'prices');

        expect(await screen.findByText('The prices are out.')).toBeInTheDocument();
        expect(screen.queryByText('No prices recorded yet.')).toBeNull();
    });
});

describe('SecurityPhone: by role (ADR-0023 §L)', () => {
    it.each(['owner', 'editor'] as const)('gives an %s the Edit button, which opens Edit security', async (role) => {
        serveSecurity({ role });
        renderSecurity('phone');

        await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));

        expect(await screen.findByRole('dialog', { name: 'Edit security' })).toBeInTheDocument();
    });

    it('gives a viewer the page and no Edit', async () => {
        serveSecurity({ role: 'viewer' });
        renderSecurity('phone');

        await screen.findByRole('heading', { name: 'Fund A' });
        expect(await screen.findByRole('tabpanel', { name: 'Holdings' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    });
});
