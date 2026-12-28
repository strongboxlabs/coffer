import { useLayoutMode } from '@/lib/layoutMode';

import { ImportLedgerPage } from './ImportLedgerPage';
import { ImportPhone } from './phone/ImportPhone';

/**
 * Import from Moneydance's dispatcher (ADR-0135 D6): the message page on a phone layout, the wizard
 * everywhere else. The wizard holds a file, a name and a running import in its own state and the phone
 * page holds none, so the wizard holds the layout while it has any of them (`useLayoutHold`, in
 * `ImportLedgerPage`); with nothing chosen, a window change swaps the drawing at once.
 */
export function ImportRouter() {
    const { layout } = useLayoutMode();
    return layout === 'phone' ? <ImportPhone /> : <ImportLedgerPage />;
}
