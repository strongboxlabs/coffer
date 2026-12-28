import { PhoneFieldScope } from '../../ledgers/phone/PhoneFieldScope';
import { McpAuditPhone } from './McpAuditPhone';
import { McpConnectedAppsPhone } from './McpConnectedAppsPhone';
import { McpSettingsPhone } from './McpSettingsPhone';

/**
 * System, MCP on a phone (ADR-0135 D1): the desktop's three panels stacked in its order, the server
 * setting, the connected apps and the AI write activity, each over the hooks the desktop's panel uses.
 * It draws the section's body only; the System page around it supplies the title bar and the back
 * chevron. Secrets are never kept: the address printed is the public one and nothing a person pastes is stored.
 */
export function McpPhone() {
    return (
        <PhoneFieldScope>
            <div className="space-y-6">
                <McpSettingsPhone />
                <McpConnectedAppsPhone />
                <McpAuditPhone />
            </div>
        </PhoneFieldScope>
    );
}
