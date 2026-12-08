import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useRef, useState } from 'react';

import { stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import type { AccountSummary } from '@/lib/types';
import type { SecuritySummary } from '@/lib/types/security';
import type { ReportSpec } from '@/types/report';

import { FiltersPrintLine } from './FiltersPrintLine';
import { ReportFilterChips } from './ReportFilterChips';
import { ReportFilterControls, type ReportFilterField } from './ReportFilterControls';
import { activeFilterCount, filterChips, goneFilterMessage, type SpecNames } from './reportFilters';

/**
 * The Filter popover of the balance and investment reports (ADR-0118 D1): only the
 * fields the report reads, the accounts it can cover, a security picker and the five
 * tax treatments; their chips and their line on paper. The server mocked at `fetch`.
 * Every name is invented.
 */

const LEDGER = 'ledger-1';
const BROKERAGE = 'acct-0000-f1';
const RETIREMENT = 'acct-0000-f2';
const CHECKING = 'acct-0000-a1';
const HOLDINGS = 'acct-0000-h1';
const DIVIDENDS = 'cat-0000-d1';
const US_TOTAL = 'sec-0000-a1';
const STOCK_B = 'sec-0000-a5';
const INTERNATIONAL = 'sec-0000-a6';

const account = (id: string, name: string, over: Partial<AccountSummary> = {}): AccountSummary => ({
    id, ledgerId: LEDGER, parentId: null, name, accountType: 'bank', categoryKind: null, currencyCode: 'USD',
    isActive: true, isSystem: false, feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null,
    isTradeCommission: false, ...over,
} as AccountSummary);

const ACCOUNTS: AccountSummary[] = [
    account(CHECKING, 'Everyday Checking'),
    account(BROKERAGE, 'Brokerage', { accountType: 'investment', holdingsAccountId: HOLDINGS }),
    account(RETIREMENT, 'Retirement Account', { accountType: 'investment' }),
    account(HOLDINGS, 'Brokerage Holdings', { accountType: 'investment', isSystem: true }),
    account(DIVIDENDS, 'Dividends', { accountType: 'category', categoryKind: 'income' }),
];

const security = (id: string, name: string, ticker: string | null): SecuritySummary => ({
    id, ticker, cusip: null, name, assetClass: null, exchange: null, isActive: true, totalQuantity: 1,
    latestPrice: null, latestPriceAsOf: null, priceCurrencyCode: 'USD', shareDecimals: 4,
});

const SECURITIES: SecuritySummary[] = [
    security(US_TOTAL, 'US Total Market Index', 'USTM'),
    security(STOCK_B, 'Large-Cap Stock B', 'LCSB'),
    security(INTERNATIONAL, 'International Index', null),
];

const GAINS: ReportSpec = {
    kind: 'gains', measure: 'Spending', groupBy: 'Category', bucket: 'None', dateMode: 'Sliding',
    windowCount: 1, windowUnit: 'Year', windowAlign: true, grouping: 'Security',
};

const GAINS_FIELDS: readonly ReportFilterField[] = ['accounts', 'securities', 'taxTreatments'];

afterEach(() => {
    vi.unstubAllGlobals();
});

function serve(): FetchStub {
    return stubFetch()
        .on('GET', /\/securities$/, SECURITIES)
        .on('GET', /\/tags$/, [])
        .on('GET', /\/payees$/, []);
}

function Harness({ initial, fields, accountScope, names, onSpec }: {
    initial: ReportSpec;
    fields?: readonly ReportFilterField[];
    accountScope?: 'all' | 'real' | 'brokerages';
    names: SpecNames;
    onSpec?: (spec: ReportSpec) => void;
}) {
    const [spec, setSpec] = useState(initial);
    const toggleRef = useRef<HTMLButtonElement>(null);
    const patch = (p: Partial<ReportSpec>) => setSpec((s) => {
        const next = { ...s, ...p };
        onSpec?.(next);
        return next;
    });
    return (
        <>
            <div className="flex items-center gap-1.5">
                <ReportFilterControls
                    ledgerId={LEDGER}
                    spec={spec}
                    onChange={patch}
                    accounts={ACCOUNTS}
                    amountCurrency="USD"
                    severalCurrencies={false}
                    toggleRef={toggleRef}
                    fields={fields}
                    accountScope={accountScope}
                />
                <ReportFilterChips spec={spec} names={names} onChange={patch} fallbackFocusRef={toggleRef} />
            </div>
            <FiltersPrintLine spec={spec} names={names} />
        </>
    );
}

function renderHarness(props: Parameters<typeof Harness>[0]) {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={qc}><Harness {...props} /></QueryClientProvider>);
}

const NAMES: SpecNames = { accounts: ACCOUNTS, securities: SECURITIES };
const popover = () => screen.getByRole('group', { name: 'Filters' });
const captions = () => [...popover().querySelectorAll('span, legend')]
    .filter((el) => el.className.includes('uppercase'))
    .map((el) => el.textContent);

describe('the Filter popover of a report of its own kind', () => {
    it('shows only the fields the report reads, securities and tax treatments after the accounts', async () => {
        serve();
        const user = userEvent.setup();
        renderHarness({ initial: GAINS, fields: GAINS_FIELDS, accountScope: 'brokerages', names: NAMES });

        await user.click(screen.getByRole('button', { name: 'Filter' }));

        expect(captions()).toEqual(['Accounts', 'Securities', 'Tax treatment']);
        expect(within(popover()).getByRole('searchbox', { name: 'Search accounts' })).toBeInTheDocument();
        expect(within(popover()).getByRole('searchbox', { name: 'Search securities' })).toHaveAttribute('placeholder', 'Search securities…');
        expect(within(popover()).queryByLabelText('Text')).toBeNull();
        expect(within(popover()).queryByRole('searchbox', { name: 'Search payees' })).toBeNull();
        expect(within(popover()).getByText('No filters')).toBeInTheDocument();
    });

    it('reads neither tags nor payees when it has no field for them', async () => {
        const stub = serve();
        const user = userEvent.setup();
        renderHarness({ initial: GAINS, fields: GAINS_FIELDS, names: NAMES });

        await user.click(screen.getByRole('button', { name: 'Filter' }));
        await within(popover()).findByRole('searchbox', { name: 'Search securities' });

        expect(stub.callsTo('GET', /\/tags$/)).toHaveLength(0);
        expect(stub.callsTo('GET', /\/payees$/)).toHaveLength(0);
    });

    it('keeps PR 1\'s fields when it is given none', async () => {
        serve();
        const user = userEvent.setup();
        renderHarness({
            initial: { measure: 'Spending', groupBy: 'Category', bucket: 'Month', dateMode: 'Sliding' }, names: NAMES,
        });

        await user.click(screen.getByRole('button', { name: 'Filter' }));

        expect(captions()).toEqual([
            'Accounts', 'Categories · includes subcategories', 'Payees', 'Tags', 'Amount min', 'Amount max', 'Text', 'Cleared',
        ]);
    });

    it('offers only the brokerages when the report covers investment accounts', async () => {
        serve();
        const user = userEvent.setup();
        renderHarness({ initial: GAINS, fields: GAINS_FIELDS, accountScope: 'brokerages', names: NAMES });

        await user.click(screen.getByRole('button', { name: 'Filter' }));
        await user.click(within(popover()).getByRole('searchbox', { name: 'Search accounts' }));

        expect(screen.getByRole('checkbox', { name: 'Brokerage' })).toBeInTheDocument();
        expect(screen.getByRole('checkbox', { name: 'Retirement Account' })).toBeInTheDocument();
        expect(screen.queryByRole('checkbox', { name: /Everyday Checking/ })).toBeNull();
        expect(screen.queryByRole('checkbox', { name: /Holdings/ })).toBeNull();
        expect(screen.queryByRole('checkbox', { name: /Dividends/ })).toBeNull();
    });

    it('offers every real account, and no category or Holdings, for the balance reports', async () => {
        serve();
        const user = userEvent.setup();
        renderHarness({
            initial: { ...GAINS, kind: 'balances', grouping: 'Type' }, fields: ['accounts'], accountScope: 'real', names: NAMES,
        });

        await user.click(screen.getByRole('button', { name: 'Filter' }));
        await user.click(within(popover()).getByRole('searchbox', { name: 'Search accounts' }));

        expect(screen.getByRole('checkbox', { name: 'Everyday Checking' })).toBeInTheDocument();
        expect(screen.getByRole('checkbox', { name: 'Brokerage' })).toBeInTheDocument();
        expect(screen.queryByRole('checkbox', { name: /Holdings/ })).toBeNull();
        expect(screen.queryByRole('checkbox', { name: /Dividends/ })).toBeNull();
    });

    it('adds a security by name or ticker, says it as a chip and on paper, and removes it', async () => {
        serve();
        const specs: ReportSpec[] = [];
        const user = userEvent.setup();
        renderHarness({ initial: GAINS, fields: GAINS_FIELDS, names: NAMES, onSpec: (s) => specs.push(s) });

        await user.click(screen.getByRole('button', { name: 'Filter' }));
        const field = within(popover()).getByRole('searchbox', { name: 'Search securities' });
        await user.type(field, 'lcsb');
        // A search reads the ticker too; the list stays open while rows are ticked.
        expect(screen.queryByRole('checkbox', { name: 'International Index' })).toBeNull();
        await user.click(await screen.findByRole('checkbox', { name: 'Large-Cap Stock B' }));
        await user.clear(field);
        await user.type(field, 'index');
        expect(screen.getByRole('checkbox', { name: 'US Total Market Index' })).toBeInTheDocument();
        // Listed by name: International Index first.
        await user.keyboard('{ArrowDown} ');

        expect(specs.at(-1)!.securityIds).toEqual([STOCK_B, INTERNATIONAL]);
        // Picked once: shown ticked, not listed twice.
        await user.clear(field);
        await user.type(field, 'Stock');
        expect(screen.getAllByRole('checkbox', { name: 'Large-Cap Stock B' })).toHaveLength(1);
        expect(screen.getByRole('checkbox', { name: 'Large-Cap Stock B' })).toBeChecked();

        const pills = within(popover()).getByRole('list', { name: 'Securities' });
        expect(within(pills).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Large-Cap Stock B', 'International Index']);
        expect(screen.getByRole('button', { name: 'Filter, 1 on' })).toBeInTheDocument();
        expect(screen.getByText('Securities: Large-Cap Stock B, International Index')).toBeInTheDocument();
        expect(screen.getByText('Filters: Securities: Large-Cap Stock B, International Index')).toBeInTheDocument();

        await user.click(within(popover()).getByRole('button', { name: 'Remove Large-Cap Stock B' }));
        expect(specs.at(-1)!.securityIds).toEqual([INTERNATIONAL]);
        expect(screen.getByText('Security: International Index')).toBeInTheDocument();
    });

    it('lists the five tax treatments, keeps the ticked ones, and says each sale counts under its account\'s', async () => {
        serve();
        const specs: ReportSpec[] = [];
        const user = userEvent.setup();
        renderHarness({ initial: GAINS, fields: GAINS_FIELDS, names: NAMES, onSpec: (s) => specs.push(s) });

        await user.click(screen.getByRole('button', { name: 'Filter' }));
        const group = within(popover()).getByRole('group', { name: 'Tax treatment' });
        expect(within(group).getAllByRole('checkbox').map((c) => c.closest('label')!.textContent))
            .toEqual(['Taxable', 'Tax-deferred', 'Tax-free', 'Other', 'Not set']);
        expect(within(popover()).getByText('Each sale counts under its account\'s tax treatment.')).toBeInTheDocument();

        await user.click(within(group).getByRole('checkbox', { name: 'Not set' }));
        await user.click(within(group).getByRole('checkbox', { name: 'Taxable' }));
        // Kept in the list's order, whatever order they were ticked in.
        expect(specs.at(-1)!.taxTreatments).toEqual(['Taxable', 'NotSet']);
        expect(screen.getByText('Tax treatments: Taxable, Not set')).toBeInTheDocument();
        expect(within(popover()).getByText('1 filter')).toBeInTheDocument();

        await user.click(within(group).getByRole('checkbox', { name: 'Not set' }));
        expect(specs.at(-1)!.taxTreatments).toEqual(['Taxable']);
        expect(screen.getByText('Tax treatment: Taxable')).toBeInTheDocument();
        expect(screen.getByText('Filters: Tax treatment: Taxable')).toBeInTheDocument();

        // The last one off is no filter at all, not an empty list that matches nothing.
        await user.click(within(group).getByRole('checkbox', { name: 'Taxable' }));
        expect(specs.at(-1)!.taxTreatments).toBeUndefined();
        expect(within(popover()).getByText('No filters')).toBeInTheDocument();
    });

    it('opens on the saved report\'s filter and clears it from its chip', async () => {
        serve();
        const specs: ReportSpec[] = [];
        const user = userEvent.setup();
        renderHarness({ initial: { ...GAINS, taxTreatments: ['Taxable'] }, fields: GAINS_FIELDS, names: NAMES, onSpec: (s) => specs.push(s) });

        expect(screen.getByRole('button', { name: 'Filter, 1 on' })).toHaveTextContent('Filter · 1');
        await user.click(screen.getByRole('button', { name: 'Filter, 1 on' }));
        expect(within(popover()).getByRole('checkbox', { name: 'Taxable' })).toBeChecked();
        expect(within(popover()).getByRole('checkbox', { name: 'Not set' })).not.toBeChecked();
        await user.keyboard('{Escape}');

        await user.click(screen.getByRole('button', { name: /Tax treatment: Taxable/ }));
        await waitFor(() => expect(specs.at(-1)!.taxTreatments).toBeUndefined());
        expect(screen.getByRole('button', { name: 'Filter' })).toHaveFocus();
    });

    it('clears the securities and the treatments with Clear filters', async () => {
        serve();
        const specs: ReportSpec[] = [];
        const user = userEvent.setup();
        renderHarness({
            initial: { ...GAINS, accountIds: [BROKERAGE], securityIds: [STOCK_B], taxTreatments: ['TaxFree'] },
            fields: GAINS_FIELDS, names: NAMES, onSpec: (s) => specs.push(s),
        });

        await user.click(screen.getByRole('button', { name: 'Filter, 3 on' }));
        await user.click(within(popover()).getByRole('button', { name: 'Clear filters' }));

        expect(specs.at(-1)).toMatchObject({ accountIds: undefined, securityIds: undefined, taxTreatments: undefined, grouping: 'Security' });
    });
});

describe('the filter words', () => {
    it('chip accounts, securities and treatments in the popover\'s order, and count each as one filter', () => {
        const spec: ReportSpec = {
            ...GAINS, taxTreatments: ['TaxDeferred', 'Taxable'], securityIds: [US_TOTAL], accountIds: [BROKERAGE, RETIREMENT],
        };
        expect(filterChips(spec, NAMES).map((c) => c.label)).toEqual([
            'Accounts: Brokerage, Retirement Account',
            'Security: US Total Market Index',
            'Tax treatments: Taxable, Tax-deferred',
        ]);
        expect(activeFilterCount(spec)).toBe(3);
    });

    it('chip a security not yet read as "…" and one the ledger no longer has as gone', () => {
        expect(filterChips({ ...GAINS, securityIds: [STOCK_B] }, {}).map((c) => c.label)).toEqual(['Security: …']);
        expect(filterChips({ ...GAINS, securityIds: ['gone-1'] }, NAMES).map((c) => c.label)).toEqual(['Security: (no longer exists)']);
    });

    it('say nothing can match when every security filtered on is gone', () => {
        expect(goneFilterMessage({ ...GAINS, securityIds: ['gone-1'] }, NAMES))
            .toBe('Nothing matches: the security this report is filtered on no longer exists.');
        expect(goneFilterMessage({ ...GAINS, securityIds: ['gone-1', STOCK_B] }, NAMES)).toBeNull();
    });
});
