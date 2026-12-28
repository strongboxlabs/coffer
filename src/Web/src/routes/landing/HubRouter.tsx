import { useLayoutMode } from '@/lib/layoutMode';

import { LandingPage } from './LandingPage';
import { HubPhone } from './phone/HubPhone';

/**
 * Manage ledgers' dispatcher (ADR-0135): the phone drawing on a phone layout, the desktop page
 * everywhere else, over the same reads, Demo build and create hook. The layout holds still while a
 * sheet is open (lib/layoutMode.ts), so a window change never drops a ledger name typed into New
 * ledger.
 */
export function HubRouter() {
    const { layout } = useLayoutMode();
    return layout === 'phone' ? <HubPhone /> : <LandingPage />;
}
