import { useCallback, useState } from 'react';

/** Where a copy stands: nothing tried, on the clipboard, or the clipboard could not be reached. */
export type CopyState = 'idle' | 'copied' | 'unsupported';

/**
 * Copies `value` to the clipboard and says how it went, as the desktop's copy buttons do
 * (RecoveryCodes, WelcomePanel, the MCP address): `navigator.clipboard.writeText`, a visible outcome
 * either way, and 'unsupported' when the API is missing (an insecure context, an old browser) or
 * refuses (permission denied). Nothing is written anywhere else: the value is not stored, logged or
 * sent.
 *
 * The outcome belongs to the value it was for: when `value` changes (a key shown again, a new link)
 * the state reads 'idle' again, so "Copied" never describes a string that is no longer on screen.
 */
export function useCopy(value: string): { state: CopyState; copy: () => Promise<void> } {
    const [outcome, setOutcome] = useState<{ value: string; state: 'copied' | 'unsupported' } | null>(null);
    const copy = useCallback(async () => {
        if (typeof navigator.clipboard?.writeText !== 'function') {
            setOutcome({ value, state: 'unsupported' });
            return;
        }
        try {
            await navigator.clipboard.writeText(value);
            setOutcome({ value, state: 'copied' });
        } catch {
            // Permission denied or another clipboard failure: the text is on screen to copy by hand.
            setOutcome({ value, state: 'unsupported' });
        }
    }, [value]);
    return { state: outcome !== null && outcome.value === value ? outcome.state : 'idle', copy };
}
