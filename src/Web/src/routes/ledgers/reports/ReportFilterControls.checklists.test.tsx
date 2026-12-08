import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useRef, useState } from 'react';

import { stubFetch } from '@/lib/annotations/fetchStub';
import type { AccountSummary } from '@/lib/types';
import type { SecuritySummary } from '@/lib/types/security';
import type { ReportSpec } from '@/types/report';

import { ReportFilterControls, type ReportFilterField } from './ReportFilterControls';

/**
 * The Filter popover's lists (CheckList): a search over checkboxes that stays open,
 * with Select all and Clear for the rows shown. The lists are long on purpose: a
 * hundred accounts with closed ones among them, and payees by the thousand, so the
 * window over the rows is exercised. The spec they write is the one the saved reports and pins
 * already hold. The server is mocked at `fetch`. Every name is invented.
 */

const LEDGER = 'ledger-1';

const account = (id: string, name: string, over: Partial<AccountSummary> = {}): AccountSummary => ({
    id, ledgerId: LEDGER, parentId: null, name, accountType: 'bank', categoryKind: null, currencyCode: 'USD',
    isActive: true, isSystem: false, feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null,
    isTradeCommission: false, ...over,
} as AccountSummary);

const pad = (n: number, width = 3) => String(n).padStart(width, '0');
const accountId = (n: number) => `acct-${pad(n)}`;
/** Every fourth account is closed: 25 closed, 75 open. */
const isClosed = (n: number) => n % 4 === 0;

const HOUSING = 'cat-housing';
const UTILITIES = 'cat-utilities';
const DINING = 'cat-dining';
const ARCHIVED = 'cat-archived';
const ACCOUNTS: AccountSummary[] = [
    ...Array.from({ length: 100 }, (_, i) => account(accountId(i + 1), `Account ${pad(i + 1)}`, {
        isActive: !isClosed(i + 1), accountType: i < 50 ? 'bank' : 'credit_card',
    })),
    account('acct-holdings', 'Holdings', { accountType: 'investment', isSystem: true }),
    account(HOUSING, 'Housing', { accountType: 'category', categoryKind: 'expense' }),
    account(UTILITIES, 'Utilities', { accountType: 'category', categoryKind: 'expense', parentId: HOUSING }),
    account(DINING, 'Dining', { accountType: 'category', categoryKind: 'expense' }),
    account(ARCHIVED, 'Archived', { accountType: 'category', categoryKind: 'expense', isActive: false }),
];

const PAYEE_COUNT = 2200;
const payeeName = (n: number) => `Payee ${pad(n, 4)}`;
const PAYEES = Array.from({ length: PAYEE_COUNT }, (_, i) => ({
    name: payeeName(i + 1), count: PAYEE_COUNT - i, lastUsedAt: '2026-03-01T00:00:00Z',
}));
const TAGS = [
    { id: 'tag-trips', name: 'Trips', color: null, usageCount: 3, transactionCount: 3 },
    { id: 'tag-work', name: 'Work', color: null, usageCount: 1, transactionCount: 1 },
];
const security = (id: string, name: string, ticker: string | null): SecuritySummary => ({
    id, ticker, cusip: null, name, assetClass: null, exchange: null, isActive: true, totalQuantity: 1,
    latestPrice: null, latestPriceAsOf: null, priceCurrencyCode: 'USD', shareDecimals: 4,
});
const SECURITIES = [security('sec-a', 'Alpha Index', 'ALPH'), security('sec-b', 'Beta Stock', 'BETA'), security('sec-c', 'Gamma Bond', null)];

const BASE: ReportSpec = {
    measure: 'Spending', groupBy: 'Category', bucket: 'Month', dateMode: 'Sliding', windowCount: 12, windowUnit: 'Month',
    windowAlign: true,
};

afterEach(() => {
    vi.unstubAllGlobals();
});

function Harness({ initial, fields, onSpec }: {
    initial: ReportSpec;
    fields?: readonly ReportFilterField[];
    onSpec: (spec: ReportSpec) => void;
}) {
    const [spec, setSpec] = useState(initial);
    const toggleRef = useRef<HTMLButtonElement>(null);
    return (
        <ReportFilterControls
            ledgerId={LEDGER}
            spec={spec}
            onChange={(p) => setSpec((s) => {
                const next = { ...s, ...p };
                onSpec(next);
                return next;
            })}
            accounts={ACCOUNTS}
            amountCurrency="USD"
            severalCurrencies={false}
            toggleRef={toggleRef}
            fields={fields}
        />
    );
}

/** The popover open on the ledger above, and the specs it has written so far. */
async function openFilter(initial: ReportSpec = BASE, fields?: readonly ReportFilterField[]) {
    stubFetch()
        .on('GET', /\/securities$/, SECURITIES)
        .on('GET', /\/tags$/, TAGS)
        .on('GET', /\/payees$/, PAYEES);
    const specs: ReportSpec[] = [];
    const user = userEvent.setup();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={qc}><Harness initial={initial} fields={fields} onSpec={(s) => specs.push(s)} /></QueryClientProvider>);
    await user.click(screen.getByRole('button', { name: /^Filter/ }));
    return { user, specs, popover: screen.getByRole('group', { name: 'Filters' }) };
}

/** The names of the rows a list shows (a host's own checkbox, "Show …", is no row). */
const rowsOf = (list: HTMLElement) => within(list).queryAllByRole('checkbox')
    .filter((c) => c.hasAttribute('data-option-id'))
    .map((c) => c.getAttribute('aria-label'));

describe('the Accounts list', () => {
    it('lists the real accounts under their type, closed ones too and marked, with Show closed accounts ticked', async () => {
        const { user, popover } = await openFilter(BASE, ['accounts']);

        await user.click(within(popover).getByRole('searchbox', { name: 'Search accounts' }));
        const list = within(popover).getByRole('group', { name: 'Accounts' });

        expect(within(list).getByRole('status')).toHaveTextContent('100 shown');
        expect(within(popover).getByRole('checkbox', { name: 'Show closed accounts' })).toBeChecked();
        // Not the categories, not the system's Holdings.
        await user.type(within(popover).getByRole('searchbox', { name: 'Search accounts' }), 'Holdings');
        expect(within(list).getByRole('status')).toHaveTextContent('0 shown');
        await user.clear(within(popover).getByRole('searchbox', { name: 'Search accounts' }));
        expect(within(list).getByText('Bank')).toBeInTheDocument();
        expect(within(list).getByRole('checkbox', { name: 'Account 004' })).toHaveAccessibleDescription('Closed');
        expect(within(list).getByRole('checkbox', { name: 'Account 001' })).not.toHaveAccessibleDescription();
    });

    it('hides the closed accounts when Show closed accounts is unticked, and Select all then ticks the open ones only', async () => {
        const { user, specs, popover } = await openFilter(BASE, ['accounts']);
        await user.click(within(popover).getByRole('searchbox', { name: 'Search accounts' }));
        const list = within(popover).getByRole('group', { name: 'Accounts' });

        await user.click(within(popover).getByRole('checkbox', { name: 'Show closed accounts' }));
        expect(within(list).getByRole('status')).toHaveTextContent('75 shown');
        expect(within(list).queryByRole('checkbox', { name: 'Account 004' })).toBeNull();
        await user.click(within(list).getByRole('button', { name: 'Select all' }));

        const open = Array.from({ length: 100 }, (_, i) => i + 1).filter((n) => !isClosed(n)).map(accountId);
        expect(new Set(specs.at(-1)!.accountIds)).toEqual(new Set(open));
        expect(specs.at(-1)!.accountIds).toHaveLength(75);

        // Showing them again lists the closed ones, none of them ticked.
        await user.click(within(popover).getByRole('checkbox', { name: 'Show closed accounts' }));
        expect(within(list).getByRole('checkbox', { name: 'Account 004' })).not.toBeChecked();
        expect(within(list).getByRole('checkbox', { name: 'Account 001' })).toBeChecked();
    });

    it('keeps a selected closed account in the list, ticked and removable, while closed ones are hidden', async () => {
        const closed = accountId(8);
        const { user, specs, popover } = await openFilter({ ...BASE, accountIds: [closed, accountId(1)] }, ['accounts']);
        await user.click(within(popover).getByRole('searchbox', { name: 'Search accounts' }));
        const list = within(popover).getByRole('group', { name: 'Accounts' });

        await user.click(within(popover).getByRole('checkbox', { name: 'Show closed accounts' }));

        expect(within(list).getByRole('status')).toHaveTextContent('76 shown');
        expect(within(list).getByRole('checkbox', { name: 'Account 008' })).toBeChecked();
        expect(within(list).queryByRole('checkbox', { name: 'Account 004' })).toBeNull();
        await user.click(within(list).getByRole('checkbox', { name: 'Account 008' }));
        expect(specs.at(-1)!.accountIds).toEqual([accountId(1)]);
        expect(within(list).queryByRole('checkbox', { name: 'Account 008' })).toBeNull();
        expect(within(list).getByRole('status')).toHaveTextContent('75 shown');
    });

    it('Select all, then unticking one, leaves exactly the others', async () => {
        const { user, specs, popover } = await openFilter(BASE, ['accounts']);
        await user.click(within(popover).getByRole('searchbox', { name: 'Search accounts' }));
        const list = within(popover).getByRole('group', { name: 'Accounts' });

        await user.click(within(list).getByRole('button', { name: 'Select all' }));
        expect(specs.at(-1)!.accountIds).toHaveLength(100);
        await user.click(within(list).getByRole('checkbox', { name: 'Account 001' }));

        const everyOther = Array.from({ length: 99 }, (_, i) => accountId(i + 2));
        expect(new Set(specs.at(-1)!.accountIds)).toEqual(new Set(everyOther));
        expect(specs.at(-1)!.accountIds).toHaveLength(99);
        expect(screen.getByRole('button', { name: 'Filter, 1 on' })).toBeInTheDocument();
    });

    it('Select all acts on the rows a search shows, and Clear on those only', async () => {
        const { user, specs, popover } = await openFilter({ ...BASE, accountIds: [accountId(1)] }, ['accounts']);
        const field = within(popover).getByRole('searchbox', { name: 'Search accounts' });
        await user.type(field, 'Account 05');
        const list = within(popover).getByRole('group', { name: 'Accounts' });
        expect(within(list).getByRole('status')).toHaveTextContent('10 shown');

        await user.click(within(list).getByRole('button', { name: 'Select all' }));
        expect(specs.at(-1)!.accountIds).toEqual([accountId(1), ...Array.from({ length: 10 }, (_, i) => accountId(50 + i))]);

        await user.click(within(list).getByRole('button', { name: 'Clear' }));
        // The account the search hides stays selected.
        expect(specs.at(-1)!.accountIds).toEqual([accountId(1)]);
    });
});

describe('the Payees list', () => {
    it('lists "(no payee)" first and every payee after it, each with its count, however many there are', async () => {
        const { user, popover } = await openFilter(BASE, ['payees']);

        await user.click(within(popover).getByRole('searchbox', { name: 'Search payees' }));
        const list = within(popover).getByRole('group', { name: 'Payees' });

        await waitFor(() => expect(within(list).getByRole('status')).toHaveTextContent('2,201 shown'));
        expect(rowsOf(list).slice(0, 3)).toEqual(['(no payee)', 'Payee 0001', 'Payee 0002']);
        // A screenful is rendered, not two thousand rows.
        expect(within(list).getAllByRole('checkbox').length).toBeLessThan(40);
        expect(within(list).getByRole('checkbox', { name: 'Payee 0001' })).toHaveAccessibleDescription(String(PAYEE_COUNT));
    });

    it('Select all, then unticking one, leaves exactly the others, "(no payee)" among them', async () => {
        const { user, specs, popover } = await openFilter(BASE, ['payees']);
        await user.click(within(popover).getByRole('searchbox', { name: 'Search payees' }));
        const list = within(popover).getByRole('group', { name: 'Payees' });
        await waitFor(() => expect(within(list).getByRole('status')).toHaveTextContent('2,201 shown'));

        await user.click(within(list).getByRole('button', { name: 'Select all' }));
        expect(specs.at(-1)!.payees).toHaveLength(PAYEE_COUNT);
        expect(specs.at(-1)!.noPayee).toBe(true);

        await user.click(within(list).getByRole('checkbox', { name: 'Payee 0001' }));

        const others = PAYEES.slice(1).map((p) => p.name);
        expect(specs.at(-1)!.payees).toEqual(others);
        expect(specs.at(-1)!.payees).toHaveLength(PAYEE_COUNT - 1);
        expect(specs.at(-1)!.noPayee).toBe(true);
        expect(within(popover).getByText('1 filter')).toBeInTheDocument();
    });

    it('Select all takes the payees a search shows and no others; Clear gives them back', async () => {
        const { user, specs, popover } = await openFilter({ ...BASE, payees: [payeeName(2000)] }, ['payees']);
        await user.type(within(popover).getByRole('searchbox', { name: 'Search payees' }), 'Payee 05');
        const list = within(popover).getByRole('group', { name: 'Payees' });
        await waitFor(() => expect(within(list).getByRole('status')).toHaveTextContent('100 shown'));

        await user.click(within(list).getByRole('button', { name: 'Select all' }));
        expect(specs.at(-1)!.payees).toEqual([payeeName(2000), ...Array.from({ length: 100 }, (_, i) => payeeName(500 + i))]);
        expect(specs.at(-1)!.noPayee).toBeUndefined();

        await user.click(within(list).getByRole('button', { name: 'Clear' }));
        expect(specs.at(-1)!.payees).toEqual([payeeName(2000)]);
    });

    it('keeps the spec\'s shape: payee names, and "(no payee)" as noPayee', async () => {
        const { user, specs, popover } = await openFilter(BASE, ['payees']);
        await user.click(within(popover).getByRole('searchbox', { name: 'Search payees' }));
        const list = within(popover).getByRole('group', { name: 'Payees' });
        await user.click(await within(list).findByRole('checkbox', { name: '(no payee)' }));
        await user.click(within(list).getByRole('checkbox', { name: 'Payee 0002' }));

        expect(specs.at(-1)).toMatchObject({ payees: ['Payee 0002'], noPayee: true });
        expect(within(popover).getByRole('list', { name: 'Payees' })).toHaveTextContent('Payee 0002(no payee)');

        await user.click(within(list).getByRole('checkbox', { name: '(no payee)' }));
        expect(specs.at(-1)!.noPayee).toBeUndefined();
        await user.click(within(list).getByRole('checkbox', { name: 'Payee 0002' }));
        expect(specs.at(-1)!.payees).toBeUndefined();
    });
});

describe('the Tags, Categories and Securities lists', () => {
    it('keeps tags by id and Untagged as untagged, and Select all ticks both', async () => {
        const { user, specs, popover } = await openFilter(BASE, ['tags']);
        await user.click(within(popover).getByRole('searchbox', { name: 'Search tags' }));
        const list = within(popover).getByRole('group', { name: 'Tags' });

        await waitFor(() => expect(rowsOf(list)).toEqual(['Untagged', 'Trips', 'Work']));
        await user.click(within(list).getByRole('checkbox', { name: 'Work' }));
        expect(specs.at(-1)).toMatchObject({ tagIds: ['tag-work'], untagged: undefined });

        await user.click(within(list).getByRole('button', { name: 'Select all' }));
        expect(specs.at(-1)).toMatchObject({ tagIds: ['tag-work', 'tag-trips'], untagged: true });
        await user.click(within(list).getByRole('checkbox', { name: 'Untagged' }));
        expect(specs.at(-1)!.untagged).toBeUndefined();
        expect(specs.at(-1)!.tagIds).toEqual(['tag-work', 'tag-trips']);
    });

    it('lists categories by their whole path under their kind, and keeps their ids', async () => {
        const { user, specs, popover } = await openFilter(BASE, ['categories']);
        await user.click(within(popover).getByRole('searchbox', { name: 'Search categories' }));
        const list = within(popover).getByRole('group', { name: 'Categories' });

        expect(within(list).getByText('Expense')).toBeInTheDocument();
        expect(rowsOf(list)).toEqual(['Archived', 'Dining', 'Housing', 'Housing/Utilities']);
        await user.type(within(popover).getByRole('searchbox', { name: 'Search categories' }), 'utilities');
        await user.click(within(list).getByRole('checkbox', { name: 'Housing/Utilities' }));

        expect(specs.at(-1)!.categoryIds).toEqual([UTILITIES]);
        expect(within(popover).getByRole('list', { name: 'Categories · includes subcategories' })).toHaveTextContent('Housing/Utilities');
    });

    it('marks inactive categories, and hides them when Show inactive categories is unticked', async () => {
        const { user, specs, popover } = await openFilter(BASE, ['categories']);
        await user.click(within(popover).getByRole('searchbox', { name: 'Search categories' }));
        const list = within(popover).getByRole('group', { name: 'Categories' });

        expect(within(popover).getByRole('checkbox', { name: 'Show inactive categories' })).toBeChecked();
        expect(within(list).getByRole('checkbox', { name: 'Archived' })).toHaveAccessibleDescription('Inactive');
        expect(within(list).getByRole('checkbox', { name: 'Dining' })).not.toHaveAccessibleDescription();

        await user.click(within(popover).getByRole('checkbox', { name: 'Show inactive categories' }));
        expect(rowsOf(list)).toEqual(['Dining', 'Housing', 'Housing/Utilities']);
        expect(within(list).getByRole('status')).toHaveTextContent('3 shown');
        await user.click(within(list).getByRole('button', { name: 'Select all' }));
        expect(new Set(specs.at(-1)!.categoryIds)).toEqual(new Set([DINING, HOUSING, UTILITIES]));

        // Showing them again lists the inactive one, not ticked.
        await user.click(within(popover).getByRole('checkbox', { name: 'Show inactive categories' }));
        expect(within(list).getByRole('checkbox', { name: 'Archived' })).not.toBeChecked();
    });

    it('keeps a selected inactive category in the list, ticked and removable, while inactive ones are hidden', async () => {
        const { user, specs, popover } = await openFilter({ ...BASE, categoryIds: [ARCHIVED] }, ['categories']);
        await user.click(within(popover).getByRole('searchbox', { name: 'Search categories' }));
        const list = within(popover).getByRole('group', { name: 'Categories' });

        await user.click(within(popover).getByRole('checkbox', { name: 'Show inactive categories' }));
        expect(within(list).getByRole('checkbox', { name: 'Archived' })).toBeChecked();

        await user.click(within(list).getByRole('checkbox', { name: 'Archived' }));
        expect(specs.at(-1)!.categoryIds).toBeUndefined();
        expect(within(list).queryByRole('checkbox', { name: 'Archived' })).toBeNull();
    });

    it('lists securities by name with the ticker beside, finds one by ticker, and Select all ticks them', async () => {
        const { user, specs, popover } = await openFilter(BASE, ['securities']);
        await user.click(within(popover).getByRole('searchbox', { name: 'Search securities' }));
        const list = within(popover).getByRole('group', { name: 'Securities' });

        await waitFor(() => expect(rowsOf(list)).toEqual(['Alpha Index', 'Beta Stock', 'Gamma Bond']));
        expect(within(list).getByRole('checkbox', { name: 'Beta Stock' })).toHaveAccessibleDescription('BETA');
        await user.type(within(popover).getByRole('searchbox', { name: 'Search securities' }), 'beta');
        expect(rowsOf(list)).toEqual(['Beta Stock']);
        await user.clear(within(popover).getByRole('searchbox', { name: 'Search securities' }));
        await user.click(within(list).getByRole('button', { name: 'Select all' }));

        expect(specs.at(-1)!.securityIds).toEqual(['sec-a', 'sec-b', 'sec-c']);
    });
});

describe('the Tax treatment checkboxes', () => {
    it('get Select all, which ticks all five as a list, and Clear, which is no filter', async () => {
        const { user, specs, popover } = await openFilter(BASE, ['taxTreatments']);
        const group = within(popover).getByRole('group', { name: 'Tax treatment' });

        await user.click(within(group).getByRole('button', { name: 'Select all' }));
        expect(specs.at(-1)!.taxTreatments).toEqual(['Taxable', 'TaxDeferred', 'TaxFree', 'Other', 'NotSet']);
        expect(within(group).getAllByRole('checkbox').every((c) => (c as HTMLInputElement).checked)).toBe(true);
        expect(within(popover).getByText('1 filter')).toBeInTheDocument();

        await user.click(within(group).getByRole('checkbox', { name: 'Other' }));
        expect(specs.at(-1)!.taxTreatments).toEqual(['Taxable', 'TaxDeferred', 'TaxFree', 'NotSet']);

        await user.click(within(group).getByRole('button', { name: 'Clear' }));
        expect(specs.at(-1)!.taxTreatments).toBeUndefined();
        expect(within(popover).getByText('No filters')).toBeInTheDocument();
    });
});
