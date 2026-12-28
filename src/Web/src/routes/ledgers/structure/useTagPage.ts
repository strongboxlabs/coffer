import { useEffect, useMemo, useState } from 'react';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';

import { fetchAccounts, fetchTags, fetchTagTransactions } from '@/lib/api';
import { invalidateHomeReads } from '@/lib/registerInvalidation';

/** How many of a tag's lines each request reads: the page's "Load more" step. */
export const TAG_PAGE_SIZE = 50;

/** How long a search box rests before its text is sent: a request per pause, not per key. */
export const TAG_SEARCH_DEBOUNCE_MS = 300;

/** A value that follows another after it has stopped changing, so a search box is not a request per key. */
function useDebounced<T>(value: T, ms: number): T {
    const [settled, setSettled] = useState(value);
    useEffect(() => {
        const id = setTimeout(() => setSettled(value), ms);
        return () => clearTimeout(id);
    }, [value, ms]);
    return settled;
}

/** The flow open over the tag page, if any: Edit tag, or a merge (preselected after a name collision). */
export type TagPageDialogState = { kind: 'edit' } | { kind: 'merge'; presetTargetId?: string | null };

/**
 * What one tag's page holds (ADR-0111 D6), as the desktop page and the phone's page both read it:
 * the tag and the accounts the list can be narrowed to, the filters (search, account, dates) with the
 * search debounced, the lines a page at a time (infinite query), which flow is open over the page, the
 * last merge's confirmation, and what a save refreshes.
 *
 * The rows are register lines, newest first, each read from its own side as its account's register shows it.
 * The page reads the reader's role itself, because what it offers (Edit tag) depends on it.
 */
export function useTagPage(ledgerId: string, tagId: string) {
    const queryClient = useQueryClient();

    const tagsQuery = useQuery({ queryKey: ['tags', ledgerId], queryFn: () => fetchTags(ledgerId) });
    const tags = tagsQuery.data;
    const tag = tags?.find((t) => t.id === tagId);

    // The accounts the list can be narrowed to: the real ones, not the categories the read also carries.
    const accountsQuery = useQuery({
        queryKey: ['accounts', ledgerId, { includeInactive: false }],
        queryFn: () => fetchAccounts(ledgerId, { includeInactive: false }),
    });
    const accountOptions = useMemo(
        () => (accountsQuery.data ?? []).filter((a) => a.accountType !== 'category'),
        [accountsQuery.data],
    );

    const [search, setSearch] = useState('');
    const [accountId, setAccountId] = useState('');
    const [dateFrom, setDateFrom] = useState('');
    const [dateTo, setDateTo] = useState('');
    const settledSearch = useDebounced(search.trim(), TAG_SEARCH_DEBOUNCE_MS);
    const filter = useMemo(
        () => ({
            accountId: accountId || undefined,
            search: settledSearch || undefined,
            dateFrom: dateFrom || undefined,
            dateTo: dateTo || undefined,
        }),
        [accountId, settledSearch, dateFrom, dateTo],
    );
    const filtered = Boolean(filter.accountId || filter.search || filter.dateFrom || filter.dateTo);

    const linesQuery = useInfiniteQuery({
        queryKey: ['tag-transactions', ledgerId, tagId, filter],
        initialPageParam: 0,
        queryFn: ({ pageParam }) =>
            fetchTagTransactions(ledgerId, tagId, filter, { limit: TAG_PAGE_SIZE, offset: pageParam }),
        getNextPageParam: (last) => (last.hasMore ? last.offset + last.limit : undefined),
        // The tag may have been deleted; a request for it then answers "not found", which is
        // the page's own message, not something to retry.
        retry: false,
    });
    const lines = useMemo(() => linesQuery.data?.pages.flatMap((p) => p.lines) ?? [], [linesQuery.data]);

    const [dialog, setDialog] = useState<TagPageDialogState | null>(null);
    const [mergeNotice, setMergeNotice] = useState<string | null>(null);

    const onSaved = () => {
        void queryClient.invalidateQueries({ queryKey: ['tags', ledgerId] });
        void queryClient.invalidateQueries({ queryKey: ['register', ledgerId] });
        // Every OTHER tag's page names this tag among a line's other tags, so a rename must reach
        // them. This page's own lines do not change when its tag is renamed or recoloured, and
        // after a merge they are of a tag that no longer exists, which a refetch would only
        // answer with an error before the page learns the tag is gone.
        void queryClient.invalidateQueries({
            queryKey: ['tag-transactions', ledgerId],
            predicate: (query) => query.queryKey[2] !== tagId,
        });
        // The home screen's recent and to-review rows draw each row's tags by name and colour.
        invalidateHomeReads(queryClient, ledgerId);
    };
    // A merge also repoints every saved report filtered on the merged-away tag (ADR-0104
    // D3, as amended by ADR-0108 D12), so the saved reports and the rail's pins, which
    // carry each report's spec, are read again, as the Tags panel's merge does.
    const onMergeSaved = () => {
        onSaved();
        void queryClient.invalidateQueries({ queryKey: ['saved-reports', ledgerId] });
        void queryClient.invalidateQueries({ queryKey: ['report-pins', ledgerId] });
    };

    const clearFilters = () => {
        setSearch('');
        setAccountId('');
        setDateFrom('');
        setDateTo('');
    };

    return {
        tagsQuery, tags, tag,
        accountOptions,
        search, setSearch,
        accountId, setAccountId,
        dateFrom, setDateFrom,
        dateTo, setDateTo,
        filter, filtered, clearFilters,
        linesQuery, lines,
        dialog, setDialog,
        mergeNotice, setMergeNotice,
        onSaved, onMergeSaved,
        /** The tag was deleted or merged away: the read answered and it is not in it. */
        gone: tags !== undefined && tag === undefined,
        // The tag's own read failed and there is nothing cached to show it from. Without this the
        // page would say "Loading…" for good, and its only retry would be for the lines.
        tagFailed: tagsQuery.isError && tag === undefined,
    };
}
