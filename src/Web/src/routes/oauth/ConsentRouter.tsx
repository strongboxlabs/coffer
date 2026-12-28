import { useLayoutMode } from '@/lib/layoutMode';

import { ConsentPage } from './ConsentPage';
import { ConsentPhone } from './phone/ConsentPhone';

/**
 * The consent page's dispatcher (ADR-0135): the phone drawing on a phone layout, the desktop page
 * everywhere else, over one card and one request. The page holds no typed text and starts no ceremony,
 * so it needs no hold: a window change swaps the drawing and the decision is still one tap on either.
 */
export function ConsentRouter() {
    const { layout } = useLayoutMode();
    return layout === 'phone' ? <ConsentPhone /> : <ConsentPage />;
}
