import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';

import { stubFetch, problem, type FetchStub } from '@/lib/annotations/fetchStub';
import type { AccountSummary, FeedConnectionAccountDto, FeedConnectionSummary, SyncResultDto } from '@/lib/types';
import { LEDGER_ID, seedRole, testQueryClient } from '../structure/structureTestFixtures';
import { useConnectionAccounts, useConnectionRename, useFeedConnections } from './useFeedConnections';

// The Bank feeds section's read and write model (useFeedConnections, useConnectionAccounts,
// useConnectionRename), which the desktop's panel and the phone's section share, the server mocked at
// fetch. Every name and figure here is invented.

const ACCOUNTS_URL = /\/ledgers\/[^/]+\/accounts$/;

const connection = (id: string, over: Partial<FeedConnectionSummary> = {}): FeedConnectionSummary => ({
    id, ledgerId: LEDGER_ID, provider: 'simplefin', institutionName: `Institution ${id}`, status: 'active',
    lastSyncedAt: null, createdAt: '2026-01-01T00:00:00Z', ...over,
});
const account = (id: string, over: Partial<AccountSummary> = {}): AccountSummary => ({
    id, ledgerId: LEDGER_ID, parentId: null, name: `Checking ${id}`, accountType: 'bank', categoryKind: null,
    currencyCode: 'USD', isActive: true, isSystem: false, version: 4, feedConnectionId: null, needsReviewCount: 0,
    holdingsAccountId: null, isTradeCommission: false, ...over,
} as AccountSummary);
const syncResult = (over: Partial<SyncResultDto> = {}): SyncResultDto => ({
    accountsDiscovered: 2, transactionsForReview: 5, transactionsStillPending: 0, alreadyKnown: 7,
    connectionStatus: 'active', errors: [], ...over,
});
const feedAccount = (over: Partial<FeedConnectionAccountDto> = {}): FeedConnectionAccountDto => ({
    simpleFinAccountId: 'f1', name: 'Feed account A', orgName: null, currency: 'USD', balance: null,
    lastSeenAt: '2026-06-14T00:00:00Z', boundLedgerAccountId: null, boundLedgerAccountName: null,
    boundLedgerAccountSyncFrom: null, ...over,
});

let stub: FetchStub;
let connections: FeedConnectionSummary[];
let accounts: AccountSummary[];
beforeEach(() => {
    connections = [connection('c1'), connection('c2')];
    accounts = [account('a1'), account('a2', { feedConnectionId: 'c1' }), account('a3', { isActive: false })];
    stub = stubFetch();
    stub
        .on('GET', /\/feed-connections$/, () => connections)
        .on('GET', ACCOUNTS_URL, () => accounts)
        .on('GET', /\/feed-connections\/[^/]+\/accounts$/, [feedAccount()])
        .on('POST', /\/feed-connections\/[^/]+\/sync$/, () => syncResult());
});
afterEach(() => { vi.unstubAllGlobals(); });

function render<T>(hook: () => T, role = 'owner'): { client: QueryClient; result: { current: T } } {
    const client = testQueryClient();
    seedRole(client, role);
    const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(hook, { wrapper });
    return { client, result };
}

describe('useFeedConnections: reads and roles', () => {
    it('reads the connections, and offers the accounts no feed feeds for mapping', async () => {
        const { result } = render(() => useFeedConnections(LEDGER_ID));
        await waitFor(() => expect(result.current.connections).toHaveLength(2));
        await waitFor(() => expect(result.current.mappableAccounts.map((a) => a.id)).toEqual(['a1']));
    });

    it.each([
        ['owner', true, true],
        ['editor', false, true],
        ['viewer', false, false],
    ])('says what a %s may do: configure %s, sync %s', async (role, isOwner, canEdit) => {
        const { result } = render(() => useFeedConnections(LEDGER_ID), role);
        await waitFor(() => expect(result.current.connections).toHaveLength(2));
        expect(result.current.isOwner).toBe(isOwner);
        expect(result.current.canEdit).toBe(canEdit);
    });
});

describe('useFeedConnections: Sync now', () => {
    it('syncs the one connection, keeps its result, and re-reads the lists a sync changes', async () => {
        const { result, client } = render(() => useFeedConnections(LEDGER_ID));
        await waitFor(() => expect(result.current.connections).toHaveLength(2));
        const invalidate = vi.spyOn(client, 'invalidateQueries');
        await act(async () => { result.current.syncNow('c1'); });
        await waitFor(() => expect(result.current.lastSync.get('c1')).toEqual(syncResult()));
        expect(stub.callsTo('POST', /\/feed-connections\/c1\/sync$/)).toHaveLength(1);
        expect(result.current.lastSync.has('c2')).toBe(false);
        const keys = invalidate.mock.calls.map((c) => (c[0] as { queryKey: unknown[] }).queryKey);
        expect(keys).toContainEqual(['feed-connections', LEDGER_ID]);
        expect(keys).toContainEqual(['ledger-operations', LEDGER_ID]);
        expect(keys).toContainEqual(['feed-connection-accounts', LEDGER_ID, 'c1']);
    });

    it('is syncing only the connection pressed, and clears the last result when it is pressed again', async () => {
        let release: (v: SyncResultDto) => void = () => {};
        const { result } = render(() => useFeedConnections(LEDGER_ID));
        await waitFor(() => expect(result.current.connections).toHaveLength(2));
        await act(async () => { result.current.syncNow('c1'); });
        await waitFor(() => expect(result.current.lastSync.has('c1')).toBe(true));
        stub.on('POST', /\/feed-connections\/c1\/sync$/, new Promise<SyncResultDto>((r) => { release = r; }));
        await act(async () => { result.current.syncNow('c1'); });
        await waitFor(() => expect(result.current.isSyncing('c1')).toBe(true));
        expect(result.current.isSyncing('c2')).toBe(false);
        expect(result.current.lastSync.has('c1')).toBe(false);
        await act(async () => { release(syncResult()); });
        await waitFor(() => expect(result.current.isSyncing('c1')).toBe(false));
    });

    it('says a refused sync on the connection it was for, and on no other', async () => {
        stub.on('POST', /\/feed-connections\/c1\/sync$/, problem(422, 'A sync is already running.', 'feed-sync-in-progress'));
        const { result } = render(() => useFeedConnections(LEDGER_ID));
        await waitFor(() => expect(result.current.connections).toHaveLength(2));
        await act(async () => { result.current.syncNow('c1'); });
        await waitFor(() => expect(result.current.syncErrorOf('c1')).toBe('A sync is already running.'));
        expect(result.current.syncErrorOf('c2')).toBeNull();
    });
});

describe('useFeedConnections: Sync all', () => {
    it('fans the answer back to each connection that completed, and skips one that failed before it began', async () => {
        stub.on('POST', /\/sync-all$/, {
            connections: [
                { connectionId: 'c1', result: syncResult({ transactionsForReview: 3 }), failureCode: null },
                { connectionId: 'c2', result: null, failureCode: 'feed-sync-in-progress' },
            ],
            hadAnyFailure: true,
        });
        const { result: hook, client } = render(() => useFeedConnections(LEDGER_ID));
        await waitFor(() => expect(hook.current.connections).toHaveLength(2));
        const invalidate = vi.spyOn(client, 'invalidateQueries');
        await act(async () => { hook.current.syncAll(); });
        await waitFor(() => expect(hook.current.syncAllMutation.data?.hadAnyFailure).toBe(true));
        expect(hook.current.lastSync.get('c1')?.transactionsForReview).toBe(3);
        expect(hook.current.lastSync.has('c2')).toBe(false);
        const keys = invalidate.mock.calls.map((c) => (c[0] as { queryKey: unknown[] }).queryKey);
        expect(keys).toContainEqual(['ledger-operations', LEDGER_ID]);
        expect(keys).toContainEqual(['feed-connection-accounts', LEDGER_ID, 'c2']);
    });
});

describe('useFeedConnections: Disconnect', () => {
    it('asks first, deletes the connection asked about, and closes the ask whatever the answer', async () => {
        stub.on('DELETE', /\/feed-connections\/c1$/, undefined);
        const { result } = render(() => useFeedConnections(LEDGER_ID));
        await waitFor(() => expect(result.current.connections).toHaveLength(2));
        act(() => { result.current.askDisconnect(result.current.connections[0]); });
        expect(result.current.pendingDelete?.id).toBe('c1');
        expect(stub.callsTo('DELETE', /\/feed-connections\//)).toHaveLength(0);
        await act(async () => { result.current.confirmDisconnect(); });
        await waitFor(() => expect(result.current.pendingDelete).toBeNull());
        expect(stub.callsTo('DELETE', /\/feed-connections\/c1$/)).toHaveLength(1);
    });

    it('closes the ask when the answer is a refusal, and sends nothing when none is open', async () => {
        stub.on('DELETE', /\/feed-connections\/c1$/, problem(422, 'Gone.', 'feed-connection-not-found'));
        const { result } = render(() => useFeedConnections(LEDGER_ID));
        await waitFor(() => expect(result.current.connections).toHaveLength(2));
        await act(async () => { result.current.confirmDisconnect(); });
        expect(stub.callsTo('DELETE', /\/feed-connections\//)).toHaveLength(0);
        act(() => { result.current.askDisconnect(result.current.connections[0]); });
        await act(async () => { result.current.confirmDisconnect(); });
        await waitFor(() => expect(result.current.pendingDelete).toBeNull());
    });
});

describe('useFeedConnections: Connect', () => {
    it('sends the setup token as given', async () => {
        stub.on('POST', /\/feed-connections$/, connection('c3'));
        const { result } = render(() => useFeedConnections(LEDGER_ID));
        await waitFor(() => expect(result.current.connections).toHaveLength(2));
        await act(async () => { result.current.createMutation.mutate('TOKEN-A'); });
        await waitFor(() => expect(stub.callsTo('POST', /\/feed-connections$/)).toHaveLength(1));
        expect(stub.callsTo('POST', /\/feed-connections$/)[0].body).toEqual({ setupToken: 'TOKEN-A' });
    });
});

describe('useFeedConnections: mapping (desktop; the phone only reads it)', () => {
    it('Map names the version the accounts list holds, tracks the row in flight, and re-reads', async () => {
        let release: () => void = () => {};
        stub.on('PATCH', /\/accounts\/a1\/feed-mapping$/, new Promise<undefined>((r) => { release = () => r(undefined); }));
        const { result, client } = render(() => useFeedConnections(LEDGER_ID));
        await waitFor(() => expect(result.current.mappableAccounts).toHaveLength(1));
        const invalidate = vi.spyOn(client, 'invalidateQueries');
        await act(async () => { result.current.mapAccount('c1', 'a1', 'f1'); });
        await waitFor(() => expect(result.current.mappingInFlight.has('f1')).toBe(true));
        await act(async () => { release(); });
        await waitFor(() => expect(result.current.mappingInFlight.size).toBe(0));
        expect(stub.callsTo('PATCH', /\/accounts\/a1\/feed-mapping$/)[0].body)
            .toEqual({ feedConnectionId: 'c1', simpleFinAccountId: 'f1', version: 4 });
        const keys = invalidate.mock.calls.map((c) => (c[0] as { queryKey: unknown[] }).queryKey);
        expect(keys).toContainEqual(['accounts', LEDGER_ID]);
        expect(keys).toContainEqual(['feed-connection-accounts', LEDGER_ID, 'c1']);
    });

    it('Unmap names the version as If-Match', async () => {
        stub.on('DELETE', /\/accounts\/a2\/feed-mapping$/, undefined);
        const { result } = render(() => useFeedConnections(LEDGER_ID));
        await waitFor(() => expect(result.current.connections).toHaveLength(2));
        await waitFor(() => expect(stub.callsTo('GET', ACCOUNTS_URL).length).toBeGreaterThan(0));
        await act(async () => { result.current.unmapAccount('c1', 'a2', 'f1'); });
        await waitFor(() => expect(stub.callsTo('DELETE', /\/accounts\/a2\/feed-mapping$/)).toHaveLength(1));
        expect(stub.callsTo('DELETE', /\/accounts\/a2\/feed-mapping$/)[0].headers.get('If-Match')).toBe('"4"');
    });

    it('Sync from names the version the editor opened on, and null clears the watermark', async () => {
        stub.on('PATCH', /\/accounts\/a2\/sync-from-date$/, undefined);
        const { result } = render(() => useFeedConnections(LEDGER_ID));
        await waitFor(() => expect(stub.callsTo('GET', ACCOUNTS_URL).length).toBeGreaterThan(0));
        await act(async () => { result.current.setSyncFrom('c1', 'a2', null, 2); });
        await waitFor(() => expect(stub.callsTo('PATCH', /\/accounts\/a2\/sync-from-date$/)).toHaveLength(1));
        expect(stub.callsTo('PATCH', /\/accounts\/a2\/sync-from-date$/)[0].body).toEqual({ syncFromDate: null, version: 2 });
    });
});

describe('useConnectionAccounts', () => {
    it('reads the connection\'s bank-side accounts, and the version the accounts list holds for one', async () => {
        const { result } = render(() => ({
            feeds: useFeedConnections(LEDGER_ID),
            accounts: useConnectionAccounts(LEDGER_ID, 'c1'),
        }));
        await waitFor(() => expect(result.current.accounts.accounts).toHaveLength(1));
        await waitFor(() => expect(result.current.feeds.mappableAccounts).toHaveLength(1));
        expect(result.current.accounts.listedVersion('a1')).toBe(4);
        expect(result.current.accounts.listedVersion('missing')).toBeNull();
    });

    it('says a connection with no accounts, and a failed read', async () => {
        stub.on('GET', /\/feed-connections\/c1\/accounts$/, []);
        const empty = render(() => useConnectionAccounts(LEDGER_ID, 'c1'));
        await waitFor(() => expect(empty.result.current.query.isSuccess).toBe(true));
        expect(empty.result.current.accounts).toEqual([]);

        stub.on('GET', /\/feed-connections\/c1\/accounts$/, problem(500, 'Down.'));
        const failed = render(() => useConnectionAccounts(LEDGER_ID, 'c1'));
        await waitFor(() => expect(failed.result.current.query.isError).toBe(true));
    });
});

describe('useConnectionRename', () => {
    it('shows the connection\'s name, or SimpleFIN when it has none of its own', () => {
        const named = render(() => useConnectionRename(connection('c1')));
        expect(named.result.current.name).toBe('Institution c1');
        const unnamed = render(() => useConnectionRename(connection('c1', { institutionName: null })));
        expect(unnamed.result.current.name).toBe('SimpleFIN');
    });

    it('puts the new name in the list at once, sends it, and holds it against the connection it was saved from', async () => {
        let release: (v: FeedConnectionSummary) => void = () => {};
        stub.on('PATCH', /\/feed-connections\/c1$/, new Promise<FeedConnectionSummary>((r) => { release = r; }));
        const c1 = connection('c1');
        const { result, client } = render(() => useConnectionRename(c1));
        client.setQueryData(['feed-connections', LEDGER_ID], [c1, connection('c2')]);
        act(() => { result.current.save('Name B'); });
        await waitFor(() => expect(result.current.pending).toBe(true));
        expect(result.current.name).toBe('Name B');
        const cached = client.getQueryData<FeedConnectionSummary[]>(['feed-connections', LEDGER_ID]);
        expect(cached?.find((c) => c.id === 'c1')?.institutionName).toBe('Name B');
        expect(cached?.find((c) => c.id === 'c2')?.institutionName).toBe('Institution c2');
        await act(async () => { release({ ...c1, institutionName: 'Name B' }); });
        await waitFor(() => expect(stub.callsTo('PATCH', /\/feed-connections\/c1$/)[0].body).toEqual({ name: 'Name B' }));
    });

    it('puts the old name back when the save is refused, and says why', async () => {
        stub.on('PATCH', /\/feed-connections\/c1$/, problem(422, 'Too long.', 'feed-connection-name-too-long'));
        const c1 = connection('c1');
        const { result, client } = render(() => useConnectionRename(c1));
        client.setQueryData(['feed-connections', LEDGER_ID], [c1]);
        await act(async () => { result.current.save('Name B'); });
        await waitFor(() => expect(result.current.error).toBe('Too long.'));
        await waitFor(() => {
            const cached = client.getQueryData<FeedConnectionSummary[]>(['feed-connections', LEDGER_ID]);
            expect(cached?.find((x) => x.id === 'c1')?.institutionName).toBe('Institution c1');
        });
    });
});
