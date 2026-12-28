import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { fetchSessions, signOutOtherSessions, signOutSession } from '@/lib/auth';
import { errorMessage } from '@/lib/errorMessage';
import { useMutation } from '@/lib/mutation';

/**
 * Account security, Sessions: the browsers and devices signed in to this account (ADR-0013's session
 * list, FU-087), and signing out one or all of the others (ADR-0105 D3): the way to end a session you
 * don't recognise or left signed in somewhere. Protective, so no passkey tap — the worst a stolen
 * session can do with it is sign the owner out. Read and written for the section of either layout;
 * where focus goes after a row leaves the list is each drawing's own.
 */
export function useSessions() {
    const queryClient = useQueryClient();
    const [ended, setEnded] = useState<number | null>(null);
    const sessionsQuery = useQuery({ queryKey: ['sessions'], queryFn: fetchSessions });
    const signOutMutation = useMutation({
        mutationFn: signOutOtherSessions,
        onSuccess: async (count) => {
            setEnded(count);
            await queryClient.invalidateQueries({ queryKey: ['sessions'] });
        },
    });
    const signOutOneMutation = useMutation({
        mutationFn: (id: string) => signOutSession(id),
        onSuccess: async () => {
            await queryClient.invalidateQueries({ queryKey: ['sessions'] });
        },
    });
    const signOutError = signOutMutation.error
        ? errorMessage(signOutMutation.error, 'Could not sign out your other sessions.')
        : signOutOneMutation.error
          ? errorMessage(signOutOneMutation.error, 'Could not sign out that session.')
          : null;
    const sessions = sessionsQuery.data ?? [];

    return { sessionsQuery, sessions, ended, signOutMutation, signOutOneMutation, signOutError };
}
