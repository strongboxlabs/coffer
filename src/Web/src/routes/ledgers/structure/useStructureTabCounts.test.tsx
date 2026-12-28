import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import type { AccountSummary } from '@/lib/types';

import { useStructureTabCounts } from './useStructureTabCounts';

// The one count rule both layouts' tab strips read. It reads the Overview's own query keys, so the
// cases seed those keys: a count that came from any other key would show nothing here.

const LEDGER_ID = '00000000-0000-0000-0000-000000000010';

function account(over: Partial<AccountSummary> & { id: string; name: string }): AccountSummary {
    return {
        ledgerId: LEDGER_ID, parentId: null, accountType: 'bank', categoryKind: null,
        currencyCode: 'USD', isActive: true, isSystem: false, feedConnectionId: null,
        needsReviewCount: 0, holdingsAccountId: null, isTradeCommission: false, version: 1, ...over,
    };
}

const category = (id: string) =>
    account({ id, name: `Category ${id}`, accountType: 'category', categoryKind: 'expense' });

function client(seed: boolean) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
    if (seed) {
        queryClient.setQueryData(['accounts', LEDGER_ID, { includeInactive: false }], [
            account({ id: 'a1', name: 'Checking A' }),
            account({ id: 'a2', name: 'Card B', accountType: 'credit_card' }),
            account({ id: 'a3', name: 'Brokerage A', accountType: 'investment' }),
            category('c1'), category('c2'),
        ]);
        queryClient.setQueryData(['tags', LEDGER_ID], [{ id: 't1' }, { id: 't2' }, { id: 't3' }, { id: 't4' }]);
    }
    return queryClient;
}

function counts(queryClient: QueryClient) {
    const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    return renderHook(() => useStructureTabCounts(LEDGER_ID), { wrapper }).result.current;
}

describe('useStructureTabCounts', () => {
    it('counts the accounts that are not categories, the categories, and the tags, from the shared keys', () => {
        expect(counts(client(true))).toEqual({ accounts: 3, categories: 2, tags: 4 });
    });

    it('counts nothing it has not read: a tab whose read has not answered has no count, not a zero', () => {
        // Nothing seeded: on the first render neither read has answered.
        const result = counts(client(false));

        expect(result).toEqual({ accounts: undefined, categories: undefined, tags: undefined });
        expect(Object.keys(result)).toEqual(['accounts', 'categories', 'tags']);
    });

    it('says zero for a read that answered with nothing in it', () => {
        const queryClient = client(false);
        queryClient.setQueryData(['accounts', LEDGER_ID, { includeInactive: false }], []);
        queryClient.setQueryData(['tags', LEDGER_ID], []);

        expect(counts(queryClient)).toEqual({ accounts: 0, categories: 0, tags: 0 });
    });
});
