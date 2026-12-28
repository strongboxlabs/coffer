import { afterEach, beforeEach, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    RouterProvider,
} from '@tanstack/react-router';

import { stubFetch, type FetchStub, type StubbedCall } from '@/lib/annotations/fetchStub';
import type { AccountDetail, AccountSummary } from '@/lib/types';
import type { OverviewAccountGroup } from '@/lib/types/overview';

import { PhoneStructureFrame } from '../../structure/phone/PhoneStructureFrame';
import { validateAccountsSearch } from '../accountsSearch';
import { AccountsManagementPage } from '../AccountsManagementPage';
import { AccountsPhone } from './AccountsPhone';

/**
 * What the phone Accounts tab's tests share: one synthetic ledger (Ledger A), accounts to give it,
 * and a router mounting either the desktop tab or the phone tab
 * (inside the phone frame), mocked at `fetch`. A test file calls `installAccountsPhoneHarness()`
 * once at its top. Every name and figure is synthetic.
 */

export const LEDGER_ID = '00000000-0000-0000-0000-000000000010';

export type Role = 'owner' | 'editor' | 'viewer';
export type Layout = 'desktop' | 'phone';

let stub: FetchStub;

/** The fetch stub of the running test, for a test that adds an answer of its own. */
export const currentStub = (): FetchStub => stub;

/** Registers a fresh stub per test and takes it down after. */
export function installAccountsPhoneHarness(): void {
    beforeEach(() => {
        stub = stubFetch();
        vi.stubGlobal('scrollTo', () => {});
    });
    afterEach(() => {
        vi.unstubAllGlobals();
    });
}

export const acct = (id: string, over: Partial<AccountSummary> = {}): AccountSummary => ({
    id, ledgerId: LEDGER_ID, parentId: null, name: `Account ${id.toUpperCase()}`, accountType: 'bank',
    categoryKind: null, currencyCode: 'USD', isActive: true, isSystem: false, version: 2,
    feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null,
    isTradeCommission: false, institutionName: null, ...over,
});

export const detailOf = (a: AccountSummary, over: Partial<AccountDetail> = {}): AccountDetail => ({
    id: a.id, ledgerId: LEDGER_ID, parentId: null, name: a.name, accountType: a.accountType,
    categoryKind: a.categoryKind, currencyCode: a.currencyCode, isActive: a.isActive, isSystem: a.isSystem,
    version: a.version + 1, institutionName: a.institutionName ?? null, accountNumber: null, routingNumber: null,
    accountUrl: null, notes: 'Notes A', openingBalance: 0, openedOn: null, taxStatus: null,
    countsInNetWorth: true, loanTerms: null, managedReminder: null, ...over,
});

export const ROUTES = {
    accounts: /\/accounts$/,
    one: /\/accounts\/[^/]+$/,
    preview: /\/accounts\/loan-payment-preview$/,
    overview: /\/overview$/,
    tags: /\/tags$/,
} as const;

/** A set of accounts in several groups, one inactive and one a system account. */
export const SAMPLE: AccountSummary[] = [
    acct('b1', { name: 'Checking A', institutionName: 'Bank A', needsReviewCount: 3 }),
    acct('b2', { name: 'Savings A', institutionName: 'Bank A' }),
    acct('c1', { name: 'Card A', accountType: 'credit_card', institutionName: 'Bank B' }),
    acct('i1', { name: 'Brokerage A', accountType: 'investment', institutionName: 'Broker A' }),
    acct('l1', { name: 'Loan A', accountType: 'loan' }),
    acct('old', { name: 'Account Old', isActive: false }),
    acct('sys', { name: 'Account Sys', isSystem: true, accountType: 'asset' }),
    acct('cat', { name: 'Category A', accountType: 'category', categoryKind: 'expense' }),
];

/** The Overview's balance for each account, in its own currency. */
export function balancesFor(accounts: readonly AccountSummary[], amount = 1234.56): OverviewAccountGroup[] {
    const types = [...new Set(accounts.filter((a) => a.accountType !== 'category').map((a) => a.accountType))];
    return types.map((type) => ({
        accountType: type, subtotal: null, rateUnavailable: [],
        accounts: accounts.filter((a) => a.accountType === type).map((a) => ({
            id: a.id, name: a.name, accountType: a.accountType, currencyCode: a.currencyCode,
            balance: amount, isActive: a.isActive, rateUnavailable: [],
        })),
    }));
}

/** Answers every read the Accounts tab and its frame make. */
export function serve({
    role = 'owner', accounts = SAMPLE, groups = balancesFor(accounts), tagCount = 2,
}: {
    role?: Role;
    accounts?: AccountSummary[];
    groups?: OverviewAccountGroup[];
    tagCount?: number;
} = {}): FetchStub {
    const tags = Array.from({ length: tagCount }, (_, i) => ({
        id: `t${i}`, ledgerId: LEDGER_ID, name: `Tag ${i + 1}`, color: null, version: 1,
    }));
    return stub
        .on('GET', /^\/api\/ledgers$/, [{ id: LEDGER_ID, name: 'Ledger A', role, currencyCode: 'USD' }])
        .on('GET', ROUTES.overview, { currencyCode: 'USD', accountGroups: groups })
        .on('GET', ROUTES.tags, tags)
        .on('GET', ROUTES.accounts, ({ search }: StubbedCall) =>
            (search.get('includeInactive') === 'true' ? accounts : accounts.filter((a) => a.isActive)))
        .on('GET', ROUTES.one, ({ path }: StubbedCall) => {
            const id = path.split('/').pop()!;
            const found = accounts.find((a) => a.id === id) ?? acct(id);
            return detailOf(found);
        });
}

export interface Rendered {
    queryClient: QueryClient;
}

/** The Accounts tab at `/ledgers/:ledgerId/accounts`: the desktop tab alone, or the phone tab in its frame. */
export function renderAccounts(layout: Layout, { search = '' }: { search?: string } = {}): Rendered {
    window.localStorage.setItem('coffer.layout', layout);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const root = createRootRoute();
    const accountsPage = layout === 'phone'
        ? () => <PhoneStructureFrame active="accounts"><AccountsPhone /></PhoneStructureFrame>
        : AccountsManagementPage;
    const marker = (path: string, text: string) =>
        createRoute({ getParentRoute: () => root, path, component: () => <div>{text}</div> });
    const router = createRouter({
        routeTree: root.addChildren([
            createRoute({
                getParentRoute: () => root, path: '/ledgers/$ledgerId/accounts',
                component: accountsPage, validateSearch: validateAccountsSearch,
            }),
            marker('/ledgers/$ledgerId/accounts/$accountId', 'register page'),
            marker('/ledgers/$ledgerId/categories', 'categories page'),
            marker('/ledgers/$ledgerId/tags', 'tags page'),
        ]),
        history: createMemoryHistory({ initialEntries: [`/ledgers/${LEDGER_ID}/accounts${search}`] }),
        context: { queryClient },
    });
    render(
        <QueryClientProvider client={queryClient}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <RouterProvider router={router as any} />
        </QueryClientProvider>,
    );
    return { queryClient };
}

/** The phone page once its title, its list and the reader's role have all arrived. */
export async function settledPhone(firstAccount = 'Checking A'): Promise<void> {
    await screen.findByRole('heading', { level: 1, name: 'Structure' });
    await screen.findByText(firstAccount);
}
