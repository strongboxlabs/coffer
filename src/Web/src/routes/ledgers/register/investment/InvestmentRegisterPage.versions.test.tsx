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

import { InvestmentRegisterPage } from './InvestmentRegisterPage';
import { NO_NOTES } from '@/lib/annotations/rowNotesFixture';
import { problem, stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import type { AccountSummary, InvestmentRow, LedgerSummary, RegisterEntry } from '@/lib/types';

/**
 * FU-100 on the investment register, mocked at `fetch`: the editor's save, approve and
 * delete name the version the window showed, a refusal for a stale one opens the one
 * conflict dialog, and a bulk action over an explicit selection names each header's.
 */

const LEDGER_ID = '00000000-0000-0000-0000-000000000010';
const BROKERAGE_ID = '00000000-0000-0000-0000-000000000200';
const HOLDINGS_ID = '00000000-0000-0000-0000-000000000201';
const CHECKING_ID = '00000000-0000-0000-0000-000000000100';

const LEDGER: LedgerSummary = { id: LEDGER_ID, name: 'Personal', role: 'owner', currencyCode: 'USD' };

function account(over: Partial<AccountSummary> & { id: string; name: string }): AccountSummary {
    return {
        ledgerId: LEDGER_ID,
        parentId: null,
        accountType: 'bank',
        categoryKind: null,
        currencyCode: 'USD',
        isActive: true,
        isSystem: false,
        feedConnectionId: null,
        needsReviewCount: 0,
        holdingsAccountId: null,
        version: 1, isTradeCommission: false,
        ...over,
    };
}

const ACCOUNTS = [
    account({ id: BROKERAGE_ID, name: 'Brokerage', accountType: 'investment', holdingsAccountId: HOLDINGS_ID }),
    account({ id: HOLDINGS_ID, name: 'Brokerage Holdings', accountType: 'investment', isSystem: true }),
    account({ id: CHECKING_ID, name: 'Checking' }),
];

function row(over: Partial<InvestmentRow> = {}): InvestmentRow {
    return {
        ...NO_NOTES,
        kind: 'investment',
        id: 'leg-1',
        headerId: 'hdr-1',
        accountId: BROKERAGE_ID,
        payee: 'Contribution',
        amount: 100,
        postedAt: '2026-10-02T12:00:00Z',
        transactedAt: null,
        status: 'uncleared',
        isHidden: false,
        balanceAfter: 100,
        currencyCode: 'USD',
        balanceCurrencyCode: 'USD',
        origin: 'manual',
        isPending: false,
        investmentAction: 'transfer',
        externalId: null,
        checkNumber: null,
        counterpartyId: 'cp',
        txnGroupId: null,
        legIndex: 0,
        counterpartyAccountId: CHECKING_ID,
        counterpartyAccountName: 'Checking',
        counterpartyAccountType: 'bank',
        clearedAt: null,
        clearedByUserId: null,
        createdAt: '2026-10-02T12:00:00Z',
        onlineMatchFitid: null,
        onlineMatchFiId: null,
        needsReview: false,
        securityId: null,
        securityTicker: null,
        securityName: null,
        quantity: null,
        unitPrice: null,
        postingRole: 'transfer',
        ingestActionHint: null,
        ingestSecurityId: null,
        ingestShares: null,
        ingestUnitPrice: null,
        ingestFee: null,
        ingestAmount: null,
        ingestSecurityTickerHint: null,
        categoryAccountId: null,
        categoryAccountName: null,
        categoryAccountType: null,
        transferAccountId: CHECKING_ID,
        transferAccountName: 'Checking',
        transferAccountType: 'bank',
        feeAmount: null,
        feeCategoryId: null,
        feeCategoryName: null,
        providerRawPayload: null,
        headerAccountNetAmount: null,
        providerKey: null,
        isMergeWinner: false,
        importSource: null,
        derivedAction: 'transfer',
        accountPostingsOnHeader: 1,
        headerTotalPostings: 1,
        version: 7,
        ...over,
    };
}

const txn = (r: InvestmentRow): RegisterEntry => ({ kind: 'txn', txn: r, groupId: null, legs: null });

const conflictOf = (currentEntries: RegisterEntry[], currentVersion = 9) => problem(
    409, 'This transaction was changed by someone else.', 'transaction-version-conflict',
    { headerId: 'hdr-1', currentVersion, currentEntries },
);

function serve(stub: FetchStub, entries: RegisterEntry[]) {
    stub
        .on('GET', /^\/api\/ledgers$/, [LEDGER])
        .on('GET', /\/accounts$/, ACCOUNTS)
        .on('GET', /\/securities$/, [])
        .on('GET', /\/tags$/, [])
        .on('GET', /\/payees$/, [])
        .on('GET', /\/transactions$/, { entries, cursorForOlder: null, cursorForNewer: null })
        .on('GET', /\/transactions\/index-buckets$/, [])
        .on('GET', /\/transactions\/status-counts$/, { all: 0, cleared: 0, uncleared: 0, reconciling: 0, scheduled: 0, needsReview: 0, hidden: 0 })
        .on('GET', /\/transactions\/[^/]+\/legs$/, [row(), row({ id: 'leg-chk', accountId: CHECKING_ID, amount: -100 })])
        .on('GET', /\/holdings$/, {
            accountId: BROKERAGE_ID, accountName: 'Brokerage', currencyCode: 'USD',
            summary: { portfolioValue: 0, costBasis: 0, unrealizedGain: 0, percentChange: 0, cashBalance: 0, total: 0 },
            positions: [],
        })
        .on('GET', /\/frequent-counterparties$/, { accounts: [], categories: [] })
        .on('GET', /\/similar-payees$/, [])
        .on('GET', /\/merge-candidates$/, [])
        .on('POST', /\/transactions\/balances$/, [])
        .on('POST', /\/transactions\/selection-summary$/, {
            count: 1, totalCount: 1, readOnlyCount: 0, sumOnAccount: 100, currencyCode: 'USD',
        });
}

function renderPage() {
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
        history: createMemoryHistory({ initialEntries: [`/ledgers/${LEDGER_ID}/accounts/${BROKERAGE_ID}`] }),
        context: { queryClient },
    });
    return {
        ...render(
            <QueryClientProvider client={queryClient}>
                {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                <RouterProvider router={router as any} />
            </QueryClientProvider>,
        ),
        queryClient,
    };
}

async function editAmount(payee: string, value: string) {
    fireEvent.doubleClick((await screen.findByText(payee)).closest('[role="row"]')!);
    const amount = await screen.findByLabelText('Amount');
    fireEvent.change(amount, { target: { value } });
    fireEvent.blur(amount);
}

const saveButton = () => screen.getByRole('button', { name: /^save$/i });
const conflictDialog = () => screen.findByRole('dialog', { name: /changed while you were editing/i });
const patches = () => stub.callsTo('PATCH', /\/investment-transactions\/hdr-1$/);

let stub: FetchStub;
beforeEach(() => {
    stub = stubFetch();
    vi.stubGlobal('scrollTo', () => {});
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('saving an edit', () => {
    it('names the version the window showed, and the next save the one the save answered with', async () => {
        serve(stub, [txn(row())]);
        stub.on('PATCH', /\/investment-transactions\/hdr-1$/, () => ({
            entries: [txn(row({ amount: 120, version: 8 }))],
        }));
        renderPage();

        await editAmount('Contribution', '120');
        await userEvent.click(saveButton());
        await waitFor(() => expect(patches()).toHaveLength(1));
        expect((patches()[0]!.body as { version: number }).version).toBe(7);

        await waitFor(() => expect(screen.queryByLabelText('Amount')).not.toBeInTheDocument());
        await editAmount('Contribution', '130');
        await userEvent.click(saveButton());
        await waitFor(() => expect(patches()).toHaveLength(2));
        expect((patches()[1]!.body as { version: number }).version).toBe(8);
    });

    it('names the version the editor opened on, not one a window reload brought in while it was open', async () => {
        const entries = [txn(row())];
        serve(stub, entries);
        stub.on('PATCH', /\/investment-transactions\/hdr-1$/, conflictOf([txn(row({ amount: 150, version: 9 }))]));
        const { queryClient } = renderPage();

        await editAmount('Contribution', '120');
        // Someone else saves the row; an import (or any wholesale change) reloads the window.
        entries[0] = txn(row({ amount: 150, version: 9 }));
        const reads = stub.callsTo('GET', /\/transactions$/).length;
        await queryClient.invalidateQueries({ queryKey: ['register', LEDGER_ID, BROKERAGE_ID] });
        await waitFor(() => expect(stub.callsTo('GET', /\/transactions$/).length).toBeGreaterThan(reads));
        await userEvent.click(saveButton());

        await conflictDialog();
        expect(patches()).toHaveLength(1);
        expect((patches()[0]!.body as { version: number }).version).toBe(7);
    });

    it('lists only the fields where the edit differs from the transaction now', async () => {
        serve(stub, [txn(row())]);
        stub.on('PATCH', /\/investment-transactions\/hdr-1$/, conflictOf([txn(row({ amount: 150, version: 9 }))]));
        renderPage();

        await editAmount('Contribution', '120');
        await userEvent.click(saveButton());

        const dialog = await conflictDialog();
        expect(within(dialog).getByRole('rowheader', { name: 'Amount' })).toBeInTheDocument();
        expect(within(dialog).getAllByRole('rowheader')).toHaveLength(1);
        expect(within(dialog).getByText('$120.00')).toBeInTheDocument();
        expect(within(dialog).getByText('$150.00')).toBeInTheDocument();
    });

    it('Use current drops the edit and shows the transaction as it is now', async () => {
        serve(stub, [txn(row())]);
        stub.on('PATCH', /\/investment-transactions\/hdr-1$/,
            conflictOf([txn(row({ payee: 'Changed Elsewhere', amount: 150, version: 9 }))]));
        renderPage();

        await editAmount('Contribution', '120');
        await userEvent.click(saveButton());
        await userEvent.click(within(await conflictDialog()).getByRole('button', { name: 'Use current' }));

        expect(await screen.findByText('Changed Elsewhere')).toBeInTheDocument();
        expect(screen.queryByLabelText('Amount')).not.toBeInTheDocument();
        expect(patches()).toHaveLength(1);
    });

    it('Keep mine sends the same edit again at the current version', async () => {
        serve(stub, [txn(row())]);
        let sent = 0;
        stub.on('PATCH', /\/investment-transactions\/hdr-1$/, () => {
            sent += 1;
            return sent === 1
                ? conflictOf([txn(row({ amount: 150, version: 9 }))])
                : { entries: [txn(row({ amount: 120, version: 10 }))] };
        });
        renderPage();

        await editAmount('Contribution', '120');
        await userEvent.click(saveButton());
        await userEvent.click(within(await conflictDialog()).getByRole('button', { name: 'Keep mine' }));

        await waitFor(() => expect(patches()).toHaveLength(2));
        const [first, second] = patches().map((c) => c.body as { version: number; amount: number });
        expect(first!.version).toBe(7);
        expect(second!.version).toBe(9);
        expect(second!.amount).toBe(120);
        await waitFor(() => expect(screen.queryByLabelText('Amount')).not.toBeInTheDocument());

        await editAmount('Contribution', '130');
        await userEvent.click(saveButton());
        await waitFor(() => expect(patches()).toHaveLength(3));
        expect((patches()[2]!.body as { version: number }).version).toBe(10);
    });

    it('Cancel closes the dialog and leaves the editor open with the edit', async () => {
        serve(stub, [txn(row())]);
        stub.on('PATCH', /\/investment-transactions\/hdr-1$/, conflictOf([txn(row({ amount: 150, version: 9 }))]));
        renderPage();

        await editAmount('Contribution', '120');
        await userEvent.click(saveButton());
        await userEvent.click(within(await conflictDialog()).getByRole('button', { name: 'Cancel' }));

        await waitFor(() => expect(screen.queryByRole('dialog', { name: /changed while you were editing/i })).not.toBeInTheDocument());
        expect((screen.getByLabelText('Amount') as HTMLInputElement).value).toBe('120');
        expect(patches()).toHaveLength(1);
    });
});

describe('approving a row', () => {
    const pending = row({ origin: 'simplefin', needsReview: true });

    async function openMenu() {
        fireEvent.contextMenu((await screen.findByText('Contribution')).closest('[role="row"]')!);
        return screen.findByRole('menuitem', { name: /^Accept$/ });
    }

    // The menu offers Accept once the row's legs are read and the editor would accept it.
    async function accept() {
        const item = await openMenu();
        await waitFor(() => expect(item).toBeEnabled());
        await userEvent.click(item);
    }

    it('is disabled, with the editor\'s reason, for a row whose editor would not accept it', async () => {
        const unclassified = row({
            origin: 'simplefin', needsReview: true, investmentAction: null, derivedAction: null,
            postingRole: null, transferAccountId: null, transferAccountName: null, transferAccountType: null,
        });
        serve(stub, [txn(unclassified)]);
        stub.on('GET', /\/transactions\/hdr-1\/legs$/, [unclassified, { ...unclassified, id: 'leg-unc', accountId: CHECKING_ID }]);
        renderPage();

        const item = await openMenu();

        await waitFor(() => expect(item).toHaveAttribute('title', 'Pick an action.'));
        expect(item).toBeDisabled();
        await userEvent.click(item);
        expect(stub.callsTo('POST', /\/approve$/)).toHaveLength(0);
        expect(patches()).toHaveLength(0);
    });

    // A feed row that carries only the classifier's hint: its Accept is the editor's save.
    const hintFeed = {
        origin: 'simplefin', needsReview: true, investmentAction: null, derivedAction: null,
        postingRole: null, transferAccountId: null, transferAccountName: null, transferAccountType: null,
        ingestActionHint: 'buy', ingestSecurityId: '00000000-0000-0000-0000-000000000999',
        ingestShares: 10, ingestUnitPrice: 100, ingestAmount: -1000, amount: -1000,
    } satisfies Partial<InvestmentRow>;
    const hintLegs = () => [
        row(hintFeed), row({ ...hintFeed, id: 'leg-unc', accountId: CHECKING_ID, amount: 1000 }),
    ];

    it('says why when the server refuses a hint row accepted from the menu', async () => {
        serve(stub, [txn(row(hintFeed))]);
        stub.on('GET', /\/transactions\/hdr-1\/legs$/, hintLegs());
        stub.on('PATCH', /\/investment-transactions\/hdr-1$/,
            problem(422, 'Shares may have at most 3 decimal places.', 'share-places-exceeded'));
        renderPage();

        await accept();

        const dialog = await screen.findByRole('dialog', { name: /couldn't accept this transaction/i });
        expect(dialog).toHaveTextContent('Shares may have at most 3 decimal places.');
        expect(patches()).toHaveLength(1);
    });

    it('names a conflict as a save, and Keep mine saves at the current version', async () => {
        serve(stub, [txn(row(hintFeed))]);
        stub.on('GET', /\/transactions\/hdr-1\/legs$/, hintLegs());
        let sent = 0;
        stub.on('PATCH', /\/investment-transactions\/hdr-1$/, () => {
            sent += 1;
            return sent === 1
                ? conflictOf([txn(row({ ...hintFeed, payee: 'Changed Elsewhere', version: 9 }))])
                : { entries: [txn(row({ investmentAction: 'buy', derivedAction: 'buy', needsReview: false, version: 10 }))] };
        });
        renderPage();

        await accept();
        const dialog = await conflictDialog();
        await userEvent.click(within(dialog).getByRole('button', { name: 'Keep mine' }));

        await waitFor(() => expect(patches()).toHaveLength(2));
        expect(patches().map((c) => (c.body as { version: number }).version)).toEqual([7, 9]);
        expect(stub.callsTo('POST', /\/approve$/)).toHaveLength(0);
    });

    it('does not offer Accept on legs it is still re-reading: cached legs may predate a write', async () => {
        serve(stub, [txn(row(hintFeed))]);
        let reads = 0;
        let release: () => void = () => undefined;
        stub.on('GET', /\/transactions\/hdr-1\/legs$/, () => {
            reads += 1;
            return reads === 1
                ? hintLegs()
                : new Promise((resolve) => { release = () => resolve(hintLegs()); });
        });
        renderPage();

        const first = await openMenu();
        await waitFor(() => expect(first).toBeEnabled());
        await userEvent.keyboard('{Escape}');
        await waitFor(() => expect(screen.queryByRole('menuitem', { name: /^Accept$/ })).not.toBeInTheDocument());

        // Opened again: the first read is cached, the second is in flight.
        const second = await openMenu();
        await waitFor(() => expect(reads).toBe(2));
        expect(second).toBeDisabled();
        expect(second).toHaveAttribute('title', expect.stringMatching(/checking/i));

        release();
        await waitFor(() => expect(second).toBeEnabled());
    });

    it('accepts a feed row that is only the classifier\'s hint through the editor\'s save', async () => {
        const feed = hintFeed;
        serve(stub, [txn(row(feed))]);
        stub.on('GET', /\/transactions\/hdr-1\/legs$/, hintLegs());
        stub.on('PATCH', /\/investment-transactions\/hdr-1$/, () => ({
            entries: [txn(row({ investmentAction: 'buy', derivedAction: 'buy', needsReview: false, version: 8 }))],
        }));
        renderPage();

        await accept();

        await waitFor(() => expect(patches()).toHaveLength(1));
        expect(patches()[0]!.body).toMatchObject({ action: 'buy', shares: 10, amount: 1000, approve: true, version: 7 });
        expect(stub.callsTo('POST', /\/approve$/)).toHaveLength(0);
    });

    it('names the version as If-Match, and Keep mine approves at the current one', async () => {
        serve(stub, [txn(pending)]);
        let sent = 0;
        stub.on('POST', /\/investment-transactions\/hdr-1\/approve$/, () => {
            sent += 1;
            return sent === 1
                ? conflictOf([txn({ ...pending, version: 9 })])
                : { entries: [txn({ ...pending, needsReview: false, version: 10 })] };
        });
        renderPage();

        await accept();
        const dialog = await conflictDialog();
        expect(dialog).toHaveTextContent(/about to accept it/i);
        await userEvent.click(within(dialog).getByRole('button', { name: 'Keep mine' }));

        await waitFor(() => expect(stub.callsTo('POST', /\/approve$/)).toHaveLength(2));
        expect(stub.callsTo('POST', /\/approve$/).map((c) => c.headers.get('If-Match'))).toEqual(['"7"', '"9"']);
    });

    it('Use current shows the row as it is now', async () => {
        serve(stub, [txn(pending)]);
        stub.on('POST', /\/investment-transactions\/hdr-1\/approve$/,
            conflictOf([txn({ ...pending, payee: 'Changed Elsewhere', version: 9 })]));
        renderPage();

        await accept();
        await userEvent.click(within(await conflictDialog()).getByRole('button', { name: 'Use current' }));

        expect(await screen.findByText('Changed Elsewhere')).toBeInTheDocument();
        expect(stub.callsTo('POST', /\/approve$/)).toHaveLength(1);
    });
});

describe('deleting a row', () => {
    async function deleteRow() {
        fireEvent.contextMenu((await screen.findByText('Contribution')).closest('[role="row"]')!);
        await userEvent.click(await screen.findByRole('menuitem', { name: /^Delete/ }));
        await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: /^Delete$/ }));
    }

    it('names the version as If-Match, and Keep mine deletes at the current one', async () => {
        serve(stub, [txn(row())]);
        let sent = 0;
        stub.on('DELETE', /\/investment-transactions\/hdr-1$/, () => {
            sent += 1;
            return sent === 1 ? conflictOf([txn(row({ version: 9 }))]) : { kind: 'hard-deleted' };
        });
        renderPage();

        await deleteRow();
        await userEvent.click(within(await conflictDialog()).getByRole('button', { name: 'Keep mine' }));

        await waitFor(() => expect(stub.callsTo('DELETE', /\/investment-transactions\/hdr-1$/)).toHaveLength(2));
        expect(stub.callsTo('DELETE', /\/investment-transactions\/hdr-1$/).map((c) => c.headers.get('If-Match')))
            .toEqual(['"7"', '"9"']);
        await waitFor(() => expect(screen.queryByText('Contribution')).not.toBeInTheDocument());
    });
});

describe('a bulk Accept', () => {
    const pending = row({ origin: 'simplefin', needsReview: true });

    async function selectAndApprove() {
        await userEvent.click(await screen.findByRole('checkbox', { name: 'Select transaction leg-1' }));
        await userEvent.click(await screen.findByRole('button', { name: /^Accept$/ }));
    }

    // A feed row as the sync lands it: the brokerage's cash leg and an Uncategorized one, the
    // investment detail only in the ingest carriers.
    const feedLegs = (carriers: Partial<InvestmentRow>) => {
        const feed = {
            origin: 'simplefin', providerKey: 'simplefin', needsReview: true, investmentAction: null,
            derivedAction: null, postingRole: null, transferAccountId: null, transferAccountName: null,
            transferAccountType: null, counterpartyAccountId: null, counterpartyAccountName: null,
            counterpartyAccountType: null, amount: -1858.33, headerTotalPostings: 2, ...carriers,
        } satisfies Partial<InvestmentRow>;
        return [row(feed), row({ ...feed, id: 'leg-unc', accountId: CHECKING_ID, amount: 1858.33, legIndex: 1 })];
    };

    it('leaves a row whose editor would not accept it in the queue and says why', async () => {
        const unclassified = row({
            origin: 'simplefin', needsReview: true, investmentAction: null, derivedAction: null,
            postingRole: null, transferAccountId: null, transferAccountName: null, transferAccountType: null,
        });
        serve(stub, [txn(unclassified)]);
        stub.on('GET', /\/transactions\/hdr-1\/legs$/, feedLegs({}));
        stub.on('POST', /\/bulk-approve$/, { approved: 0 });
        renderPage();

        await selectAndApprove();

        const notice = await screen.findByRole('dialog', { name: /^Accept$/ });
        expect(notice).toHaveTextContent('0 accepted.');
        expect(notice).toHaveTextContent('Contribution (Pick an action.)');
        // Nothing was written: the row is not named to the server at all.
        expect(stub.callsTo('POST', /\/bulk-approve$/)).toHaveLength(0);
        expect(patches()).toHaveLength(0);
    });

    it('accepts a feed row that is only the classifier\'s hint through the editor\'s save', async () => {
        const hinted = row({
            origin: 'simplefin', needsReview: true, investmentAction: null, derivedAction: null,
            postingRole: null, transferAccountId: null, transferAccountName: null, transferAccountType: null,
        });
        serve(stub, [txn(hinted)]);
        stub.on('GET', /\/transactions\/hdr-1\/legs$/, feedLegs({
            ingestActionHint: 'buy', ingestSecurityId: '00000000-0000-0000-0000-000000000999',
            ingestShares: 37.51234567, ingestUnitPrice: 49.5412, ingestAmount: -1858.33,
        }));
        stub.on('PATCH', /\/investment-transactions\/hdr-1$/, () => ({
            entries: [txn(row({ investmentAction: 'buy', derivedAction: 'buy', needsReview: false, version: 8 }))],
        }));
        stub.on('POST', /\/bulk-approve$/, { approved: 0 });
        renderPage();

        await screen.findByText('Contribution');
        const loads = () => stub.callsTo('GET', /\/transactions$/).length;
        const before = loads();
        await selectAndApprove();

        await waitFor(() => expect(patches()).toHaveLength(1));
        // The editor's own Accept: the action is written, the flag rides along, at the window's version.
        expect(patches()[0]!.body).toMatchObject({
            action: 'buy', securityId: '00000000-0000-0000-0000-000000000999',
            shares: 37.51234567, amount: 1858.33, approve: true, version: 7,
        });
        // Settled: the run has finished and the register reloaded its window, so what it did not
        // send is not still on its way.
        await waitFor(() => expect(loads()).toBeGreaterThan(before));
        expect(stub.callsTo('POST', /\/bulk-approve$/)).toHaveLength(0);
        expect(screen.queryByRole('dialog', { name: /^Accept$/ })).not.toBeInTheDocument();
    });

    it('names each selected header\'s version', async () => {
        serve(stub, [txn(pending)]);
        stub.on('POST', /\/bulk-approve$/, { approved: 1 });
        renderPage();

        await selectAndApprove();
        await waitFor(() => expect(stub.callsTo('POST', /\/bulk-approve$/)).toHaveLength(1));
        expect((stub.callsTo('POST', /\/bulk-approve$/)[0]!.body as { selection: unknown }).selection)
            .toMatchObject({ kind: 'explicit', headerIds: ['hdr-1'], headerVersions: { 'hdr-1': 7 } });
    });

    it('refused for changed rows, says nothing was changed and reloads the window', async () => {
        serve(stub, [txn(pending)]);
        stub.on('POST', /\/bulk-approve$/, problem(
            409, 'Rows changed.', 'bulk-version-conflict', { staleCount: 1, staleHeaderIds: ['hdr-1'] }));
        renderPage();

        await screen.findByText('Contribution');
        const loads = () => stub.callsTo('GET', /\/transactions$/).length;
        const before = loads();
        await selectAndApprove();

        const notice = await screen.findByRole('dialog', { name: /selection is out of date/i });
        expect(notice).toHaveTextContent('1 of the selected rows changed since you loaded them. Nothing was changed.');
        await waitFor(() => expect(loads()).toBeGreaterThan(before));
    });
});

describe('merging a row', () => {
    const CONFLICT = 'transaction-version-conflict';
    const imported = row({ payee: 'Imported dupe', origin: 'simplefin', needsReview: true });
    const survivorRow = (over: Partial<InvestmentRow> = {}) =>
        row({ id: 'leg-2', headerId: 'hdr-2', payee: 'Manual keeper', version: 4, ...over });
    const survivorNow = txn(survivorRow({ payee: 'Manual renamed', version: 6 }));
    const candidate = [{
        headerId: 'hdr-2', version: 4, postedAt: '2026-10-02T12:00:00Z', dayDelta: 0, action: 'buy',
        derivedAction: 'buy', securityTicker: 'ETFA', shares: 10, unitPrice: 100, amount: -1000,
        payee: 'Manual keeper', counterpartyAccountId: null, counterpartyAccountName: null, origin: 'manual',
    }];
    const stale = (headerId: string, entries: RegisterEntry[], currentVersion: number) => problem(
        409, 'This transaction was changed by someone else.', CONFLICT, { headerId, currentVersion, currentEntries: entries },
    );
    const merges = () => stub.callsTo('POST', /\/investment-transactions\/hdr-1\/merge$/);
    const survivorDialog = () =>
        screen.findByRole('dialog', { name: /the transaction you are merging into changed while you were editing/i });

    function serveWindow() {
        serve(stub, [txn(imported), txn(survivorRow())]);
        stub.on('GET', /\/transactions\/[^/]+\/legs$/, [imported]);
        stub.on('GET', /\/investment-transactions\/hdr-1\/merge-candidates$/, candidate);
    }

    async function fold() {
        fireEvent.doubleClick((await screen.findByText('Imported dupe')).closest('[role="row"]')!);
        fireEvent.click(await screen.findByRole('button', { name: /ETFA.*10 sh/i }));
        fireEvent.click(await screen.findByRole('button', { name: /fold into selected/i }));
    }

    it('names the survivor\'s version and the edited row\'s', async () => {
        serveWindow();
        stub.on('POST', /\/investment-transactions\/hdr-1\/merge$/, { entries: [txn(survivorRow({ version: 5 }))] });
        renderPage();

        await fold();
        await waitFor(() => expect(merges()).toHaveLength(1));
        expect(merges()[0]!.body).toEqual({ fromHeaderId: 'hdr-2', fromVersion: 4, version: 7 });
    });

    it('a change to the row being folded keeps the usual dialog, and Keep mine moves its version alone', async () => {
        serveWindow();
        stub.on('POST', /\/investment-transactions\/hdr-1\/merge$/, () => (merges().length === 1
            ? stale('hdr-1', [txn(row({ ...imported, version: 9 }))], 9)
            : { entries: [txn(survivorRow({ version: 5 }))] }));
        renderPage();

        await fold();
        await userEvent.click(within(await conflictDialog()).getByRole('button', { name: 'Keep mine' }));

        await waitFor(() => expect(merges()).toHaveLength(2));
        expect(merges()[1]!.body).toEqual({ fromHeaderId: 'hdr-2', fromVersion: 4, version: 9 });
    });

    it('a change to the survivor says so, and Keep mine moves the survivor\'s version alone', async () => {
        serveWindow();
        stub.on('POST', /\/investment-transactions\/hdr-1\/merge$/, () => (merges().length === 1
            ? stale('hdr-2', [survivorNow], 6)
            : { entries: [txn(survivorRow({ version: 7 }))] }));
        renderPage();

        await fold();
        const dialog = await survivorDialog();
        expect(dialog).toHaveTextContent('Manual renamed');
        expect(within(dialog).queryByRole('table')).not.toBeInTheDocument();
        await userEvent.click(within(dialog).getByRole('button', { name: 'Keep mine' }));

        await waitFor(() => expect(merges()).toHaveLength(2));
        expect(merges()[1]!.body).toEqual({ fromHeaderId: 'hdr-2', fromVersion: 6, version: 7 });
    });

    it('Use current drops the merge, seats the survivor in its own slot and leaves the edited row', async () => {
        serveWindow();
        stub.on('POST', /\/investment-transactions\/hdr-1\/merge$/, stale('hdr-2', [survivorNow], 6));
        renderPage();

        await fold();
        await userEvent.click(within(await survivorDialog()).getByRole('button', { name: 'Use current' }));

        expect(await screen.findByText('Manual renamed')).toBeInTheDocument();
        expect(screen.queryByText('Manual keeper')).not.toBeInTheDocument();
        expect(screen.getByText('Imported dupe')).toBeInTheDocument();
        expect(merges()).toHaveLength(1);
    });

    it('refreshes the candidate list after a survivor conflict', async () => {
        serveWindow();
        stub.on('POST', /\/investment-transactions\/hdr-1\/merge$/, stale('hdr-2', [survivorNow], 6));
        renderPage();

        await fold();
        await survivorDialog();
        await waitFor(() => expect(
            stub.callsTo('GET', /\/investment-transactions\/hdr-1\/merge-candidates$/).length).toBeGreaterThan(1));
    });

    it('says there is nothing to merge into, with no Keep mine, when the survivor is gone', async () => {
        serveWindow();
        stub.on('POST', /\/investment-transactions\/hdr-1\/merge$/, stale('hdr-2', [], 6));
        renderPage();

        await fold();
        const dialog = await survivorDialog();
        expect(dialog).toHaveTextContent(/nothing to merge into/i);
        expect(within(dialog).queryByRole('button', { name: 'Keep mine' })).not.toBeInTheDocument();
    });

    it('after Cancel, a second Save names the survivor\'s current version, not the one the chip held', async () => {
        serveWindow();
        stub.on('POST', /\/investment-transactions\/hdr-1\/merge$/, () => (merges().length === 1
            ? stale('hdr-2', [survivorNow], 6)
            : { entries: [txn(survivorRow({ version: 7 }))] }));
        renderPage();

        await fold();
        await userEvent.click(within(await survivorDialog()).getByRole('button', { name: 'Cancel' }));
        await userEvent.click(await screen.findByRole('button', { name: /fold into selected/i }));

        await waitFor(() => expect(merges()).toHaveLength(2));
        expect(merges()[1]!.body).toEqual({ fromHeaderId: 'hdr-2', fromVersion: 6, version: 7 });
    });

    it('after Cancel, a second Save with the survivor gone sends nothing and says why', async () => {
        serveWindow();
        stub.on('POST', /\/investment-transactions\/hdr-1\/merge$/, stale('hdr-2', [], 6));
        renderPage();

        await fold();
        await userEvent.click(within(await survivorDialog()).getByRole('button', { name: 'Cancel' }));
        await userEvent.click(await screen.findByRole('button', { name: /fold into selected/i }));

        expect(await screen.findByText(/nothing to merge into/i)).toBeInTheDocument();
        expect(merges()).toHaveLength(1);
    });

    it('asks again when the edited row moved on after the survivor was kept', async () => {
        serveWindow();
        stub.on('POST', /\/investment-transactions\/hdr-1\/merge$/, () => {
            if (merges().length === 1) return stale('hdr-2', [survivorNow], 6);
            if (merges().length === 2) return stale('hdr-1', [txn(row({ ...imported, version: 9 }))], 9);
            return { entries: [txn(survivorRow({ version: 7 }))] };
        });
        renderPage();

        await fold();
        await userEvent.click(within(await survivorDialog()).getByRole('button', { name: 'Keep mine' }));
        await userEvent.click(within(await conflictDialog()).getByRole('button', { name: 'Keep mine' }));

        await waitFor(() => expect(merges()).toHaveLength(3));
        expect(merges()[2]!.body).toEqual({ fromHeaderId: 'hdr-2', fromVersion: 6, version: 9 });
    });
});
