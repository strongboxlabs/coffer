import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

import { stubFetch } from '@/lib/annotations/fetchStub';

import { BUDGET_TRANSACTIONS_LIMIT, useBudgetCategoryTransactions } from './useBudgetCategoryTransactions';

// One category's transactions for one month, the server mocked at fetch.

afterEach(() => { vi.unstubAllGlobals(); });

const PAGE = { lines: [], limit: 200, offset: 0, hasMore: false };

function setup() {
    const stub = stubFetch().on('GET', /\/budget\/transactions$/, PAGE);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    return { stub, client, wrapper };
}

describe('useBudgetCategoryTransactions', () => {
    it('reads the category and month at the endpoint\'s ceiling', async () => {
        const { stub, wrapper } = setup();
        const { result } = renderHook(() => useBudgetCategoryTransactions('ledger-a', 'cat-a', '2026-03'), { wrapper });

        await waitFor(() => expect(result.current.isSuccess).toBe(true));
        const calls = stub.callsTo('GET', /\/budget\/transactions$/);
        expect(calls).toHaveLength(1);
        expect(calls[0]!.path).toContain('/api/ledgers/ledger-a/budget/transactions');
        expect(Object.fromEntries(calls[0]!.search)).toEqual({ month: '2026-03', categoryId: 'cat-a', limit: '200' });
        expect(BUDGET_TRANSACTIONS_LIMIT).toBe(200);
    });

    it('is cached under the key both layouts share, and reads again for another month or category', async () => {
        const { stub, client, wrapper } = setup();
        const first = renderHook(() => useBudgetCategoryTransactions('ledger-a', 'cat-a', '2026-03'), { wrapper });
        await waitFor(() => expect(first.result.current.isSuccess).toBe(true));

        expect(client.getQueryData(['budget-transactions', 'ledger-a', 'cat-a', '2026-03'])).toEqual(PAGE);

        // A second reader of the same key within the stale time reads nothing more.
        const again = renderHook(() => useBudgetCategoryTransactions('ledger-a', 'cat-a', '2026-03'), { wrapper });
        await waitFor(() => expect(again.result.current.isSuccess).toBe(true));
        expect(stub.callsTo('GET', /\/budget\/transactions$/)).toHaveLength(1);

        const other = renderHook(() => useBudgetCategoryTransactions('ledger-a', 'cat-b', '2026-03'), { wrapper });
        await waitFor(() => expect(other.result.current.isSuccess).toBe(true));
        expect(stub.callsTo('GET', /\/budget\/transactions$/)).toHaveLength(2);
    });
});
