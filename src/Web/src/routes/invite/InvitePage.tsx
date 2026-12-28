import { useId } from 'react';
import { useParams } from '@tanstack/react-router';

import type { InvitePreview } from '@/lib/api';
import { errorMessage } from '@/lib/errorMessage';
import { Button } from '@/components/ui/Button';
import { PendingLabel } from '@/components/ui/PendingLabel';
import { Input } from '@/components/ui/Input';
import { FieldLabel } from '@/components/ui/FieldLabel';
import { RecoveryCodes } from '@/components/RecoveryCodes';
import { useFieldText } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';

import { KeyValueRow } from '../ledgers/phone/KeyValueRow';
import { usePublicPhone } from '../ledgers/phone/usePublicPhone';
import { PublicDesktopShell } from '../PublicDesktopShell';
import { PUBLIC_CARD_BODY } from '../publicCardBodies';
import { PUBLIC_PHONE_ALERT, PUBLIC_PHONE_SENTENCE } from '../publicPhoneLink';
import {
    useAcceptInvite,
    useInviteForm,
    useInviteLookup,
    type InviteFormState,
} from './useInviteForm';

/** One-line description of what an invite confers. */
function describeInvite(preview: InvitePreview): string {
    if (preview.ledgerName && preview.role) {
        return `You've been invited to “${preview.ledgerName}” as ${preview.role}.`;
    }
    if (preview.grantsAdmin) return "You've been invited to Coffer as an administrator.";
    return "You've been invited to Coffer.";
}

/**
 * `/invite/$token` — accept an invite link (ADR-0083 slice B). Public, like `/setup`:
 * the token is the credential. A signed-in visitor accepts (the grant is applied to
 * their account); a new visitor runs the passkey-registration ceremony scoped to the
 * invite's ledger/role, then saves their recovery codes before continuing.
 *
 * The cards of those states (`InviteCheckingCard`, `InviteUnavailableCard`, `AcceptInviteCard`,
 * `RedeemInviteCard`, `InviteResultView`) are drawn without a shell, so the phone mounts the same
 * bodies in its own frame; the page is the desktop's shell around them, and the state is
 * `useInviteLookup`'s, `useAcceptInvite`'s and `useInviteForm`'s. Inside that frame the cards draw
 * their touch form (48px buttons and fields, the invitation and the notes under it as 16px sentences,
 * a field's hint at 13px, the signed-in account as a 48px row).
 */
export function InvitePage() {
    const { token } = useParams({ strict: false }) as { token: string };
    const { previewQuery, meQuery } = useInviteLookup(token);

    if (previewQuery.isPending || meQuery.isPending) {
        return (
            <PublicDesktopShell bodyClassName={PUBLIC_CARD_BODY.inviteChecking}>
                <InviteCheckingCard />
            </PublicDesktopShell>
        );
    }

    if (previewQuery.isError) {
        return (
            <PublicDesktopShell bodyClassName={PUBLIC_CARD_BODY.inviteUnavailable}>
                <InviteUnavailableCard error={previewQuery.error} />
            </PublicDesktopShell>
        );
    }

    return meQuery.data
        ? <AcceptInvite token={token} preview={previewQuery.data} username={meQuery.data.username} />
        : <RedeemInvite token={token} preview={previewQuery.data} />;
}

/** The card while the invite is read. */
export function InviteCheckingCard() {
    const phone = usePublicPhone();
    const { note } = useFieldText();
    return <p className={cn('text-sm text-text-muted', note, phone && PUBLIC_PHONE_SENTENCE)}>Checking your invite…</p>;
}

/** The card when the invite is refused: invalid, already used or expired. */
export function InviteUnavailableCard({ error }: { error: Error }) {
    const phone = usePublicPhone();
    const { note } = useFieldText();
    return (
        <>
            <h1 className="text-lg font-semibold tracking-tight">Invite unavailable</h1>
            <p
                role="alert"
                className={cn(
                    'rounded border border-state-danger/40 bg-state-danger-soft px-3 py-2 text-sm text-state-danger',
                    phone && PUBLIC_PHONE_ALERT,
                )}
            >
                {errorMessage(error, 'This invite link is invalid, already used, or expired.')}
            </p>
            <p className={cn('text-sm text-text-muted', note, phone && PUBLIC_PHONE_SENTENCE)}>
                Ask whoever invited you for a fresh link.
            </p>
        </>
    );
}

/** Signed-in visitor: apply the invite's grant to the current account. */
function AcceptInvite({ token, preview, username }: { token: string; preview: InvitePreview; username: string }) {
    const accept = useAcceptInvite(token);

    return (
        <PublicDesktopShell bodyClassName={PUBLIC_CARD_BODY.inviteAccept}>
            <AcceptInviteCard preview={preview} accept={accept} username={username} />
        </PublicDesktopShell>
    );
}

/**
 * The signed-in visitor's card: what the invite confers, the account accepting adds it to (by
 * username, which tells two accounts of one person apart where a display name would not), and
 * Accept invitation.
 */
export function AcceptInviteCard({
    preview,
    accept,
    username,
}: {
    preview: InvitePreview;
    accept: ReturnType<typeof useAcceptInvite>;
    username: string;
}) {
    const phone = usePublicPhone();
    const { note } = useFieldText();
    return (
        <>
            <h1 className="text-lg font-semibold tracking-tight">Accept invite</h1>
            <p className={cn('text-sm text-text', phone && PUBLIC_PHONE_SENTENCE)}>{describeInvite(preview)}</p>
            {phone ? (
                <KeyValueRow label="Signed in as" field>{username}</KeyValueRow>
            ) : (
                <p className="text-sm text-text">Signed in as {username}</p>
            )}
            <p className={cn('text-sm text-text-muted', note, phone && PUBLIC_PHONE_SENTENCE)}>
                You're signed in — accepting adds this to your current account.
            </p>
            {accept.error !== null ? (
                <p role="alert" className="text-sm text-state-danger">
                    {accept.error}
                </p>
            ) : null}
            <Button
                size={phone ? 'touch' : undefined}
                className="w-full"
                pending={accept.isPending}
                pendingLabel="Accepting…"
                onClick={accept.accept}
            >
                Accept invitation
            </Button>
        </>
    );
}

/** New visitor: register a passkey and land with the invite's grant. */
function RedeemInvite({ token, preview }: { token: string; preview: InvitePreview }) {
    const invite = useInviteForm(token);

    // Once redeemed the session cookie is set → show recovery codes, then route in.
    if (invite.result) {
        return (
            <PublicDesktopShell bodyClassName={PUBLIC_CARD_BODY.inviteResult}>
                <InviteResultView invite={invite} />
            </PublicDesktopShell>
        );
    }

    return (
        <PublicDesktopShell bodyClassName={PUBLIC_CARD_BODY.inviteRedeem}>
            <RedeemInviteCard preview={preview} invite={invite} />
        </PublicDesktopShell>
    );
}

/** The recovery codes of a redeemed invite; Continue goes in once they are saved. */
export function InviteResultView({ invite }: { invite: InviteFormState }) {
    const phone = usePublicPhone();
    if (!invite.result) return null;
    return <RecoveryCodes codes={invite.result.recoveryCodes} onAcknowledge={invite.finish} touch={phone} />;
}

/** The new visitor's card: what the invite confers and the create form. */
export function RedeemInviteCard({
    preview,
    invite,
}: {
    preview: InvitePreview;
    invite: InviteFormState;
}) {
    const usernameId = useId();
    const displayNameId = useId();
    const nicknameId = useId();
    const phone = usePublicPhone();
    const { note } = useFieldText();

    return (
        <>
            <div className={phone ? 'space-y-4' : 'space-y-1'}>
                <h1 className="text-lg font-semibold tracking-tight">Accept your invite</h1>
                <p className={cn('text-sm text-text', phone && PUBLIC_PHONE_SENTENCE)}>{describeInvite(preview)}</p>
                <p className={cn('text-sm text-text-muted', note, phone && PUBLIC_PHONE_SENTENCE)}>
                    Create your account with a passkey — no password.
                </p>
            </div>

            <form onSubmit={invite.submit} className="space-y-3">
                <div className="space-y-1">
                    <FieldLabel htmlFor={usernameId}>Username</FieldLabel>
                    <Input
                        id={usernameId}
                        value={invite.username}
                        onChange={(e) => invite.setUsername(e.target.value)}
                        autoComplete="username"
                        autoCapitalize="off"
                        autoCorrect="off"
                        spellCheck={false}
                        required
                        aria-invalid={invite.usernameError !== null ? true : undefined}
                        aria-describedby={
                            invite.usernameError !== null
                                ? `${usernameId}-error`
                                : `${usernameId}-hint`
                        }
                    />
                    {/* Same rule and same wording as setup (ADR-0089),
                        checked here so the server's refusal does not
                        arrive only after the WebAuthn ceremony. */}
                    {invite.usernameError !== null ? (
                        <p
                            id={`${usernameId}-error`}
                            role="alert"
                            className={cn('text-[0.6875rem] text-state-danger', note)}
                        >
                            {invite.usernameError}
                        </p>
                    ) : (
                        <p
                            id={`${usernameId}-hint`}
                            className={cn('text-[0.6875rem] text-text-muted', note)}
                        >
                            An email address or a handle. Capitalisation
                            doesn't matter.
                        </p>
                    )}
                </div>
                <div className="space-y-1">
                    <FieldLabel htmlFor={displayNameId}>Display name</FieldLabel>
                    <Input
                        id={displayNameId}
                        value={invite.displayName}
                        onChange={(e) => invite.setDisplayName(e.target.value)}
                        required
                    />
                </div>
                <div className="space-y-1">
                    <FieldLabel htmlFor={nicknameId}>Passkey name</FieldLabel>
                    <Input
                        id={nicknameId}
                        value={invite.nickname}
                        onChange={(e) => invite.setNickname(e.target.value)}
                    />
                </div>

                {invite.error !== null ? (
                    <p role="alert" className="text-sm text-state-danger">
                        {invite.error}
                    </p>
                ) : null}

                <Button
                    type="submit"
                    size={phone ? 'touch' : undefined}
                    className="w-full"
                    disabled={invite.submitDisabled}
                    pending={invite.isPending}
                    // Two stages, both laid out from the first render (PendingLabel).
                    pendingLabel={(
                        <PendingLabel
                            pending={invite.ceremonyStarted}
                            label={invite.stageLabels.first}
                            pendingLabel={invite.stageLabels.second}
                        />
                    )}
                >
                    Create account
                </Button>
            </form>
        </>
    );
}
