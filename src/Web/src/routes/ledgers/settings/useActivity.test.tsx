import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';

import { stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import type { LedgerOperationSummary } from '@/lib/types';
import { LEDGER_ID, testQueryClient } from '../structure/structureTestFixtures';
import { useActivity, useRunDetail } from './useActivity';

// The Activity log's reads (useActivity, useRunDetail), which the desktop's panel and the phone's share,
// the server mocked at fetch. Every name is invented.

const run = (over: Partial<LedgerOperationSummary> = {}): LedgerOperationSummary => ({
    id: 'r1', family: 'ingest', providerKey: 'simplefin', triggeredVia: 'manual', status: 'completed',
    startedAt: '2026-01-02T03:04:05Z', completedAt: null, triggeredByUserId: null,
    details: {}, errorCount: 0, feedConnectionId: null, ...over,
});

let stub: FetchStub;
beforeEach(() => {
    stub = stubFetch();
    stub
        .on('GET', /\/ledger-operations$/, [run(), run({ id: 'r2', feedConnectionId: 'c1', errorCount: 1 })])
        .on('GET', /\/feed-connections$/, [
            { id: 'c1', institutionName: 'Institution A' },
            { id: 'c2', institutionName: null },
        ])
        .on('GET', /\/sync-runs\/r2$/, {
            summary: { id: 'r2', status: 'partial', errorMessage: null },
            errors: [], promotions: [],
        });
});
afterEach(() => { vi.unstubAllGlobals(); });

function wrapper() {
    const client = testQueryClient();
    return ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
}

describe('useActivity', () => {
    it('starts at all operations over the last 3 days, and asks the server for exactly that', async () => {
        const { result } = renderHook(() => useActivity(LEDGER_ID), { wrapper: wrapper() });
        expect(result.current.provider).toBe('');
        expect(result.current.days).toBe(3);
        expect(result.current.loading).toBe(true);
        await waitFor(() => expect(result.current.loading).toBe(false));
        const call = stub.callsTo('GET', /\/ledger-operations$/)[0];
        expect(call.search.get('provider')).toBeNull();
        expect(call.search.get('days')).toBe('3');
        expect(result.current.runs?.map((r) => r.id)).toEqual(['r1', 'r2']);
        expect(result.current.runCount).toBe(2);
    });

    it('asks again when the provider or the period changes, and sends no days for all time', async () => {
        const { result } = renderHook(() => useActivity(LEDGER_ID), { wrapper: wrapper() });
        await waitFor(() => expect(result.current.loading).toBe(false));
        act(() => { result.current.setProvider('ofx'); });
        await waitFor(() => expect(stub.callsTo('GET', /\/ledger-operations$/)).toHaveLength(2));
        expect(stub.callsTo('GET', /\/ledger-operations$/)[1].search.get('provider')).toBe('ofx');
        act(() => { result.current.setDays(0); });
        await waitFor(() => expect(stub.callsTo('GET', /\/ledger-operations$/)).toHaveLength(3));
        expect(stub.callsTo('GET', /\/ledger-operations$/)[2].search.has('days')).toBe(false);
    });

    it('names a feed sync by its connection, and a connection with no name of its own by nothing', async () => {
        const { result } = renderHook(() => useActivity(LEDGER_ID), { wrapper: wrapper() });
        await waitFor(() => expect(result.current.connectionNames.size).toBe(1));
        expect(result.current.connectionNameOf(run({ feedConnectionId: 'c1' }))).toBe('Institution A');
        expect(result.current.connectionNameOf(run({ feedConnectionId: 'c2' }))).toBeUndefined();
        expect(result.current.connectionNameOf(run({ feedConnectionId: null }))).toBeUndefined();
        expect(result.current.connectionNameOf(run({ feedConnectionId: 'gone' }))).toBeUndefined();
    });

    it('counts no runs while they are read', () => {
        const { result } = renderHook(() => useActivity(LEDGER_ID), { wrapper: wrapper() });
        expect(result.current.runCount).toBe(0);
    });
});

describe('useRunDetail', () => {
    it('reads nothing until the row is opened, and nothing for a run with no detail', async () => {
        const closed = renderHook(() => useRunDetail(LEDGER_ID, run({ id: 'r2', errorCount: 1 })), { wrapper: wrapper() });
        expect(closed.result.current.expanded).toBe(false);
        expect(closed.result.current.expandable).toBe(true);
        await new Promise((r) => setTimeout(r, 20));
        expect(stub.callsTo('GET', /\/sync-runs\//)).toHaveLength(0);

        const clean = renderHook(() => useRunDetail(LEDGER_ID, run()), { wrapper: wrapper() });
        expect(clean.result.current.expandable).toBe(false);
        act(() => { clean.result.current.toggle(); });
        await new Promise((r) => setTimeout(r, 20));
        expect(stub.callsTo('GET', /\/sync-runs\//)).toHaveLength(0);
    });

    it('reads the detail once the row is opened', async () => {
        const { result } = renderHook(() => useRunDetail(LEDGER_ID, run({ id: 'r2', errorCount: 1 })), { wrapper: wrapper() });
        act(() => { result.current.toggle(); });
        expect(result.current.expanded).toBe(true);
        await waitFor(() => expect(result.current.detailQuery.isSuccess).toBe(true));
        expect(stub.callsTo('GET', /\/sync-runs\/r2$/)).toHaveLength(1);
        act(() => { result.current.toggle(); });
        expect(result.current.expanded).toBe(false);
    });
});
