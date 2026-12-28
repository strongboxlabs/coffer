import { MainArea, MainPane } from '@/components/ui/SidebarLayout';
import { useHideRail } from '@/lib/shellChrome';

import { PublicPhoneFrame } from '../../ledgers/phone/PublicPhoneFrame';
import { PUBLIC_CARD_BODY } from '../../publicCardBodies';
import { ConsentCard } from '../ConsentPage';

/**
 * The OAuth consent page on a phone (ADR-0135): the public phone frame around the desktop's own
 * card, with the same states (loading, expired, the request to decide on) and the same decision POST.
 * Nothing is drawn or sent here: the card and `useConsentRequest` are the desktop's.
 *
 * The page is an authed route, so it draws inside the signed-in shell (`h-dvh overflow-hidden`) with the
 * rail hidden, and scrolls in the main pane's scroller: a handset held on its side is shorter than the
 * card, and Allow must stay reachable. The frame's element is a `div` since the shell has its `main`.
 */
export function ConsentPhone() {
    useHideRail();
    return (
        <MainArea>
            <MainPane>
                <PublicPhoneFrame element="div" bodyClassName={PUBLIC_CARD_BODY.consent}>
                    <ConsentCard />
                </PublicPhoneFrame>
            </MainPane>
        </MainArea>
    );
}
