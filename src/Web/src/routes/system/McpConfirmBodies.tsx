import type { McpClient } from '@/lib/api';
import { appIdentity, signInCount, type AppGroup } from '@/lib/mcpConnectedApps';

import { shortDate } from './useMcpConnectedApps';

/** What disconnecting an app does, in the confirm's words (the desktop's dialog and the phone's sheet). */
export function DisconnectBody({ app }: { app: AppGroup }) {
    const people = [...new Set(app.signIns.map((s) => s.user))];
    return (
        <div className="space-y-2">
            <p>
                {app.signIns.length === 0
                    ? 'Nobody holds a live sign-in through this app.'
                    : `Ends ${signInCount(app.signIns.length)} through this app, for everyone who holds one: ${people.join(', ')}.`}
            </p>
            <p>
                Its access tokens stop working immediately, and the app has to register again before
                anyone can connect through it.
            </p>
        </div>
    );
}

/** What removing the never-used apps does, and which they are. */
export function RemoveBody({ apps }: { apps: McpClient[] }) {
    return (
        <div className="space-y-2">
            <p>
                Removes every app nobody holds a live sign-in through: nobody signed in, or every
                sign-in was revoked or ran out. An app that connects again registers again.
            </p>
            <ul className="list-disc space-y-0.5 pl-5">
                {apps.map((c) => {
                    const identity = appIdentity(c.redirectUris);
                    return (
                        <li key={c.clientId}>
                            {c.displayName}
                            <span className="text-text-muted">
                                {identity.host ? ` · ${identity.host}` : ''}
                                {c.registeredAt ? ` · registered ${shortDate(c.registeredAt)}` : ''}
                            </span>
                        </li>
                    );
                })}
            </ul>
        </div>
    );
}
