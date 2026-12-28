import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';

import { updateLedger } from '@/lib/api';
import { errorMessage } from '@/lib/errorMessage';
import { useMutation } from '@/lib/mutation';
import { invalidateConvertedReads } from '@/lib/registerInvalidation';
import { useLedgerRole } from '@/lib/useLedgerRole';

/**
 * The ledger's reporting currency (ADR-0114 D7) and the write that changes it, for the desktop's
 * panel and the phone's General. Only an owner changes it, as with the name: a pick, then
 * Change currency, disabled until the value differs from the stored one, and no success notice.
 */
export function useReportingCurrency(ledgerId: string) {
    const queryClient = useQueryClient();
    const { ledger, isOwner } = useLedgerRole(ledgerId);
    const stored = ledger?.currencyCode ?? '';
    const [picked, setPicked] = useState<string | null>(null);
    const value = picked ?? stored;

    const mutation = useMutation({
        mutationFn: (currencyCode: string) => updateLedger(ledgerId, { currencyCode }),
        onSuccess: async () => {
            // Every converted figure reads again in the new currency, and the server
            // starts fetching the rates it needs (ADR-0114 D11).
            invalidateConvertedReads(queryClient, ledgerId);
            await queryClient.invalidateQueries({ queryKey: ['ledgers'] });
            setPicked(null);
        },
    });

    return {
        ledger, isOwner,
        /** The currency the ledger stores. */
        stored,
        /** The one picked, else the stored one. */
        value, setPicked,
        /** Whether Change currency has anything to send: the ledger is read and the pick differs. */
        canChange: ledger !== undefined && value !== stored,
        change: () => mutation.mutate(value),
        mutation,
        error: mutation.isError
            ? errorMessage(mutation.error, 'Could not change the reporting currency.')
            : null,
    };
}
