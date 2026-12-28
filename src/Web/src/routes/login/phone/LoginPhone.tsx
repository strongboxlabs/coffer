import { PublicPhoneFrame } from '../../ledgers/phone/PublicPhoneFrame';
import { PUBLIC_CARD_BODY } from '../../publicCardBodies';
import { LoginCard } from '../LoginPage';

/**
 * Sign-in on a phone (ADR-0135): the public phone frame around the desktop's own card. The form, the
 * passkey ceremony and the hold on a typed Username are `LoginCard`'s and `useLoginForm`'s, so the
 * two layouts cannot drift; the frame is what differs (top-aligned, so the on-screen keyboard never
 * covers Sign in).
 */
export function LoginPhone() {
    return (
        <PublicPhoneFrame bodyClassName={PUBLIC_CARD_BODY.signIn}>
            <LoginCard />
        </PublicPhoneFrame>
    );
}
