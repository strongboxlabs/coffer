import { useQuery } from '@tanstack/react-query';

import { fetchAccounts, fetchTags } from '@/lib/api';

/**
 * What each Structure tab lists when it opens, which is what its count says: inactive rows are
 * left out, the way each tab starts, and the number does not follow a tab's own "Show inactive".
 * A tab whose read has not answered shows no count rather than a zero it has not earned.
 *
 * Two reads, not three. The accounts read also carries every category, so the Categories
 * count comes from it: asking /categories instead would run its per-category usage
 * aggregate, a pass over every leg in the ledger, to print one number. The Accounts tab
 * reads under this same key, so on that tab the two are one request.
 *
 * Both layouts' tab strips read it (the desktop's `StructureLayout`, the phone's frame), so a
 * count is one rule and the Overview, which shares these keys, never sees a second request.
 */
export function useStructureTabCounts(ledgerId: string) {
    const accounts = useQuery({
        queryKey: ['accounts', ledgerId, { includeInactive: false }],
        queryFn: () => fetchAccounts(ledgerId, { includeInactive: false }),
    });
    const tags = useQuery({
        queryKey: ['tags', ledgerId],
        queryFn: () => fetchTags(ledgerId),
    });
    const rows = accounts.data;
    return {
        accounts: rows?.filter((a) => a.accountType !== 'category').length,
        categories: rows?.filter((a) => a.accountType === 'category').length,
        tags: tags.data?.length,
    } as const;
}
