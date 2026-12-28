import { useQuery } from '@tanstack/react-query';

import { fetchCurrentUser, fetchOAuthConsentInfo } from '@/lib/api';

/**
 * What the OAuth consent page needs (ADR-0063 §D2), for both layouts' drawings of it
 * (`ConsentCard`): the one-time ticket the server put on the link, what the SERVER registered for
 * the requesting app under it (its name, the redirect it registered, the scope it is granted; read
 * from the link, all of that would be chosen by whoever wrote the link, ADR-0105 D5), who is
 * signed in, and the decision.
 *
 * `status` is `expired` when the link carries no ticket or the server refuses it, `loading` while
 * the ticket is read, and `ready` once there is something to decide on.
 */
export function useConsentRequest() {
    const userQuery = useQuery({ queryKey: ['me'], queryFn: fetchCurrentUser });
    const params = new URLSearchParams(window.location.search);
    // The server strips any ticket the link carried and appends its own, so there
    // is one; take the last all the same, since it is the server's.
    const ticket = params.getAll('consent_ticket').at(-1) ?? '';
    const infoQuery = useQuery({
        queryKey: ['oauth-consent', ticket],
        queryFn: () => fetchOAuthConsentInfo(ticket),
        enabled: ticket.length > 0,
        retry: false,
    });
    const info = infoQuery.data;
    const who = userQuery.data?.displayName ?? userQuery.data?.username ?? null;

    function decide(decision: 'allow' | 'deny') {
        // Replay the original OAuth request as a form POST to the authorization
        // endpoint, with exactly one consent_ticket. The browser sends the session
        // cookie (same-origin POST).
        const form = document.createElement('form');
        form.method = 'POST';
        form.action = '/oauth/authorize';
        const replay = new URLSearchParams(window.location.search);
        replay.delete('client_name');
        replay.set('consent_ticket', ticket);
        // NB: must NOT be named "submit" — a form control named "submit" shadows
        // HTMLFormElement.submit(), so form.submit() would throw instead of post.
        replay.set('decision', decision);
        for (const [key, value] of replay) {
            const input = document.createElement('input');
            input.type = 'hidden';
            input.name = key;
            input.value = value;
            form.appendChild(input);
        }
        document.body.appendChild(form);
        form.submit();
    }

    const status: 'expired' | 'loading' | 'ready' =
        !ticket || infoQuery.isError ? 'expired' : !info ? 'loading' : 'ready';

    return { status, info, who, decide };
}

export type ConsentRequest = ReturnType<typeof useConsentRequest>;
