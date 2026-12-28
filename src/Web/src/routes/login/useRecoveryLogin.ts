import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';

import { performRecoveryLogin } from '@/lib/auth';
import { errorMessage } from '@/lib/errorMessage';
import { useLayoutHold } from '@/lib/layoutMode';
import { useMutation } from '@/lib/mutation';

/**
 * The recovery-code sign-in form's state, shared by both layouts' drawings of it
 * (`RecoveryLoginCard`; ADR-0013): the typed Username and Recovery code, the mutation, the
 * refusal sentence. On success the session cookie is set and the visitor lands on
 * /account/security, not the dashboard, so a fresh passkey is the next thing offered.
 *
 * The layout is held while either field holds text or the request is in flight.
 */
export function useRecoveryLogin() {
    const navigate = useNavigate();
    const queryClient = useQueryClient();

    const [username, setUsername] = useState('');
    const [recoveryCode, setRecoveryCode] = useState('');

    const mutation = useMutation({
        mutationFn: () => performRecoveryLogin(username.trim(), recoveryCode.trim()),
        onSuccess: async () => {
            await queryClient.invalidateQueries({ queryKey: ['me'] });
            navigate({ to: '/account/security', search: { recovered: true } });
        },
    });

    useLayoutHold(username !== '' || recoveryCode !== '' || mutation.isPending);

    function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (username.trim().length === 0 || recoveryCode.trim().length === 0) return;
        mutation.mutate();
    }

    const error = mutation.error ? errorMessage(mutation.error, 'Authentication failed.') : null;

    return {
        username,
        setUsername,
        recoveryCode,
        setRecoveryCode,
        submit,
        isPending: mutation.isPending,
        error,
        submitDisabled: username.trim().length === 0 || recoveryCode.trim().length === 0,
        /** The link back to the passkey sign-in. */
        openPasskeyLogin: () => navigate({ to: '/login' }),
    };
}
