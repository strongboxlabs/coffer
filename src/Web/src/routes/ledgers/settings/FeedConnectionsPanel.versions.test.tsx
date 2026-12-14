import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { FeedConnectionsPanel } from './FeedConnectionsPanel';
import { problem, stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import type { AccountSummary, FeedConnectionAccountDto, FeedConnectionSummary } from '@/lib/types';

/**
 * FU-100 on the bank-feed panel, mocked at `fetch`: binding, unbinding and the sync-from
 * date each write the account, so each names the version the accounts list holds when the
 * action is taken (the unbind as `If-Match`, the others in the body), and a refusal for a
 * stale one opens the shared dialog.
 */

const LEDGER_ID = '00000000-0000-0000-0000-000000000010';
const ACCOUNT_ID = 'ledger-acct-checking';
/** The accounts list, not a connection's own accounts. */
const LIST_URL = /\/ledgers\/[^/]+\/accounts$/;
const MAPPING_URL =/\/accounts\/ledger-acct-checking\/feed-mapping$/;
const SYNC_FROM_URL = /\/accounts\/ledger-acct-checking\/sync-from-date$/;

const connection: FeedConnectionSummary = {
    id: 'c1', ledgerId: LEDGER_ID, provider: 'simplefin', institutionName: 'Test Bank',
    status: 'active', lastSyncedAt: '2026-05-16T12:00:00Z', createdAt: '2026-05-15T12:00:00Z',
};

function checking(over: Partial<AccountSummary> = {}): AccountSummary {
    return {
        id: ACCOUNT_ID, ledgerId: LEDGER_ID, parentId: null, name: 'Checking', accountType: 'bank',
        categoryKind: null, currencyCode: 'USD', isActive: true, isSystem: false, version: 4,
        feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null, isTradeCommission: false,
        ...over,
    };
}

const feedRow = (bound: boolean): FeedConnectionAccountDto => ({
    simpleFinAccountId: 'sf-1', name: 'My Checking', orgName: 'Test Bank', currency: 'USD', balance: 100,
    lastSeenAt: '2026-05-16T12:00:00Z',
    boundLedgerAccountId: bound ? ACCOUNT_ID : null,
    boundLedgerAccountName: bound ? 'Checking' : null,
    boundLedgerAccountSyncFrom: null,
});

const conflict = (current: AccountSummary | null, currentVersion = 9) => problem(
    409, 'This account was changed by someone else.', 'accounts-version-conflict',
    { entity: 'accounts', entityId: ACCOUNT_ID, currentVersion, current },
);

let stub: FetchStub;
let listed: AccountSummary[];

function serve(bound: boolean) {
    stub
        .on('GET', /^\/api\/ledgers$/, [{ id: LEDGER_ID, name: 'Personal', role: 'owner', currencyCode: 'USD' }])
        .on('GET', /\/feed-connections$/, [connection])
        .on('GET', /\/feed-connections\/c1\/accounts$/, [feedRow(bound)])
        .on('GET', LIST_URL, () => listed);
}

function renderPanel() {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(
        <QueryClientProvider client={qc}>
            <FeedConnectionsPanel ledgerId={LEDGER_ID} />
        </QueryClientProvider>,
    );
    return qc;
}

const listReads = () => stub.callsTo('GET', LIST_URL);

beforeEach(() => {
    stub = stubFetch();
    listed = [checking()];
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('Bank feeds — each account write names the version', () => {
    it('Map names the account\'s version in the body', async () => {
        serve(false);
        stub.on('PATCH', MAPPING_URL, undefined);
        renderPanel();
        await userEvent.selectOptions(await screen.findByRole('combobox'), ACCOUNT_ID);
        await userEvent.click(screen.getByRole('button', { name: /^map$/i }));

        await waitFor(() => expect(stub.callsTo('PATCH', MAPPING_URL)).toHaveLength(1));
        expect(stub.callsTo('PATCH', MAPPING_URL)[0]!.body)
            .toEqual({ feedConnectionId: 'c1', simpleFinAccountId: 'sf-1', version: 4 });
    });

    it('Unmap names it as If-Match', async () => {
        listed = [checking({ feedConnectionId: 'c1' })];
        serve(true);
        stub.on('DELETE', MAPPING_URL, undefined);
        renderPanel();
        await userEvent.click(await screen.findByRole('button', { name: /^unmap$/i }));

        await waitFor(() => expect(stub.callsTo('DELETE', MAPPING_URL)).toHaveLength(1));
        expect(stub.callsTo('DELETE', MAPPING_URL)[0]!.headers.get('If-Match')).toBe('"4"');
    });

    it('Sync from names it in the body', async () => {
        listed = [checking({ feedConnectionId: 'c1' })];
        serve(true);
        stub.on('PATCH', SYNC_FROM_URL, undefined);
        renderPanel();
        await userEvent.click(await screen.findByRole('button', { name: /sync from/i }));
        await userEvent.click(screen.getByRole('button', { name: 'Reset to 90 days' }));

        await waitFor(() => expect(stub.callsTo('PATCH', SYNC_FROM_URL)).toHaveLength(1));
        expect(stub.callsTo('PATCH', SYNC_FROM_URL)[0]!.body).toEqual({ syncFromDate: null, version: 4 });
    });

    it('Sync from names the version the editor opened on, not one a list refetch brought in while it was open', async () => {
        listed = [checking({ feedConnectionId: 'c1' })];
        serve(true);
        stub.on('PATCH', SYNC_FROM_URL, undefined);
        const qc = renderPanel();
        await userEvent.click(await screen.findByRole('button', { name: /sync from/i }));
        const resetButton = await screen.findByRole('button', { name: 'Reset to 90 days' });

        // Another writer changes the account while the editor is open; the list is read again.
        listed = [checking({ feedConnectionId: 'c1', version: 9 })];
        const reads = listReads().length;
        await qc.invalidateQueries({ queryKey: ['accounts', LEDGER_ID] });
        await waitFor(() => expect(listReads().length).toBeGreaterThan(reads));
        await userEvent.click(resetButton);

        await waitFor(() => expect(stub.callsTo('PATCH', SYNC_FROM_URL)).toHaveLength(1));
        expect(stub.callsTo('PATCH', SYNC_FROM_URL)[0]!.body).toEqual({ syncFromDate: null, version: 4 });
    });

    it('an account the list leaves out (an inactive one) is read on its own for its version', async () => {
        listed = [];
        serve(true);
        stub
            .on('GET', /\/accounts\/ledger-acct-checking$/, checking({ isActive: false, version: 11 }))
            .on('DELETE', MAPPING_URL, undefined);
        renderPanel();
        await userEvent.click(await screen.findByRole('button', { name: /^unmap$/i }));

        await waitFor(() => expect(stub.callsTo('DELETE', MAPPING_URL)).toHaveLength(1));
        expect(stub.callsTo('DELETE', MAPPING_URL)[0]!.headers.get('If-Match')).toBe('"11"');
    });
});

describe('Bank feeds — a write refused for a stale version', () => {
    async function refusedUnmap(current: AccountSummary | null = checking({ version: 9 })) {
        listed = [checking({ feedConnectionId: 'c1' })];
        serve(true);
        stub.on('DELETE', MAPPING_URL, conflict(current));
        renderPanel();
        await userEvent.click(await screen.findByRole('button', { name: /^unmap$/i }));
        return screen.findByRole('dialog', { name: /changed while you were editing/ });
    }
    const deletes = () => stub.callsTo('DELETE', MAPPING_URL);

    it('asks, with no table of fields, since an unbind edits none', async () => {
        const dialog = await refusedUnmap();
        expect(within(dialog).queryByRole('table')).not.toBeInTheDocument();
        expect(within(dialog).getByText(/You were about to change it/)).toBeInTheDocument();
    });

    it('Use current refreshes the accounts and sends nothing more', async () => {
        const dialog = await refusedUnmap();
        const reads = listReads().length;
        await userEvent.click(within(dialog).getByRole('button', { name: 'Use current' }));

        await waitFor(() => expect(listReads().length).toBeGreaterThan(reads));
        expect(deletes()).toHaveLength(1);
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('Keep mine unbinds at the current version', async () => {
        const dialog = await refusedUnmap();
        stub.on('DELETE', MAPPING_URL, undefined);
        await userEvent.click(within(dialog).getByRole('button', { name: 'Keep mine' }));

        await waitFor(() => expect(deletes()).toHaveLength(2));
        expect(deletes()[1]!.headers.get('If-Match')).toBe('"9"');
    });

    it('Cancel sends nothing more and changes nothing', async () => {
        const dialog = await refusedUnmap();
        await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        expect(deletes()).toHaveLength(1);
        expect(screen.getByRole('button', { name: /^unmap$/i })).toBeEnabled();
    });

    it('an account that is gone offers no Keep mine', async () => {
        const dialog = await refusedUnmap(null);
        expect(within(dialog).queryByRole('button', { name: 'Keep mine' })).not.toBeInTheDocument();
        await userEvent.click(within(dialog).getByRole('button', { name: 'Use current' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        expect(deletes()).toHaveLength(1);
    });

    it('a refused Map asks the same way, and Keep mine resends it at the current version', async () => {
        serve(false);
        stub.on('PATCH', MAPPING_URL, conflict(checking({ version: 9 })));
        renderPanel();
        await userEvent.selectOptions(await screen.findByRole('combobox'), ACCOUNT_ID);
        await userEvent.click(screen.getByRole('button', { name: /^map$/i }));
        const dialog = await screen.findByRole('dialog', { name: /changed while you were editing/ });
        stub.on('PATCH', MAPPING_URL, undefined);
        await userEvent.click(within(dialog).getByRole('button', { name: 'Keep mine' }));

        await waitFor(() => expect(stub.callsTo('PATCH', MAPPING_URL)).toHaveLength(2));
        expect(stub.callsTo('PATCH', MAPPING_URL)[1]!.body).toMatchObject({ version: 9 });
    });
});
