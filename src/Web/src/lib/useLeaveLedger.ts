import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';

import { useRemountShell } from '@/lib/shellRemount';
import type { LedgerSummary } from '@/lib/types';

/**
 * Leaves a ledger the reader can no longer open: one they deleted, or one they removed
 * themselves from (ADR-0083). The app lands on the ledger list, which no longer offers
 * it.
 *
 * NOTHING MORE IS ASKED OF THE LEDGER, AND NOTHING OF IT IS KEPT. The server refuses
 * every read of it now, each an error in its log, so the leave sends none; and what the
 * app held of it is dropped, so going Back to one of its pages reads it from the server
 * (and shows the refusal) rather than drawing it from the cache:
 *  1. The ledger leaves the cached ledger list first, so nothing offers it, and the rail
 *     moves past it once the route no longer names it (AuthedSidebar).
 *  2. The app goes to the ledger list with every read still cached. Until the route
 *     changes, the page being left and the rail still show the ledger, and they would
 *     ask again for any read of it the cache no longer held.
 *  3. Once the list is shown (the navigation settles after the new page has rendered),
 *     nothing on screen reads the ledger, and the whole cache is cleared: the ledger's
 *     reads go, and so does everything the ledger fed on the page landed on (the ledger
 *     list, which ledger needs attention).
 *  4. The signed-in shell mounts afresh (ShellRemount), so the rail and the ledger list
 *     read anew what they show. A component on screen is not told of a clear, and would
 *     otherwise keep drawing what it held and never read again.
 * The leave needs the shell, and fails before it changes anything outside it.
 *
 * The promise settles once the ledger list is shown and the cache is cleared. A mutation
 * that returns it from its `onSuccess` stays pending until then.
 */
export function useLeaveLedger(ledgerId: string): () => Promise<void> {
    const queryClient = useQueryClient();
    const navigate = useNavigate();
    const remountShell = useRemountShell();
    return async () => {
        if (remountShell === null) {
            throw new Error('Leaving a ledger runs inside the signed-in shell (ShellRemount), which mounts it afresh.');
        }
        queryClient.setQueryData<LedgerSummary[]>(['ledgers'], (list) => list?.filter((l) => l.id !== ledgerId));
        await navigate({ to: '/' });
        queryClient.clear();
        remountShell();
    };
}
