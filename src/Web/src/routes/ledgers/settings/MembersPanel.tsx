import { useMemo, useRef } from 'react';

import { Panel, PanelBody } from '@/components/ui/Panel';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { usePendingChoiceProps } from '@/components/ui/pending';
import { useRowRemovalFocus } from '@/components/ui/rowRemovalFocus';
import { InviteLinkModal } from '@/components/invites/InviteLinkModal';
import { PendingInvitesList } from '@/components/invites/PendingInvitesList';

import { ROLE_OPTIONS, SOLE_OWNER_NOTE, removalBody, useMembers } from './useMembers';

/**
 * Ledger → Settings → Members (ADR-0083): who can access this ledger and at what role
 * (owner / editor / viewer). Owners change roles, remove members, and invite new people
 * via a one-time link; everyone else sees the list read-only. A ledger must keep ≥1
 * owner, so the sole owner's controls are locked (the API enforces it too). The
 * endpoints are the authority — this is UX.
 *
 * The reads and the writes are `useMembers`'s, which the phone's Members reads too; this is the
 * desktop drawing.
 */
export function MembersPanel({ ledgerId }: { ledgerId: string }) {
    // A role change writes: it holds its select from the change (pending.ts).
    const pendingChoiceProps = usePendingChoiceProps();
    const {
        isOwner, membersQuery, members, isSoleOwner, busy, changeRole, actionError,
        removeTarget, setRemoveTarget, removingSelf, removing, confirmRemove,
        invitesQuery, inviteRole, setInviteRole, createdToken, dismissInvite,
        createInvite, creatingInvite, createInviteError,
        revokeInvite, revokingInvite, revokeInviteError,
    } = useMembers(ledgerId);

    // A member removed, or an invite revoked, takes its row's button with it:
    // focus goes to the next row's, the previous row's, or Create invite link
    // (ADR-0023 §L).
    const createInviteRef = useRef<HTMLButtonElement | null>(null);
    const removeControl = useRowRemovalFocus(
        useMemo(() => (members ?? []).map((m) => m.userId), [members]),
        createInviteRef,
    );

    return (
        <section className="space-y-4">
            <header className="space-y-1">
                <h2 className="text-base font-semibold">Members</h2>
                <p className="text-sm text-text-muted">
                    Who can access this ledger and at what role. Owners manage members and the ledger
                    itself; editors can make changes; viewers are read-only.
                </p>
            </header>
            <Panel>
                <PanelBody>
                    {membersQuery.isPending ? (
                        <p className="text-sm text-text-muted">Loading…</p>
                    ) : membersQuery.isError ? (
                        <p className="text-sm text-text-muted">Couldn&rsquo;t load members.</p>
                    ) : !members || members.length === 0 ? (
                        <p className="text-sm text-text-muted">No members.</p>
                    ) : (
                        <ul className="divide-y divide-border">
                            {members.map((m) => {
                                const soleOwner = isSoleOwner(m);
                                const lockNote = soleOwner ? SOLE_OWNER_NOTE : undefined;
                                return (
                                    <li
                                        key={m.userId}
                                        className="flex items-center justify-between gap-4 py-2"
                                    >
                                        <div className="min-w-0 text-sm">
                                            <div className="font-medium">{m.displayName}</div>
                                            {m.username ? (
                                                <div className="truncate text-xs text-text-muted">
                                                    {m.username}
                                                </div>
                                            ) : null}
                                        </div>
                                        <div className="flex shrink-0 items-center gap-2">
                                            {isOwner ? (
                                                <>
                                                    <select
                                                        aria-label={`Role for ${m.displayName}`}
                                                        value={m.role}
                                                        disabled={soleOwner}
                                                        title={lockNote}
                                                        className="rounded border border-border bg-surface px-2 py-1 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60 aria-disabled:opacity-60"
                                                        {...pendingChoiceProps<HTMLSelectElement>(busy, {
                                                            onChange: (e) => changeRole(m.userId, e.target.value),
                                                        })}
                                                    >
                                                        {ROLE_OPTIONS.map((o) => (
                                                            <option key={o.value} value={o.value}>
                                                                {o.label}
                                                            </option>
                                                        ))}
                                                    </select>
                                                    <Button
                                                        ref={removeControl(m.userId)}
                                                        variant="danger"
                                                        size="sm"
                                                        disabled={soleOwner}
                                                        pending={busy}
                                                        title={lockNote}
                                                        onClick={() => setRemoveTarget(m)}
                                                    >
                                                        Remove
                                                    </Button>
                                                </>
                                            ) : (
                                                <span className="text-sm capitalize text-text-muted">
                                                    {m.role}
                                                </span>
                                            )}
                                        </div>
                                    </li>
                                );
                            })}
                        </ul>
                    )}
                    {actionError !== null ? (
                        <p className="mt-2 text-xs text-state-danger">
                            {actionError}
                        </p>
                    ) : null}
                </PanelBody>
            </Panel>

            {isOwner ? (
                <>
                    <div className="space-y-3">
                        <header className="space-y-1">
                            <h3 className="text-sm font-semibold">Invite to this ledger</h3>
                            <p className="text-sm text-text-muted">
                                Pick a role and create a one-time link. Send it to the person you want to
                                add — they register (or, if already signed in, accept) to join at that role.
                            </p>
                        </header>
                        <Panel>
                            <PanelBody>
                                <div className="flex items-center gap-2">
                                    <select
                                        aria-label="Invite role"
                                        value={inviteRole}
                                        onChange={(e) => setInviteRole(e.target.value)}
                                        className="rounded border border-border bg-surface px-2 py-1 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                                    >
                                        {ROLE_OPTIONS.map((o) => (
                                            <option key={o.value} value={o.value}>{o.label}</option>
                                        ))}
                                    </select>
                                    <Button
                                        ref={createInviteRef}
                                        variant="secondary"
                                        size="sm"
                                        pending={creatingInvite}
                                        pendingLabel="Creating…"
                                        onClick={createInvite}
                                    >
                                        Create invite link
                                    </Button>
                                </div>
                                {createInviteError !== null ? (
                                    <p className="mt-2 text-xs text-state-danger">
                                        {createInviteError}
                                    </p>
                                ) : null}
                            </PanelBody>
                        </Panel>
                    </div>

                    <div className="space-y-3">
                        <header className="space-y-1">
                            <h3 className="text-sm font-semibold">Pending invites</h3>
                            <p className="text-sm text-text-muted">
                                Invite links you’ve created for this ledger that no one has used yet. Revoke
                                kills a link so it can no longer be used.
                            </p>
                        </header>
                        <Panel>
                            <PanelBody>
                                {invitesQuery.data ? (
                                    <PendingInvitesList
                                        invites={invitesQuery.data}
                                        onRevoke={revokeInvite}
                                        revoking={revokingInvite}
                                        addRef={createInviteRef}
                                    />
                                ) : (
                                    <p className="text-sm text-text-muted">Loading…</p>
                                )}
                                {revokeInviteError !== null ? (
                                    <p className="mt-2 text-xs text-state-danger">
                                        {revokeInviteError}
                                    </p>
                                ) : null}
                            </PanelBody>
                        </Panel>
                    </div>
                </>
            ) : null}

            <ConfirmDialog
                open={removeTarget !== null}
                title={removingSelf === true
                    ? 'Remove yourself from this ledger?'
                    : `Remove “${removeTarget?.displayName ?? ''}”?`}
                body={removalBody(removingSelf)}
                confirmLabel="Remove"
                variant="danger"
                isConfirming={removing}
                onConfirm={confirmRemove}
                onCancel={() => setRemoveTarget(null)}
            />
            <InviteLinkModal token={createdToken} onClose={dismissInvite} />
        </section>
    );
}
