import { useMemo } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';

import { fetchSecurity, fetchSecurityPrices, fetchSecurityTransactions } from '@/lib/api';
import { useLoadAllPages } from '@/lib/useLoadAllPages';

/**
 * The reads of a security's page on a phone: the detail, and the transactions and prices, every
 * page of each (the pages fetched back to back once the detail has landed), as the desktop page
 * reads them. The query keys, the page sizes and the paging are the desktop page's own, so a write
 * that refreshes one layout's reads refreshes the other's, and the Overview's.
 */
export function useSecurityReads(ledgerId: string, securityId: string) {
    const detailQuery = useQuery({
        queryKey: ['security', ledgerId, securityId],
        queryFn: () => fetchSecurity(ledgerId, securityId),
    });

    const txnsQuery = useInfiniteQuery({
        queryKey: ['security-transactions', ledgerId, securityId],
        queryFn: ({ pageParam }) =>
            fetchSecurityTransactions(ledgerId, securityId, { cursor: pageParam, limit: 100 }),
        initialPageParam: null as string | null,
        getNextPageParam: (last) => last.cursorForOlder,
        enabled: detailQuery.isSuccess,
    });

    const pricesQuery = useInfiniteQuery({
        queryKey: ['security-prices', ledgerId, securityId],
        queryFn: ({ pageParam }) =>
            fetchSecurityPrices(ledgerId, securityId, { cursor: pageParam, limit: 200 }),
        initialPageParam: null as string | null,
        getNextPageParam: (last) => last.cursorForOlder,
        enabled: detailQuery.isSuccess,
    });
    // Every row is loaded: the tabs sort and filter them all.
    useLoadAllPages(txnsQuery);
    useLoadAllPages(pricesQuery);

    const txnRows = useMemo(() => txnsQuery.data?.pages.flatMap((p) => p.items) ?? [], [txnsQuery.data]);
    const priceRows = useMemo(() => pricesQuery.data?.pages.flatMap((p) => p.items) ?? [], [pricesQuery.data]);

    return { detailQuery, txnsQuery, pricesQuery, txnRows, priceRows };
}
