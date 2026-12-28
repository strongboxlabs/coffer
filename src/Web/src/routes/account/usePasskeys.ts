import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import {
    addPasskey,
    deleteCredential,
    fetchCredentials,
    fetchRecoveryCodesStatus,
    type CredentialSummary,
} from '@/lib/auth';
import { errorMessage } from '@/lib/errorMessage';
import { useLayoutHold } from '@/lib/layoutMode';
import { useMutation } from '@/lib/mutation';

/** Why Remove is off for the last passkey while no recovery code could stand in for it. */
export const LAST_PASSKEY_REASON =
    "Add another passkey or generate recovery codes first — otherwise you'd be locked out.";

/**
 * Account security, Passkeys (ADR-0013 follow-through): the reader's passkeys, adding one and removing
 * one, for the section of either layout. Both writes ask for a passkey tap (ADR-0105 D1), which the
 * client's functions run. A passkey being added holds the layout while the ceremony runs, so a device
 * flip never swaps the page under the authenticator's prompt (ADR-0135, layout holds). Where focus goes after an
 * add or a removal is each drawing's own.
 */
export function usePasskeys() {
    const queryClient = useQueryClient();
    const [nickname, setNickname] = useState('');
    const [ceremonyStarted, setCeremonyStarted] = useState(false);
    const [pendingDelete, setPendingDelete] = useState<CredentialSummary | null>(null);

    const credentialsQuery = useQuery({
        queryKey: ['credentials'],
        queryFn: fetchCredentials,
    });

    // Shared with the recovery-codes section (same query key). Used to decide
    // whether removing the LAST passkey is safe — see blockLastDelete below.
    const recoveryStatusQuery = useQuery({
        queryKey: ['recovery-codes-status'],
        queryFn: fetchRecoveryCodesStatus,
    });

    const addMutation = useMutation({
        mutationFn: () => addPasskey(nickname.trim(), () => setCeremonyStarted(true)),
        onSettled: () => setCeremonyStarted(false),
        // The list is read again without waiting on it, as for a made token:
        // awaiting it would keep the add pending through the read, with the
        // nickname cleared, Add disabled and the nickname field disabled too,
        // so focus would have nowhere to go until the read answered.
        onSuccess: () => {
            setNickname('');
            void queryClient.invalidateQueries({ queryKey: ['credentials'] });
        },
    });

    const deleteMutation = useMutation({
        mutationFn: (id: string) => deleteCredential(id),
        onSuccess: async () => {
            setPendingDelete(null);
            await queryClient.invalidateQueries({ queryKey: ['credentials'] });
            // The server ended every other session with it (FU-087).
            await queryClient.invalidateQueries({ queryKey: ['sessions'] });
        },
    });

    useLayoutHold(addMutation.isPending);

    const credentials = credentialsQuery.data ?? [];
    // The last passkey can be removed only when a fallback login exists — unused
    // recovery codes — mirroring the API guard. This lets a user clear a dead
    // passkey (e.g. one left from a previous address) without locking themselves
    // out; with no recovery codes it stays disabled.
    const hasRecoveryFallback = (recoveryStatusQuery.data?.remaining ?? 0) > 0;
    const blockLastDelete = credentials.length <= 1 && !hasRecoveryFallback;

    const addError = addMutation.error ? errorMessage(addMutation.error, 'Could not add the passkey.') : null;
    const deleteError = deleteMutation.error
        ? errorMessage(deleteMutation.error, 'Could not remove the passkey.')
        : null;

    return {
        credentialsQuery, credentials, blockLastDelete,
        nickname, setNickname, ceremonyStarted, addMutation, addError,
        pendingDelete, setPendingDelete, deleteMutation, deleteError,
    };
}
