import { useQuery } from '@tanstack/react-query';

import { fetchBudgetTransactions } from '@/lib/api';

/** The endpoint's own ceiling rather than a display choice; `hasMore` covers the category that manages to exceed it. */
export const BUDGET_TRANSACTIONS_LIMIT = 200;

/**
 * One category's transactions for one month, read once while they are shown. Both
 * layouts read through this, so the query key is one and a category opened on either
 * layout is cached for the other.
 */
export function useBudgetCategoryTransactions(ledgerId: string, categoryId: string, monthKey: string) {
    return useQuery({
        queryKey: ['budget-transactions', ledgerId, categoryId, monthKey],
        queryFn: () => fetchBudgetTransactions(ledgerId, categoryId, monthKey, BUDGET_TRANSACTIONS_LIMIT),
        staleTime: 30_000,
    });
}
