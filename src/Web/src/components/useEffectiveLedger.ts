import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useParams } from '@tanstack/react-router';

import { fetchVisibleLedgers } from '@/lib/api';
import { readLastLedgerId, writeLastLedgerId } from '@/lib/lastLedger';

/**
 * The ledger a navigation surface (the rail, the phone's Go-to sheet) answers for.
 *
 * On non-ledger surfaces (e.g. /system, the landing) the route carries no ledgerId,
 * which would collapse the navigation to a dead "No ledger selected". Fall back to the
 * last ledger viewed in this tab (kept in sessionStorage, so it survives a reload of
 * the tab), then to the first visible ledger — so the destinations + account nav stay
 * put and clicking one returns to a ledger. Only truly empty when the user has no
 * ledgers at all.
 */
export function useEffectiveLedger() {
    const { ledgerId: routeLedgerId } = useParams({ strict: false }) as { ledgerId?: string };
    const ledgersQuery = useQuery({
        queryKey: ['ledgers'],
        queryFn: fetchVisibleLedgers,
    });

    const [lastLedgerId, setLastLedgerId] = useState<string | undefined>(readLastLedgerId);
    useEffect(() => {
        if (!routeLedgerId) return;
        setLastLedgerId(routeLedgerId);
        writeLastLedgerId(routeLedgerId);
    }, [routeLedgerId]);
    // The last ledger viewed only while the list still offers it: one the reader deleted,
    // or removed themselves from, is not theirs to open, and the navigation moves on past it.
    const remembered = ledgersQuery.data?.some((l) => l.id === lastLedgerId) ? lastLedgerId : undefined;
    const ledgerId = routeLedgerId ?? remembered ?? ledgersQuery.data?.[0]?.id;
    return { ledgerId, ledgersQuery };
}
