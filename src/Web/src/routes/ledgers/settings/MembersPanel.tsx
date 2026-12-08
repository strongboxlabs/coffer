import { useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMutation } from '@/lib/mutation';

import {
    fetchCurrentUser,
    fetchLedgerMembers,
    setLedgerMemberRole,
    removeLedgerMember,
    fetchLedgerInvites,
    createLedgerInvite,
    revokeLedgerInvite,
    type LedgerMember,
} from '@/lib/api';
import { errorMessage } from '@/lib/errorMessage';
import { isLedgerOwner } from '@/lib/ledgerRole';
import { useLeaveLedger } from '@/lib/useLeaveLedger';
import { useLedgerRole } from '@/lib/useLedgerRole';
import { Panel, PanelBody } from '@/components/ui/Panel';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { usePendingChoiceProps } from '@/components/ui/pending';
import { useRowRemovalFocus } from '@/components/ui/rowRemovalFocus';
import { InviteLinkModal } from '@/components/invites/InviteLinkModal';
import { PendingInvitesList } from '@/components/invites/PendingInvitesList';

import { invalidateSavedReports } from '../reports/useSavedReport';

/**
 * What a removal does, said before it is done: the member loses access, and their
 * saved reports go as the server hands them over (ADR-0104 D3): their shared reports
 * pass to the owner removing them, or, when an owner removes themselves, to the ledger's
 * longest-standing other owner, renamed where the heir already uses the name; their
 * private reports and their pins are deleted.
 *
 * An owner removing themselves is told it in the second person, and that another owner
 * can invite them back: they cannot do it themselves once they are out (a sole owner
 * cannot be removed, so another owner exists). Until the reader is known, neither the
 * heir nor who can invite back is named past "an owner", which holds either way.
 */
function removalBody(removingSelf: boolean | undefined): string {
    if (removingSelf === true) {
        return 'You lose access to this ledger. Another owner can invite you back later. '
            + 'Your shared reports pass to the ledger’s longest-standing other owner, renamed where that owner '
            + 'already has a report of that name, and your private reports and your pins are deleted.';
    }
    const [inviter, heir, heirHas] = removingSelf === false
        ? ['You can', 'you', 'you already have']
        : ['An owner can', 'an owner of this ledger', 'that owner already has'];
    return `They lose access to this ledger. ${inviter} invite them back later. `
        + `Their shared reports pass to ${heir}, renamed where ${heirHas} a report of that name, `
        + 'and their private reports and their pins are deleted.';
}

const ROLE_OPTIONS = [
    { value: 'owner', label: 'Owner' },
    { value: 'editor', label: 'Editor' },
    { value: 'viewer', label: 'Viewer' },
] as const;

/**
 * Ledger → Settings → Members (ADR-0083): who can access this ledger and at what role
 * (owner / editor / viewer). Owners change roles, remove members, and invite new people
 * via a one-time link; everyone else sees the list read-only. A ledger must keep ≥1
 * owner, so the sole owner's controls are locked (the API enforces it too). The
 * endpoints are the authority — this is UX.
 */
export function MembersPanel({ ledgerId }: { ledgerId: string }) {
    const queryClient = useQueryClient();
    // A role change writes: it holds its select from the change (pending.ts).
    const pendingChoiceProps = usePendingChoiceProps();
    const membersKey = ['ledger-members', ledgerId] as const;
    const invitesKey = ['ledger-invites', ledgerId] as const;

    const membersQuery = useQuery({ queryKey: membersKey, queryFn: () => fetchLedgerMembers(ledgerId) });
    const { isOwner } = useLedgerRole(ledgerId);

    const invalidateMembers = () => queryClient.invalidateQueries({ queryKey: membersKey });
    const setRole = useMutation({
        mutationFn: (v: { userId: string; role: string }) => setLedgerMemberRole(ledgerId, v.userId, v.role),
        onSuccess: invalidateMembers,
    });
    // Who inherits the member's shared reports depends on who removes them (ADR-0104 D3).
    const me = useQuery({ queryKey: ['me'], queryFn: fetchCurrentUser });
    // A removal also hands the member's shared reports to the remover, renamed on a
    // clash, and deletes their private reports and their pins (ADR-0104 D3), so the
    // saved reports and the rail's pins are read again with the members. An owner who
    // removed themselves can no longer read this ledger: the app leaves it, as it leaves
    // a deleted one.
    const leaveLedger = useLeaveLedger(ledgerId);
    const remove = useMutation({
        mutationFn: (userId: string) => removeLedgerMember(ledgerId, userId),
        onSuccess: (_, userId) => (userId === me.data?.id
            ? leaveLedger()
            : Promise.all([invalidateMembers(), invalidateSavedReports(queryClient, ledgerId)])),
    });

    // Invites (owner only).
    const invitesQuery = useQuery({
        queryKey: invitesKey,
        queryFn: () => fetchLedgerInvites(ledgerId),
        enabled: isOwner,
    });
    const invalidateInvites = () => queryClient.invalidateQueries({ queryKey: invitesKey });
    const [inviteRole, setInviteRole] = useState('viewer');
    const [createdToken, setCreatedToken] = useState<string | null>(null);
    const createInvite = useMutation({
        mutationFn: () => createLedgerInvite(ledgerId, inviteRole),
        onSuccess: (data) => { setCreatedToken(data.token); invalidateInvites(); },
    });
    const revokeInvite = useMutation({
        mutationFn: (id: string) => revokeLedgerInvite(ledgerId, id),
        onSuccess: invalidateInvites,
    });

    const [removeTarget, setRemoveTarget] = useState<LedgerMember | null>(null);
    const removingSelf = me.data === undefined || removeTarget === null ? undefined : removeTarget.userId === me.data.id;

    const members = membersQuery.data;
    const ownerCount = members?.filter((m) => isLedgerOwner(m.role)).length ?? 0;
    const busy = setRole.isPending || remove.isPending;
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
                                const isSoleOwner = isLedgerOwner(m.role) && ownerCount <= 1;
                                const lockNote = isSoleOwner
                                    ? 'A ledger must keep at least one owner.'
                                    : undefined;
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
                                                        disabled={isSoleOwner}
                                                        title={lockNote}
                                                        className="rounded border border-border bg-surface px-2 py-1 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60 aria-disabled:opacity-60"
                                                        {...pendingChoiceProps<HTMLSelectElement>(busy, {
                                                            onChange: (e) =>
                                                                setRole.mutate({ userId: m.userId, role: e.target.value }),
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
                                                        disabled={isSoleOwner}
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
                    {setRole.isError || remove.isError ? (
                        <p className="mt-2 text-xs text-state-danger">
                            {errorMessage(setRole.error ?? remove.error, 'Action failed.')}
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
                                        pending={createInvite.isPending}
                                        pendingLabel="Creating…"
                                        onClick={() => createInvite.mutate()}
                                    >
                                        Create invite link
                                    </Button>
                                </div>
                                {createInvite.isError ? (
                                    <p className="mt-2 text-xs text-state-danger">
                                        {errorMessage(createInvite.error, 'Couldn’t create the invite.')}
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
                                        onRevoke={(id) => revokeInvite.mutate(id)}
                                        revoking={revokeInvite.isPending}
                                        addRef={createInviteRef}
                                    />
                                ) : (
                                    <p className="text-sm text-text-muted">Loading…</p>
                                )}
                                {revokeInvite.isError ? (
                                    <p className="mt-2 text-xs text-state-danger">
                                        {errorMessage(revokeInvite.error, 'Couldn’t revoke the invite.')}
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
                isConfirming={remove.isPending}
                onConfirm={() => {
                    if (removeTarget) {
                        remove.mutate(removeTarget.userId, { onSuccess: () => setRemoveTarget(null) });
                    }
                }}
                onCancel={() => setRemoveTarget(null)}
            />
            <InviteLinkModal token={createdToken} onClose={() => setCreatedToken(null)} />
        </section>
    );
}
