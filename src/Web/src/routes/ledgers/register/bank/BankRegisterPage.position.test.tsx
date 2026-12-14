import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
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
import { NO_NOTES } from '@/lib/annotations/rowNotesFixture';
import * as apiModule from '@/lib/api';
import type { AccountSummary, BankRow, LedgerSummary, RegisterEntry } from '@/lib/types';

// FU-026: the register's position indicator. A date sort has the month rail, so the
// indicator appears only under another sort, and says what the server counted: the
// first loaded entry's rank and the total, not anything the window can see of itself.

const LEDGER_ID = '00000000-0000-0000-0000-000000000010';
const ACCOUNT_ID = '00000000-0000-0000-0000-000000000100';

const TEST_LEDGER: LedgerSummary = { id: LEDGER_ID, name: 'Personal', role: 'owner', currencyCode: 'USD' };
const TEST_ACCOUNT: AccountSummary = {
    id: ACCOUNT_ID,
    ledgerId: LEDGER_ID,
    parentId: null,
    name: 'Checking',
    accountType: 'bank',
    categoryKind: null,
    currencyCode: 'USD',
    isActive: true,
    isSystem: false,
    feedConnectionId: null,
    needsReviewCount: 0,
    holdingsAccountId: null,
    version: 1, isTradeCommission: false,
};

function entry(id: string, payee: string): RegisterEntry {
    const txn: BankRow = {
        ...NO_NOTES,
        kind: 'bank',
        id,
        accountId: ACCOUNT_ID,
        payee,
        amount: -4.5,
        postedAt: '2026-05-01T12:00:00Z',
        transactedAt: null,
        status: 'uncleared',
        isHidden: false,
        balanceAfter: 100,
        currencyCode: 'USD',
        balanceCurrencyCode: 'USD',
        origin: 'manual',
        isPending: false,
        externalId: null,
        checkNumber: null,
        counterpartyId: '00000000-0000-0000-0000-000000000999',
        txnGroupId: null,
        legIndex: 0,
        counterpartyAccountId: null,
        counterpartyAccountName: null,
        counterpartyAccountType: null,
        headerId: `h-${id}`,
        clearedAt: null,
        clearedByUserId: null,
        createdAt: '2026-05-01T12:00:00Z',
        onlineMatchFitid: null,
        onlineMatchFiId: null,
        needsReview: false,
        providerRawPayload: null,
        headerAccountNetAmount: null,
        version: 1,
        providerKey: null,
        isMergeWinner: false,
        importSource: null,
        derivedAction: null,
        accountPostingsOnHeader: 1,
        headerTotalPostings: 1,
    };
    return { kind: 'txn', txn, groupId: null, legs: null };
}

function renderRegister() {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(['ledgers'], [TEST_LEDGER]);
    queryClient.setQueryData(['accounts', LEDGER_ID], [TEST_ACCOUNT]);
    const root = createRootRoute();
    const registerRoute = createRoute({
        getParentRoute: () => root,
        path: '/ledgers/$ledgerId/accounts/$accountId',
        component: BankRegisterPage,
    });
    const landingRoute = createRoute({ getParentRoute: () => root, path: '/', component: () => <main>landing</main> });
    const detailRoute = createRoute({
        getParentRoute: () => root,
        path: '/ledgers/$ledgerId',
        component: () => <main>detail</main>,
    });
    const router = createRouter({
        routeTree: root.addChildren([registerRoute, landingRoute, detailRoute]),
        history: createMemoryHistory({ initialEntries: [`/ledgers/${LEDGER_ID}/accounts/${ACCOUNT_ID}`] }),
        context: { queryClient },
    });
    return render(
        <QueryClientProvider client={queryClient}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <RouterProvider router={router as any} />
        </QueryClientProvider>,
    );
}

describe('BankRegisterPage — position indicator', () => {
    beforeEach(() => {
        vi.restoreAllMocks();
        vi.spyOn(apiModule, 'fetchVisibleLedgers').mockResolvedValue([TEST_LEDGER]);
        vi.spyOn(apiModule, 'fetchAccounts').mockResolvedValue([TEST_ACCOUNT]);
        vi.spyOn(apiModule, 'fetchIndexBuckets').mockResolvedValue([
            { yearMonth: '2026-01', count: 3, sampleHeaderId: 'h-jan' },
            { yearMonth: '2026-02', count: 5, sampleHeaderId: 'h-feb' },
        ]);
        // The server's answer: the same two entries, placed by the sort asked for.
        vi.spyOn(apiModule, 'fetchRegister').mockImplementation(async (args) => ({
            entries: [entry('a', 'Alpha Payee'), entry('b', 'Beta Payee')],
            cursorForOlder: null,
            cursorForNewer: null,
            firstEntryRank: args.sort?.column === 'payee' ? 38_342 : 0,
            totalEntries: 38_344,
        }));
    });

    it('shows no indicator under the date sort, where the month rail is, and the true place under another', async () => {
        const user = userEvent.setup();
        renderRegister();

        await screen.findByText('Alpha Payee');
        expect(screen.getByRole('scrollbar')).toBeInTheDocument();
        expect(screen.queryByTestId('register-position-readout')).not.toBeInTheDocument();

        await user.click(screen.getByRole('button', { name: /sort/i }));
        await user.click(await screen.findByRole('option', { name: /payee/i }));

        // The server's rank (38342 before the first entry) and total, not the two loaded rows.
        const readout = await screen.findByTestId('register-position-readout');
        expect(readout).toHaveTextContent('38,343 to 38,344 of 38,344');
        expect(screen.getByTestId('register-position-marker')).toBeInTheDocument();
        // The date rail is not there, and the native scrollbar is not hidden.
        expect(screen.queryByRole('scrollbar')).not.toBeInTheDocument();
        const grid = screen.getByRole('grid', { name: 'Transactions' });
        expect(grid.className).not.toContain('scrollbar-width:none');
        // The grid still claims no row count: the indicator is not a row index.
        expect(grid).toHaveAttribute('aria-rowcount', '-1');

        // Back to the date sort: the indicator goes, the rail returns.
        await user.click(screen.getByRole('button', { name: /sort/i }));
        await user.click(await screen.findByRole('option', { name: /date/i }));
        await waitFor(() => expect(screen.queryByTestId('register-position-readout')).not.toBeInTheDocument());
        expect(await screen.findByRole('scrollbar')).toBeInTheDocument();
    });
});
