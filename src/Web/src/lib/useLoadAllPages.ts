import { useEffect } from 'react';

/**
 * Keeps loading a paged query until every page is in, for a table that sorts and filters
 * all its rows. One page at a time, as the query's own next-page fetch does; stops at an
 * error (the table offers a retry, which calls `fetchNextPage` itself) and at the end.
 *
 * The effect also depends on how many pages are in: a page that lands in the very render
 * that ends the fetch leaves `hasNextPage` and `isFetchingNextPage` as they were, and
 * without the count the next page would never be asked for.
 */
export function useLoadAllPages(q: {
    hasNextPage: boolean;
    isFetchingNextPage: boolean;
    isError: boolean;
    fetchNextPage: () => unknown;
    data?: { pages: readonly unknown[] };
}): void {
    const { hasNextPage, isFetchingNextPage, isError, fetchNextPage } = q;
    const pageCount = q.data?.pages.length ?? 0;
    useEffect(() => {
        if (hasNextPage && !isFetchingNextPage && !isError) void fetchNextPage();
    }, [hasNextPage, isFetchingNextPage, isError, fetchNextPage, pageCount]);
}
