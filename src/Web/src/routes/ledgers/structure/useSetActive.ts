import { useQueryClient } from '@tanstack/react-query';
import { useMutation } from '@/lib/mutation';

import { useEntityConflict } from '@/components/conflict/useEntityConflict';
import type { ModalPlacement } from '@/components/ui/Modal';
import { setAccountActive } from '@/lib/api';
import { invalidateLedgerRegister } from '@/lib/registerInvalidation';

/**
 * Switch an account or a category between active and inactive. Both are rows of the same table
 * with the same flag, so one mutation serves the Accounts and the Categories tabs.
 *
 * An inactive one leaves the pickers and new transactions but keeps its history; reactivating
 * undoes it. Every list that draws it is refreshed: the rail, the tabs, the pickers, the
 * Overview.
 *
 * The write names the row's version (FU-100, ADR-0126): the caller reads it from the list it
 * holds when the action is taken. A row that has moved on opens the shared conflict dialog,
 * which the host renders as `dialog`. Use current refreshes the lists and sends nothing more.
 * `noun` names the thing in that dialog: an account by default, a category on its tab.
 *
 * `placement` is where that dialog sits (Modal's): the desktop's centred one by default, a
 * sheet on the phone (ADR-0135, sheet placement).
 */
export function useSetActive(ledgerId: string, placement: ModalPlacement = 'centred') {
    const queryClient = useQueryClient();
    const conflict = useEntityConflict(placement);
    const mutation = useMutation({
        mutationFn: (args: { accountId: string; active: boolean; version: number; noun?: string }) =>
            conflict.guard<void>({
                noun: args.noun ?? 'account',
                action: 'change',
                version: args.version,
                send: (version) => setAccountActive(ledgerId, args.accountId, args.active, version),
            }),
        // The register seam refreshes the Categories tab's read too. A discarded change
        // refreshes the same lists: they re-seat from the row as it is now.
        onSuccess: () => invalidateLedgerRegister(queryClient, ledgerId),
    });
    return { ...mutation, dialog: conflict.dialog };
}
