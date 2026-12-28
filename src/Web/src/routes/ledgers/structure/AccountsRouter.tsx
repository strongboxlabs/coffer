import { useLayoutMode } from '@/lib/layoutMode';

import { AccountsPhone } from '../accounts/phone/AccountsPhone';
import { AccountsManagementPage } from '../accounts/AccountsManagementPage';

/**
 * The Accounts tab's dispatcher (ADR-0132, ADR-0135): the phone tab on a phone layout, the desktop tab
 * everywhere else. The two are separate drawings over the same hook (`useAccountsList`) and the same
 * `?edit=` link, so a layout change swaps one for the other; the layout holds still while a sheet is
 * open (lib/layoutMode.ts), so a window change never drops an account someone is editing.
 */
export function AccountsRouter() {
    const { layout } = useLayoutMode();
    return layout === 'phone' ? <AccountsPhone /> : <AccountsManagementPage />;
}
