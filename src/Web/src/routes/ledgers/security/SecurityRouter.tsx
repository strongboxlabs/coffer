import { useLayoutMode } from '@/lib/layoutMode';

import { SecurityDetailPage } from '../SecurityDetailPage';
import { SecurityPhone } from './phone/SecurityPhone';

/**
 * A security's page dispatcher (ADR-0132, ADR-0135): the phone drawing on a phone layout, the
 * desktop page everywhere else. The two are separate drawings over the same reads, the same `?tab=`
 * and the same figures, so a layout change swaps one for the other and keeps the tab; the layout
 * holds still while a sheet is open (lib/layoutMode.ts), so a window change never drops an
 * editor's draft.
 */
export function SecurityRouter() {
    const { layout } = useLayoutMode();
    return layout === 'phone' ? <SecurityPhone /> : <SecurityDetailPage />;
}
