import { useLayoutMode } from '@/lib/layoutMode';

import { RemindersPage } from './RemindersPage';
import { RemindersPhone } from './phone/RemindersPhone';

/**
 * The Reminders page's dispatcher (ADR-0132, ADR-0134): the phone drawing on a phone layout, the
 * desktop page everywhere else. The two are separate drawings over the same hooks and the same
 * `?reminder=` deep link, so a layout change swaps one for the other; the layout holds still
 * while a sheet or an editor is open (lib/layoutMode.ts), so a window change never drops a draft.
 */
export function RemindersRouter() {
    const { layout } = useLayoutMode();
    return layout === 'phone' ? <RemindersPhone /> : <RemindersPage />;
}
