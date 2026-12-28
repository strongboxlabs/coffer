import { useLayoutMode } from '@/lib/layoutMode';

import { InvitePage } from './InvitePage';
import { InvitePhone } from './phone/InvitePhone';

/**
 * An invite's dispatcher (ADR-0135): the phone drawing on a phone layout, the desktop page everywhere
 * else, over the same cards and hooks. The layout holds still while a field is changed from how it
 * started, the passkey ceremony is in flight and the recovery codes are shown, so a window change
 * never drops them.
 */
export function InviteRouter() {
    const { layout } = useLayoutMode();
    return layout === 'phone' ? <InvitePhone /> : <InvitePage />;
}
