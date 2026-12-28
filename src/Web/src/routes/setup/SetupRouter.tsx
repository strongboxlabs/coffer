import { useLayoutMode } from '@/lib/layoutMode';

import { SetupPhone } from './phone/SetupPhone';
import { SetupPage } from './SetupPage';

/**
 * First-run setup's dispatcher (ADR-0135): the phone drawing on a phone layout, the desktop page
 * everywhere else, over the same cards and the same hook. The layout holds still while a field holds
 * text, the passkey ceremony is in flight and while the result (the recovery codes shown once, then
 * the master key) is on screen, and the desktop's restore holds for its whole life: a window
 * change never drops any of them.
 */
export function SetupRouter() {
    const { layout } = useLayoutMode();
    return layout === 'phone' ? <SetupPhone /> : <SetupPage />;
}
