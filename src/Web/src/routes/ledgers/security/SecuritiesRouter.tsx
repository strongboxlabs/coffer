import { useLayoutMode } from '@/lib/layoutMode';

import { SecuritiesCatalogPage } from '../SecuritiesCatalogPage';
import { SecuritiesPhone } from './phone/SecuritiesPhone';

/**
 * The Securities catalog's dispatcher (ADR-0132, ADR-0135): the phone drawing on a phone layout, the
 * desktop page everywhere else. The two are separate drawings over the same hook
 * (`useSecurityCatalog`) and the same figures, so a layout change swaps one for the other; the
 * layout holds still while a sheet is open (lib/layoutMode.ts), so a window change never drops
 * the Add security form a reader is typing into.
 */
export function SecuritiesRouter() {
    const { layout } = useLayoutMode();
    return layout === 'phone' ? <SecuritiesPhone /> : <SecuritiesCatalogPage />;
}
