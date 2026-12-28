import { useLayoutMode } from '@/lib/layoutMode';

import { LoginPage } from './LoginPage';
import { LoginPhone } from './phone/LoginPhone';

/**
 * Sign-in's dispatcher (ADR-0135): the phone drawing on a phone layout, the desktop page everywhere
 * else. Both draw the same card over the same hook, so a layout change swaps the frame and keeps
 * what the card holds; the layout holds still while a Username is typed or the passkey ceremony is
 * in flight (lib/layoutMode.ts), so a window change never drops the field.
 */
export function LoginRouter() {
    const { layout } = useLayoutMode();
    return layout === 'phone' ? <LoginPhone /> : <LoginPage />;
}
