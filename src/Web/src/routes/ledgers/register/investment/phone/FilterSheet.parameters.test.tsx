import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type { RegisterFilterArgs } from '@/lib/api/register';
import { POSITIONS, SHAPE_CURRENCIES, type ShapeCurrency } from '@/lib/boundaryTestFixtures';
import { roundToMinorUnits } from '@/lib/money';
import type { AccountSummary, SecuritySummary, TagDto } from '@/lib/types';

import { FilterSheet } from './FilterSheet';
import { SortSheet } from './ViewSheets';

/**
 * The Filter and Sort sheets' parameters (prerequisite 4 of the bank phone). With none passed they
 * are the investment register's (InvestmentRegisterPhone.filterLists.test.tsx is the guard); these
 * tests cover what a bank register and a category's register pass. Synthetic names and figures only.
 */

const LEDGER = '00000000-0000-0000-0000-000000000010';

const account = (over: Partial<AccountSummary> & { id: string; name: string }): AccountSummary => ({
    ledgerId: LEDGER, parentId: null, accountType: 'bank', categoryKind: null, currencyCode: 'USD',
    isActive: true, isSystem: false, feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null,
    version: 1, isTradeCommission: false, ...over,
});

const ACCOUNTS: AccountSummary[] = [
    account({ id: 'a-1', name: 'Checking A' }),
    account({ id: 'a-2', name: 'Savings A', accountType: 'bank' }),
    account({ id: 'a-3', name: 'Card B', accountType: 'credit_card', isActive: false }),
    account({ id: 'c-1', name: 'Food', accountType: 'category', categoryKind: 'expense' }),
    account({ id: 'c-2', name: 'Groceries', accountType: 'category', categoryKind: 'expense', parentId: 'c-1' }),
    account({ id: 'c-3', name: 'Retired', accountType: 'category', categoryKind: 'expense', isActive: false }),
];
const TAGS: TagDto[] = [{ id: 't-1', name: 'Tag One', color: null } as TagDto];
const SECURITIES: SecuritySummary[] = [{ id: 'sec-1', ticker: 'IDX', name: 'Index Fund' } as SecuritySummary];

type Props = Partial<Parameters<typeof FilterSheet>[0]>;

/** The sheet over a held filter, as the register holds it; `seen` is the latest filter it reported. */
function mount(props: Props = {}, start: RegisterFilterArgs = {}) {
    const seen: { latest: RegisterFilterArgs } = { latest: start };
    function Host() {
        const [filter, setFilter] = useState<RegisterFilterArgs>(start);
        return (
            <FilterSheet
                filter={filter}
                onChange={(next) => { seen.latest = next; setFilter(next); }}
                accounts={ACCOUNTS}
                tags={TAGS}
                currency="USD"
                resultCount={null}
                onClose={() => {}}
                {...props}
            />
        );
    }
    render(<Host />);
    return seen;
}

const sheet = () => screen.getByRole('dialog', { name: /^Filter/ });

describe('FilterSheet on a register that faces categories (the default)', () => {
    it('names the counterparty a Category, ticks "Show inactive categories", and offers Securities when given', () => {
        mount({ securities: SECURITIES });

        const first = within(sheet());
        expect(first.getByText('Category')).toBeTruthy();
        expect(first.getByRole('button', { name: 'Categories' })).toBeTruthy();
        expect(first.getByRole('checkbox', { name: 'Show inactive categories' })).toBeChecked();
        expect(first.getByRole('button', { name: 'Securities' })).toBeTruthy();
    });
});

describe('FilterSheet on a register with no security leg', () => {
    it('draws no Securities row when no securities are passed', () => {
        mount();

        const first = within(sheet());
        expect(first.queryByRole('button', { name: 'Securities' })).toBeNull();
        expect(first.queryByText('Securities')).toBeNull();
        // Everything else the Filter has is still there.
        expect(first.getByRole('button', { name: 'Tags' })).toBeTruthy();
        expect(first.getByText('Date from')).toBeTruthy();
        expect(first.getByText('Amount max')).toBeTruthy();
    });

    it('still draws the row, empty, for a register whose securities list is empty', () => {
        mount({ securities: [] });

        expect(within(sheet()).getByRole('button', { name: 'Securities' })).toBeTruthy();
    });

    it('draws no Securities pills either, though a security id is somehow in the filter', () => {
        mount({}, { securityIds: ['sec-1'] });

        // Anchored on a field that is there, so the absence below is not an empty render.
        expect(within(sheet()).getByText('Date from')).toBeTruthy();
        expect(screen.queryByRole('list', { name: 'Securities' })).toBeNull();
    });
});

describe('FilterSheet on a category register (a register that faces accounts)', () => {
    const open = async () => {
        await userEvent.click(within(sheet()).getByRole('button', { name: 'Accounts' }));
        return screen.findByRole('dialog', { name: 'Accounts' });
    };

    it('names the counterparty an Account and ticks "Show closed accounts", not categories', () => {
        mount({ counterpartyKind: 'account', currency: null });

        const first = within(sheet());
        expect(first.getByText('Account')).toBeTruthy();
        expect(first.getByRole('button', { name: 'Accounts' })).toBeTruthy();
        expect(first.getByRole('checkbox', { name: 'Show closed accounts' })).toBeChecked();
        expect(first.queryByRole('checkbox', { name: 'Show inactive categories' })).toBeNull();
        expect(first.queryByRole('button', { name: 'Categories' })).toBeNull();
    });

    it('lists the ledger\'s money accounts, closed ones marked, and never a category', async () => {
        mount({ counterpartyKind: 'account', currency: null });
        const list = within(await open());

        for (const name of ['Checking A', 'Savings A', 'Card B']) {
            expect(list.getByRole('checkbox', { name: new RegExp(name) })).toBeTruthy();
        }
        expect(list.getByRole('checkbox', { name: /Card B/ })).toHaveAccessibleName(/Closed/);
        for (const name of ['Food', 'Groceries', 'Retired']) {
            expect(list.queryByRole('checkbox', { name: new RegExp(name) })).toBeNull();
        }
    });

    it('hides the closed accounts when "Show closed accounts" is untied, on the first page', async () => {
        mount({ counterpartyKind: 'account', currency: null });
        await userEvent.click(within(sheet()).getByRole('checkbox', { name: 'Show closed accounts' }));
        const list = within(await open());

        expect(list.getByRole('checkbox', { name: /Checking A/ })).toBeTruthy();
        expect(list.queryByRole('checkbox', { name: /Card B/ })).toBeNull();
    });

    it('filters by the account picked, names it as a pill, and removes it from the pill', async () => {
        const seen = mount({ counterpartyKind: 'account', currency: null });
        const page = await open();
        await userEvent.click(within(page).getByRole('checkbox', { name: /Savings A/ }));
        // The filter holds the other leg's account id in the field it always did.
        expect(seen.latest).toEqual({ categoryIds: ['a-2'] });
        await userEvent.click(within(page).getByRole('button', { name: 'Done' }));

        const pills = within(sheet()).getByRole('list', { name: 'Account' });
        expect(within(pills).getByText('Savings A')).toBeTruthy();
        await userEvent.click(within(pills).getByRole('button'));
        expect(seen.latest.categoryIds).toBeUndefined();
    });

    it('names an id the list no longer holds "Unknown account"', () => {
        mount({ counterpartyKind: 'account', currency: null }, { categoryIds: ['gone'] });

        expect(within(within(sheet()).getByRole('list', { name: 'Account' })).getByText('Unknown account')).toBeTruthy();
    });
});

describe('FilterSheet\'s amount fields', () => {
    const symbolOf = (label: string) =>
        within(sheet()).getByText(label).closest('label')!.querySelector('[data-money-affix]');
    const CURRENCIES = Object.keys(SHAPE_CURRENCIES) as ShapeCurrency[];
    const MATRIX = POSITIONS.flatMap((p) => CURRENCIES.map((c) => [`${p.name} in ${c}`, p, c] as const));

    it('shows the account\'s currency symbol on an account register', () => {
        mount({ currency: 'USD' });

        expect(symbolOf('Amount min')).not.toBeNull();
        expect(symbolOf('Amount max')).not.toBeNull();
    });

    it('shows no symbol on a category register, whose rows can be in different currencies', () => {
        mount({ counterpartyKind: 'account', currency: null });

        expect(symbolOf('Amount min')).toBeNull();
        expect(symbolOf('Amount max')).toBeNull();
    });

    it.each(MATRIX)('rounds a typed bound at the currency\'s places, and not at all with none: %s', async (_, p, currency) => {
        const exact = Number(p.quantity) * Number(p.buyPrice);
        const typed = String(exact);
        const seen = mount({ currency });

        const min = within(sheet()).getByLabelText(/^Amount min/);
        await userEvent.type(min, typed);
        await userEvent.tab();
        expect(seen.latest.amountMin).toBe(roundToMinorUnits(exact, currency));
    });

    it.each([
        ['JPY', '1234.5', 1235],
        ['USD', '12.345', 12.35],
        ['KWD', '1.2345', 1.235],
    ] as const)('rounds the production shape half away from zero in %s: %s', async (currency, typed, expected) => {
        const seen = mount({ currency });

        await userEvent.type(within(sheet()).getByLabelText(/^Amount max/), typed);
        await userEvent.tab();

        expect(seen.latest.amountMax).toBe(expected);
    });

    it('keeps a bound as typed on a category register, rounding at no places', async () => {
        const seen = mount({ counterpartyKind: 'account', currency: null });

        await userEvent.type(within(sheet()).getByLabelText(/^Amount min/), '12.345');
        await userEvent.tab();

        expect(seen.latest.amountMin).toBe(12.345);
    });
});

describe('SortSheet', () => {
    const labels = () => screen.getAllByRole('radio').map((r) => r.textContent?.replace(/[↑↓]/g, '').trim());

    it('offers every column to an investment register, as it always did', () => {
        render(<SortSheet sort={{ column: 'date', dir: 'desc' }} onPick={() => {}} onClose={() => {}} />);

        expect(labels()).toEqual(['Date', 'Amount', 'Payee', 'Category', 'Security', 'Shares', 'Price', 'Action']);
    });

    it('offers a bank register Date, Amount, Payee and Category only', () => {
        render(<SortSheet sort={{ column: 'date', dir: 'desc' }} investment={false} onPick={() => {}} onClose={() => {}} />);

        expect(labels()).toEqual(['Date', 'Amount', 'Payee', 'Category']);
    });

    it('reads "Account" on a category register, whose counterparties are accounts', () => {
        render(
            <SortSheet
                sort={{ column: 'category', dir: 'asc' }}
                investment={false}
                counterpartyKind="account"
                onPick={() => {}}
                onClose={() => {}}
            />,
        );

        expect(labels()).toEqual(['Date', 'Amount', 'Payee', 'Account']);
        // The wire value is still `category`.
        expect(screen.getByRole('radio', { name: /Account/ })).toBeChecked();
    });

    it('flips the chosen column and starts any other in its natural direction', async () => {
        const onPick = vi.fn();
        render(<SortSheet sort={{ column: 'date', dir: 'desc' }} investment={false} onPick={onPick} onClose={() => {}} />);

        await userEvent.click(screen.getByRole('radio', { name: /Date/ }));
        expect(onPick).toHaveBeenLastCalledWith({ column: 'date', dir: 'asc' });
        await userEvent.click(screen.getByRole('radio', { name: 'Payee' }));
        expect(onPick).toHaveBeenLastCalledWith({ column: 'payee', dir: 'asc' });
    });
});
