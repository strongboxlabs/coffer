import { MainArea } from '@/components/ui/SidebarLayout';
import { useHideRail } from '@/lib/shellChrome';

import { RegisterStates } from '../../shell/RegisterStates';

/**
 * What a phone shows while it does not yet know which kind of account this is. The router
 * picks the investment page by the account's type, and until the accounts have loaded
 * there is no type to pick by, so it must not fall through to the bank page and swap
 * pages under the person. It hides the rail as the page it stands in for does, so the
 * frame does not change when the page arrives.
 */
export function PhoneRegisterLoading() {
    useHideRail();
    return (
        <MainArea className="pt-safe">
            <RegisterStates initialLoaded={false} initialError={null} isEmpty={false}>
                {null}
            </RegisterStates>
        </MainArea>
    );
}
