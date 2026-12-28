import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';

import {
    fetchSetupInfo,
    performSetup,
    type SetupCompleteResponse,
    type SetupInfoResponse,
} from '@/lib/auth';
import { errorMessage } from '@/lib/errorMessage';
import { useLayoutHold } from '@/lib/layoutMode';
import { useMutation } from '@/lib/mutation';
import { usernameProblem } from '@/lib/username';

/**
 * What the setup link says: whether the bootstrap token is good, and the restore part size the
 * pre-auth restore form needs (ADR-0101). Read once, with no retry: a refused link stays refused.
 */
export function useSetupInfo(token: string) {
    return useQuery<SetupInfoResponse, Error>({
        queryKey: ['setup-info', token],
        queryFn: () => fetchSetupInfo(token),
        retry: false,
    });
}

/**
 * The first-run create form's state and its passkey ceremony, shared by both layouts' drawings of
 * it (`SetupFormCard`, `SetupResultView`): the three typed fields and what makes each valid, the
 * mutation, the two-stage button label, and the result that follows (recovery codes, then the
 * welcome panel with the master key).
 *
 * Setup asks nothing about ledgers and creates none (ADR-0088, as amended by ADR-0115 D2).
 *
 * The layout is held while any field holds text, while the ceremony is in flight and for the whole
 * of the result: the codes shown once, and the key, must never be dropped by a window that changes
 * under the visitor.
 */
export function useSetupForm(token: string) {
    const navigate = useNavigate();
    const queryClient = useQueryClient();

    const [username, setUsername] = useState('');
    const [displayName, setDisplayName] = useState('');
    const [credentialNickname, setCredentialNickname] = useState('');

    const [ceremonyStarted, setCeremonyStarted] = useState(false);
    const [result, setResult] = useState<SetupCompleteResponse | null>(null);
    /** Advances the completion panel from the recovery codes to the master key
     *  (ADR-0092 D2). Two secrets, shown one at a time. */
    const [savedRecoveryCodes, setSavedRecoveryCodes] = useState(false);

    const mutation = useMutation({
        mutationFn: performSetup,
        onMutate: () => {
            setCeremonyStarted(false);
        },
        onError: () => {
            // A WebAuthn cancellation or attestation failure resets the
            // "ceremony in progress" indicator so the button label
            // returns to "Create account."
            setCeremonyStarted(false);
        },
        onSuccess: async (response) => {
            await queryClient.invalidateQueries({ queryKey: ['me'] });
            setResult(response);
        },
    });

    // `!= null`, not `!== null`: an undefined response would slip past a
    // null-only check and throw on `result.username` while rendering.
    const hasResult = result != null;
    useLayoutHold(
        username !== '' || displayName !== '' || credentialNickname !== '' || mutation.isPending || hasResult,
    );

    const usernameError = usernameProblem(username);
    const usernameValid = usernameError === null;
    const displayNameValid = displayName.trim().length > 0;
    const credentialNicknameValid = credentialNickname.trim().length > 0;

    // Only complain once there's something to complain about — an empty field on
    // first paint isn't an error yet.
    const usernameShowsError = username.length > 0 && !usernameValid;

    function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (!usernameValid || !displayNameValid || !credentialNicknameValid) {
            return;
        }

        mutation.mutate({
            token,
            username: username.trim(),
            displayName: displayName.trim(),
            credentialNickname: credentialNickname.trim(),
            onCeremonyStart: () => setCeremonyStarted(true),
        });
    }

    return {
        username,
        setUsername,
        displayName,
        setDisplayName,
        credentialNickname,
        setCredentialNickname,
        /** The reason the username is refused, while there is text to refuse; else null. */
        usernameError: usernameShowsError ? usernameError : null,
        isPending: mutation.isPending,
        submit,
        submitDisabled: !usernameValid || !displayNameValid || !credentialNicknameValid,
        setupError: mutation.error ? errorMessage(mutation.error, 'Account setup failed.') : null,
        /** What Create account reads while pending, in two stages (both laid out from the first
         *  render, so the button never changes size): `ceremonyStarted` is the later one. */
        ceremonyStarted,
        stageLabels: {
            first: 'Creating account…',
            second: 'Tap or insert your authenticator…',
        },
        /** Set once the account is made; the page is then the result, not the form. */
        result,
        savedRecoveryCodes,
        saveRecoveryCodes: () => setSavedRecoveryCodes(true),
        /** Onward from the welcome panel to the ledger hub. */
        finish: () => navigate({ to: '/' }),
    };
}

export type SetupFormState = ReturnType<typeof useSetupForm>;
