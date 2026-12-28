import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    RouterProvider,
} from '@tanstack/react-router';

import { InvestmentRegisterPage } from './InvestmentRegisterPage';
import { problem, stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import type { AccountSummary, LedgerSummary } from '@/lib/types';

/**
 * A failed Sync account on the investment register is said, not swallowed: a dialog in the
 * words the phone register prints (one module), whatever the failure: a refusal that
 * carries a reason, a failure with only a status, or a request that never got an answer.
 * Mocked at `fetch`.
 */

const LEDGER_ID = '00000000-0000-0000-0000-000000000010';
const BROKERAGE = '00000000-0000-0000-0000-000000000200';
const HOLDINGS = '00000000-0000-0000-0000-000000000201';
const SYNC = /\/accounts\/[^/]+\/sync$/;

const ledger: LedgerSummary = { id: LEDGER_ID, name: 'Ledger A', role: 'editor', currencyCode: 'USD' };

const ACCOUNTS: AccountSummary[] = [{
    id: BROKERAGE, name: 'Brokerage A', accountType: 'investment', ledgerId: LEDGER_ID, parentId: null,
    categoryKind: null, currencyCode: 'USD', isActive: true, isSystem: false, feedConnectionId: 'feed-1',
    needsReviewCount: 0, holdingsAccountId: HOLDINGS, version: 1, isTradeCommission: false,
}];

let stub: FetchStub;

function serve() {
    stub
        .on('GET', /^\/api\/ledgers$/, [ledger])
        .on('GET', /\/accounts$/, ACCOUNTS)
        .on('GET', /\/securities$/, [])
        .on('GET', /\/tags$/, [])
        .on('GET', /\/payees$/, [])
        .on('GET', /\/transactions$/, { entries: [], cursorForOlder: null, cursorForNewer: null })
        .on('GET', /\/transactions\/index-buckets$/, [])
        .on('GET', /\/transactions\/status-counts$/, { all: 0, cleared: 0, uncleared: 0, reconciling: 0, scheduled: 0, needsReview: 0, hidden: 0 })
        .on('GET', /\/holdings$/, {
            accountId: BROKERAGE, accountName: 'Brokerage A', currencyCode: 'USD',
            summary: { portfolioValue: 0, costBasis: 0, unrealizedGain: 0, percentChange: 0, cashBalance: 0, total: 0 },
            positions: [],
        })
        .on('POST', /\/transactions\/balances$/, []);
}

function renderRegister() {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = createRootRoute();
    const registerRoute = createRoute({
        getParentRoute: () => root,
        path: '/ledgers/$ledgerId/accounts/$accountId',
        component: InvestmentRegisterPage,
    });
    const ledgerRoute = createRoute({
        getParentRoute: () => root,
        path: '/ledgers/$ledgerId',
        component: () => <main>ledger</main>,
    });
    const router = createRouter({
        routeTree: root.addChildren([registerRoute, ledgerRoute]),
        history: createMemoryHistory({ initialEntries: [`/ledgers/${LEDGER_ID}/accounts/${BROKERAGE}`] }),
        context: { queryClient },
    });
    return render(
        <QueryClientProvider client={queryClient}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <RouterProvider router={router as any} />
        </QueryClientProvider>,
    );
}

beforeEach(() => {
    stub = stubFetch();
    vi.stubGlobal('scrollTo', () => {});
});
afterEach(() => {
    vi.unstubAllGlobals();
});

describe('a failed Sync account on the investment register', () => {
    it.each([
        ['a refusal that carries a reason', problem(502, 'The feed did not answer.', 'feed-unavailable'), 'The feed did not answer.'],
        ['a failure with only a status', new Response(null, { status: 500, statusText: 'Server Error' }), 'Server Error'],
        ['a request that got no answer', () => { throw new TypeError('Failed to fetch'); }, 'The sync did not finish.'],
    ])('is said in a dialog, for %s, and OK dismisses it', async (_label, answer, words) => {
        serve();
        stub.on('POST', SYNC, answer);
        renderRegister();

        await userEvent.click(await screen.findByRole('button', { name: /sync account/i }));

        const dialog = await screen.findByRole('dialog', { name: "Couldn't sync this account" }, { timeout: 2000 });
        expect(within(dialog).getByText(words)).toBeInTheDocument();
        expect(stub.callsTo('POST', SYNC)).toHaveLength(1);

        await userEvent.click(within(dialog).getByRole('button', { name: 'OK' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });

    it('says nothing when the sync succeeds', async () => {
        serve();
        stub.on('POST', SYNC, {
            accountsDiscovered: 0, transactionsForReview: 0, transactionsStillPending: 0,
            alreadyKnown: 0, connectionStatus: 'active', errors: [],
        });
        renderRegister();

        await userEvent.click(await screen.findByRole('button', { name: /sync account/i }));
        await waitFor(() => expect(stub.callsTo('POST', SYNC)).toHaveLength(1));
        await waitFor(() => expect(screen.getByRole('button', { name: /sync account/i })).toBeEnabled());
        expect(screen.queryByRole('dialog')).toBeNull();
    });
});
