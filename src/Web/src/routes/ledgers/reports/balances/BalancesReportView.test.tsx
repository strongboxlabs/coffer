import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type { StubbedCall } from '@/lib/annotations/fetchStub';
import { formatCurrency } from '@/lib/money';
import type { BalancesResult } from '@/types/report';

import { account, renderReportView } from '../netWorth/viewTestHarness';
import { balancesAt, CLUB_TREASURY, row } from './balancesTestFixtures';
import { balancesTableCsv } from './balancesModel';

// The Account balances report (ADR-0118 D5) through the real view, the server mocked
// at fetch with the server's wire shape. Every name and figure is invented. Today is
// 2026-11-28.

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 10, 28, 15, 0, 0));
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

const usd = (n: number) => formatCurrency(n, 'USD');
const LAST_MONTH = 'kind=balances&asOf=EndOfLastMonth&grouping=Type';
const ACCOUNTS = [account({ id: 'acct-checking', name: 'Everyday Checking', accountType: 'bank' })];

function open(search = LAST_MONTH, answer: BalancesResult | ((call: StubbedCall) => BalancesResult) = balancesAt()) {
    const { stub } = renderReportView(search, ACCOUNTS);
    stub.on('GET', /\/reports\/balances$/, answer);
    return stub;
}

const table = () => screen.findByRole('table', { name: 'Account balances' });

describe('Account balances', () => {
    it('keeps its notes directly under the table, whose box does not stretch to the page foot', async () => {
        open();
        const box = (await table()).closest('.overflow-auto')!;
        expect(box).not.toBeNull();
        expect(box).not.toHaveClass('flex-1');
    });

    it('asks for the as-of and the grouping by name, and says what it is', async () => {
        const stub = open();
        await table();
        const asked = stub.callsTo('GET', /\/reports\/balances$/).at(-1)!.search;
        expect(asked.get('asOf')).toBe('EndOfLastMonth');
        expect(asked.get('grouping')).toBe('Type');
        expect(asked.get('today')).toBe('2026-11-28');
        expect(screen.getByText('Account balances · by type · as of end of last month (2026-10-31)')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'As of: End of last month' })).toBeInTheDocument();
        expect(screen.getByLabelText('Group by')).toHaveValue('Type');
    });

    it('lists every account under its type with the type\'s subtotal, net worth last', async () => {
        open();
        const t = await table();
        const rows = within(t).getAllByRole('row').slice(1).map((r) => r.textContent);
        expect(rows).toEqual([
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

    it('opens each account\'s register at the date from its balance', async () => {
        open();
        const t = await table();
        const link = within(t).getByRole('link', { name: usd(98_715) });
        expect(link).toHaveAttribute('href', '/ledgers/ledger-1/accounts/acct-retirement?focus=hdr-acct-retirement');
        expect(within(t).getByRole('link', { name: usd(1_180) })).toHaveAttribute('href', `/ledgers/ledger-1/accounts/${CLUB_TREASURY}?focus=hdr-${CLUB_TREASURY}`);
    });

    it('says where a balance opens while it is pointed at or focused, the balance outlined', async () => {
        open();
        const t = await table();
        const link = within(t).getByRole('link', { name: usd(98_715) });
        expect(screen.queryByRole('tooltip')).toBeNull();
        expect(link).not.toHaveAttribute('title');
        expect(link).toHaveClass('hover:outline-accent', 'focus-visible:outline-accent');

        fireEvent.mouseEnter(link);
        const tip = screen.getByRole('tooltip');
        expect(tip).toHaveTextContent('Open register on 2026-10-31');
        expect(link).toHaveAttribute('aria-describedby', tip.id);
        fireEvent.mouseLeave(link);
        expect(screen.queryByRole('tooltip')).toBeNull();

        fireEvent.focus(link);
        expect(screen.getByRole('tooltip')).toHaveTextContent('Open register on 2026-10-31');
        fireEvent.blur(link);
        expect(screen.queryByRole('tooltip')).toBeNull();
    });

    it('sets the "Not in net worth" mark on a ground that shows on the page in every theme', async () => {
        open();
        const t = await table();
        const club = within(t).getByRole('row', { name: /Club Treasury/ });
        // The neutral chip's ground is the dark page's own colour; the hover ground is not.
        expect(within(club).getByText('Not in net worth')).toHaveClass('bg-surface-hover');
    });

    it('keeps the fold arrows off paper', async () => {
        open();
        const t = await table();
        const arrow = within(t).getByRole('button', { name: 'Banking' }).querySelector('svg')!;
        expect(arrow).toHaveAttribute('data-print', 'hide');
    });

    it('opens a balance that is the opening balance at the register\'s start (ADR-0118 D4)', async () => {
        const at = balancesAt();
        const opening = at.groups.map((g) => ({
            ...g,
            accounts: g.accounts.map((a) => (a.accountId === 'acct-savings' ? { ...a, lastHeaderId: null } : a)),
        }));
        open(LAST_MONTH, { ...at, groups: opening });
        const t = await table();
        expect(within(t).getByRole('link', { name: usd(17_925.75) }))
            .toHaveAttribute('href', '/ledgers/ledger-1/accounts/acct-savings?focus=start');
    });

    it('folds a type to its subtotal', async () => {
        open();
        const t = await table();
        await userEvent.setup().click(within(t).getByRole('button', { name: 'Banking' }));
        expect(within(t).queryByText('Joint Savings')).toBeNull();
        expect(within(t).getByRole('button', { name: 'Banking' })).toHaveAttribute('aria-expanded', 'false');
        expect(within(t).getByText(usd(23_007.90))).toBeInTheDocument();
    });

    it('marks a closed account it lists for its balance', async () => {
        const result = balancesAt();
        result.groups[0]!.accounts.push(row({ accountId: 'acct-old', name: 'Old Savings', accountType: 'bank', balance: 12.5, isActive: false }));
        open(LAST_MONTH, result);
        const t = await table();
        expect(within(t).getByRole('row', { name: /Old Savings/ })).toHaveTextContent('Old Savingsinactive');
    });

    it('groups by folder: each folder by its path, the accounts in none last, the note naming folder totals', async () => {
        const stub = open('kind=balances&grouping=Folder', balancesAt('2026-11-28', {
            grouping: 'Folder',
            groups: [
                { key: 'f-1', folderPath: ['Household', 'Everyday'], subtotal: 4_218.40, rateUnavailable: [], accounts: [
                    row({ accountId: 'acct-checking', name: 'Everyday Checking', accountType: 'bank', balance: 4_218.40 }),
                ] },
                { key: null, folderPath: null, subtotal: 1_240, rateUnavailable: [], accounts: [
                    row({ accountId: CLUB_TREASURY, name: 'Club Treasury', accountType: 'bank', balance: 1_240, countsInNetWorth: false }),
                ] },
            ],
            netWorth: 4_218.40,
            groupsTotal: 5_458.40,
            excludedAccounts: [{ accountId: CLUB_TREASURY, name: 'Club Treasury', balance: 1_240 }],
        }));
        const t = await table();
        expect(stub.callsTo('GET', /\/reports\/balances$/).at(-1)!.search.get('asOf')).toBe('Today');
        expect(within(t).getAllByRole('columnheader')[0]).toHaveTextContent('Account');
        expect(within(t).getByRole('button', { name: 'Household / Everyday' })).toBeInTheDocument();
        expect(within(t).getByRole('button', { name: 'Not in a folder' })).toBeInTheDocument();
        expect(screen.getByText(`Club Treasury (${usd(1_240)}) is not counted in net worth, so the folder totals add up to ${usd(5_458.40)}.`))
            .toBeInTheDocument();
        expect(screen.getByText('Account balances · by folder · as of today')).toBeInTheDocument();
    });

    it('says "no rate" for a figure that needs a missing rate', async () => {
        const missing = { fromCurrency: 'CAD', toCurrency: 'USD', date: '2026-10-31', reason: 'rate_unavailable' as const };
        const result = balancesAt();
        result.netWorth = null;
        result.rateUnavailable = [missing];
        open(LAST_MONTH, result);
        const t = await table();
        const total = within(t).getByRole('row', { name: /^Net worth/ });
        expect(within(total).getByText('no rate')).toHaveAttribute('title', 'No CAD to USD rate for Oct 31, 2026.');
    });
});

describe('Account balances as CSV', () => {
    it('lists each account under its group, the group\'s subtotal and net worth, as the table does', () => {
        const lines = balancesTableCsv(balancesAt()).trimEnd().split('\r\n');
        expect(lines[0]).toBe('Type,Account,Balance,Currency,In net worth');
        expect(lines[1]).toBe('Banking,Club Treasury,1180.00,USD,No');
        expect(lines[4]).toBe('Banking,Subtotal,23007.90,USD,');
        expect(lines[5]).toBe('Credit cards,Travel Card,-845.30,USD,Yes');
        expect(lines.at(-1)).toBe(',Net worth,323795.13,USD,');
    });
});
