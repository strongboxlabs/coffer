import { useLayoutMode } from '@/lib/layoutMode';

import { AccountSecurityPage } from './AccountSecurityPage';
import { AccountSecurityPhone } from './phone/AccountSecurityPhone';

/**
 * Account security's dispatcher (ADR-0135, Account security as one page): the phone drawing (one page of cards, with a sheet for
 * every ceremony and every once-shown secret) on a phone layout, the desktop page everywhere else. The
 * two are separate drawings over the same hooks, so a layout change swaps one for the other; the
 * layout holds still while a sheet is open, a passkey is being added, or new recovery codes or a made
 * token are on screen (lib/layoutMode.ts), so a window change never drops what is shown.
 */
export function AccountSecurityRouter() {
    const { layout } = useLayoutMode();
    return layout === 'phone' ? <AccountSecurityPhone /> : <AccountSecurityPage />;
}
