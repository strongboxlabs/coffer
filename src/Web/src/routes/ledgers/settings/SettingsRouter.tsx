import { useLayoutMode } from '@/lib/layoutMode';

import { SettingsPhone } from './phone/SettingsPhone';
import { SettingsPage } from './SettingsPage';

/**
 * A ledger's Settings dispatcher (ADR-0135 D1): the phone drawing (an index of sections, each its own
 * page) on a phone layout, the desktop's tab strip everywhere else. The two are separate drawings over the
 * same hooks, so a layout change swaps one for the other; the layout holds still while a sheet is open
 * (lib/layoutMode.ts), so a window change never drops a draft or a sheet that is showing.
 */
export function SettingsRouter() {
    const { layout } = useLayoutMode();
    return layout === 'phone' ? <SettingsPhone /> : <SettingsPage />;
}
