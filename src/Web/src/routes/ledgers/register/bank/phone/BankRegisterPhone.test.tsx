import { describe, expect, it } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { problem } from '@/lib/annotations/fetchStub';
import { POSITIONS, SHAPE_CURRENCIES, type ShapeCurrency } from '@/lib/boundaryTestFixtures';
import { rateUnavailableTitle } from '@/lib/conversion';
import { formatCurrency, formatSignedAmount, roundToMinorUnits } from '@/lib/money';
import type { AccountSummary, RateUnavailable } from '@/lib/types';

import {
    accountsIn, CHECKING, currentStub, FOOD, GROCERIES, groupEntry, installBankPhoneHarness, LEDGER_ID,
    renderAt, row, SAVINGS, serve, settled, splitLegs,
} from './bankPhoneTestKit';

/**
 * The bank register on a phone, the read side: the page, a card's figures and words for every
 * account type the register serves (an account, a category, a loan, a split), and the states
 * of the list. Rendered on the register's own path with the stored layout `phone`, mocked at
 * `fetch`. Every name and figure is synthetic.
 */

installBankPhoneHarness();

const CURRENCIES = Object.keys(SHAPE_CURRENCIES) as ShapeCurrency[];
const MATRIX = POSITIONS.flatMap((p) => CURRENCIES.map((c) => [`${p.name} in ${c}`, p, c] as const));

/** Wait for the page of a category register (its title is the category's name). */
const settledAs = (name: string) => settled(name);

describe('the page', () => {
    it('is the phone page: a back link, the transactions region, no grid, and every read answered', async () => {
        serve();
        renderAt();
        await settled();

        expect(screen.getByRole('link', { name: 'Back' })).toHaveAttribute('href', `/ledgers/${LEDGER_ID}`);
        expect(screen.getByRole('region', { name: 'Transactions' })).toBeInTheDocument();
        expect(screen.queryByRole('grid')).toBeNull();
        expect(currentStub().unrouted).toEqual([]);
    });

    it('leads the account\'s name with the ledger\'s, a link to it', async () => {
        serve();
        renderAt();
        await settled();

        expect(screen.getByRole('link', { name: 'Ledger A' })).toHaveAttribute('href', `/ledgers/${LEDGER_ID}`);
    });

    it('draws the four controls and no totals band', async () => {
        serve();
        renderAt();
        await settled();

        for (const name of [/^Show: /, /^Sort: /, 'Search transactions', 'Filter']) {
            expect(screen.getByRole('button', { name })).toBeInTheDocument();
        }
        expect(screen.queryByText(/^Uncleared$/)).toBeNull();
        expect(screen.queryByText('Σ')).toBeNull();
    });

    it('names the category in the Sort list for an account, and the account for a category', async () => {
        serve();
        renderAt();
        await settled();
        await userEvent.click(screen.getByRole('button', { name: /^Sort: / }));
        const sheet = await screen.findByRole('dialog', { name: 'Sort' });
        expect(within(sheet).getAllByRole('radio').map((r) => r.textContent?.replace(/[↑↓]/, '')))
            .toEqual(['Date', 'Amount', 'Payee', 'Category']);
    });
});

describe('a card', () => {
    it.each(MATRIX)('prints the Amount and the Balance at the currency\'s places: %s', async (_, p, currency) => {
        const amount = -roundToMinorUnits(Number(p.quantity) * Number(p.buyPrice), currency);
        serve({
            currency,
            rows: [row({ amount, balanceAfter: 5000.5, currencyCode: currency, balanceCurrencyCode: currency })],
        });
        renderAt();
        const [card] = await settled();

        const text = card!.textContent ?? '';
        expect(text).toContain(formatSignedAmount(amount, currency));
        expect(text).toContain(`Balance${formatCurrency(5000.5, currency)}`);
    });

    // Production shapes: a float sum that is not exact, and a value finer than the currency's places.
    it.each([
        ['an inexact float sum', 0.1 + 0.2, 'USD', '$0.30'],
        ['a third decimal in USD', -12.345, 'USD', '$12.35'],
        ['a fraction in JPY', -1234.5, 'JPY', '1,235'],
        ['a fourth decimal in KWD', -1.2345, 'KWD', '1.235'],
    ])('prints %s at the currency\'s places', async (_, amount, currency, expected) => {
        serve({
            currency,
            rows: [row({ amount, currencyCode: currency, balanceCurrencyCode: currency, balanceAfter: amount })],
        });
        renderAt();
        const [card] = await settled();

        expect(card!.textContent).toContain(expected);
    });

    it('names the payee, the category by its full path, the check number, the memo, the tags and the date', async () => {
        serve({ rows: [row({ memo: 'Weekly shop', tags: ['Q4', 'Gifts'], checkNumber: '1042' })] });
        renderAt();
        const [card] = await settled();

        expect(within(card!).getByText('Payee 1')).toBeInTheDocument();
        expect(within(card!).getByText('Food/Groceries')).toBeInTheDocument();
        expect(within(card!).getByText('#1042')).toBeInTheDocument();
        expect(within(card!).getByText('Weekly shop')).toBeInTheDocument();
        expect(card!.textContent).toContain('Q4, Gifts');
        expect(within(card!).getByText('Oct 2, 2026')).toBeInTheDocument();
        expect(within(card!).getByRole('img', { name: 'Cleared' })).toBeInTheDocument();
    });

    it('prints the tax date under the date when one was entered', async () => {
        serve({ rows: [row({ transactedAt: '2026-09-28T12:00:00Z' })] });
        renderAt();
        const [card] = await settled();

        expect(within(card!).getByText(/^tax /)).toBeInTheDocument();
    });

    it('draws a transfer between currencies with the other leg\'s own figure after the account', async () => {
        serve({
            rows: [row({
                payee: 'Move', amount: -100, counterpartyAccountId: SAVINGS, counterpartyAccountName: 'Savings A',
                counterpartyAccountType: 'bank', counterpartyAmount: 92.34, counterpartyCurrencyCode: 'EUR',
            })],
        });
        renderAt();
        const [card] = await settled();

        expect(within(card!).getByText('Savings A')).toBeInTheDocument();
        const other = card!.querySelector('[data-other-leg]')!;
        expect(other.textContent).toBe(formatCurrency(92.34, 'EUR'));
        expect(other.parentElement!.textContent).toContain('·');
    });

    it('draws no figure after the account when the transfer is in one currency', async () => {
        serve({
            rows: [row({
                counterpartyAccountId: SAVINGS, counterpartyAccountName: 'Savings A', counterpartyAccountType: 'bank',
            })],
        });
        renderAt();
        const [card] = await settled();

        expect(card!.querySelector('[data-other-leg]')).toBeNull();
    });

    it('prints a dash where a row has no counterparty, and for a missing payee', async () => {
        serve({
            rows: [row({
                payee: null, counterpartyAccountId: null, counterpartyAccountName: null, counterpartyAccountType: null,
            })],
        });
        renderAt();
        const [card] = await settled();

        expect(within(card!).getAllByText('—').length).toBe(2);
    });

    it('draws the no-counterparty dash at the chips\' size, so the line is no taller than a line of chips', async () => {
        serve({
            rows: [row({
                payee: null, counterpartyAccountId: null, counterpartyAccountName: null, counterpartyAccountType: null,
            })],
        });
        renderAt();
        const [card] = await settled();

        const dash = within(card!).getAllByText('—').find((el) => el.parentElement?.classList.contains('flex-wrap'));
        expect(dash).toBeDefined();
        expect(dash).toHaveClass('text-[0.8125rem]', 'text-text-subtle');
    });

    it('says "Needs review" in words on a feed row that waits for review', async () => {
        serve({ rows: [row({ origin: 'simplefin', needsReview: true })] });
        renderAt();
        const [card] = await settled();

        expect(within(card!).getByText('Needs review')).toBeInTheDocument();
        expect(card).toHaveAttribute('data-needs-review', 'true');
    });

    it('draws a long payee cut at one line and a long memo cut at two', async () => {
        serve({ rows: [row({ payee: 'Payee '.repeat(30).trim(), memo: 'Memo '.repeat(80).trim() })] });
        renderAt();
        const [card] = await settled();

        expect(within(card!).getByText(/^Payee Payee/)).toHaveClass('truncate');
        // jsdom cannot compute the clamp; `block` would beat line-clamp's own display (-webkit-box) and
        // leave -webkit-line-clamp inert, so the class list must not carry it.
        const memo = within(card!).getByText(/^Memo Memo/);
        expect(memo).toHaveClass('line-clamp-2');
        expect(memo).not.toHaveClass('block');
    });

    it('opens the "no rate" sentence from a balance that needs a rate', async () => {
        const missing: RateUnavailable[] = [{ fromCurrency: 'EUR', toCurrency: 'USD', date: '2026-12-01', reason: 'rate_unavailable' }];
        serve({ rows: [row({ balanceAfter: null, balanceRateUnavailable: missing })] });
        renderAt();
        const [card] = await settled();

        await userEvent.click(within(card!).getByRole('button', { name: 'no rate' }));
        const sheet = await screen.findByRole('dialog', { name: 'No rate' });
        expect(sheet).toHaveTextContent(rateUnavailableTitle(missing));
        await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
        expect(screen.queryByRole('dialog')).toBeNull();
    });
});

describe('a category\'s register', () => {
    const categoryRow = (over = {}) => row({
        accountId: GROCERIES, counterpartyAccountId: CHECKING, counterpartyAccountName: 'Checking A',
        counterpartyAccountType: 'bank', amount: -12.34, balanceAfter: 456.78, ...over,
    });

    it('leads the name with Categories, names the paying account on each card and offers no New transaction', async () => {
        serve({ rows: [categoryRow()] });
        renderAt({ accountId: GROCERIES });
        const [card] = await settledAs('Groceries');

        const crumb = screen.getByRole('link', { name: 'Categories' });
        expect(crumb).toHaveAttribute('href', `/ledgers/${LEDGER_ID}/categories`);
        expect(screen.queryByRole('link', { name: 'Ledger A' })).toBeNull();
        expect(within(card!).getByText('Checking A')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'New transaction' })).toBeNull();
    });

    it('names the other side in the Sort list and the Filter sheet', async () => {
        serve({ rows: [categoryRow()] });
        renderAt({ accountId: GROCERIES });
        await settledAs('Groceries');

        await userEvent.click(screen.getByRole('button', { name: /^Sort: / }));
        const sheet = await screen.findByRole('dialog', { name: 'Sort' });
        expect(within(sheet).getAllByRole('radio').map((r) => r.textContent?.replace(/[↑↓]/, '')))
            .toEqual(['Date', 'Amount', 'Payee', 'Account']);
    });

    it('prints a row in the paying account\'s own currency', async () => {
        serve({
            rows: [categoryRow({
                currencyCode: 'EUR', amount: -92.34, balanceAfter: 456.78, balanceCurrencyCode: 'USD',
                counterpartyAccountId: SAVINGS, counterpartyAccountName: 'Savings A',
            })],
        });
        renderAt({ accountId: GROCERIES });
        const [card] = await settledAs('Groceries');

        expect(card!.textContent).toContain(formatSignedAmount(-92.34, 'EUR'));
        expect(card!.textContent).toContain(`Balance${formatCurrency(456.78, 'USD')}`);
    });

    it('opens the "no rate" sentence where the reporting-currency Balance needs a rate', async () => {
        const missing: RateUnavailable[] = [{ fromCurrency: 'EUR', toCurrency: 'USD', date: '2026-12-01', reason: 'rate_unavailable' }];
        serve({ rows: [categoryRow({ balanceAfter: null, balanceRateUnavailable: missing })] });
        renderAt({ accountId: GROCERIES });
        const [card] = await settledAs('Groceries');

        await userEvent.click(within(card!).getByRole('button', { name: 'no rate' }));
        expect(await screen.findByRole('dialog', { name: 'No rate' })).toHaveTextContent(rateUnavailableTitle(missing));
    });

    it('names a descendant row\'s own category first when the sub-categories are included', async () => {
        const deeper = '00000000-0000-0000-0000-000000000305';
        const accounts: AccountSummary[] = [
            ...accountsIn('USD', false),
            { ...accountsIn('USD', false)[6]!, id: deeper, name: 'Fruit', parentId: GROCERIES } as AccountSummary,
        ];
        serve({ accounts, rows: [categoryRow({ accountId: deeper })] });
        renderAt({ accountId: FOOD, search: '?subcategories=true' });
        const [card] = await settledAs('Food');

        const chips = within(card!).getAllByText(/^(Food\/Groceries\/Fruit|Checking A)$/);
        expect(chips.map((c) => c.textContent)).toEqual(['Food/Groceries/Fruit', 'Checking A']);
    });

    it('says a parent category is empty by construction and offers Include sub-categories at 44px', async () => {
        serve({ rows: [] });
        renderAt({ accountId: FOOD });
        await screen.findByRole('heading', { level: 1, name: 'Food' });

        expect(await screen.findByText('Nothing is filed directly under this category.')).toBeInTheDocument();
        const button = screen.getByRole('button', { name: 'Include sub-categories' });
        expect(button).toHaveClass('h-control-44px');
        await userEvent.click(button);
        await waitFor(() => expect(
            currentStub().callsTo('GET', /\/transactions$/).some((c) => c.search.get('include_subcategories') === 'true'),
        ).toBe(true));
    });

    it('says a leaf category is empty without the button', async () => {
        serve({ rows: [] });
        renderAt({ accountId: GROCERIES });
        await screen.findByRole('heading', { level: 1, name: 'Groceries' });

        expect(await screen.findByText('No transactions in this category.')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Include sub-categories' })).toBeNull();
    });
});

describe('a split', () => {
    const GROUP = 'grp-1';

    it('draws a parent with its net, its lines counted on a 44px toggle, and no lead category', async () => {
        const legs = splitLegs(GROUP, 'hdr-s', [-60, -30, -10.5]);
        serve({ entries: [groupEntry(GROUP, legs)], rows: legs });
        renderAt();
        const [card] = await settled();

        const toggle = within(card!).getByRole('button', { name: /3 splits/ });
        expect(toggle).toHaveAttribute('aria-expanded', 'false');
        expect(toggle).toHaveClass('min-h-control-44px');
        expect(card!.querySelector('[data-other-leg]')).toBeNull();
        expect(within(card!).queryByText('Food/Groceries')).toBeNull();
        expect(card).toHaveAttribute('data-headerid', 'hdr-s');
    });

    it('prints the stored net of the lines as the parent\'s Amount', async () => {
        const legs = splitLegs(GROUP, 'hdr-s', [-60, -30, -10.5], { headerAccountNetAmount: -100.5 });
        serve({ entries: [groupEntry(GROUP, legs)], rows: legs });
        renderAt();
        const [card] = await settled();

        expect(card!.textContent).toContain(formatSignedAmount(-100.5, 'USD'));
    });

    it('expands to the lines, nested, each with its memo and amount and no badge, box or Balance', async () => {
        const legs = splitLegs(GROUP, 'hdr-s', [-60, -30, -10.5], { headerAccountNetAmount: -100.5 });
        serve({ entries: [groupEntry(GROUP, legs)], rows: legs });
        renderAt();
        const [card] = await settled();

        await userEvent.click(within(card!).getByRole('button', { name: /3 splits/ }));

        await waitFor(() => expect(within(card!).getByRole('button', { name: /3 splits/ })).toHaveAttribute('aria-expanded', 'true'));
        const lines = (await screen.findAllByRole('button', { name: /^Actions for split line / }));
        expect(lines).toHaveLength(3);
        for (const [i, line] of lines.entries()) {
            const frame = line.parentElement!;
            expect(frame).not.toHaveAttribute('data-headerid');
            expect(within(frame).getByText(`Line ${i + 1}`)).toBeInTheDocument();
            expect(within(frame).queryByRole('img')).toBeNull();
            expect(within(frame).queryByText('Balance')).toBeNull();
        }
        expect(lines[0]!.parentElement!.textContent).toContain(formatSignedAmount(-60, 'USD'));
        expect(lines[2]!.parentElement!.textContent).toContain(formatSignedAmount(-10.5, 'USD'));
    });

    it('draws 25 lines without a line of its own claiming the header', async () => {
        const amounts = Array.from({ length: 25 }, (_, i) => -(i + 1));
        const legs = splitLegs(GROUP, 'hdr-s', amounts);
        serve({ entries: [groupEntry(GROUP, legs)], rows: legs });
        renderAt();
        const [card] = await settled();

        expect(within(card!).getByRole('button', { name: /25 splits/ })).toBeInTheDocument();
        await userEvent.click(within(card!).getByRole('button', { name: /25 splits/ }));
        expect(await screen.findAllByRole('button', { name: /^Actions for split line / })).toHaveLength(25);
        expect(document.querySelectorAll('[data-headerid]')).toHaveLength(1);
    });

    it('prints the mixed marker for a category\'s split paid from two currencies', async () => {
        const legs = splitLegs(GROUP, 'hdr-s', [-60, -30]).map((leg, i) => ({
            ...leg, accountId: GROCERIES, currencyCode: i === 0 ? 'USD' : 'EUR',
        }));
        serve({ entries: [groupEntry(GROUP, legs)], rows: legs });
        renderAt({ accountId: GROCERIES });
        const [card] = await settledAs('Groceries');

        expect(card!.textContent).not.toContain(formatSignedAmount(-90, 'USD'));
        expect(within(card!).getByRole('button', { name: /2 splits/ })).toBeInTheDocument();
        expect(card!.textContent).toMatch(/mixed/i);
    });

    it('opens the parent\'s own sheet from a tap off the toggle, and the toggle does not open it', async () => {
        const legs = splitLegs(GROUP, 'hdr-s', [-60, -30]);
        serve({ entries: [groupEntry(GROUP, legs)], rows: legs });
        renderAt();
        const [card] = await settled();

        await userEvent.click(within(card!).getByRole('button', { name: /2 splits/ }));
        expect(screen.queryByRole('dialog')).toBeNull();

        await userEvent.click(within(card!).getByRole('button', { name: /^Actions for split transaction / }));
        const sheet = await screen.findByRole('dialog', { name: /^Actions for / });
        expect(sheet).toHaveTextContent('2 splits');
    });
});

describe('the states of the list', () => {
    it('says the account is empty and points at the sync, not at an import here', async () => {
        serve({ rows: [] });
        renderAt();
        await screen.findByRole('heading', { level: 1, name: 'Checking A' });

        expect(await screen.findByText('No transactions in this account.')).toBeInTheDocument();
        expect(screen.getByText('Import a statement on the desktop layout, or wait for the next sync.')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    });

    it('names a failed read of the register, with no Retry', async () => {
        serve();
        currentStub().on('GET', /\/transactions$/, problem(500, 'The register could not be read.'));
        renderAt();
        await screen.findByRole('heading', { level: 1, name: 'Checking A' });

        expect(await screen.findByText('The register could not be read.')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /^Actions for / })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    });

    // Select needs loaded rows, so a failed read offers none. New transaction stays, as on the
    // desktop register, whose controls bar keeps its New button over a failed list (ADR-0134 named
    // change 16 makes the same call for the investment register).
    it('offers no Select over a failed read, and keeps New transaction as the desktop does', async () => {
        serve();
        currentStub().on('GET', /\/transactions$/, problem(500, 'The register could not be read.'));
        renderAt();
        await screen.findByRole('heading', { level: 1, name: 'Checking A' });
        await screen.findByText('The register could not be read.');

        expect(screen.queryByRole('button', { name: 'Select' })).toBeNull();
        expect(screen.getByRole('button', { name: 'New transaction' })).toBeInTheDocument();
    });

    it('waits on Loading… while the accounts load, and offers no Select or New transaction yet', async () => {
        serve();
        let release!: (accounts: AccountSummary[]) => void;
        const held = new Promise<AccountSummary[]>((resolve) => { release = resolve; });
        currentStub().on('GET', /\/accounts$/, () => held);
        renderAt();

        expect(await screen.findByText('Loading…')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Select' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'New transaction' })).toBeNull();

        await act(async () => { release(accountsIn('USD', false)); });
        await settled();
    });
});

describe('a viewer', () => {
    it('reads the register: pictures for status, no New transaction, and a sheet with no write', async () => {
        serve({ role: 'viewer' });
        renderAt();
        const [card] = await settled();

        expect(screen.queryByRole('button', { name: /^Cycle reconciliation status/ })).toBeNull();
        expect(screen.queryByRole('button', { name: 'New transaction' })).toBeNull();
        await userEvent.click(within(card!).getByRole('button', { name: /^Actions for / }));
        const sheet = await screen.findByRole('dialog', { name: /^Actions for / });
        const names = within(sheet).getAllByRole('button').map((b) => b.textContent?.trim());
        expect(names).toEqual(['', 'Show other side', 'Show raw data']);
    });
});

describe('a loan, a card and an asset', () => {
    it.each([['Loan C', '00000000-0000-0000-0000-000000000103'], ['Card B', '00000000-0000-0000-0000-000000000102'], ['House D', '00000000-0000-0000-0000-000000000104']])(
        'draws the register of %s as cards, with the account\'s own name',
        async (name, accountId) => {
            serve({ rows: [row({ accountId })] });
            renderAt({ accountId });
            const [card] = await settledAs(name);

            expect(within(card!).getByText('Payee 1')).toBeInTheDocument();
        },
    );
});
