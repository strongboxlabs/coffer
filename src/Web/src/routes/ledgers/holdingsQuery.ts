import { useQuery } from '@tanstack/react-query';

import { ApiError, fetchHoldings } from '@/lib/api';
import type { HoldingsViewDto } from '@/lib/types';

const HOLDINGS_STALE_MS = 60_000;

/** The holdings read of one investment account. Every surface that shows it (the portfolio
 *  bar, the positions table, the phone layout) calls this, so one cache entry and one
 *  fetch serve them all. */
export function useHoldingsQuery(ledgerId: string, accountId: string) {
    return useQuery<HoldingsViewDto>({
        queryKey: ['holdings', ledgerId, accountId],
        queryFn: () => fetchHoldings(ledgerId, accountId),
        staleTime: HOLDINGS_STALE_MS,
    });
}

/** What a failed holdings read says: the server's own detail, else a plain sentence. */
export function holdingsLoadFailure(error: unknown): string {
    return error instanceof ApiError ? error.detail : 'Failed to load portfolio.';
}
