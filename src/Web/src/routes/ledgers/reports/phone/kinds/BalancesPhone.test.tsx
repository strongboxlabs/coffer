import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { POSITIONS, SHAPE_CURRENCIES, type ShapeCurrency } from '@/lib/boundaryTestFixtures';
import { formatCurrency } from '@/lib/money';
import type { BalancesResult } from '@/types/report';

import { balancesAt, CLUB_TREASURY, row } from '../../balances/balancesTestFixtures';
import { account } from '../../reportLinesTestFixtures';
import { installFrameHarness } from '../frameTestKit';
import { BalancesPhone } from './BalancesPhone';
import { LEDGER, basisText, named, renderView, spaced } from './kindsTestKit';

installFrameHarness();

// The Account balances report on a phone (ADR-0135): the desktop's report over `useBalancesReport` in the
// report frame. The server is mocked at `fetch`; every name and figure is invented. Today is 2026-11-28.

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 10, 28, 15, 0, 0));
});
afterEach(() => {
    vi.useRealTimers();
});

const usd = (n: number) => formatCurrency(n, 'USD');
const LAST_MONTH = 'kind=balances&asOf=EndOfLastMonth&grouping=Type';
const open = (answer: BalancesResult = balancesAt(), search = LAST_MONTH) => renderView(BalancesPhone, search, { balances: () => answer });
const table = () => screen.findByRole('table', { name: 'Account balances' });

describe('the table', () => {
    it('lists each account under its type with the subtotal, net worth last, as the desktop does', async () => {
        open();
        const t = await table();
        expect(within(t).getAllByRole('row').slice(1).map((r) => r.textContent)).toEqual([
            `Banking${usd(23_007.90)}`,
            `Club TreasuryNot in net worth${usd(1_180)}`,
            `Everyday Checking${usd(3_902.15)}`,
            `Joint Savings${usd(17_925.75)}`,
            `Credit cards${usd(-845.30)}`,
            `Travel Card${usd(-845.30)}`,
            `Investments${usd(150_825.40)}`,
            `Brokerage${usd(52_110.40)}`,
            `Retirement Account${usd(98_715)}`,
            `Assets${usd(365_000)}`,
            `Home${usd(365_000)}`,
            `Loans${usd(-213_012.87)}`,
            `Home Mortgage${usd(-213_012.87)}`,
            `Net worth${usd(323_795.13)}`,
        ]);
        expect(screen.getByText(`Club Treasury (${usd(1_180)}) is not counted in net worth, so the type totals add up to ${usd(324_975.13)}.`))
            .toBeInTheDocument();
    });

    it('says to tap a balance, naming the day, where the desktop says it on a hover', async () => {
        open();
        await table();
        expect(screen.getByText('Tap a balance to open the register on 2026-10-31.')).toBeInTheDocument();
        expect(screen.queryByText(/Click/)).toBeNull();
    });

    it('draws the conversion note in the header, under the description and above the settings line, its link underlined', async () => {
        renderView(BalancesPhone, LAST_MONTH, {
            balances: () => balancesAt(),
            accounts: [account('acct-eur', 'Savings E', { currencyCode: 'EUR' }), account('acct-usd', 'Checking A')],
        });
        await table();
        const note = await screen.findByText(/^Totals are in USD/);
        // The row of Settings and Filter, the settings line before it, the note before that.
        const controls = screen.getByRole('button', { name: /^Settings/ }).parentElement!;
        const line = controls.previousElementSibling!;
        expect(line.nextElementSibling).toBe(controls);
        expect(line.previousElementSibling).toBe(note);
        expect(note).toHaveClass('[&_a]:underline');
        expect(within(note).getByRole('link', { name: 'Exchange rates →' })).toBeInTheDocument();
    });

    it('prints that hint under the table, before the note on what the totals add up to', async () => {
        open();
        const t = await table();
        const hint = screen.getByText('Tap a balance to open the register on 2026-10-31.');
        const note = screen.getByText(/is not counted in net worth, so the type totals add up to/);
        expect(t.compareDocumentPosition(hint) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(hint.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('makes every row, heading and balance 44px, and draws its two columns with no scroller', async () => {
        open();
        const t = await table();
        for (const r of within(t).getAllByRole('row')) expect(r).toHaveClass('h-control-44px');
        for (const heading of within(t).getAllByRole('button')) expect(heading).toHaveClass('min-h-control-44px');
        for (const balance of within(t).getAllByRole('link')) expect(balance).toHaveClass('min-h-control-44px');
        expect(within(t).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Account', 'Balance']);
        expect(t.closest('.overflow-auto')).toBeNull();
    });

    it('opens each account\'s register at the date from its balance, a link of its own history entry', async () => {
        const user = userEvent.setup();
        open();
        const t = await table();
        const link = within(t).getByRole('link', { name: usd(98_715) });
        expect(link).toHaveAttribute('href', `/ledgers/${LEDGER}/accounts/acct-retirement?focus=hdr-acct-retirement`);
        expect(within(t).getByRole('link', { name: usd(1_180) }))
            .toHaveAttribute('href', `/ledgers/${LEDGER}/accounts/${CLUB_TREASURY}?focus=hdr-${CLUB_TREASURY}`);
        await user.click(link);
        expect(await screen.findByText('Register page')).toBeInTheDocument();
    });

    it('opens a balance that is the opening balance at the register\'s start', async () => {
        const at = balancesAt();
        open({
            ...at,
            groups: at.groups.map((g) => ({
                ...g, accounts: g.accounts.map((a) => (a.accountId === 'acct-savings' ? { ...a, lastHeaderId: null } : a)),
            })),
        });
        const t = await table();
        expect(within(t).getByRole('link', { name: usd(17_925.75) })).toHaveAttribute('href', `/ledgers/${LEDGER}/accounts/acct-savings?focus=start`);
    });

    it('has no hover hint: nothing outlines a balance or says where it opens beside it', async () => {
        const user = userEvent.setup();
        open();
        const t = await table();
        const link = within(t).getByRole('link', { name: usd(98_715) });
        await user.hover(link);
        // Anchored on the link found above, hovered: no tooltip, and none described by it.
        expect(screen.queryByRole('tooltip')).toBeNull();
        expect(link).not.toHaveAttribute('aria-describedby');
    });

    it('folds a type to its subtotal with its heading, a 44px button', async () => {
        const user = userEvent.setup();
        open();
        const t = await table();
        const banking = within(t).getByRole('button', { name: 'Banking' });
        expect(banking).toHaveClass('min-h-control-44px');
        await user.click(banking);
        expect(within(t).queryByText('Joint Savings')).toBeNull();
        expect(within(t).getByRole('button', { name: 'Banking' })).toHaveAttribute('aria-expanded', 'false');
        expect(within(t).getByText(usd(23_007.90))).toBeInTheDocument();
        await user.click(within(t).getByRole('button', { name: 'Banking' }));
        expect(within(t).getByText('Joint Savings')).toBeInTheDocument();
    });

    it('marks an account net worth leaves out, and its balance in the muted colour', async () => {
        open();
        const t = await table();
        const club = within(t).getByRole('row', { name: /Club Treasury/ });
        expect(within(club).getByText('Not in net worth')).toBeInTheDocument();
        expect(within(club).getByRole('link', { name: usd(1_180) }).closest('td')).toHaveClass('text-text-muted');
    });

    it('colours no figure: a balance that is owed prints its minus sign and nothing else, as the desktop does', async () => {
        open();
        const t = await table();
        // Anchored on the negative balance found, which the desktop prints plain.
        expect(within(t).getByRole('link', { name: usd(-845.30) })).toBeInTheDocument();
        expect(t.querySelectorAll('[class*="text-state-danger"]')).toHaveLength(0);
        expect(t.querySelectorAll('[class*="text-state-success"]')).toHaveLength(0);
    });

    it('marks a closed account that held a balance, and says no rate for a figure that needs a missing one', async () => {
        const missing = { fromCurrency: 'CAD', toCurrency: 'USD', date: '2026-10-31', reason: 'rate_unavailable' as const };
        const result = balancesAt();
        result.groups[0]!.accounts.push(row({ accountId: 'acct-old', name: 'Old Savings', accountType: 'bank', balance: 12.5, isActive: false }));
        result.netWorth = null;
        result.rateUnavailable = [missing];
        open(result);
        const t = await table();
        expect(within(t).getByRole('row', { name: /Old Savings/ })).toHaveTextContent('Old Savingsinactive');
        expect(within(within(t).getByRole('row', { name: /^Net worth/ })).getByText('no rate'))
            .toHaveAttribute('title', 'No CAD to USD rate for Oct 31, 2026.');
    });

    it('groups by folder, naming the folders in the note', async () => {
        open(balancesAt('2026-11-28', {
            grouping: 'Folder',
            groups: [
                {
                    key: 'f-1', folderPath: ['Household', 'Everyday'], subtotal: 4_218.40, rateUnavailable: [],
                    accounts: [row({ accountId: 'acct-checking', name: 'Everyday Checking', accountType: 'bank', balance: 4_218.40 })],
                },
                {
                    key: null, folderPath: null, subtotal: 1_240, rateUnavailable: [],
                    accounts: [row({ accountId: CLUB_TREASURY, name: 'Club Treasury', accountType: 'bank', balance: 1_240, countsInNetWorth: false })],
                },
            ],
            netWorth: 4_218.40, groupsTotal: 5_458.40,
            excludedAccounts: [{ accountId: CLUB_TREASURY, name: 'Club Treasury', balance: 1_240 }],
        }), 'kind=balances&grouping=Folder&asOf=Today');
        const t = await table();
        expect(within(t).getByRole('button', { name: 'Household / Everyday' })).toBeInTheDocument();
        expect(within(t).getByRole('button', { name: 'Not in a folder' })).toBeInTheDocument();
        expect(screen.getByText(`Club Treasury (${usd(1_240)}) is not counted in net worth, so the folder totals add up to ${usd(5_458.40)}.`))
            .toBeInTheDocument();
    });
});

describe('what it found', () => {
    it('says when no account held a balance, naming the day', async () => {
        open({ ...balancesAt(), groups: [], netWorth: 0, groupsTotal: 0, excludedAccounts: [] });
        expect(await screen.findByText('No account held a balance on 2026-10-31.')).toBeInTheDocument();
        expect(screen.queryByRole('table', { name: 'Account balances' })).toBeNull();
    });

    it('says a failure with Try again', async () => {
        const user = userEvent.setup();
        let fail = true;
        const { stub } = renderView(BalancesPhone, LAST_MONTH, {
            balances: () => (fail ? new Response(JSON.stringify({ detail: 'It broke.' }), { status: 500 }) : balancesAt()),
        });
        await screen.findByRole('alert');
        fail = false;
        await user.click(screen.getByRole('button', { name: 'Try again' }));
        await table();
        expect(stub.callsTo('GET', /\/reports\/balances$/).length).toBeGreaterThanOrEqual(2);
    });
});

describe('accounts in two currencies', () => {
    const missingSum = 1_000.5 + 50_000;
    const mixed = (): BalancesResult => ({
        ...balancesAt(),
        groups: [{
            key: 'bank', folderPath: null, subtotal: 1_234.56, rateUnavailable: [],
            accounts: [
                row({ accountId: 'acct-e', name: 'Savings E', accountType: 'bank', balance: 1_000.5, currencyCode: 'EUR' }),
                row({ accountId: 'acct-f', name: 'Savings F', accountType: 'bank', balance: 50_000, currencyCode: 'JPY' }),
            ],
        }],
        netWorth: 1_234.56, groupsTotal: 1_234.56, excludedAccounts: [],
    });

    it('prints each balance in its own currency at that currency\'s places, and the totals as the server sent them', async () => {
        open(mixed());
        const t = await table();
        expect(within(within(t).getByRole('row', { name: /Savings E/ })).getByRole('link', { name: named('€1,000.50') })).toBeInTheDocument();
        expect(within(within(t).getByRole('row', { name: /Savings F/ })).getByRole('link', { name: named('¥50,000') })).toBeInTheDocument();
        expect(within(within(t).getByRole('row', { name: /^Banking/ })).getByText(usd(1_234.56))).toBeInTheDocument();
        expect(within(within(t).getByRole('row', { name: /^Net worth/ })).getByText(usd(1_234.56))).toBeInTheDocument();
    });

    it('adds nothing across currencies: no figure is the sum of the two balances', async () => {
        open(mixed());
        const t = await table();
        for (const total of [missingSum, 51_000, 51_000.5]) {
            expect(within(t).queryByText(new RegExp(total.toLocaleString('en-US', { minimumFractionDigits: 0 }).replace('.', '\\.')))).toBeNull();
        }
        // Anchored on the figures found above.
        expect(within(t).getAllByRole('link')).toHaveLength(2);
    });
});

describe('every figure over the boundary positions', () => {
    const CASES = POSITIONS.flatMap((position) => (Object.keys(SHAPE_CURRENCIES) as ShapeCurrency[]).map((currency) => ({
        position, currency, places: SHAPE_CURRENCIES[currency],
    })));

    it.each(CASES)('prints $position.name in $currency to the currency\'s places', async ({ position, currency, places }) => {
        const amount = Number(basisText(position, places));
        const expected = spaced(new Intl.NumberFormat('en-US', {
            style: 'currency', currency, minimumFractionDigits: places, maximumFractionDigits: places,
        }).format(amount));
        open({
            ...balancesAt(),
            currencyCode: currency,
            groups: [{
                key: 'bank', folderPath: null, subtotal: amount, rateUnavailable: [],
                accounts: [row({ accountId: 'acct-e', name: 'Savings E', accountType: 'bank', balance: amount, currencyCode: currency })],
            }],
            netWorth: amount, groupsTotal: amount, excludedAccounts: [],
        });
        const t = await table();
        expect(within(within(t).getByRole('row', { name: /Savings E/ })).getByRole('link', { name: named(expected) })).toBeInTheDocument();
        for (const name of [/^Banking/, /^Net worth/]) {
            expect(spaced(within(t).getByRole('row', { name }).textContent ?? '')).toContain(expected);
        }
    });
});
