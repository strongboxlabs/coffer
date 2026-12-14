import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    RouterProvider,
} from '@tanstack/react-router';

import { InvestmentRegisterPage } from './InvestmentRegisterPage';
import { NO_NOTES } from '@/lib/annotations/rowNotesFixture';
import { stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import type { AccountSummary, InvestmentRow, LedgerSummary } from '@/lib/types';

/**
 * Duplicate and Create reminder on a transfer of shares in its destination's
 * register (ADR-0119 D14). The row's draft is the source to the destination
 * whichever register it is read from, so a Duplicate keeps the original's source
 * (named read-only as "From") and saves source to destination. A reminder is the
 * register's own: a transfer of shares is never a series, and changed to an action
 * that is, its brokerage follows the action to this register, which the dialog names.
 * Mocked at `fetch`; every name is synthetic.
 */

const LEDGER_ID = '00000000-0000-0000-0000-000000000010';
const SOURCE_ID = '00000000-0000-0000-0000-000000000201';
const SOURCE_HOLDINGS_ID = '00000000-0000-0000-0000-000000000211';
const DEST_ID = '00000000-0000-0000-0000-000000000202';
const DEST_HOLDINGS_ID = '00000000-0000-0000-0000-000000000212';
const SECURITY_ID = '00000000-0000-0000-0000-000000000900';
const HEADER_ID = '00000000-0000-0000-0000-000000000e01';
const NEW_HEADER_ID = '00000000-0000-0000-0000-000000000e02';

const ledger: LedgerSummary = { id: LEDGER_ID, name: 'Ledger A', role: 'owner', currencyCode: 'USD' };

const base = {
    ledgerId: LEDGER_ID, parentId: null, categoryKind: null, currencyCode: 'USD', isActive: true,
    isSystem: false, feedConnectionId: null, needsReviewCount: 0, version: 1, isTradeCommission: false,
} satisfies Omit<AccountSummary, 'id' | 'name' | 'accountType' | 'holdingsAccountId'>;

const ACCOUNTS: AccountSummary[] = [
    { ...base, id: SOURCE_ID, name: 'Brokerage A', accountType: 'investment', holdingsAccountId: SOURCE_HOLDINGS_ID },
    { ...base, id: DEST_ID, name: 'Brokerage B', accountType: 'investment', holdingsAccountId: DEST_HOLDINGS_ID },
];

const leg = (over: Partial<InvestmentRow>): InvestmentRow => ({
    ...NO_NOTES,
    kind: 'investment', version: 1, id: 'leg', accountId: DEST_ID, payee: 'Payee One', amount: 0,
    postedAt: '2026-10-02T12:00:00Z', transactedAt: null, status: 'uncleared', isHidden: false,
    balanceAfter: 0, origin: 'manual', isPending: false, investmentAction: 'transfer_shares',
    currencyCode: 'USD', balanceCurrencyCode: 'USD',
    externalId: null, checkNumber: null, counterpartyId: 'cp-1', txnGroupId: null, legIndex: 0,
    counterpartyAccountId: SOURCE_ID, counterpartyAccountName: 'Brokerage A', counterpartyAccountType: 'investment',
    headerId: HEADER_ID, clearedAt: null, clearedByUserId: null, createdAt: '2026-10-02T12:00:00Z',
    onlineMatchFitid: null, onlineMatchFiId: null, needsReview: false, securityId: null,
    securityTicker: null, securityName: null, quantity: null, unitPrice: null, postingRole: 'security',
    ingestActionHint: null, ingestSecurityId: null, ingestShares: null, ingestUnitPrice: null,
    ingestFee: null, ingestAmount: null, ingestSecurityTickerHint: null, categoryAccountId: null,
    categoryAccountName: null, categoryAccountType: null, transferAccountId: null,
    transferAccountName: null, transferAccountType: null, feeAmount: null, feeCategoryId: null,
    feeCategoryName: null, providerRawPayload: null, headerAccountNetAmount: null, providerKey: null,
    isMergeWinner: false, importSource: null, derivedAction: null, accountPostingsOnHeader: 2,
    headerTotalPostings: 4,
    ...over,
});

/** Ten shares from the source to the destination in one lot: the source's holdings
 *  leg negative, the destination's positive. */
const LEGS: InvestmentRow[] = [
    leg({ id: 'leg-1', accountId: SOURCE_ID, legIndex: 0 }),
    leg({ id: 'leg-2', accountId: SOURCE_HOLDINGS_ID, amount: -1000, securityId: SECURITY_ID, quantity: -10, legIndex: 0 }),
    leg({ id: 'leg-3', accountId: DEST_ID, legIndex: 1 }),
    leg({ id: 'leg-4', accountId: DEST_HOLDINGS_ID, amount: 1000, securityId: SECURITY_ID, quantity: 10, legIndex: 1 }),
];

/** The row the destination's register shows. */
const SHOWN = leg({ id: 'leg-3', accountId: DEST_ID, legIndex: 1, securityId: SECURITY_ID, quantity: 10 });

let stub: FetchStub;

beforeEach(() => {
    stub = stubFetch();
    vi.stubGlobal('scrollTo', () => {});
    stub
        .on('GET', /^\/api\/ledgers$/, [ledger])
        .on('GET', /\/accounts$/, ACCOUNTS)
        .on('GET', /\/securities$/, [{
            id: SECURITY_ID, ticker: 'SECA', cusip: null, name: 'Security A', assetClass: null, exchange: null,
            isActive: true, totalQuantity: 0, latestPrice: null, latestPriceAsOf: null, priceCurrencyCode: 'USD',
        }])
        .on('GET', /\/tags$/, [])
        .on('GET', /\/payees$/, [])
        .on('GET', /\/transactions$/, { entries: [{ kind: 'txn', txn: SHOWN, groupId: null, legs: null }], cursorForOlder: null, cursorForNewer: null })
        .on('GET', /\/transactions\/index-buckets$/, [])
        .on('GET', /\/transactions\/status-counts$/, { all: 1, cleared: 0, uncleared: 1, reconciling: 0, scheduled: 0, needsReview: 0, hidden: 0 })
        .on('GET', /\/transactions\/[^/]+\/legs$/, LEGS)
        .on('GET', /\/holdings$/, (call: { path: string }) => ({
            accountId: call.path.split('/')[5], accountName: 'Brokerage', currencyCode: 'USD',
            summary: { portfolioValue: 0, costBasis: 0, unrealizedGain: 0, percentChange: 0, cashBalance: 0, total: 0 },
            positions: [],
        }))
        .on('GET', /\/frequent-counterparties$/, { accounts: [], categories: [] })
        .on('GET', /\/similar-payees$/, [])
        .on('GET', /\/merge-candidates$/, [])
        .on('GET', /\/lots$/, {
            lots: [{ lotId: 'lot-1', acquiredAt: '2019-01-01T00:00:00Z', quantity: 10, unitCost: 100 }],
            mayDiffer: false,
        })
        .on('POST', /\/transactions\/balances$/, [])
        .on('POST', /\/investment-transactions$/, { headerId: NEW_HEADER_ID })
        .on('POST', /\/reminders\/investment$/, { id: 'reminder-1' });
});
afterEach(() => {
    vi.unstubAllGlobals();
});

function renderDestinationRegister() {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = createRootRoute();
    const registerRoute = createRoute({
        getParentRoute: () => root,
        path: '/ledgers/$ledgerId/accounts/$accountId',
        component: InvestmentRegisterPage,
    });
    const router = createRouter({
        routeTree: root.addChildren([registerRoute]),
        history: createMemoryHistory({ initialEntries: [`/ledgers/${LEDGER_ID}/accounts/${DEST_ID}`] }),
        context: { queryClient },
    });
    return render(
        <QueryClientProvider client={queryClient}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <RouterProvider router={router as any} />
        </QueryClientProvider>,
    );
}

async function openRowMenuItem(name: RegExp) {
    await screen.findByRole('link', { name: 'Ledger A' });
    const shown = (await screen.findByText('Payee One')).closest('[role="row"]') as HTMLElement;
    fireEvent.contextMenu(shown);
    const menu = await screen.findByRole('menu');
    fireEvent.click(within(menu).getByRole('menuitem', { name }));
}

describe('a transfer of shares in its destination\'s register', () => {
    it('duplicates as the source to the destination, naming the source, and saves it so', async () => {
        renderDestinationRegister();
        await openRowMenuItem(/^Duplicate/);

        const from = await screen.findByLabelText('From');
        expect(from).toHaveValue('Brokerage A');
        expect(screen.getByRole('combobox', { name: 'Transfer destination' })).toHaveValue('Brokerage B');
        expect(screen.getByLabelText('Action')).toHaveValue('transfer_shares');

        fireEvent.click(screen.getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(stub.callsTo('POST', /\/investment-transactions$/)).toHaveLength(1));
        const [post] = stub.callsTo('POST', /\/investment-transactions$/);
        expect(post!.body).toMatchObject({
            brokerageAccountId: SOURCE_ID,
            transferAccountId: DEST_ID,
            action: 'transfer_shares',
            securityId: SECURITY_ID,
            shares: 10,
        });
    });

    it('creates the register\'s own reminder, and saves it there once its action is one a series can take', async () => {
        renderDestinationRegister();
        await openRowMenuItem(/^Create reminder/);

        // The dialog names this register; the draft still reads the source as "From".
        const dialog = await screen.findByRole('dialog', { name: 'New reminder' });
        expect(await within(dialog).findByText('Brokerage B')).toBeInTheDocument();
        expect(within(dialog).queryByText('Brokerage A')).toBeNull();
        const action = await within(dialog).findByLabelText('Action');
        expect(action).toHaveValue('transfer_shares');
        expect(within(dialog).getByLabelText('From')).toHaveValue('Brokerage A');

        // A transfer of shares is never a series, so the reminder is changed to a buy:
        // its brokerage follows the action to this register, the account the dialog names.
        fireEvent.change(action, { target: { value: 'buy' } });
        expect(within(dialog).queryByLabelText('From')).toBeNull();
        fireEvent.change(within(dialog).getByLabelText('Amount'), { target: { value: '1000' } });
        fireEvent.blur(within(dialog).getByLabelText('Amount'));
        fireEvent.change(within(dialog).getByLabelText('Start date'), { target: { value: '2026-11-01' } });
        fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(stub.callsTo('POST', /\/reminders\/investment$/)).toHaveLength(1));
        const [post] = stub.callsTo('POST', /\/reminders\/investment$/);
        expect(post!.body).toMatchObject({
            transaction: { brokerageAccountId: DEST_ID, action: 'buy', securityId: SECURITY_ID },
        });
    });
});
