import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    RouterProvider,
} from '@tanstack/react-router';

import { BankRegisterPage } from './BankRegisterPage';
import { bankRow } from './bankRegisterFixtures';
import { stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import type { AccountSummary, BankRow, CreateTransactionRequest, LedgerSummary } from '@/lib/types';

/**
 * The editor's session on the bank register: a Duplicate seeds the new-transaction form
 * with a copy of a row, and the seed belongs to that one form. Mocked at `fetch`. Every
 * name and figure is synthetic.
 */

const LEDGER_ID = '00000000-0000-0000-0000-000000000010';
const CHECKING = '00000000-0000-0000-0000-000000000100';
const CATEGORY = '00000000-0000-0000-0000-000000000301';
const LEDGER: LedgerSummary = { id: LEDGER_ID, name: 'Ledger A', role: 'owner', currencyCode: 'USD' };

const account = (over: Partial<AccountSummary> & { id: string; name: string }): AccountSummary => ({
    ledgerId: LEDGER_ID, parentId: null, accountType: 'category', categoryKind: 'expense',
    currencyCode: 'USD', isActive: true, isSystem: false, feedConnectionId: null, needsReviewCount: 0,
    holdingsAccountId: null, version: 1, isTradeCommission: false, ...over,
});

const ACCOUNTS = [
    account({ id: CHECKING, name: 'Checking A', accountType: 'bank', categoryKind: null }),
    account({ id: CATEGORY, name: 'Category A' }),
];

const SOURCE: BankRow = bankRow({
    id: 'leg-1', headerId: 'hdr-1', accountId: CHECKING, payee: 'Payee 1', memo: 'Memo 1',
    counterpartyAccountId: CATEGORY, counterpartyAccountName: 'Category A',
});

function serve(stub: FetchStub) {
    stub
        .on('GET', /^\/api\/ledgers$/, [LEDGER])
        .on('GET', /\/accounts$/, ACCOUNTS)
        .on('GET', /\/tags$/, [])
        .on('GET', /\/payees$/, [])
        .on('GET', /\/transactions$/, { entries: [{ kind: 'txn', txn: SOURCE, groupId: null, legs: null }], cursorForOlder: null, cursorForNewer: null })
        .on('GET', /\/transactions\/index-buckets$/, [])
        .on('GET', /\/transactions\/status-counts$/, { all: 1, cleared: 0, uncleared: 1, reconciling: 0, scheduled: 0, needsReview: 0, hidden: 0 })
        .on('GET', /\/frequent-counterparties$/, { accounts: [], categories: [] })
        .on('GET', /\/similar-payees$/, [])
        .on('GET', /\/merge-candidates$/, [])
        .on('POST', /\/transactions\/balances$/, [])
        .on('POST', /\/selection\/summary$/, { count: 0, totalCount: 0, readOnlyCount: 0, sumOnAccount: 0 })
        .on('POST', /\/transactions$/, { headerId: 'hdr-new' });
}

function renderAt(accountId: string) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = createRootRoute();
    const registerRoute = createRoute({
        getParentRoute: () => root,
        path: '/ledgers/$ledgerId/accounts/$accountId',
        component: BankRegisterPage,
    });
    const router = createRouter({
        routeTree: root.addChildren([registerRoute]),
        history: createMemoryHistory({ initialEntries: [`/ledgers/${LEDGER_ID}/accounts/${accountId}`] }),
        context: { queryClient },
    });
    return render(
        <QueryClientProvider client={queryClient}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <RouterProvider router={router as any} />
        </QueryClientProvider>,
    );
}

let stub: FetchStub;
beforeEach(() => {
    stub = stubFetch();
    vi.stubGlobal('scrollTo', () => {});
});
afterEach(() => {
    vi.unstubAllGlobals();
});

describe('Duplicate, then New', () => {
    it('opens the next new transaction blank: the copy\'s seed went with the copy', async () => {
        serve(stub);
        renderAt(CHECKING);

        fireEvent.contextMenu((await screen.findByText('Memo 1')).closest('[role="row"]') as HTMLElement);
        await userEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: /^Duplicate/ }));
        const copy = document.querySelector<HTMLElement>('[data-creating="true"]')!;
        expect(within(copy).getByLabelText('Memo')).toHaveValue('Memo 1');
        await userEvent.click(within(copy).getByRole('button', { name: /^save$/i }));
        await waitFor(() => expect(stub.callsTo('POST', /\/transactions$/)).toHaveLength(1));
        expect((stub.callsTo('POST', /\/transactions$/)[0]!.body as CreateTransactionRequest).notes?.memo).toBe('Memo 1');
        // The copy saved: its form has gone.
        await waitFor(() => expect(document.querySelector('[data-creating="true"]')).toBeNull());

        await userEvent.click(screen.getByRole('button', { name: /new transaction/i }));

        const fresh = document.querySelector<HTMLElement>('[data-creating="true"]')!;
        expect(within(fresh).getByLabelText('Memo')).toHaveValue('');
    });
});
