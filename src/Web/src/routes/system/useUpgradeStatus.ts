import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { UPGRADE_QUERY_KEY, fetchUpgradeStatus } from '@/lib/api';
import type { UpgradeStatus } from '@/lib/types';
import { SYSTEM_ATTENTION_KEY } from '@/lib/useSystemAttention';

import { UPGRADE_POLL_MS, isActive } from './upgradeAttemptModel';

/**
 * The upgrade status of this install, read for the Upgrade page of either layout (ADR-0110).
 *
 * The upgrade recreates the API container, so for part of every upgrade nothing answers this page. A
 * failed poll during an active attempt is therefore expected, not an error: `data` survives a failed
 * refetch, so an attempt seen as active keeps being polled through the restart, and the last answer
 * stays on screen. When the new process answers it has lost its memory of the attempt and rebuilds it
 * from the host's last word, so a reload mid-upgrade lands on the right state too.
 *
 * One page asks once: the poll is this query's own refetch interval, and the System index's dot reads
 * a different query (`SYSTEM_ATTENTION_KEY`) that is not polled.
 */
export function useUpgradeStatus() {
    const queryClient = useQueryClient();
    const query = useQuery({
        queryKey: UPGRADE_QUERY_KEY,
        queryFn: fetchUpgradeStatus,
        retry: false,
        refetchInterval: (q) => (isActive(q.state.data?.attempt) ? UPGRADE_POLL_MS : false),
    });
    const status = query.data;
    // Every answer this page gets (a check, a setting, a start) can change what the gear and the
    // tabs say, so they are asked again: a release found by Check now must light the dot at once,
    // exactly as one found by the automatic check does.
    const accept = (next: UpgradeStatus) => {
        queryClient.setQueryData(UPGRADE_QUERY_KEY, next);
        void queryClient.invalidateQueries({ queryKey: SYSTEM_ATTENTION_KEY });
    };
    // A finish is seen by polling, not by an answer to a click, so `accept` never runs for it. The
    // install is a different version now, so the gear and the tabs are asked again, or "Update
    // available" would stay lit beside a result that says it is done.
    const seen = `${status?.installed ?? ''}|${status?.attempt?.phase ?? ''}`;
    useEffect(() => {
        if (seen.endsWith('|done')) void queryClient.invalidateQueries({ queryKey: SYSTEM_ATTENTION_KEY });
    }, [seen, queryClient]);

    return { query, status, accept };
}
