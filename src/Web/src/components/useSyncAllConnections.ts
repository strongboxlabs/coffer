import { useQueryClient } from '@tanstack/react-query';

import { syncAllConnections } from '@/lib/api';
import { useMutation } from '@/lib/mutation';
import { invalidateLedgerRegister } from '@/lib/registerInvalidation';

/**
 * Sync all: pull every bank connection of the ledger, then refresh what the pull touches.
 * Shared by the rail's refresh button and the phone's Go-to sheet, so a change to the
 * refresh set reaches both. `mutate` is only called where the ledger has connections, so
 * `ledgerId` is set by then.
 *
 * A ledger-wide pull touches transactions and balances across accounts. The register
 * surface is refreshed (rows via the ADR-0079 canonical key, plus buckets / accounts /
 * holdings) and the feed status the settings panel shows, instead of a blanket invalidate
 * that still could not reach the register's bespoke row window.
 */
export function useSyncAllConnections(ledgerId: string | undefined) {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: () => syncAllConnections(ledgerId!),
        onSuccess: () => {
            invalidateLedgerRegister(queryClient, ledgerId!);
            queryClient.invalidateQueries({ queryKey: ['feed-connections', ledgerId] });
            queryClient.invalidateQueries({ queryKey: ['ledger-operations', ledgerId] });
            queryClient.invalidateQueries({ queryKey: ['feed-connection-accounts', ledgerId] });
        },
    });
}
