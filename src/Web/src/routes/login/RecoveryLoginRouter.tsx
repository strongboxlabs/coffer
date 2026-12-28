import { useLayoutMode } from '@/lib/layoutMode';

import { RecoveryLoginPhone } from './phone/RecoveryLoginPhone';
import { RecoveryLoginPage } from './RecoveryLoginPage';

/**
 * Recovery-code sign-in's dispatcher (ADR-0135): the phone drawing on a phone layout, the desktop
 * page everywhere else, over one card and one hook; the layout holds still while either field
 * holds text or the request is in flight.
 */
export function RecoveryLoginRouter() {
    const { layout } = useLayoutMode();
    return layout === 'phone' ? <RecoveryLoginPhone /> : <RecoveryLoginPage />;
}
