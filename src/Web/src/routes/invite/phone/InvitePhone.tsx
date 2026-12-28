import { useParams } from '@tanstack/react-router';

import type { InvitePreview } from '@/lib/api';

import { PublicPhoneFrame } from '../../ledgers/phone/PublicPhoneFrame';
import { PUBLIC_CARD_BODY } from '../../publicCardBodies';
import {
    AcceptInviteCard,
    InviteCheckingCard,
    InviteResultView,
    InviteUnavailableCard,
    RedeemInviteCard,
} from '../InvitePage';
import { useAcceptInvite, useInviteForm, useInviteLookup } from '../useInviteForm';

/**
 * An invite on a phone (ADR-0135): the public phone frame around the desktop's own cards, in the
 * desktop's states. Checking; unavailable; a signed-in visitor accepts (the card names the account
 * as a row); a new visitor creates an account with a passkey, then saves the recovery codes shown
 * once. No form and no ceremony is drawn here: they are the cards' and the hooks', which also hold
 * the layout for typed text, an in-flight ceremony and the codes.
 */
export function InvitePhone() {
    const { token } = useParams({ strict: false }) as { token: string };
    const { previewQuery, meQuery } = useInviteLookup(token);

    if (previewQuery.isPending || meQuery.isPending) {
        return (
            <PublicPhoneFrame bodyClassName={PUBLIC_CARD_BODY.inviteChecking}>
                <InviteCheckingCard />
            </PublicPhoneFrame>
        );
    }

    if (previewQuery.isError) {
        return (
            <PublicPhoneFrame bodyClassName={PUBLIC_CARD_BODY.inviteUnavailable}>
                <InviteUnavailableCard error={previewQuery.error} />
            </PublicPhoneFrame>
        );
    }

    return meQuery.data
        ? <AcceptInvitePhone token={token} preview={previewQuery.data} username={meQuery.data.username} />
        : <RedeemInvitePhone token={token} preview={previewQuery.data} />;
}

/** A signed-in visitor: the invite's grant is applied to their account. */
function AcceptInvitePhone({ token, preview, username }: { token: string; preview: InvitePreview; username: string }) {
    const accept = useAcceptInvite(token);

    return (
        <PublicPhoneFrame bodyClassName={PUBLIC_CARD_BODY.inviteAccept}>
            <AcceptInviteCard preview={preview} accept={accept} username={username} />
        </PublicPhoneFrame>
    );
}

/** A new visitor: the create form, then the recovery codes once the invite is redeemed. */
function RedeemInvitePhone({ token, preview }: { token: string; preview: InvitePreview }) {
    const invite = useInviteForm(token);

    if (invite.result) {
        return (
            <PublicPhoneFrame bodyClassName={PUBLIC_CARD_BODY.inviteResult}>
                <InviteResultView invite={invite} />
            </PublicPhoneFrame>
        );
    }

    return (
        <PublicPhoneFrame bodyClassName={PUBLIC_CARD_BODY.inviteRedeem}>
            <RedeemInviteCard preview={preview} invite={invite} />
        </PublicPhoneFrame>
    );
}
