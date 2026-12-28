import { Panel, PanelBody } from '@/components/ui/Panel';
import { MainArea, MainPane } from '@/components/ui/SidebarLayout';
import { useHideRail } from '@/lib/shellChrome';

import { DesktopOnlyNote } from '../../ledgers/phone/DesktopOnlyNote';
import { PhoneTitleBar } from '../../ledgers/register/investment/phone/PhoneControls';

/**
 * Import from Moneydance on a phone (ADR-0135 D6): a message, not the wizard. The import reads an
 * export file that lives on the computer running Moneydance, so a phone has nothing to pick; the page
 * says so, and the layout note under it names where the wizard is, the desktop layout.
 *
 * The title bar is the phone's detail bar: Back to Manage ledgers (the hub is the only way here), the
 * crumb and the page's name as its h1.
 */
export function ImportPhone() {
    useHideRail();
    return (
        <MainArea>
            <PhoneTitleBar
                accountName="Import from Moneydance"
                trail={[{ label: 'Manage ledgers', to: { to: '/' } }]}
                backTo={{ to: '/' }}
                onSelect={null}
                onMore={null}
            />
            <MainPane>
                <div className="space-y-4 px-4 pb-safe pt-4">
                    <Panel>
                        <PanelBody className="space-y-3">
                            <h2 className="text-base font-semibold">New ledger from Moneydance</h2>
                            <p className="text-[1.0625rem] leading-[1.4] text-text">
                                Importing needs the export file from the computer that runs Moneydance.
                            </p>
                            <DesktopOnlyNote sentence="Import a Moneydance export on the desktop layout." />
                        </PanelBody>
                    </Panel>
                </div>
            </MainPane>
        </MainArea>
    );
}
