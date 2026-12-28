import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import { fetchMasterKeyStatus, revealMasterKey } from '@/lib/api';
import { useMutation } from '@/lib/mutation';

export const MASTER_KEY_STATUS_KEY = ['admin-master-key'] as const;

/**
 * The master key's status and its reveal, for both layouts (ADR-0092 D2/D4): which key the install
 * runs, and the key itself on demand behind a fresh passkey assertion. Rotation is not here: the
 * desktop panel holds it and the phone draws a desk-only note in its place (ADR-0135 D6).
 *
 * **Reveal is repeatable, not show-once.** Recovery codes are show-once because re-display is an
 * authentication attack surface. This is an encryption key, and the only caller who can reach it
 * already reads every ledger in plaintext through the normal UI. Show-once would only add a failure
 * mode: a browser that dies before the human writes the key down. Every reveal is a fresh passkey
 * assertion (`reveal.mutate()` runs the step-up), so showing it again asks again.
 *
 * Key material lives in this state and in the reveal mutation's result, and nowhere else: never a
 * query, never a URL, never a log. `hide` clears both at once (it resets the mutation, which drops its
 * result), and so does the owner of the hook unmounting.
 *
 * `poll` makes the status read poll while a rotation restarts the server (the desktop panel's own
 * `awaitingRestart`), so the operator gets a definite "it's done".
 */
export function useMasterKey({ poll = false }: { poll?: boolean } = {}) {
    const statusQuery = useQuery({
        queryKey: MASTER_KEY_STATUS_KEY,
        queryFn: fetchMasterKeyStatus,
        // Poll across the restart so the operator gets a definite "it's done" instead
        // of being told the page will break and left to guess when it's over.
        refetchInterval: poll ? 1500 : false,
        refetchIntervalInBackground: true,
        retry: false,
    });

    // Revealed key material. Hook state only.
    const [revealed, setRevealed] = useState<string | null>(null);
    const [copied, setCopied] = useState(false);
    /** Whether the key has been shown at least once this mount — drives the
     *  "Show again" label. Not the key itself, so it's safe to keep after hiding. */
    const [hasRevealed, setHasRevealed] = useState(false);

    // Belt-and-braces: drop key material on unmount rather than relying on React
    // to discard the state. Cheap, and makes the intent explicit.
    const reveal = useMutation({
        mutationFn: revealMasterKey,
        // A mutation's result stays in the client's mutation cache for its garbage time once nothing
        // observes it, and the result here is the key. Zero drops it the moment the observer lets go
        // (Hide's reset, or the panel unmounting), so the key is not kept for minutes after Hide.
        gcTime: 0,
        onSuccess: (result) => {
            setRevealed(result.keyBase64);
            setHasRevealed(true);
            setCopied(false);
        },
    });
    const resetReveal = reveal.reset;
    useEffect(() => () => {
        setRevealed(null);
        resetReveal();
    }, [resetReveal]);

    async function copyKey(value: string) {
        try {
            await navigator.clipboard.writeText(value);
            setCopied(true);
        } catch {
            // Clipboard blocked (insecure context, permissions). The key is
            // selectable on screen, so this is a nicety, not a failure.
            setCopied(false);
        }
    }

    return {
        statusQuery,
        status: statusQuery.data,
        reveal,
        /** The revealed key, or null while it is hidden. */
        revealed,
        hasRevealed,
        copied,
        copyKey,
        /** Hides the key and forgets that it was copied. */
        hide: () => {
            setRevealed(null);
            setCopied(false);
            reveal.reset();
        },
        /** Drops the key without touching the copied mark: what a rotation does before it shows its own. */
        dropRevealed: () => {
            setRevealed(null);
            reveal.reset();
        },
    };
}
