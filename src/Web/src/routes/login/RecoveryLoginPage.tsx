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
import { useRecoveryLogin } from './useRecoveryLogin';

/**
 * Recovery-code sign-in (ADR-0013). The fallback when no passkey can be
 * used — a lost authenticator, or a restored database whose passkeys are
 * bound to a different RP id (ADR-0061), which makes every stored credential
 * unusable on the new host.
 *
 * On success the session cookie is set and the user lands on
 * /account/security — not the dashboard — so they're prompted to register
 * a fresh passkey straight away (their old one likely no longer works).
 *
 * The page is the desktop's shell around `RecoveryLoginCard`, the card body both layouts draw;
 * the state is `useRecoveryLogin`'s.
 */
export function RecoveryLoginPage() {
    return (
        <PublicDesktopShell bodyClassName={PUBLIC_CARD_BODY.recoveryLogin}>
            <RecoveryLoginCard />
        </PublicDesktopShell>
    );
}

/** The recovery-code sign-in card's body, without its shell. */
export function RecoveryLoginCard() {
    const usernameId = useId();
    const codeId = useId();
    const recovery = useRecoveryLogin();
    const phone = usePublicPhone();
    const { note } = useFieldText();

    return (
        <>
            <header className="space-y-1">
                <h1 className="text-lg font-semibold tracking-tight">
                    Use a recovery code
                </h1>
                <p className={cn('text-sm text-text-muted', note)}>
                    Sign in with one of the single-use codes you saved
                    when you set up your account.
                </p>
            </header>

            <form onSubmit={recovery.submit} className="space-y-4" noValidate>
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
                        pending={recovery.isPending}
                        value={recovery.username}
                        onChange={(event) => recovery.setUsername(event.target.value)}
                    />
                </div>

                <div className="space-y-2">
                    <FieldLabel htmlFor={codeId}>Recovery code</FieldLabel>
                    <Input
                        id={codeId}
                        type="text"
                        autoComplete="one-time-code"
                        autoCapitalize="characters"
                        autoCorrect="off"
                        spellCheck={false}
                        placeholder="ABCDE-FGHJK"
                        required
                        pending={recovery.isPending}
                        value={recovery.recoveryCode}
                        onChange={(event) => recovery.setRecoveryCode(event.target.value)}
                        className="font-mono tabular-nums"
                    />
                </div>

                {recovery.error ? (
                    <p
                        role="alert"
                        className="rounded border border-state-danger/40 bg-state-danger-soft px-3 py-2 text-sm text-state-danger"
                    >
                        {recovery.error}
                    </p>
                ) : null}

                <Button
                    type="submit"
                    disabled={recovery.submitDisabled}
                    pending={recovery.isPending}
                    pendingLabel="Signing in…"
                    size={phone ? 'touch' : undefined}
                    className="w-full"
                >
                    Sign in
                </Button>
            </form>

            {phone ? (
                <PhoneTextButton textSize="note" className={PUBLIC_PHONE_LINK} onClick={recovery.openPasskeyLogin}>
                    ← Back to passkey sign-in
                </PhoneTextButton>
            ) : (
                <button
                    type="button"
                    onClick={recovery.openPasskeyLogin}
                    className="text-[0.6875rem] text-text-muted hover:text-text"
                >
                    ← Back to passkey sign-in
                </button>
            )}
        </>
    );
}
