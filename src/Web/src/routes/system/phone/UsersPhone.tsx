import { useRef, useState } from 'react';

import { PendingInvitesList } from '@/components/invites/PendingInvitesList';
import { ActionsSheet } from '../../ledgers/phone/ActionsSheet';
import { CopyBlock } from '../../ledgers/phone/CopyBlock';
import { OnceShownSecretSheet } from '../../ledgers/phone/OnceShownSecretSheet';
import { SwitchRow } from '../../ledgers/phone/SwitchRow';
import { Button } from '@/components/ui/Button';
import { Panel, PanelBody } from '@/components/ui/Panel';
import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';
import { errorMessage } from '@/lib/errorMessage';

import { useUsers } from '../useUsers';
import { userActions } from './userActions';
import { KebabGlyph, UserBadge, UserLine } from './UserParts';

const NOTE = cn('text-text-muted', PHONE_FIELD_TEXT.note);

/**
 * System, Users on a phone (ADR-0135 D1; ADR-0083, ADR-0105): every user on this deployment as a card
 * in the desktop's words, with the Admin and Disabled badges, the username and the ledger count. A
 * tap opens the actions sheet, whose items are the desktop's three buttons (`userActions`). Under it,
 * Invite a user (Grant admin, Create invite link, which shows the link once, in a sheet that cannot be
 * dismissed by a stray tap) and the pending invites, whose Revoke acts at once, as the desktop's does.
 * Admin-only; the endpoints are the boundary.
 */
export function UsersPhone() {
    const {
        query, users, busy, isSoleEnabledAdmin, disabled, admin, signOut, signedOut,
        invitesQuery, grantAdmin, setGrantAdmin, createdToken, dismissInvite, createInvite, revokeInvite,
    } = useUsers();
    // The user whose actions sheet is open.
    const [actionsFor, setActionsFor] = useState<string | null>(null);
    // Create invite link is where focus goes when the last invite is revoked.
    const createInviteRef = useRef<HTMLButtonElement | null>(null);
    const target = users?.find((u) => u.id === actionsFor) ?? null;

    return (
        <section className="space-y-4">
            <header className="space-y-1">
                <h2 className="text-base font-semibold">Users</h2>
                <p className={NOTE}>
                    Everyone on this deployment. Disabling a user signs them out everywhere, disconnects
                    their apps and blocks sign-in; their ledgers stay shared with them for when you
                    enable them again, and then they sign in afresh. Sign out does the same without
                    disabling. Grant admin to let them manage users and backups.
                </p>
            </header>

            {query.isPending ? (
                <p className="text-base text-text-muted">Loading…</p>
            ) : query.isError ? (
                <p className="text-base text-text-muted">Couldn&rsquo;t load users.</p>
            ) : !users || users.length === 0 ? (
                <p className="text-base text-text-muted">No users yet.</p>
            ) : (
                <ul className="space-y-2">
                    {users.map((u) => (
                        <li key={u.id}>
                            <button
                                type="button"
                                aria-haspopup="dialog"
                                onClick={() => { if (!busy) setActionsFor(u.id); }}
                                className="flex min-h-control-44px w-full items-center justify-between gap-3 rounded-md border border-border bg-surface px-4 py-3 text-left hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                            >
                                <span className="min-w-0 flex-1">
                                    <span className="flex flex-wrap items-center gap-2">
                                        <span className="text-base font-medium">{u.displayName}</span>
                                        {u.isAdmin ? <UserBadge tone="accent">Admin</UserBadge> : null}
                                        {u.isDisabled ? <UserBadge tone="danger">Disabled</UserBadge> : null}
                                    </span>
                                    <UserLine user={u} />
                                </span>
                                <KebabGlyph />
                            </button>
                        </li>
                    ))}
                </ul>
            )}
            {disabled.isError || admin.isError || signOut.isError ? (
                <p className={cn('text-state-danger', PHONE_FIELD_TEXT.note)}>
                    {errorMessage(disabled.error ?? admin.error ?? signOut.error, 'Action failed.')}
                </p>
            ) : null}
            {signedOut ? <p role="status" className={NOTE}>{signedOut}</p> : null}

            <div className="space-y-3">
                <header className="space-y-1">
                    <h3 className="text-base font-semibold">Invite a user</h3>
                    <p className={NOTE}>
                        Create a one-time link to add someone to this deployment. They register a passkey,
                        then create their own ledger. Tick <span className="font-medium">Grant admin</span>{' '}
                        to also let them manage users and backups.
                    </p>
                </header>
                <Panel>
                    <PanelBody className="space-y-3">
                        <SwitchRow
                            label="Grant admin"
                            checked={grantAdmin}
                            onChange={(e) => setGrantAdmin(e.target.checked)}
                            pending={createInvite.isPending}
                        />
                        <Button
                            ref={createInviteRef}
                            variant="secondary"
                            size="touch"
                            className="w-full"
                            pending={createInvite.isPending}
                            pendingLabel="Creating…"
                            onClick={() => createInvite.mutate()}
                        >
                            Create invite link
                        </Button>
                        {createInvite.isError ? (
                            <p className={cn('text-state-danger', PHONE_FIELD_TEXT.note)}>
                                {errorMessage(createInvite.error, 'Couldn’t create the invite.')}
                            </p>
                        ) : null}
                    </PanelBody>
                </Panel>
            </div>

            <div className="space-y-3">
                <header className="space-y-1">
                    <h3 className="text-base font-semibold">Pending invites</h3>
                    <p className={NOTE}>
                        Every unredeemed invite link across the deployment — the ones you create above and
                        the ledger invites owners create from a ledger’s Members tab. Revoke kills a link so
                        it can no longer be used.
                    </p>
                </header>
                <Panel>
                    <PanelBody className="space-y-3">
                        {invitesQuery.data ? (
                            <PendingInvitesList
                                touch
                                invites={invitesQuery.data}
                                onRevoke={(id) => revokeInvite.mutate(id)}
                                revoking={revokeInvite.isPending}
                                addRef={createInviteRef}
                                showLedger
                            />
                        ) : (
                            <p className="text-base text-text-muted">Loading…</p>
                        )}
                        {revokeInvite.isError ? (
                            <p className={cn('text-state-danger', PHONE_FIELD_TEXT.note)}>
                                {errorMessage(revokeInvite.error, 'Couldn’t revoke the invite.')}
                            </p>
                        ) : null}
                    </PanelBody>
                </Panel>
            </div>

            {target !== null ? (
                <ActionsSheet
                    title={target.displayName}
                    items={userActions(target, isSoleEnabledAdmin(target), {
                        signOut: (u) => signOut.mutate({ userId: u.id, name: u.displayName }),
                        setAdmin: (u) => admin.mutate({ userId: u.id, isAdmin: !u.isAdmin }),
                        setDisabled: (u) => disabled.mutate({ userId: u.id, disabled: !u.isDisabled }),
                    })}
                    onClose={() => setActionsFor(null)}
                />
            ) : null}

            {createdToken !== null ? (
                <OnceShownSecretSheet
                    title="Invite link"
                    doneLabel="Done"
                    onDone={dismissInvite}
                    fallbackFocusRef={createInviteRef}
                >
                    <p className="text-sm text-text-muted">
                        Share this one-time link with the person you're inviting. It works once, expires in
                        7 days, and won't be shown again — copy it now. You can revoke it below until it's used.
                    </p>
                    <CopyBlock
                        value={`${window.location.origin}/invite/${createdToken}`}
                        label="Invite link"
                        unsupportedNote="Couldn't reach the clipboard — select the address and copy it manually."
                    />
                </OnceShownSecretSheet>
            ) : null}
        </section>
    );
}
