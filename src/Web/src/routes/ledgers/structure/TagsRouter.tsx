import { useLayoutMode } from '@/lib/layoutMode';

import { TagsPhone } from '../settings/phone/TagsPhone';
import { TagsTab } from './TagsTab';

/**
 * The Tags tab's dispatcher (ADR-0132, ADR-0135): the phone tab on a phone layout, the desktop tab
 * everywhere else. The two are separate drawings over the same hooks (`useTagsList`, `useTagDialogs`),
 * so a layout change swaps one for the other; the layout holds still while a sheet is open
 * (lib/layoutMode.ts), so a window change never drops a tag someone is naming.
 */
export function TagsRouter() {
    const { layout } = useLayoutMode();
    return layout === 'phone' ? <TagsPhone /> : <TagsTab />;
}
