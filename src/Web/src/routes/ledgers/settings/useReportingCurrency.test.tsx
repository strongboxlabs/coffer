import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { problem, stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import { useReportingCurrency } from './useReportingCurrency';

// The reporting currency's read and write (useReportingCurrency), which the desktop's panel and the
// phone's General share, the server mocked at fetch. A currency code is written, never an amount, so no
// money is written: the cases hold the request line and body, which both drawings send. Names invented.

const LEDGER_ID = '00000000-0000-0000-0000-000000000010';

let stub: FetchStub;
beforeEach(() => { stub = stubFetch(); });
afterEach(() => { vi.unstubAllGlobals(); });

function seedLedger(role: string, currencyCode = 'USD') {
    stub.on('GET', /\/api\/ledgers$/, () => [{ id: LEDGER_ID, name: 'Ledger A', role, currencyCode }]);
}

function mountHook() {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    return renderHook(() => useReportingCurrency(LEDGER_ID), { wrapper });
}

describe('useReportingCurrency', () => {
    it('offers nothing to change until a different currency is picked', async () => {
        seedLedger('owner');
        const { result } = mountHook();
        expect(result.current.canChange).toBe(false);
        await waitFor(() => expect(result.current.stored).toBe('USD'));
        expect(result.current.value).toBe('USD');
        expect(result.current.canChange).toBe(false);
        act(() => result.current.setPicked('EUR'));
        expect(result.current.value).toBe('EUR');
        expect(result.current.canChange).toBe(true);
        act(() => result.current.setPicked('USD'));
        expect(result.current.canChange).toBe(false);
    });

    it('patches the ledger with the code, and goes back to the stored one once it lands', async () => {
        seedLedger('owner');
        stub.on('PATCH', /\/api\/ledgers\/[^/]+$/, () => undefined);
        const { result } = mountHook();
        await waitFor(() => expect(result.current.isOwner).toBe(true));

        act(() => result.current.setPicked('JPY'));
        stub.on('GET', /\/api\/ledgers$/, () => [{ id: LEDGER_ID, name: 'Ledger A', role: 'owner', currencyCode: 'JPY' }]);
        act(() => result.current.change());
        await waitFor(() => expect(stub.callsTo('PATCH', /\/api\/ledgers\/[^/]+$/)).toHaveLength(1));
        const call = stub.callsTo('PATCH', /\/api\/ledgers\/[^/]+$/)[0];
        expect(call.path).toBe(`/api/ledgers/${LEDGER_ID}`);
        expect(call.body).toEqual({ currencyCode: 'JPY' });
        await waitFor(() => expect(result.current.stored).toBe('JPY'));
        expect(result.current.value).toBe('JPY');
        expect(result.current.canChange).toBe(false);
        expect(result.current.error).toBeNull();
    });

    it('says why a refused change failed, and keeps the pick', async () => {
        seedLedger('owner');
        stub.on('PATCH', /\/api\/ledgers\/[^/]+$/, () => problem(422, 'That currency is not accepted.'));
        const { result } = mountHook();
        await waitFor(() => expect(result.current.isOwner).toBe(true));

        act(() => result.current.setPicked('KWD'));
        act(() => result.current.change());
        await waitFor(() => expect(result.current.error).toBe('That currency is not accepted.'));
        expect(result.current.value).toBe('KWD');
        expect(result.current.canChange).toBe(true);
    });

    it('reads a viewer as no owner', async () => {
        seedLedger('viewer');
        const { result } = mountHook();
        await waitFor(() => expect(result.current.stored).toBe('USD'));
        expect(result.current.isOwner).toBe(false);
    });
});
