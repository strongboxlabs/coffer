import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import { fetchFeedConnections, fetchLedgerOperations, fetchSyncRunDetail } from '@/lib/api';
import type { LedgerOperationSummary } from '@/lib/types';
import { hasRunDetail } from './activityModel';

/**
 * Settings → Activity's reads (ADR-0069, ADR-0055): the ledger's operations, newest first, narrowed by
 * Provider and Period (all operations, the last 3 days, to begin with), and the names of the bank
 * connections a feed sync pulled. The desktop's panel and the phone's section both read it.
 */
export function useActivity(ledgerId: string) {
    const [provider, setProvider] = useState('');
    const [days, setDays] = useState(3);

    const runsQuery = useQuery({
        queryKey: ['ledger-operations', ledgerId, provider, days],
        queryFn: () =>
            fetchLedgerOperations(ledgerId, {
                provider: provider || undefined,
                days: days > 0 ? days : undefined,
            }),
    });
    const runs = runsQuery.data;

    // Which bank a feed sync pulled, by the connection's own name, so a ledger with several
    // connections can tell their runs apart. The same cached list Bank feeds and the
    // sidebar read. A connection with no name of its own (it reached several institutions)
    // adds nothing to "SimpleFIN", and neither does one that has been removed.
    const connectionsQuery = useQuery({
        queryKey: ['feed-connections', ledgerId],
        queryFn: () => fetchFeedConnections(ledgerId),
    });
    const connectionNames = new Map(
        (connectionsQuery.data ?? [])
            .filter((c) => c.institutionName)
            .map((c) => [c.id, c.institutionName as string]),
    );

    return {
        provider, setProvider,
        days, setDays,
        runsQuery,
        runs,
        runCount: runs?.length ?? 0,
        loading: runsQuery.isPending,
        failed: runsQuery.isError,
        connectionNames,
        /** The name of the bank connection a run pulled, when it has one. */
        connectionNameOf: (run: LedgerOperationSummary): string | undefined =>
            run.feedConnectionId ? connectionNames.get(run.feedConnectionId) : undefined,
    };
}

/**
 * One run's row: whether it opens, whether it is open, and its detail, read only once it is open (a
 * run with nothing behind its line is never read).
 */
export function useRunDetail(ledgerId: string, run: LedgerOperationSummary) {
    const [expanded, setExpanded] = useState(false);
    const expandable = hasRunDetail(run);
    const detailQuery = useQuery({
        queryKey: ['ledger-operation-detail', ledgerId, run.id],
        queryFn: () => fetchSyncRunDetail(ledgerId, run.id),
        enabled: expanded && expandable,
    });
    return {
        expandable,
        expanded,
        toggle: () => setExpanded((v) => !v),
        detailQuery,
    };
}
