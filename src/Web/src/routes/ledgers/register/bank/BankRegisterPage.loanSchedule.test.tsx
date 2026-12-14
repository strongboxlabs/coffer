import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider,
} from '@tanstack/react-router';

import { BankRegisterPage } from './BankRegisterPage';
import { stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import type { AccountSummary, LedgerSummary } from '@/lib/types';

/**
 * A loan account's register links to its Loan schedule report (ADR-0118, call 14):
 * a link in the top bar, for every reader, opening the report on that loan. Any other
 * account has none. Mocked at `fetch`; every name is invented.
 */

const LEDGER_ID = '00000000-0000-0000-0000-000000000010';
const LOAN = '00000000-0000-0000-0000-000000000200';
const CHECKING = '00000000-0000-0000-0000-000000000100';

const ledger = (role: string): LedgerSummary => ({ id: LEDGER_ID, name: 'Ledger A', role, currencyCode: 'USD' });

const base = {
    ledgerId: LEDGER_ID, parentId: null, categoryKind: null, currencyCode: 'USD', isActive: true,
    isSystem: false, feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null,
    version: 1, isTradeCommission: false,
} satisfies Omit<AccountSummary, 'id' | 'name' | 'accountType'>;

const ACCOUNTS: AccountSummary[] = [
    { ...base, id: LOAN, name: 'Home Mortgage', accountType: 'loan' },
    { ...base, id: CHECKING, name: 'Everyday Checking', accountType: 'bank' },
];

let stub: FetchStub;

function serve(role: string) {
    stub
        .on('GET', /^\/api\/ledgers$/, [ledger(role)])
        .on('GET', /\/accounts$/, ACCOUNTS)
        .on('GET', /\/tags$/, [])
        .on('GET', /\/payees$/, [])
        .on('GET', /\/transactions$/, { entries: [], cursorForOlder: null, cursorForNewer: null })
        .on('GET', /\/transactions\/index-buckets$/, [])
        .on('GET', /\/transactions\/status-counts$/, { all: 0, cleared: 0, uncleared: 0, reconciling: 0, scheduled: 0, needsReview: 0, hidden: 0 })
        .on('GET', /\/frequent-counterparties$/, { accounts: [], categories: [] })
        .on('GET', /\/similar-payees$/, [])
        .on('GET', /\/merge-candidates$/, [])
        .on('POST', /\/transactions\/balances$/, []);
}

function renderRegister(accountId: string) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = createRootRoute();
    const router = createRouter({
        routeTree: root.addChildren([
            createRoute({ getParentRoute: () => root, path: '/ledgers/$ledgerId/accounts/$accountId', component: BankRegisterPage }),
            createRoute({ getParentRoute: () => root, path: '/ledgers/$ledgerId', component: () => <main>ledger</main> }),
            createRoute({ getParentRoute: () => root, path: '/ledgers/$ledgerId/reports/view', component: () => <main>report view</main> }),
        ]),
        history: createMemoryHistory({ initialEntries: [`/ledgers/${LEDGER_ID}/accounts/${accountId}`] }),
        context: { queryClient },
    });
    render(
        <QueryClientProvider client={queryClient}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <RouterProvider router={router as any} />
        </QueryClientProvider>,
    );
    return router;
}

beforeEach(() => {
    stub = stubFetch();
    vi.stubGlobal('scrollTo', () => {});
});
afterEach(() => {
    vi.unstubAllGlobals();
});

describe('a loan account\'s register', () => {
    it.each(['viewer', 'editor'])('links a %s to the loan\'s schedule, which opens on that loan', async (role) => {
        serve(role);
        const router = renderRegister(LOAN);
        await screen.findByRole('link', { name: 'Ledger A' });

        const link = await screen.findByRole('link', { name: 'Loan schedule' });
        await userEvent.click(link);
        expect(await screen.findByText('report view')).toBeInTheDocument();
        expect(router.state.location.pathname).toBe(`/ledgers/${LEDGER_ID}/reports/view`);
        expect(router.state.location.search).toMatchObject({ kind: 'loan-schedule', loanAccountId: LOAN });
    });

    it('is not offered on another account\'s register', async () => {
        serve('editor');
        renderRegister(CHECKING);
        // Settled: the account's name is in the breadcrumb, from the same accounts read.
        await screen.findByRole('link', { name: 'Ledger A' });
        await screen.findByText('Everyday Checking');
        expect(screen.queryByRole('link', { name: 'Loan schedule' })).toBeNull();
    });
});
