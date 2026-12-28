import { useLayoutMode } from '@/lib/layoutMode';

import { TagPagePhone } from './phone/TagPagePhone';
import { TaggedTransactionsPage } from './TaggedTransactionsPage';

/**
 * A tag's page dispatcher (ADR-0132, ADR-0135): the phone page on a phone layout, the desktop page
 * everywhere else. The two are separate drawings over the same hook (`useTagPage`), so a layout
 * change swaps one for the other; the layout holds still while a sheet is open (lib/layoutMode.ts),
 * so a window change never drops a tag someone is renaming.
 */
export function TagPageRouter() {
    const { layout } = useLayoutMode();
    return layout === 'phone' ? <TagPagePhone /> : <TaggedTransactionsPage />;
}
