import { useLayoutMode } from '@/lib/layoutMode';

import { BudgetPage } from '../BudgetPage';
import { BudgetPhone } from './phone/BudgetPhone';

/**
 * The Budget page's dispatcher (ADR-0132, ADR-0134, ADR-0135): the phone drawing on a phone layout,
 * the desktop page everywhere else. The two are separate drawings over the same hook
 * (`useBudgetMonth`), so a layout change swaps one for the other; the layout holds still while a
 * sheet is open (lib/layoutMode.ts), so a window change never drops a target someone is typing.
 */
export function BudgetRouter() {
    const { layout } = useLayoutMode();
    return layout === 'phone' ? <BudgetPhone /> : <BudgetPage />;
}
