import { useId, useRef } from 'react';

import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { FieldLabel } from '@/components/ui/FieldLabel';
import { Input } from '@/components/ui/Input';
import { lastUsedText } from '@/lib/mcpConnection';

import { CopyBlock } from '../../ledgers/phone/CopyBlock';
import { OnceShownSecretSheet } from '../../ledgers/phone/OnceShownSecretSheet';
import { useConnectedApps } from '../useConnectedApps';
import { RenameConnectionSheet } from './RenameConnectionSheet';
import { SecuritySection } from './SecuritySection';
import { BLOCK_CAPTION, FAILURE, NOTE } from './securityText';

/**
 * Account security, Connected apps on a phone (ADR-0135, Account security as one page; ADR-0063): whole, because the token may be
 * pasted into an app on the same phone. When MCP is off the section says so and offers nothing. Else:
 * the Server URL in a wrapping block with its Copy, a card per token and per app signed in through
 * OAuth (Rename opens a sheet, Revoke a confirm sheet), and Generate a token, which asks for the tap of
 * a passkey and shows the new token once, in the once-shown sheet whose Done hands focus to the name
 * field (Generate is off until a new name is typed). Every confirm refuses the browser's Back while its
 * request is in flight.
 */
export function ConnectedAppsPhone() {
    const nameId = useId();
    // Where focus goes when the token sheet closes: a made token clears the name, which leaves
    // Generate off until a new one is typed, so the name field it waits on takes it (ADR-0023 §L).
    const nameRef = useRef<HTMLInputElement | null>(null);
    const {
        tokensQuery, tokens, mcpDisabled, serverUrl,
        name, setName, createMutation, createError, issued, dismissIssued,
        pendingRevoke, setPendingRevoke, revokeMutation, revokeError,
        grants,
        pendingRevokeGrant, setPendingRevokeGrant, revokeGrantMutation, revokeGrantError,
        renaming, setRenaming, startRenaming, renameMutation, renameError,
    } = useConnectedApps();

    const renamingToken = renaming?.kind === 'token' ? tokens.find((t) => t.id === renaming.id) : undefined;
    const renamingGrant = renaming?.kind === 'oauth' ? grants.find((g) => g.id === renaming.id) : undefined;

    return (
        <SecuritySection
            title="Connected apps"
            description="Let AI assistants (Claude Desktop, etc.) build read-only reports over your ledgers via MCP."
        >
            {tokensQuery.isLoading ? (
                <p className="text-sm text-text-muted">Loading…</p>
            ) : mcpDisabled ? (
                <p className="text-sm text-text-muted">
                    MCP access is turned off for this deployment. An administrator can
                    enable it in the server configuration.
                </p>
            ) : (
                <>
                    <div className="space-y-1.5">
                        <div className={BLOCK_CAPTION}>Server URL</div>
                        <CopyBlock
                            value={serverUrl}
                            label="Server URL"
                            unsupportedNote="Couldn't reach the clipboard — select the address and copy it manually."
                        />
                        <p className={NOTE}>Paste this into the app's connector configuration.</p>
                    </div>

                    {tokens.length === 0 ? (
                        <p className="text-sm text-text-muted">No tokens yet.</p>
                    ) : (
                        <ul className="space-y-2">
                            {tokens.map((t) => (
                                <li key={t.id} className="space-y-2 rounded border border-border p-3">
                                    <div className="min-w-0">
                                        <div className="break-words text-base font-medium text-text">{t.name}</div>
                                        <div className={NOTE}>
                                            added {new Date(t.createdAt).toLocaleDateString()}
                                            {` · ${lastUsedText('token', t.lastUsedAt)}`}
                                            {t.expiresAt
                                                ? ` · expires ${new Date(t.expiresAt).toLocaleDateString()}`
                                                : ''}
                                        </div>
                                    </div>
                                    <div className="flex gap-3">
                                        <Button
                                            type="button"
                                            variant="secondary"
                                            size="touch"
                                            className="min-w-0 flex-1"
                                            onClick={() => startRenaming('token', t.id)}
                                        >
                                            Rename
                                        </Button>
                                        <Button
                                            type="button"
                                            variant="secondary"
                                            size="touch"
                                            className="min-w-0 flex-1"
                                            pending={revokeMutation.isPending}
                                            onClick={() => setPendingRevoke(t)}
                                        >
                                            Revoke
                                        </Button>
                                    </div>
                                </li>
                            ))}
                        </ul>
                    )}

                    {pendingRevoke === null && revokeError ? (
                        <p role="alert" className={FAILURE}>{revokeError}</p>
                    ) : null}

                    <div className="space-y-2 border-t border-border pt-3">
                        <h3 className="text-sm font-semibold">Apps you signed in to</h3>
                        <p className={NOTE}>
                            Connected through your browser rather than with a token. Each
                            connection lasts 90 days; after that the app asks you again.
                        </p>
                        {grants.length === 0 ? (
                            <p className="text-sm text-text-muted">None.</p>
                        ) : (
                            <ul className="space-y-2">
                                {grants.map((g) => (
                                    <li key={g.id} className="space-y-2 rounded border border-border p-3">
                                        <div className="min-w-0">
                                            <div className="break-words text-base font-medium text-text">
                                                {g.label ?? g.appName}
                                                {/* The app's own name stays visible once renamed: the
                                                    name is the person's word for it, but the app's is
                                                    what says which software this is. */}
                                                {g.label ? (
                                                    <span className="ml-2 font-normal text-text-muted">
                                                        ({g.appName})
                                                    </span>
                                                ) : null}
                                            </div>
                                            <div className={NOTE}>
                                                {g.canWrite ? 'can make changes · ' : 'read-only · '}
                                                connected {new Date(g.connectedAt).toLocaleDateString()}
                                                {` · ${lastUsedText('oauth', g.lastUsedAt)}`}
                                                {' · until '}
                                                {new Date(g.expiresAt).toLocaleDateString()}
                                            </div>
                                        </div>
                                        <div className="flex gap-3">
                                            <Button
                                                type="button"
                                                variant="secondary"
                                                size="touch"
                                                className="min-w-0 flex-1"
                                                onClick={() => startRenaming('oauth', g.id)}
                                            >
                                                Rename
                                            </Button>
                                            <Button
                                                type="button"
                                                variant="secondary"
                                                size="touch"
                                                className="min-w-0 flex-1"
                                                pending={revokeGrantMutation.isPending}
                                                onClick={() => setPendingRevokeGrant(g)}
                                            >
                                                Revoke
                                            </Button>
                                        </div>
                                    </li>
                                ))}
                            </ul>
                        )}
                        {pendingRevokeGrant === null && revokeGrantError ? (
                            <p role="alert" className={FAILURE}>{revokeGrantError}</p>
                        ) : null}
                    </div>

                    <div className="space-y-2 border-t border-border pt-3">
                        <FieldLabel htmlFor={nameId}>Generate a token</FieldLabel>
                        <Input
                            ref={nameRef}
                            id={nameId}
                            type="text"
                            placeholder="e.g. Claude Desktop"
                            autoComplete="off"
                            value={name}
                            pending={createMutation.isPending}
                            onChange={(event) => setName(event.target.value)}
                        />
                        <Button
                            type="button"
                            size="touch"
                            className="w-full"
                            disabled={name.trim().length === 0}
                            pending={createMutation.isPending}
                            pendingLabel="Generating…"
                            onClick={() => createMutation.mutate()}
                        >
                            Generate
                        </Button>
                        {createError ? <p role="alert" className={FAILURE}>{createError}</p> : null}
                    </div>
                </>
            )}

            {renamingToken !== undefined ? (
                <RenameConnectionSheet
                    initial={renamingToken.name}
                    label={`Name for ${renamingToken.name}`}
                    placeholder={renamingToken.name}
                    allowBlank={false}
                    pending={renameMutation.isPending}
                    error={renameError}
                    onSave={(next) => renameMutation.mutate({ kind: 'token', id: renamingToken.id, name: next })}
                    onCancel={() => setRenaming(null)}
                />
            ) : null}
            {renamingGrant !== undefined ? (
                <RenameConnectionSheet
                    initial={renamingGrant.label ?? ''}
                    label={`Name for ${renamingGrant.label ?? renamingGrant.appName}`}
                    placeholder={renamingGrant.appName}
                    allowBlank
                    pending={renameMutation.isPending}
                    error={renameError}
                    onSave={(next) => renameMutation.mutate({ kind: 'oauth', id: renamingGrant.id, name: next })}
                    onCancel={() => setRenaming(null)}
                />
            ) : null}

            <ConfirmDialog
                placement="sheet"
                open={pendingRevoke !== null}
                title="Revoke this token?"
                body={
                    pendingRevoke ? (
                        <div className="space-y-2">
                            <p>
                                <span className="font-medium text-text">{pendingRevoke.name}</span>{' '}
                                will stop working immediately and any app using it loses access.
                                This can't be undone.
                            </p>
                            {revokeError ? <p role="alert" className={FAILURE}>{revokeError}</p> : null}
                        </div>
                    ) : null
                }
                variant="danger"
                confirmLabel="Revoke"
                isConfirming={revokeMutation.isPending}
                onConfirm={() => {
                    if (pendingRevoke) revokeMutation.mutate(pendingRevoke.id);
                }}
                onCancel={() => setPendingRevoke(null)}
            />

            <ConfirmDialog
                placement="sheet"
                open={pendingRevokeGrant !== null}
                title="Revoke this app?"
                body={
                    pendingRevokeGrant ? (
                        <div className="space-y-2">
                            <p>
                                <span className="font-medium text-text">
                                    {pendingRevokeGrant.label ?? pendingRevokeGrant.appName}
                                </span>{' '}
                                loses access immediately. To use it again, connect it again from the app.
                            </p>
                            {revokeGrantError ? <p role="alert" className={FAILURE}>{revokeGrantError}</p> : null}
                        </div>
                    ) : null
                }
                variant="danger"
                confirmLabel="Revoke"
                isConfirming={revokeGrantMutation.isPending}
                onConfirm={() => {
                    if (pendingRevokeGrant) revokeGrantMutation.mutate(pendingRevokeGrant.id);
                }}
                onCancel={() => setPendingRevokeGrant(null)}
            />

            {/* The plaintext token, shown exactly once. */}
            {issued !== null ? (
                <OnceShownSecretSheet
                    title="Copy your token now"
                    doneLabel="Done"
                    onDone={dismissIssued}
                    fallbackFocusRef={nameRef}
                >
                    <p className="text-sm text-text-muted">
                        This is the only time you'll see it. Paste it into the app's
                        connector configuration. If you lose it, revoke it here and
                        generate a new one.
                    </p>
                    <CopyBlock
                        value={issued.token}
                        label="Token"
                        unsupportedNote="Couldn't reach the clipboard — select the token and copy it manually."
                    />
                </OnceShownSecretSheet>
            ) : null}
        </SecuritySection>
    );
}
