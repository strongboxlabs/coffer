import { useSearch } from '@tanstack/react-router';

import { MainArea } from '@/components/ui/SidebarLayout';
import { useHideRail } from '@/lib/shellChrome';

import { GoToMenu } from '../../ledgers/phone/GoToMenu';
import { PhoneFieldScope } from '../../ledgers/phone/PhoneFieldScope';
import { PhoneTitleBar } from '../../ledgers/register/investment/phone/PhoneControls';
import { ConnectedAppsPhone } from './ConnectedAppsPhone';
import { PasskeysPhone } from './PasskeysPhone';
import { RecoveryCodesPhone } from './RecoveryCodesPhone';
import { NOTE } from './securityText';
import { SessionsPhone } from './SessionsPhone';

/**
 * Account security on a phone (ADR-0135, Account security as one page; ADR-0013, ADR-0105): `/account/security`, from the Go to
 * sheet's Account security and after a recovery-code sign-in. The rail is hidden and the title bar
 * carries the Menu button (the Go to sheet), as the Overview's does. It is one page in the desktop's
 * order, not an index of sections: Passkeys, Recovery codes, Sessions, Connected apps, each a card
 * over the same hooks as the desktop's. `?recovered` shows the desktop's banner at the top.
 *
 * Whatever is once-shown here (new recovery codes, a made token) is drawn in a sheet that cannot be
 * dismissed by anything but its button, and the hooks hold the layout while it is on screen, so a
 * rotation or a folding screen never swaps the page and drops it.
 */
export function AccountSecurityPhone() {
    useHideRail();
    const search = useSearch({ strict: false }) as { recovered?: boolean };

    return (
        <PhoneFieldScope>
            <MainArea>
                <PhoneTitleBar
                    accountName="Security"
                    leading={<GoToMenu />}
                    onSelect={null}
                    onMore={null}
                />
                <div className="relative min-h-0 flex-1">
                    <div
                        role="region"
                        aria-label="Security"
                        tabIndex={-1}
                        className="absolute inset-0 overflow-y-auto focus-visible:outline-none"
                    >
                        <div className="space-y-4 px-4 pt-2">
                            <p className={NOTE}>
                                Manage the passkeys, recovery codes, and connected apps for your account.
                            </p>

                            {search.recovered ? (
                                <p
                                    role="status"
                                    className="rounded border border-accent/40 bg-accent-soft px-3 py-2 text-sm text-text"
                                >
                                    You signed in with a recovery code. If your passkey no
                                    longer works (for example after restoring onto a new
                                    address), add a new one below and remove the old.
                                </p>
                            ) : null}

                            <PasskeysPhone />
                            <RecoveryCodesPhone />
                            <SessionsPhone />
                            <ConnectedAppsPhone />
                        </div>
                        <div className="pb-safe pt-4" />
                    </div>
                </div>
            </MainArea>
        </PhoneFieldScope>
    );
}
