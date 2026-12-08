import { useQuery, type QueryClient } from '@tanstack/react-query';

import { fetchCurrentUser, fetchSavedReports } from '@/lib/api';
import type { SavedReport } from '@/types/report';

/**
 * The saved report a view was opened as, and whether the reader owns it, from the
 * same reads the Reports page makes (the reader, and the ledger's saved reports
 * under one key), so a report opened from its card is known at once and every
 * control on the page reads one answer.
 *
 * Nothing is asked for a view that is no saved report. `mine` is false until both
 * the report and the reader are known: an owner's control that appears a moment
 * late is a smaller fault than one offered to someone the server will refuse
 * (only a report's owner may change it; SavedReportsRepository answers anyone
 * else 404).
 */
export function useSavedReport(ledgerId: string, savedId: string | undefined): {
    report: SavedReport | undefined;
    mine: boolean;
} {
    const loaded = savedId !== undefined;
    const me = useQuery({ queryKey: ['me'], queryFn: fetchCurrentUser, enabled: loaded });
    const savedReports = useQuery({
        queryKey: ['saved-reports', ledgerId],
        queryFn: () => fetchSavedReports(ledgerId),
        enabled: loaded,
    });
    const report = loaded ? savedReports.data?.find((r) => r.id === savedId) : undefined;
    const mine = report !== undefined && me.data !== undefined && report.ownerUserId === me.data.id;
    return { report, mine };
}

/**
 * Re-read what a change to a saved report reaches: the saved reports, and the
 * reader's pins, which carry each saved report's name and spec (ADR-0104 D3), so
 * a rail entry never opens the old question or wears the old name. Resolves once
 * both have been read again.
 */
export function invalidateSavedReports(queryClient: QueryClient, ledgerId: string): Promise<unknown> {
    return Promise.all([
        queryClient.invalidateQueries({ queryKey: ['saved-reports', ledgerId] }),
        queryClient.invalidateQueries({ queryKey: ['report-pins', ledgerId] }),
    ]);
}
