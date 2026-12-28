import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import { fetchTags } from '@/lib/api';

import { matchesQuery, normalizeQuery } from '../structure/rowStyles';

/**
 * The Tags list's read model: the ledger's tags (the shared ['tags', ledgerId] read the transaction
 * editor, the register filter and the register's chip colours also use, so a change here repaints all of
 * them), how many are unused, and what a search keeps. The desktop panel and the phone's list both read
 * it.
 */
export function useTagsList(ledgerId: string) {
    const [query, setQuery] = useState('');
    const tagsQuery = useQuery({
        queryKey: ['tags', ledgerId],
        queryFn: () => fetchTags(ledgerId),
    });
    const tags = useMemo(() => tagsQuery.data ?? [], [tagsQuery.data]);
    const unusedCount = useMemo(() => tags.filter((t) => t.usageCount === 0).length, [tags]);
    const q = normalizeQuery(query);
    const shown = useMemo(() => tags.filter((t) => matchesQuery(q, t.name)), [tags, q]);

    return {
        tagsQuery,
        tags,
        unusedCount,
        query, setQuery,
        /** The tags to draw: all of them, or what the search kept. */
        shown,
        loading: tagsQuery.isPending,
        failed: tagsQuery.isError,
    };
}
