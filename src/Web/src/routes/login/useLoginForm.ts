import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter, useSearch } from '@tanstack/react-router';

import { performLogin } from '@/lib/auth';
import { errorMessage } from '@/lib/errorMessage';
import { useLayoutHold } from '@/lib/layoutMode';
import { useMutation } from '@/lib/mutation';
import { safeNextPath } from '@/lib/safeNextPath';
import { safeReturnUrl } from '@/lib/safeReturnUrl';

/**
 * The sign-in form's state and its passkey ceremony, shared by both layouts' drawings of it
 * (`LoginCard`): the typed Username, the mutation, what a success does, the refusal sentence.
 *
 * On success the `['me']` query is read again, then the page goes where the visitor was headed:
 * an OAuth `returnUrl` (a server endpoint, so a full navigation, and only `/oauth/authorize` on
 * this origin) or `next`, the page the session lapsed on, search string included (an address, so
 * it is validated and followed by `href`, which parses the search).
 *
 * The layout is held while a Username is typed or the ceremony is in flight, so a window that
 * changes under the visitor (a foldable, a split view) never swaps the page and drops the field.
 */
export function useLoginForm() {
    const router = useRouter();
    const queryClient = useQueryClient();
    const search = useSearch({ strict: false }) as { next?: string; returnUrl?: string };

    const [username, setUsername] = useState('');

    const mutation = useMutation({
        mutationFn: (input: string) => performLogin(input),
        onSuccess: async () => {
            await queryClient.invalidateQueries({ queryKey: ['me'] });
            // returnUrl (set by the server's /oauth/authorize redirect) points at a
            // server endpoint, not an SPA route, so it needs a full navigation.
            // Guard against open redirects: only /oauth/authorize on this origin.
            const returnTo =
                typeof search.returnUrl === 'string' ? safeReturnUrl(search.returnUrl) : null;
            if (returnTo) {
                window.location.assign(returnTo);
                return;
            }
            // `next` is the page the session lapsed on, search string included: an address, so it is
            // validated (same origin, one leading slash) and followed by `href`, which parses the search.
            void router.navigate({ href: safeNextPath(search.next) });
        },
    });

    useLayoutHold(username !== '' || mutation.isPending);

    function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const trimmed = username.trim();
        if (trimmed.length === 0) return;
        mutation.mutate(trimmed);
    }

    const error = mutation.error ? errorMessage(mutation.error, 'Authentication failed.') : null;

    return {
        username,
        setUsername,
        submit,
        isPending: mutation.isPending,
        error,
        submitDisabled: username.trim().length === 0,
        /** The link to the recovery-code sign-in. */
        openRecovery: () => void router.navigate({ to: '/login/recovery' }),
    };
}
