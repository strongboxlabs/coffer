import { useRef, useState } from 'react';
import { useParams } from '@tanstack/react-router';

import { PendingInvitesList } from '@/components/invites/PendingInvitesList';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { Panel, PanelBody } from '@/components/ui/Panel';
import { cn } from '@/lib/cn';
import type { LedgerMember } from '@/lib/api';

import { PhoneChoiceSheet } from '../../home/phone/PhoneChoiceSheet';
import { KebabGlyph } from '../../../system/phone/UserParts';
import { ActionsSheet } from '../../phone/ActionsSheet';
import { CopyBlock } from '../../phone/CopyBlock';
import { OnceShownSecretSheet } from '../../phone/OnceShownSecretSheet';
import { PickerRow } from '../../register/investment/phone/editor/PickerRow';
import { ROLE_OPTIONS, SOLE_OWNER_NOTE, removalBody, useMembers } from '../useMembers';

const NOTE = PHONE_FIELD_TEXT.note;

/** The role as a word, as the desktop prints it (the first letter capital). */
function roleWord(role: string): string {
    return ROLE_OPTIONS.find((o) => o.value === role)?.label ?? role.charAt(0).toUpperCase() + role.slice(1);
}

/** The card's own look: a 44px row at the full width, whole when it is a button. */
const CARD = 'flex min-h-control-44px w-full items-center justify-between gap-3 rounded-md border border-border bg-surface px-4 py-3 text-left';

/**
 * Settings, Members on a phone (ADR-0135; ADR-0083): the desktop panel's other drawing over
 * `useMembers`, whose reads and writes are shared. Each member is a card with the name, the username
 * line the desktop prints under it, and the role as a word. For an owner the whole card is a tap
 * target (a kebab at its right) that opens an actions sheet: Role, which opens a choice sheet (Owner,
 * Editor, Viewer), and Remove, which asks in a sheet with the desktop's long hand-over copy. The only
 * owner's Role and Remove are locked, each with the desktop's reason (a ledger must keep at least one
 * owner) as a line under it. Anyone else reads the cards, with no tap.
 *
 * An owner also has Invite to this ledger (a Role picker row and Create invite link, which shows the
 * link once, in a sheet only Done closes) and the pending invites, whose Revoke acts at once, as the
 * desktop's does. The endpoints are the boundary; this is UX.
 */
export function MembersPhone() {
    const { ledgerId } = useParams({ strict: false }) as { ledgerId: string };
    const {
        isOwner, membersQuery, members, isSoleOwner, busy, changeRole, actionError,
        removeTarget, setRemoveTarget, removingSelf, removing, confirmRemove,
        invitesQuery, inviteRole, setInviteRole, createdToken, dismissInvite,
        createInvite, creatingInvite, createInviteError,
        revokeInvite, revokingInvite, revokeInviteError,
    } = useMembers(ledgerId);

    // The member whose actions sheet, or whose Role sheet, is open.
    const [actionsFor, setActionsFor] = useState<string | null>(null);
    const [roleFor, setRoleFor] = useState<string | null>(null);
    const [pickingInviteRole, setPickingInviteRole] = useState(false);
    // Create invite link is where focus goes when the last invite is revoked, and when a removed
    // member's card goes with focus on it (ADR-0023 §L).
    const createInviteRef = useRef<HTMLButtonElement | null>(null);
    const actionsMember = members?.find((m) => m.userId === actionsFor) ?? null;
    const roleMember = members?.find((m) => m.userId === roleFor) ?? null;

    const openActions = (m: LedgerMember) => {
        // A role change or a removal is in flight: a second sheet would race it (pending.ts).
        if (!busy) setActionsFor(m.userId);
    };

    return (
        <section className="space-y-4">
            <header className="space-y-1">
                <h2 className="text-base font-semibold">Members</h2>
                <p className="text-sm text-text-muted">
                    Who can access this ledger and at what role. Owners manage members and the ledger
                    itself; editors can make changes; viewers are read-only.
                </p>
            </header>

            {membersQuery.isPending ? (
                <p className="text-base text-text-muted">Loading…</p>
            ) : membersQuery.isError ? (
                <p className="text-base text-text-muted">Couldn&rsquo;t load members.</p>
            ) : !members || members.length === 0 ? (
                <p className="text-base text-text-muted">No members.</p>
            ) : (
                <ul className="space-y-2">
                    {members.map((m) => {
                        const inside = (
                            <>
                                <span className="min-w-0 flex-1">
                                    <span className="block text-base font-medium">{m.displayName}</span>
                                    {m.username ? (
                                        <span className={cn('block break-words text-text-muted', NOTE)}>
                                            {m.username}
                                        </span>
                                    ) : null}
                                </span>
                                <span className="flex-none text-base text-text-muted">{roleWord(m.role)}</span>
                            </>
                        );
                        return (
                            <li key={m.userId}>
                                {isOwner ? (
                                    <button
                                        type="button"
                                        aria-haspopup="dialog"
                                        onClick={() => openActions(m)}
                                        className={cn(CARD, 'hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent')}
                                    >
                                        {inside}
                                        <KebabGlyph />
                                    </button>
                                ) : (
                                    <div className={CARD}>{inside}</div>
                                )}
                            </li>
                        );
                    })}
                </ul>
            )}
            {actionError !== null && removeTarget === null ? (
                <p className={cn('text-state-danger', NOTE)}>{actionError}</p>
            ) : null}

            {isOwner ? (
                <>
                    <div className="space-y-3">
                        <header className="space-y-1">
                            <h3 className="text-base font-semibold">Invite to this ledger</h3>
                            <p className="text-sm text-text-muted">
                                Pick a role and create a one-time link. Send it to the person you want to
                                add — they register (or, if already signed in, accept) to join at that role.
                            </p>
                        </header>
                        <Panel>
                            <PanelBody className="space-y-3">
                                <PickerRow
                                    label="Role"
                                    value={roleWord(inviteRole)}
                                    placeholder=""
                                    pending={creatingInvite}
                                    onOpen={() => setPickingInviteRole(true)}
                                />
                                <Button
                                    ref={createInviteRef}
                                    variant="secondary"
                                    size="touch"
                                    className="w-full"
                                    pending={creatingInvite}
                                    pendingLabel="Creating…"
                                    onClick={createInvite}
                                >
                                    Create invite link
                                </Button>
                                {createInviteError !== null ? (
                                    <p className={cn('text-state-danger', NOTE)}>{createInviteError}</p>
                                ) : null}
                            </PanelBody>
                        </Panel>
                    </div>

                    <div className="space-y-3">
                        <header className="space-y-1">
                            <h3 className="text-base font-semibold">Pending invites</h3>
                            <p className="text-sm text-text-muted">
                                Invite links you’ve created for this ledger that no one has used yet. Revoke
                                kills a link so it can no longer be used.
                            </p>
                        </header>
                        <Panel>
                            <PanelBody>
                                {invitesQuery.data ? (
                                    <PendingInvitesList
                                        touch
                                        invites={invitesQuery.data}
                                        onRevoke={revokeInvite}
                                        revoking={revokingInvite}
                                        addRef={createInviteRef}
                                    />
                                ) : (
                                    <p className="text-base text-text-muted">Loading…</p>
                                )}
                                {revokeInviteError !== null ? (
                                    <p className={cn('mt-2 text-state-danger', NOTE)}>{revokeInviteError}</p>
                                ) : null}
                            </PanelBody>
                        </Panel>
                    </div>
                </>
            ) : null}

            {actionsMember !== null ? (
                <ActionsSheet
                    title={actionsMember.displayName}
                    items={memberActions(actionsMember, isSoleOwner(actionsMember), {
                        onRole: (m) => setRoleFor(m.userId),
                        onRemove: (m) => setRemoveTarget(m),
                    })}
                    onClose={() => setActionsFor(null)}
                />
            ) : null}

            {roleMember !== null ? (
                <PhoneChoiceSheet
                    title={`Role for ${roleMember.displayName}`}
                    options={ROLE_OPTIONS}
                    value={roleMember.role}
                    onPick={(role) => {
                        setRoleFor(null);
                        // Choosing the role the member has sends nothing, as the desktop's select does.
                        if (role !== roleMember.role) changeRole(roleMember.userId, role);
                    }}
                    onClose={() => setRoleFor(null)}
                />
            ) : null}

            {pickingInviteRole ? (
                <PhoneChoiceSheet
                    title="Invite role"
                    options={ROLE_OPTIONS}
                    value={inviteRole}
                    onPick={(role) => {
                        setInviteRole(role);
                        setPickingInviteRole(false);
                    }}
                    onClose={() => setPickingInviteRole(false)}
                />
            ) : null}

            <ConfirmDialog
                open={removeTarget !== null}
                placement="sheet"
                title={removingSelf === true
                    ? 'Remove yourself from this ledger?'
                    : `Remove “${removeTarget?.displayName ?? ''}”?`}
                body={(
                    <>
                        {removalBody(removingSelf)}
                        {/* The sheet covers the page, so a refusal is said here, where the reader is looking. */}
                        {actionError !== null ? (
                            <span className="mt-2 block text-state-danger">{actionError}</span>
                        ) : null}
                    </>
                )}
                confirmLabel="Remove"
                variant="danger"
                isConfirming={removing}
                fallbackFocusRef={createInviteRef}
                onConfirm={confirmRemove}
                onCancel={() => setRemoveTarget(null)}
            />

            {createdToken !== null ? (
                <OnceShownSecretSheet
                    title="Invite link"
                    doneLabel="Done"
                    onDone={dismissInvite}
                    fallbackFocusRef={createInviteRef}
                >
                    <p className="text-base text-text-muted">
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

/**
 * A member's actions sheet items: Role and Remove, the desktop row's own two controls. The only
 * owner's are both unavailable for one reason, and the desktop's sentence for it is the line under
 * each (the desktop keeps it in a hover title).
 */
function memberActions(
    member: LedgerMember,
    soleOwner: boolean,
    on: { onRole: (m: LedgerMember) => void; onRemove: (m: LedgerMember) => void },
) {
    // A ledger must keep at least one owner: the lock holds both items from the same reason.
    const locked = soleOwner ? { disabled: true, title: SOLE_OWNER_NOTE } : {};
    return [
        { id: 'role', label: 'Role', onSelect: () => on.onRole(member), ...locked },
        { id: 'remove', label: 'Remove', danger: true, onSelect: () => on.onRemove(member), ...locked },
    ];
}
