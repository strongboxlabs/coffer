import { useId, useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';

import type { McpConnection } from '@/lib/api';
import { errorMessage } from '@/lib/errorMessage';
import { lastUsedText } from '@/lib/mcpConnection';
import {
    appIdentity,
    appIdentityText,
    expiresWithinDays,
    inDays,
    signInCount,
    type AppGroup,
} from '@/lib/mcpConnectedApps';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Panel, PanelBody } from '@/components/ui/Panel';
import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';

import { KebabSheet } from '../../ledgers/home/phone/PhoneWidgetPanel';
import { DisconnectBody, RemoveBody } from '../McpConfirmBodies';
import { connectionKey, shortDate, useMcpConnectedApps } from '../useMcpConnectedApps';
import { McpRenameSheet } from './McpRenameSheet';

const NOTE = cn('text-text-muted', PHONE_FIELD_TEXT.note);

/**
 * System, MCP, Connected apps on a phone (ADR-0135 D1): every app that can reach the MCP server with
 * the live sign-ins made through it, and personal tokens beside them (ADR-0113). One card per app, in
 * the desktop's words and order; Rename and Revoke sit behind a 44px kebab on each sign-in and token
 * (the desktop's two buttons), and the four confirms are sheets. Revoke here ends one person's access;
 * Disconnect app ends every sign-in through the app. Admin-only; the endpoints are the boundary.
 */
export function McpConnectedAppsPhone() {
    const [renaming, setRenaming] = useState<McpConnection | null>(null);
    const [revokeTarget, setRevokeTarget] = useState<McpConnection | null>(null);
    const [disconnectTarget, setDisconnectTarget] = useState<AppGroup | null>(null);
    const [removeOpen, setRemoveOpen] = useState(false);
    const {
        grouped, readAt, writesOn, unused, isPending, isError, isEmpty, rename, revoke, disconnect, remove,
    } = useMcpConnectedApps({ onRenamed: () => setRenaming(null), onRevoked: () => setRevokeTarget(null) });

    // Remove never-used apps can empty the list and take its button away: focus goes to the list.
    const listRef = useRef<HTMLDivElement | null>(null);
    const headingId = useId();

    const sheetOpen = revokeTarget !== null || disconnectTarget !== null || removeOpen;
    // A refusal prints inside the confirm that asked for it, where the reader is looking; with no
    // confirm open it prints under the list, as the desktop's does.
    const failure = (error: unknown) => (
        <p role="alert" className={cn('text-state-danger', PHONE_FIELD_TEXT.note)}>{errorMessage(error, 'Action failed.')}</p>
    );

    const renderConnection = (c: McpConnection) => {
        const soon = expiresWithinDays(c.expiresAt, readAt);
        return (
            <li key={connectionKey(c)} className="flex items-start justify-between gap-2 py-2">
                <div className="min-w-0 flex-1 py-1">
                    {/* Who holds it is always shown: the owner first, then the connection's own name
                        when it has one. A token always has one; an OAuth sign-in only once someone named it. */}
                    <div className="break-words text-base">
                        <span className="font-medium">{c.user}</span>
                        {c.kind === 'token' || c.label ? <span className="ml-2 text-text-muted">{c.name}</span> : null}
                    </div>
                    <div className={cn('break-words', NOTE)}>
                        {`connected ${shortDate(c.connectedAt)}`}
                        {` · ${lastUsedText(c.kind, c.lastUsedAt)}`}
                        {c.expiresAt ? (
                            soon !== null ? (
                                <span className="text-state-warning">{` · expires ${inDays(soon)}`}</span>
                            ) : (
                                ` · expires ${shortDate(c.expiresAt)}`
                            )
                        ) : null}
                        {writesOn && !c.canWrite ? ' · read-only' : null}
                    </div>
                </div>
                <KebabSheet
                    label={`Actions for ${c.user} ${c.name}`}
                    title={`${c.user} · ${c.name}`}
                    items={[
                        { id: 'rename', label: 'Rename', onSelect: () => { rename.reset(); setRenaming(c); } },
                        { id: 'revoke', label: 'Revoke', danger: true, onSelect: () => setRevokeTarget(c) },
                    ]}
                />
            </li>
        );
    };

    const renderApp = (app: AppGroup) => {
        const { client, signIns, status } = app;
        const identity = appIdentity(client.redirectUris);
        return (
            <li key={client.clientId} className="space-y-2 py-3 first:pt-0">
                <div className="min-w-0">
                    <div className="flex flex-wrap items-baseline gap-x-2">
                        <span className="text-base font-medium">{client.displayName}</span>
                        <span className={cn(PHONE_FIELD_TEXT.note, app.allExpireInDays !== null ? 'text-state-warning' : 'text-text-muted')}>
                            {status.kind === 'active'
                                ? `Active · last used ${new Date(status.lastUsedAt).toLocaleString([], {
                                    dateStyle: 'medium',
                                    timeStyle: 'short',
                                })}`
                                : status.kind === 'no-use-recorded'
                                    ? 'No use recorded'
                                    : 'No live sign-in'}
                            {app.allExpireInDays !== null ? ` · access ends ${inDays(app.allExpireInDays)}` : null}
                        </span>
                    </div>
                    <div className={NOTE}>
                        {appIdentityText(identity)}
                        {client.registeredAt ? ` · registered ${shortDate(client.registeredAt)}` : null}
                        {` · ${signInCount(signIns.length)}`}
                    </div>
                    {client.redirectUris.length > 0 ? (
                        <details className={cn('group mt-1', NOTE)}>
                            {/* A flex summary loses the browser's triangle, so the chevron says it opens. */}
                            <summary className="flex min-h-control-44px cursor-pointer select-none items-center gap-2">
                                <ChevronRight aria-hidden className="size-icon-sm flex-none transition-transform group-open:rotate-90" />
                                Callback addresses
                            </summary>
                            <ul className="space-y-0.5 break-all pb-2">
                                {client.redirectUris.map((u) => <li key={u}>{u}</li>)}
                            </ul>
                        </details>
                    ) : null}
                </div>
                <Button
                    variant="secondary"
                    size="touch"
                    className="w-full"
                    onClick={() => setDisconnectTarget(app)}
                    pending={disconnect.isPending}
                >
                    Disconnect app…
                </Button>
                {signIns.length > 0 ? (
                    <ul
                        aria-label={`Sign-ins through ${client.displayName}`}
                        className="divide-y divide-border border-l border-border pl-3"
                    >
                        {signIns.map(renderConnection)}
                    </ul>
                ) : (
                    <p className={cn('border-l border-border pl-3', NOTE)}>
                        Nobody holds a live sign-in through this app. Remove never-used apps removes it.
                    </p>
                )}
            </li>
        );
    };

    return (
        <section className="space-y-3">
            <header className="space-y-2">
                <div className="space-y-1">
                    <h2 id={headingId} className="text-base font-semibold">Connected apps</h2>
                    <p className={NOTE}>
                        Each app that registered to reach the MCP server, with the people signed in
                        through it, and the personal tokens people pasted into apps. Revoke a
                        sign-in to end only that person’s access; disconnect an app to end every
                        sign-in through it. Rename a sign-in to tell two of the same app apart.
                    </p>
                </div>
                {unused.length > 0 ? (
                    <Button variant="secondary" size="touch" className="w-full" onClick={() => setRemoveOpen(true)}>
                        Remove never-used apps
                    </Button>
                ) : null}
            </header>
            <Panel
                ref={listRef}
                role="group"
                aria-labelledby={headingId}
                tabIndex={-1}
                className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
                <PanelBody>
                    {isPending ? (
                        <p className="text-base text-text-muted">Loading…</p>
                    ) : isError ? (
                        <p className="text-base text-text-muted">
                            Couldn&rsquo;t load connected apps — make sure MCP is enabled above.
                        </p>
                    ) : isEmpty || grouped === null ? (
                        <p className="text-base text-text-muted">Nothing is connected yet.</p>
                    ) : (
                        <div className="space-y-4">
                            {grouped.apps.length > 0 || grouped.orphans.length > 0 ? (
                                <ul className="divide-y divide-border">
                                    {grouped.apps.map(renderApp)}
                                    {grouped.orphans.length > 0 ? (
                                        <li className="py-3 first:pt-0">
                                            <div className="text-base font-medium">Removed app</div>
                                            <div className={NOTE}>
                                                Its registration is gone; revoke these sign-ins one by one.
                                            </div>
                                            <ul className="mt-2 divide-y divide-border border-l border-border pl-3">
                                                {grouped.orphans.map(renderConnection)}
                                            </ul>
                                        </li>
                                    ) : null}
                                </ul>
                            ) : null}
                            {grouped.tokens.length > 0 ? (
                                <div
                                    className={grouped.apps.length > 0 || grouped.orphans.length > 0 ? 'border-t border-border pt-3' : ''}
                                >
                                    <h3 className="text-base font-medium">Personal tokens</h3>
                                    <p className={NOTE}>
                                        Minted by a person and pasted into an app; not tied to any app above.
                                    </p>
                                    <ul
                                        aria-label="Personal tokens"
                                        className="mt-2 divide-y divide-border border-l border-border pl-3"
                                    >
                                        {grouped.tokens.map(renderConnection)}
                                    </ul>
                                </div>
                            ) : null}
                        </div>
                    )}
                    {!sheetOpen && (revoke.isError || disconnect.isError || remove.isError) ? (
                        <div className="mt-2">{failure(revoke.error ?? disconnect.error ?? remove.error)}</div>
                    ) : null}
                    {remove.isSuccess ? (
                        <p className={cn('mt-2', NOTE)}>
                            Removed {remove.data.pruned} app{remove.data.pruned === 1 ? '' : 's'}.
                        </p>
                    ) : null}
                </PanelBody>
            </Panel>

            {renaming !== null ? (
                <McpRenameSheet
                    connection={renaming}
                    pending={rename.isPending}
                    error={rename.error ? errorMessage(rename.error, 'Could not rename it.') : null}
                    onSave={(name) => rename.mutate({ c: renaming, name })}
                    onCancel={() => setRenaming(null)}
                />
            ) : null}

            <ConfirmDialog
                placement="sheet"
                open={revokeTarget !== null}
                title={`Revoke “${revokeTarget?.name ?? ''}”?`}
                body={
                    revokeTarget ? (
                        <div className="space-y-2">
                            <p>
                                {`${revokeTarget.user}’s ${revokeTarget.kind === 'token' ? 'token' : 'sign-in'} stops working immediately. They can connect again, and nobody else’s sign-ins are touched.`}
                            </p>
                            {revoke.isError ? failure(revoke.error) : null}
                        </div>
                    ) : null
                }
                confirmLabel="Revoke"
                variant="danger"
                isConfirming={revoke.isPending}
                onConfirm={() => {
                    if (revokeTarget) revoke.mutate(revokeTarget);
                }}
                onCancel={() => setRevokeTarget(null)}
            />
            <ConfirmDialog
                placement="sheet"
                open={disconnectTarget !== null}
                title={`Disconnect “${disconnectTarget?.client.displayName ?? ''}”?`}
                body={disconnectTarget ? (
                    <div className="space-y-2">
                        <DisconnectBody app={disconnectTarget} />
                        {disconnect.isError ? failure(disconnect.error) : null}
                    </div>
                ) : null}
                confirmLabel="Disconnect"
                variant="danger"
                isConfirming={disconnect.isPending}
                onConfirm={() => {
                    if (disconnectTarget) {
                        disconnect.mutate(disconnectTarget.client.clientId, {
                            onSuccess: () => setDisconnectTarget(null),
                        });
                    }
                }}
                onCancel={() => setDisconnectTarget(null)}
            />
            <ConfirmDialog
                placement="sheet"
                open={removeOpen}
                title="Remove never-used apps?"
                body={(
                    <div className="space-y-2">
                        <RemoveBody apps={unused.map((a) => a.client)} />
                        {remove.isError ? failure(remove.error) : null}
                    </div>
                )}
                confirmLabel={`Remove ${unused.length} app${unused.length === 1 ? '' : 's'}`}
                variant="danger"
                isConfirming={remove.isPending}
                // A removal that leaves no unused app takes its button away with the rows; focus goes to the list.
                fallbackFocusRef={listRef}
                onConfirm={() => remove.mutate(undefined, { onSuccess: () => setRemoveOpen(false) })}
                onCancel={() => setRemoveOpen(false)}
            />
        </section>
    );
}
