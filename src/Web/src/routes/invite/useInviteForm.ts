import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';

import {
    fetchInvitePreview,
    performInviteAccept,
    performInviteRedeem,
    type InviteCompleteResponse,
} from '@/lib/auth';
import { fetchCurrentUser } from '@/lib/api';
import { errorMessage } from '@/lib/errorMessage';
import { useLayoutHold } from '@/lib/layoutMode';
import { useMutation } from '@/lib/mutation';
import { usernameProblem } from '@/lib/username';

/** The passkey name a new visitor starts with, and the one sent when it is emptied. */
const DEFAULT_PASSKEY_NAME = 'This device';

/**
 * What an invite link says and who is reading it: the preview of what it confers, and the
 * signed-in user if there is one (a signed-out read answers 401, which is "not signed in", not an
 * error to show). Query keys are the page's own and the Overview's.
 */
export function useInviteLookup(token: string) {
    const previewQuery = useQuery({
        queryKey: ['invite-preview', token],
        queryFn: () => fetchInvitePreview(token),
        retry: false,
    });
    // fetchCurrentUser 401s when signed-out; treat any error as "not signed in".
    const meQuery = useQuery({ queryKey: ['me'], queryFn: fetchCurrentUser, retry: false });

    return { previewQuery, meQuery };
}

/** Signed-in visitor: apply the invite's grant to the current account. */
export function useAcceptInvite(token: string) {
    const navigate = useNavigate();
    const queryClient = useQueryClient();
    const mutation = useMutation({
        mutationFn: () => performInviteAccept(token),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['ledgers'] });
            queryClient.invalidateQueries({ queryKey: ['me'] });
            navigate({ to: '/' });
        },
    });

    return {
        accept: () => mutation.mutate(),
        isPending: mutation.isPending,
        error: mutation.isError ? errorMessage(mutation.error, 'Could not accept the invite.') : null,
    };
}

/**
 * New visitor: the invite's create form and its passkey ceremony, shared by both layouts' drawings
 * of it (`RedeemInviteCard`): the three typed fields, what makes each valid, the mutation, the
 * two-stage button label, and the recovery codes that follow. Once redeemed the session cookie is
 * set, so the codes are shown and then the visitor goes in.
 *
 * The layout is held while any field is changed from how it started, while the ceremony is in
 * flight and while the codes are shown (they are shown once).
 */
export function useInviteForm(token: string) {
    const navigate = useNavigate();
    const queryClient = useQueryClient();

    const [username, setUsername] = useState('');
    const [displayName, setDisplayName] = useState('');
    const [nickname, setNickname] = useState(DEFAULT_PASSKEY_NAME);
    const [ceremony, setCeremony] = useState(false);
    const [result, setResult] = useState<InviteCompleteResponse | null>(null);

    // Shared with setup via @/lib/username so the two entry points state the
    // same rule (ADR-0089).
    const usernameError = usernameProblem(username);
    const usernameShowsError = username.length > 0 && usernameError !== null;
    const displayNameValid = displayName.trim().length > 0;

    const redeem = useMutation({
        mutationFn: () =>
            performInviteRedeem({
                token,
                username: username.trim(),
                displayName: displayName.trim(),
                credentialNickname: nickname.trim() || DEFAULT_PASSKEY_NAME,
                onCeremonyStart: () => setCeremony(true),
            }),
        onSettled: () => setCeremony(false),
        onSuccess: (data) => setResult(data),
    });

    useLayoutHold(
        username !== ''
            || displayName !== ''
            || nickname !== DEFAULT_PASSKEY_NAME
            || redeem.isPending
            || result !== null,
    );

    function submit(event: FormEvent) {
        event.preventDefault();
        redeem.mutate();
    }

    return {
        username,
        setUsername,
        displayName,
        setDisplayName,
        nickname,
        setNickname,
        /** The reason the username is refused, while there is text to refuse; else null. */
        usernameError: usernameShowsError ? usernameError : null,
        submit,
        submitDisabled: usernameError !== null || !displayNameValid,
        isPending: redeem.isPending,
        error: redeem.isError ? errorMessage(redeem.error, 'Could not accept the invite.') : null,
        /** Between the ceremony starting and the answer: the later stage of the button label. */
        ceremonyStarted: ceremony,
        stageLabels: {
            first: 'Creating account…',
            second: 'Tap your authenticator…',
        },
        /** Set once redeemed; the page is then the recovery codes, not the form. */
        result,
        /** The codes are saved: read the lists again and go in. */
        finish: () => {
            queryClient.invalidateQueries({ queryKey: ['ledgers'] });
            queryClient.invalidateQueries({ queryKey: ['me'] });
            navigate({ to: '/' });
        },
    };
}

export type InviteFormState = ReturnType<typeof useInviteForm>;
