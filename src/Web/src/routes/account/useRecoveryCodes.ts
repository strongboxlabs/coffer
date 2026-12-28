import { useCallback, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { fetchRecoveryCodesStatus, regenerateRecoveryCodes } from '@/lib/auth';
import { errorMessage } from '@/lib/errorMessage';
import { useLayoutHold } from '@/lib/layoutMode';
import { useMutation } from '@/lib/mutation';

/**
 * Account security, Recovery codes: how many of the reader's single-use codes remain, and regenerating
 * the set (a passkey tap, ADR-0105 D1), for the section of either layout. The new codes are shown once;
 * while they are on screen the layout is held, so a device flip never swaps the page and drops them
 * (ADR-0135, layout holds). Dismissing them (`dismissCodes`) drops every copy this hook made: the page's own
 * state and the mutation's result, which the client's mutation cache would otherwise keep for its
 * garbage time (ADR-0135, the regenerated recovery codes' lifetime in the mutation cache).
 */
export function useRecoveryCodes() {
    const statusQuery = useQuery({
        queryKey: ['recovery-codes-status'],
        queryFn: fetchRecoveryCodesStatus,
    });
    const queryClient = useQueryClient();
    const [freshCodes, setFreshCodes] = useState<string[] | null>(null);
    const [confirming, setConfirming] = useState(false);

    const regenerateMutation = useMutation({
        mutationFn: regenerateRecoveryCodes,
        // The result is the once-shown codes, and a mutation's result stays in the client's mutation
        // cache for its garbage time once nothing observes it. Zero drops it the moment the observer
        // lets go (dismissCodes' reset, or the page unmounting).
        gcTime: 0,
        // The confirm hands over to the fresh codes while the mutation is still
        // pending. Regenerate codes is pending then, not disabled, so the
        // confirm gives focus back to it and the codes give it back on close
        // (ADR-0023 §L). The reads are not awaited: the codes are shown as soon
        // as the server has made them.
        onSuccess: (codes) => {
            setConfirming(false);
            setFreshCodes(codes);
            void queryClient.invalidateQueries({ queryKey: ['recovery-codes-status'] });
            // The server ended every other session with them (FU-087).
            void queryClient.invalidateQueries({ queryKey: ['sessions'] });
        },
    });

    useLayoutHold(freshCodes !== null);

    const resetRegenerate = regenerateMutation.reset;
    /** Done with the fresh codes: drops them from the page's state and from the mutation's result. */
    const dismissCodes = useCallback(() => {
        setFreshCodes(null);
        resetRegenerate();
    }, [resetRegenerate]);

    const status = statusQuery.data;
    const regenError = regenerateMutation.error
        ? errorMessage(regenerateMutation.error, 'Could not regenerate recovery codes.')
        : null;

    return {
        statusQuery, status, regenerateMutation, regenError,
        confirming, setConfirming, freshCodes, dismissCodes,
    };
}
