import { useLayoutMode } from '@/lib/layoutMode';

import { ReportsPage } from './ReportsPage';
import { ReportsPhone } from './phone/ReportsPhone';

/**
 * The Reports catalog's dispatcher (ADR-0132, ADR-0134, ADR-0135): the phone drawing on a phone
 * layout, the desktop page everywhere else. The two are separate drawings over the same hook
 * (`useReportsCatalog`), so a layout change swaps one for the other; the layout holds still while a
 * sheet is open (lib/layoutMode.ts), so a window change never drops details someone is typing.
 */
export function ReportsRouter() {
    const { layout } = useLayoutMode();
    return layout === 'phone' ? <ReportsPhone /> : <ReportsPage />;
}
