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
import { NO_NOTES } from '@/lib/annotations/rowNotesFixture';
import { problem, stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import type { AccountSummary, BankRow, LedgerSummary, RegisterEntry } from '@/lib/types';

/**
 * FU-100 on the bank register, mocked at `fetch`: every single-row write names the
 * version the window showed, and a refusal for a stale one opens one dialog with three
 * ways out (Use current, Keep mine, Cancel). A bulk write over an explicit selection
 * names each header's version, and its refusal says nothing was changed.
 */

const LEDGER_ID = '00000000-0000-0000-0000-000000000010';
const CHECKING = '00000000-0000-0000-0000-000000000100';
const GROCERIES = '00000000-0000-0000-0000-000000000302';

const LEDGER: LedgerSummary = { id: LEDGER_ID, name: 'Personal', role: 'owner', currencyCode: 'USD' };

function account(over: Partial<AccountSummary> & { id: string; name: string }): AccountSummary {
    return {
        ledgerId: LEDGER_ID,
        parentId: null,
        accountType: 'category',
        categoryKind: 'expense',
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

const ACCOUNTS: AccountSummary[] = [
    account({ id: CHECKING, name: 'Checking', accountType: 'bank', categoryKind: null }),
    account({ id: GROCERIES, name: 'Groceries' }),
];

function row(over: Partial<BankRow> = {}): BankRow {
    return {
        ...NO_NOTES,
        kind: 'bank',
        id: 'leg-1',
        headerId: 'hdr-1',
        accountId: CHECKING,
        payee: 'Corner Shop',
        amount: -10,
        postedAt: '2026-10-02T12:00:00Z',
        transactedAt: null,
        status: 'uncleared',
        isHidden: false,
        balanceAfter: 90,
        currencyCode: 'USD',
        balanceCurrencyCode: 'USD',
        origin: 'manual',
        isPending: false,
        externalId: null,
        checkNumber: null,
        counterpartyId: 'cp-1',
        txnGroupId: null,
        legIndex: 0,
        counterpartyAccountId: GROCERIES,
        counterpartyAccountName: 'Groceries',
        counterpartyAccountType: 'category',
        clearedAt: null,
        clearedByUserId: null,
        createdAt: '2026-10-02T12:00:00Z',
        onlineMatchFitid: null,
        onlineMatchFiId: null,
        needsReview: false,
        providerRawPayload: null,
        headerAccountNetAmount: null,
        providerKey: null,
        isMergeWinner: false,
        importSource: null,
        derivedAction: null,
        accountPostingsOnHeader: 1,
        headerTotalPostings: 1,
        version: 7,
        ...over,
    };
}

const txn = (r: BankRow): RegisterEntry => ({ kind: 'txn', txn: r, groupId: null, legs: null });

const CONFLICT = 'transaction-version-conflict';
const conflictOf = (currentEntries: RegisterEntry[], currentVersion = 9) => problem(
    409, 'This transaction was changed by someone else.', CONFLICT,
    { headerId: 'hdr-1', currentVersion, currentEntries },
);

/** The register server: one window, the same however often it is asked. */
function serve(stub: FetchStub, entries: RegisterEntry[]) {
    stub
        .on('GET', /^\/api\/ledgers$/, [LEDGER])
        .on('GET', /\/accounts$/, ACCOUNTS)
        .on('GET', /\/tags$/, [])
        .on('GET', /\/payees$/, [])
        .on('GET', /\/transactions$/, (c: { search: URLSearchParams }) => ({
            entries: c.search.get('account_id') === CHECKING ? entries : [],
            cursorForOlder: null,
            cursorForNewer: null,
        }))
        .on('GET', /\/transactions\/index-buckets$/, [])
        .on('GET', /\/transactions\/status-counts$/, { all: 0, cleared: 0, uncleared: 0, reconciling: 0, scheduled: 0, needsReview: 0, hidden: 0 })
        .on('GET', /\/frequent-counterparties$/, { accounts: [], categories: [] })
        .on('GET', /\/similar-payees$/, [])
        .on('GET', /\/merge-candidates$/, [])
        .on('POST', /\/transactions\/balances$/, [])
        .on('POST', /\/transactions\/selection-summary$/, {
            count: 1, totalCount: 1, readOnlyCount: 0, sumOnAccount: -10, currencyCode: 'USD',
        });
}

function renderPage() {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = createRootRoute();
    const registerRoute = createRoute({
        getParentRoute: () => root,
        path: '/ledgers/$ledgerId/accounts/$accountId',
        component: BankRegisterPage,
    });
    const ledgerRoute = createRoute({
        getParentRoute: () => root,
        path: '/ledgers/$ledgerId',
        component: () => <main>ledger</main>,
    });
    const router = createRouter({
        routeTree: root.addChildren([registerRoute, ledgerRoute]),
        history: createMemoryHistory({ initialEntries: [`/ledgers/${LEDGER_ID}/accounts/${CHECKING}`] }),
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

async function rowWith(text: string): Promise<HTMLElement> {
    return (await screen.findByText(text)).closest('[role="row"]') as HTMLElement;
}

/** Open the row's editor and set its check number, as the user would. */
async function editCheckNumber(payee: string, value: string) {
    fireEvent.doubleClick(await rowWith(payee));
    fireEvent.change(await screen.findByLabelText('Check number'), { target: { value } });
}

const saveButton = () => screen.getByRole('button', { name: /^save$/i });
const conflictDialog = () => screen.findByRole('dialog', { name: /changed while you were editing/i });
const patches = () => stub.callsTo('PATCH', /\/transactions\/hdr-1$/);

let stub: FetchStub;
beforeEach(() => {
    stub = stubFetch();
    vi.stubGlobal('scrollTo', () => {});
});
afterEach(() => {
    vi.unstubAllGlobals();
});

describe('saving an edit', () => {
    it('names the version the window showed, and the next save names the one the save answered with', async () => {
        serve(stub, [txn(row())]);
        stub.on('PATCH', /\/transactions\/hdr-1$/, () => ({
            entries: [txn(row({ checkNumber: '1001', version: 8 }))],
        }));
        renderPage();

        await editCheckNumber('Corner Shop', '1001');
        await userEvent.click(saveButton());
        await waitFor(() => expect(patches()).toHaveLength(1));
        expect((patches()[0]!.body as { version: number }).version).toBe(7);

        await waitFor(() => expect(screen.queryByLabelText('Check number')).not.toBeInTheDocument());
        await editCheckNumber('Corner Shop', '1002');
        await userEvent.click(saveButton());
        await waitFor(() => expect(patches()).toHaveLength(2));
        expect((patches()[1]!.body as { version: number }).version).toBe(8);
    });

    it('names the version the editor opened on, not one a window reload brought in while it was open', async () => {
        const entries = [txn(row())];
        serve(stub, entries);
        stub.on('PATCH', /\/transactions\/hdr-1$/, conflictOf([txn(row({ checkNumber: '555', version: 9 }))]));
        const { queryClient } = renderPage();

        await editCheckNumber('Corner Shop', '1001');
        // Someone else saves the row; an import (or any wholesale change) reloads the window.
        entries[0] = txn(row({ checkNumber: '555', version: 9 }));
        const reads = stub.callsTo('GET', /\/transactions$/).length;
        await queryClient.invalidateQueries({ queryKey: ['register', LEDGER_ID, CHECKING] });
        await waitFor(() => expect(stub.callsTo('GET', /\/transactions$/).length).toBeGreaterThan(reads));
        await userEvent.click(saveButton());

        // Version 7 went out, so the refusal reached the reader instead of a silent overwrite.
        await conflictDialog();
        expect(patches()).toHaveLength(1);
        expect((patches()[0]!.body as { version: number }).version).toBe(7);
    });

    it('lists only the fields where the edit differs from the transaction now', async () => {
        // Someone else changed the check number; the payee, memo and the rest are as loaded.
        const current = txn(row({ checkNumber: '1002', version: 9 }));
        serve(stub, [txn(row())]);
        stub.on('PATCH', /\/transactions\/hdr-1$/, conflictOf([current]));
        renderPage();

        await editCheckNumber('Corner Shop', '1001');
        await userEvent.click(saveButton());

        const dialog = await conflictDialog();
        expect(within(dialog).getByRole('rowheader', { name: 'Check number' })).toBeInTheDocument();
        expect(within(dialog).getAllByRole('rowheader')).toHaveLength(1);
        expect(within(dialog).getByText('1001')).toBeInTheDocument();
        expect(within(dialog).getByText('1002')).toBeInTheDocument();
        expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
        expect(within(dialog).getByRole('button', { name: 'Use current' })).toBeInTheDocument();
        expect(within(dialog).getByRole('button', { name: 'Keep mine' })).toBeInTheDocument();
    });

    it('Use current drops the edit and shows the transaction as it is now', async () => {
        const current = txn(row({ payee: 'Changed Elsewhere', checkNumber: '1002', version: 9 }));
        serve(stub, [txn(row())]);
        stub.on('PATCH', /\/transactions\/hdr-1$/, conflictOf([current]));
        renderPage();

        await editCheckNumber('Corner Shop', '1001');
        await userEvent.click(saveButton());
        await userEvent.click(within(await conflictDialog()).getByRole('button', { name: 'Use current' }));

        expect(await screen.findByText('Changed Elsewhere')).toBeInTheDocument();
        expect(screen.queryByText('Corner Shop')).not.toBeInTheDocument();
        expect(screen.queryByLabelText('Check number')).not.toBeInTheDocument();
        expect(patches()).toHaveLength(1);
    });

    it('Keep mine sends the same edit again at the current version, and the answer\'s version is the next one', async () => {
        const current = txn(row({ checkNumber: '1002', version: 9 }));
        serve(stub, [txn(row())]);
        let sent = 0;
        stub.on('PATCH', /\/transactions\/hdr-1$/, () => {
            sent += 1;
            return sent === 1 ? conflictOf([current]) : { entries: [txn(row({ checkNumber: '1001', version: 10 }))] };
        });
        renderPage();

        await editCheckNumber('Corner Shop', '1001');
        await userEvent.click(saveButton());
        await userEvent.click(within(await conflictDialog()).getByRole('button', { name: 'Keep mine' }));

        await waitFor(() => expect(patches()).toHaveLength(2));
        const [first, second] = patches().map((c) => c.body as { version: number; checkNumber: string });
        expect(first!.version).toBe(7);
        expect(second!.version).toBe(9);
        expect(second!.checkNumber).toBe(first!.checkNumber);
        await waitFor(() => expect(screen.queryByLabelText('Check number')).not.toBeInTheDocument());

        await editCheckNumber('Corner Shop', '1003');
        await userEvent.click(saveButton());
        await waitFor(() => expect(patches()).toHaveLength(3));
        expect((patches()[2]!.body as { version: number }).version).toBe(10);
    });

    it('Keep mine asks again when the transaction moved on a second time', async () => {
        const second = txn(row({ checkNumber: '1002', version: 9 }));
        const third = txn(row({ checkNumber: '1004', version: 11 }));
        serve(stub, [txn(row())]);
        let sent = 0;
        stub.on('PATCH', /\/transactions\/hdr-1$/, () => {
            sent += 1;
            if (sent === 1) return conflictOf([second], 9);
            if (sent === 2) return conflictOf([third], 11);
            return { entries: [txn(row({ checkNumber: '1001', version: 12 }))] };
        });
        renderPage();

        await editCheckNumber('Corner Shop', '1001');
        await userEvent.click(saveButton());
        await userEvent.click(within(await conflictDialog()).getByRole('button', { name: 'Keep mine' }));
        const again = await conflictDialog();
        await waitFor(() => expect(within(again).getByText('1004')).toBeInTheDocument());
        await userEvent.click(within(again).getByRole('button', { name: 'Keep mine' }));

        await waitFor(() => expect(patches()).toHaveLength(3));
        expect((patches()[2]!.body as { version: number }).version).toBe(11);
    });

    it('Cancel closes the dialog and changes nothing: the editor keeps the edit, the row stays as loaded', async () => {
        const current = txn(row({ checkNumber: '1002', version: 9 }));
        serve(stub, [txn(row())]);
        stub.on('PATCH', /\/transactions\/hdr-1$/, conflictOf([current]));
        renderPage();

        await editCheckNumber('Corner Shop', '1001');
        await userEvent.click(saveButton());
        await userEvent.click(within(await conflictDialog()).getByRole('button', { name: 'Cancel' }));

        await waitFor(() => expect(screen.queryByRole('dialog', { name: /changed while you were editing/i })).not.toBeInTheDocument());
        expect((screen.getByLabelText('Check number') as HTMLInputElement).value).toBe('1001');
        expect(patches()).toHaveLength(1);
        expect(screen.queryByText('1002')).not.toBeInTheDocument();
    });

    it('says so, with no Keep mine, when the transaction is gone', async () => {
        serve(stub, [txn(row())]);
        stub.on('PATCH', /\/transactions\/hdr-1$/, conflictOf([], 9));
        renderPage();

        await editCheckNumber('Corner Shop', '1001');
        await userEvent.click(saveButton());

        const dialog = await conflictDialog();
        expect(dialog).toHaveTextContent(/deleted or merged into another transaction/i);
        expect(within(dialog).queryByRole('button', { name: 'Keep mine' })).not.toBeInTheDocument();
        await userEvent.click(within(dialog).getByRole('button', { name: 'Use current' }));
        await waitFor(() => expect(screen.queryByText('Corner Shop')).not.toBeInTheDocument());
    });
});

describe('merging a row', () => {
    const candidate = [{
        headerId: 'hdr-2', version: 4, payee: 'Manual entry', postedAt: '2026-10-02T12:00:00Z',
        postings: [{ counterpartyAccountId: GROCERIES, counterpartyAccountName: 'Groceries' }],
        origin: 'manual',
    }];
    const imported = row({ origin: 'simplefin', needsReview: true });

    async function fold() {
        fireEvent.doubleClick(await rowWith('Corner Shop'));
        await userEvent.click(await screen.findByTitle(/^Folds this feed row into your manual row of 2026-10-02,/));
        await userEvent.click(screen.getByRole('button', { name: /fold into selected/i }));
    }

    it('names the survivor\'s version and the edited row\'s', async () => {
        serve(stub, [txn(imported)]);
        stub.on('GET', /\/transactions\/hdr-1\/merge-candidates$/, candidate);
        stub.on('POST', /\/transactions\/hdr-1\/merge$/, { entries: [txn(row({ headerId: 'hdr-2', version: 5 }))] });
        renderPage();

        await fold();
        await waitFor(() => expect(stub.callsTo('POST', /\/merge$/)).toHaveLength(1));
        expect(stub.callsTo('POST', /\/merge$/)[0]!.body).toEqual({ fromHeaderId: 'hdr-2', fromVersion: 4, version: 7 });
    });

    it('a refused merge opens the same dialog, and Keep mine merges at the current version', async () => {
        serve(stub, [txn(imported)]);
        stub.on('GET', /\/transactions\/hdr-1\/merge-candidates$/, candidate);
        let sent = 0;
        stub.on('POST', /\/transactions\/hdr-1\/merge$/, () => {
            sent += 1;
            return sent === 1
                ? conflictOf([txn(row({ origin: 'simplefin', needsReview: true, version: 9 }))])
                : { entries: [txn(row({ headerId: 'hdr-2', version: 5 }))] };
        });
        renderPage();

        await fold();
        const dialog = await conflictDialog();
        expect(dialog).toHaveTextContent(/about to merge it/i);
        await userEvent.click(within(dialog).getByRole('button', { name: 'Keep mine' }));

        await waitFor(() => expect(stub.callsTo('POST', /\/merge$/)).toHaveLength(2));
        expect(stub.callsTo('POST', /\/merge$/)[1]!.body).toEqual({ fromHeaderId: 'hdr-2', fromVersion: 4, version: 9 });
    });

    describe('when the transaction being merged into is the one that changed', () => {
        const survivorRow = (over: Partial<BankRow> = {}) =>
            row({ id: 'leg-2', headerId: 'hdr-2', payee: 'Manual entry', version: 4, ...over });
        const survivorNow = txn(survivorRow({ payee: 'Manual renamed', amount: -12, version: 6 }));
        const survivorConflict = (entries: RegisterEntry[] = [survivorNow], currentVersion = 6) => problem(
            409, 'This transaction was changed by someone else.', CONFLICT,
            { headerId: 'hdr-2', currentVersion, currentEntries: entries },
        );
        const merges = () => stub.callsTo('POST', /\/transactions\/hdr-1\/merge$/);
        const titled = /the transaction you are merging into changed while you were editing/i;
        const survivorDialog = () => screen.findByRole('dialog', { name: titled });

        function serveWindow() {
            serve(stub, [txn(imported), txn(survivorRow())]);
            stub.on('GET', /\/transactions\/hdr-1\/merge-candidates$/, candidate);
        }

        it('says so, describes the survivor as it is now, and does not diff the edit against it', async () => {
            serveWindow();
            stub.on('POST', /\/transactions\/hdr-1\/merge$/, survivorConflict());
            renderPage();

            await fold();
            const dialog = await survivorDialog();
            expect(dialog).toHaveTextContent('Manual renamed');
            expect(dialog).toHaveTextContent(/keep mine merges into it as it is now/i);
            expect(within(dialog).queryByRole('table')).not.toBeInTheDocument();
        });

        it('Keep mine sends the survivor\'s current version and the edited row\'s own, unchanged', async () => {
            serveWindow();
            stub.on('POST', /\/transactions\/hdr-1\/merge$/, () => (merges().length === 1
                ? survivorConflict()
                : { entries: [txn(survivorRow({ version: 7 }))] }));
            renderPage();

            await fold();
            await userEvent.click(within(await survivorDialog()).getByRole('button', { name: 'Keep mine' }));

            await waitFor(() => expect(merges()).toHaveLength(2));
            expect(merges()[0]!.body).toEqual({ fromHeaderId: 'hdr-2', fromVersion: 4, version: 7 });
            expect(merges()[1]!.body).toEqual({ fromHeaderId: 'hdr-2', fromVersion: 6, version: 7 });
        });

        it('Use current drops the merge, seats the survivor in its own slot and leaves the edited row', async () => {
            serveWindow();
            stub.on('POST', /\/transactions\/hdr-1\/merge$/, survivorConflict());
            renderPage();

            await fold();
            await userEvent.click(within(await survivorDialog()).getByRole('button', { name: 'Use current' }));

            expect(await screen.findByText('Manual renamed')).toBeInTheDocument();
            expect(screen.queryByText('Manual entry')).not.toBeInTheDocument();
            expect(screen.getByText('Corner Shop')).toBeInTheDocument();
            expect(merges()).toHaveLength(1);
        });

        it('refreshes the candidate list so it shows the survivor\'s current version', async () => {
            serveWindow();
            stub.on('POST', /\/transactions\/hdr-1\/merge$/, survivorConflict());
            renderPage();

            await fold();
            await survivorDialog();
            const candidateReads = () => stub.callsTo('GET', /\/transactions\/hdr-1\/merge-candidates$/);
            await waitFor(() => expect(candidateReads().length).toBeGreaterThan(1));
        });

        it('says there is nothing to merge into, with no Keep mine, when the survivor is gone', async () => {
            serveWindow();
            stub.on('POST', /\/transactions\/hdr-1\/merge$/, survivorConflict([]));
            renderPage();

            await fold();
            const dialog = await survivorDialog();
            expect(dialog).toHaveTextContent(/nothing to merge into/i);
            expect(within(dialog).queryByRole('button', { name: 'Keep mine' })).not.toBeInTheDocument();
            await userEvent.click(within(dialog).getByRole('button', { name: 'Use current' }));
            await waitFor(() => expect(screen.queryByText('Manual entry')).not.toBeInTheDocument());
            expect(screen.getByText('Corner Shop')).toBeInTheDocument();
        });

        it('after Cancel, a second Save names the survivor\'s current version, not the one the chip held', async () => {
            serveWindow();
            stub.on('POST', /\/transactions\/hdr-1\/merge$/, () => (merges().length === 1
                ? survivorConflict()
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
            stub.on('POST', /\/transactions\/hdr-1\/merge$/, survivorConflict([]));
            renderPage();

            await fold();
            await userEvent.click(within(await survivorDialog()).getByRole('button', { name: 'Cancel' }));
            await userEvent.click(await screen.findByRole('button', { name: /fold into selected/i }));

            expect(await screen.findByText(/nothing to merge into/i)).toBeInTheDocument();
            expect(merges()).toHaveLength(1);
        });

        it('asks again when the edited row moved on after the survivor was kept', async () => {
            serveWindow();
            stub.on('POST', /\/transactions\/hdr-1\/merge$/, () => {
                if (merges().length === 1) return survivorConflict();
                if (merges().length === 2) return conflictOf([txn(row({ origin: 'simplefin', needsReview: true, version: 9 }))]);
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
});

describe('approving a row', () => {
    const pending = row({ origin: 'simplefin', needsReview: true });

    async function accept() {
        await userEvent.pointer({ keys: '[MouseRight]', target: await screen.findByText('Corner Shop') });
        await userEvent.click(await screen.findByRole('menuitem', { name: /^Accept$/ }));
    }

    it('names the version as If-Match', async () => {
        serve(stub, [txn(pending)]);
        stub.on('POST', /\/transactions\/hdr-1\/approve$/, { entries: [txn({ ...pending, needsReview: false, version: 8 })] });
        renderPage();

        await accept();
        await waitFor(() => expect(stub.callsTo('POST', /\/approve$/)).toHaveLength(1));
        expect(stub.callsTo('POST', /\/approve$/)[0]!.headers.get('If-Match')).toBe('"7"');
    });

    it('Use current shows the row as it is now', async () => {
        serve(stub, [txn(pending)]);
        stub.on('POST', /\/transactions\/hdr-1\/approve$/,
            conflictOf([txn({ ...pending, payee: 'Changed Elsewhere', version: 9 })]));
        renderPage();

        await accept();
        const dialog = await conflictDialog();
        expect(dialog).toHaveTextContent(/about to approve it/i);
        await userEvent.click(within(dialog).getByRole('button', { name: 'Use current' }));

        expect(await screen.findByText('Changed Elsewhere')).toBeInTheDocument();
        expect(stub.callsTo('POST', /\/approve$/)).toHaveLength(1);
    });

    it('Keep mine approves again at the current version', async () => {
        serve(stub, [txn(pending)]);
        let sent = 0;
        stub.on('POST', /\/transactions\/hdr-1\/approve$/, () => {
            sent += 1;
            return sent === 1
                ? conflictOf([txn({ ...pending, version: 9 })])
                : { entries: [txn({ ...pending, needsReview: false, version: 10 })] };
        });
        renderPage();

        await accept();
        await userEvent.click(within(await conflictDialog()).getByRole('button', { name: 'Keep mine' }));
        await waitFor(() => expect(stub.callsTo('POST', /\/approve$/)).toHaveLength(2));
        expect(stub.callsTo('POST', /\/approve$/)[1]!.headers.get('If-Match')).toBe('"9"');
    });

    it('Cancel leaves the row waiting for review', async () => {
        serve(stub, [txn(pending)]);
        stub.on('POST', /\/transactions\/hdr-1\/approve$/, conflictOf([txn({ ...pending, version: 9 })]));
        renderPage();

        await accept();
        await userEvent.click(within(await conflictDialog()).getByRole('button', { name: 'Cancel' }));

        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        expect(stub.callsTo('POST', /\/approve$/)).toHaveLength(1);
        // Still waiting: the menu offers Accept again.
        await userEvent.pointer({ keys: '[MouseRight]', target: screen.getByText('Corner Shop') });
        expect(await screen.findByRole('menuitem', { name: /^Accept$/ })).toBeInTheDocument();
    });
});

describe('deleting a row', () => {
    async function deleteRow() {
        await userEvent.pointer({ keys: '[MouseRight]', target: await screen.findByText('Corner Shop') });
        await userEvent.click(await screen.findByRole('menuitem', { name: /^Delete$/ }));
        await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: /^Delete$/ }));
    }

    it('names the version as If-Match', async () => {
        serve(stub, [txn(row())]);
        stub.on('DELETE', /\/transactions\/hdr-1$/, { kind: 'hard-deleted' });
        renderPage();

        await deleteRow();
        await waitFor(() => expect(stub.callsTo('DELETE', /\/transactions\/hdr-1$/)).toHaveLength(1));
        expect(stub.callsTo('DELETE', /\/transactions\/hdr-1$/)[0]!.headers.get('If-Match')).toBe('"7"');
        await waitFor(() => expect(screen.queryByText('Corner Shop')).not.toBeInTheDocument());
    });

    it('Keep mine deletes at the current version', async () => {
        serve(stub, [txn(row())]);
        let sent = 0;
        stub.on('DELETE', /\/transactions\/hdr-1$/, () => {
            sent += 1;
            return sent === 1 ? conflictOf([txn(row({ version: 9 }))]) : { kind: 'hard-deleted' };
        });
        renderPage();

        await deleteRow();
        const dialog = await conflictDialog();
        expect(dialog).toHaveTextContent(/about to delete it/i);
        await userEvent.click(within(dialog).getByRole('button', { name: 'Keep mine' }));

        await waitFor(() => expect(stub.callsTo('DELETE', /\/transactions\/hdr-1$/)).toHaveLength(2));
        expect(stub.callsTo('DELETE', /\/transactions\/hdr-1$/)[1]!.headers.get('If-Match')).toBe('"9"');
        await waitFor(() => expect(screen.queryByText('Corner Shop')).not.toBeInTheDocument());
    });

    it('Use current keeps the row, as it is now', async () => {
        serve(stub, [txn(row())]);
        stub.on('DELETE', /\/transactions\/hdr-1$/,
            conflictOf([txn(row({ payee: 'Changed Elsewhere', version: 9 }))]));
        renderPage();

        await deleteRow();
        await userEvent.click(within(await conflictDialog()).getByRole('button', { name: 'Use current' }));

        expect(await screen.findByText('Changed Elsewhere')).toBeInTheDocument();
        expect(stub.callsTo('DELETE', /\/transactions\/hdr-1$/)).toHaveLength(1);
    });
});

describe('a bulk delete', () => {
    async function selectAndDelete(selectAll: boolean) {
        if (selectAll) {
            await userEvent.click(await screen.findByRole('checkbox', { name: /^select all/i }));
        } else {
            await userEvent.click(await screen.findByRole('checkbox', { name: 'Select transaction leg-1' }));
        }
        await userEvent.click(await screen.findByRole('button', { name: /^Delete$/ }));
        await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: /^Delete$/ }));
    }

    it('names each selected header\'s version', async () => {
        serve(stub, [txn(row())]);
        stub.on('POST', /\/bulk-delete$/, { hardDeleted: 1, softHidden: 0 });
        renderPage();

        await selectAndDelete(false);
        await waitFor(() => expect(stub.callsTo('POST', /\/bulk-delete$/)).toHaveLength(1));
        expect((stub.callsTo('POST', /\/bulk-delete$/)[0]!.body as { selection: unknown }).selection)
            .toMatchObject({ kind: 'explicit', headerIds: ['hdr-1'], headerVersions: { 'hdr-1': 7 } });
    });

    it('names none for a select-all', async () => {
        serve(stub, [txn(row())]);
        stub.on('POST', /\/bulk-delete$/, { hardDeleted: 1, softHidden: 0 });
        renderPage();

        await selectAndDelete(true);
        await waitFor(() => expect(stub.callsTo('POST', /\/bulk-delete$/)).toHaveLength(1));
        const sent = (stub.callsTo('POST', /\/bulk-delete$/)[0]!.body as { selection: Record<string, unknown> }).selection;
        expect(sent.kind).toBe('all');
        expect(sent).not.toHaveProperty('headerVersions');
    });

    it('refused for changed rows, says nothing was changed and reloads the window', async () => {
        serve(stub, [txn(row())]);
        stub.on('POST', /\/bulk-delete$/, problem(
            409, 'Rows changed.', 'bulk-version-conflict', { staleCount: 1, staleHeaderIds: ['hdr-1'] }));
        renderPage();

        await screen.findByText('Corner Shop');
        const loads = () => stub.callsTo('GET', /\/transactions$/).length;
        const before = loads();
        await selectAndDelete(false);

        const notice = await screen.findByRole('dialog', { name: /selection is out of date/i });
        expect(notice).toHaveTextContent('1 of the selected rows changed since you loaded them. Nothing was changed.');
        await waitFor(() => expect(loads()).toBeGreaterThan(before));
        expect(screen.queryByRole('dialog', { name: /couldn't delete/i })).not.toBeInTheDocument();
    });
});
