import { useLayoutMode } from '@/lib/layoutMode';

import { CategoriesPhone } from '../settings/phone/CategoriesPhone';
import { CategoriesTab } from './CategoriesTab';

/**
 * The Categories tab's dispatcher (ADR-0132, ADR-0135): the phone tab on a phone layout, the desktop
 * tab everywhere else. The two are separate drawings over the same hooks (`useCategoriesList`,
 * `useCategoryDialogs`), so a layout change swaps one for the other; the layout holds still while a
 * sheet is open (lib/layoutMode.ts), so a window change never drops a category someone is naming.
 */
export function CategoriesRouter() {
    const { layout } = useLayoutMode();
    return layout === 'phone' ? <CategoriesPhone /> : <CategoriesTab />;
}
