import { useId } from 'react';

import { Button } from '@/components/ui/Button';
import { FieldLabel } from '@/components/ui/FieldLabel';
import { Input } from '@/components/ui/Input';
import { useFieldText } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';

import { PhoneTextButton } from '../ledgers/home/phone/phoneParts';
import { usePublicPhone } from '../ledgers/phone/usePublicPhone';
import { PublicDesktopShell } from '../PublicDesktopShell';
import { PUBLIC_CARD_BODY } from '../publicCardBodies';
import { PUBLIC_PHONE_LINK } from '../publicPhoneLink';
import { useLoginForm } from './useLoginForm';

/**
 * Login page. Wires the WebAuthn ceremony from `lib/auth.ts` to a
 * minimal username form. ADR-0021 D.2: rendered inside a Panel,
 * branded with the Coffer wordmark + accent.
 *
 * Flow:
 *   1. User types username, submits the form.
 *   2. performLogin() handles begin → browser ceremony → complete.
 *   3. On success: invalidate the ['me'] query (so any cached
 *      auth state from a stale tab refetches) and navigate to the
 *      route the user originally tried to visit (?next=...) or to
 *      the landing page.
 *   4. On failure: render the human-readable error.
 *
 * Accessibility:
 *   - The username Input has type=text + autoComplete=username so
 *     password managers offer the right entry.
 *   - The error banner uses role="alert" so screen readers
 *     announce it when it appears.
 *   - Submit button stays disabled while the mutation is pending —
 *     prevents double-submit which would consume the challenge
 *     prematurely.
 *
 * The page is the desktop's shell around `LoginCard`, the card body both layouts draw (the
 * phone mounts it in `PublicPhoneFrame`); the state and the ceremony are `useLoginForm`'s. Inside
 * that frame the card draws its touch form: a 48px Sign in and the recovery link as a 44px target
 * at 13px.
 */
export function LoginPage() {
    return (
        <PublicDesktopShell bodyClassName={PUBLIC_CARD_BODY.signIn}>
            <LoginCard />
        </PublicDesktopShell>
    );
}

/** The sign-in card's body, without its shell. */
export function LoginCard() {
    const usernameId = useId();
    const login = useLoginForm();
    const phone = usePublicPhone();
    const { note } = useFieldText();

    return (
        <>
            <header className="space-y-1">
                <h1 className="text-lg font-semibold tracking-tight">
                    Sign in
                </h1>
                <p className={cn('text-sm text-text-muted', note)}>
                    Authenticate with your registered passkey.
                </p>
            </header>

            <form
                onSubmit={login.submit}
                className="space-y-4"
                noValidate
            >
                <div className="space-y-2">
                    <FieldLabel htmlFor={usernameId}>Username</FieldLabel>
                    <Input
                        id={usernameId}
                        type="text"
                        autoComplete="username"
                        autoCapitalize="off"
                        autoCorrect="off"
                        spellCheck={false}
                        required
                        pending={login.isPending}
                        value={login.username}
                        onChange={(event) => login.setUsername(event.target.value)}
                    />
                </div>

                {login.error ? (
                    <p
                        role="alert"
                        className="rounded border border-state-danger/40 bg-state-danger-soft px-3 py-2 text-sm text-state-danger"
                    >
                        {login.error}
                    </p>
                ) : null}

                <Button
                    type="submit"
                    disabled={login.submitDisabled}
                    pending={login.isPending}
                    pendingLabel="Signing in…"
                    size={phone ? 'touch' : undefined}
                    className="w-full"
                >
                    Sign in
                </Button>
            </form>

            {phone ? (
                <PhoneTextButton textSize="note" className={PUBLIC_PHONE_LINK} onClick={login.openRecovery}>
                    Can't use your passkey? Use a recovery code
                </PhoneTextButton>
            ) : (
                <button
                    type="button"
                    onClick={login.openRecovery}
                    className="text-[0.6875rem] text-text-muted hover:text-text"
                >
                    Can't use your passkey? Use a recovery code
                </button>
            )}
        </>
    );
}
