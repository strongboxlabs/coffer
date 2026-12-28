import { PublicPhoneFrame } from '../../ledgers/phone/PublicPhoneFrame';
import { PUBLIC_CARD_BODY } from '../../publicCardBodies';
import { RecoveryLoginCard } from '../RecoveryLoginPage';

/**
 * Recovery-code sign-in on a phone (ADR-0135): the public phone frame around the desktop's own card.
 * The two fields, the request and the hold on typed text are `RecoveryLoginCard`'s and
 * `useRecoveryLogin`'s.
 */
export function RecoveryLoginPhone() {
    return (
        <PublicPhoneFrame bodyClassName={PUBLIC_CARD_BODY.recoveryLogin}>
            <RecoveryLoginCard />
        </PublicPhoneFrame>
    );
}
