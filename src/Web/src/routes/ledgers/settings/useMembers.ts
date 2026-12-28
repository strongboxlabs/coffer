import { useCallback, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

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
import { useMutation } from '@/lib/mutation';
import { useLeaveLedger } from '@/lib/useLeaveLedger';
import { useLedgerRole } from '@/lib/useLedgerRole';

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
export function removalBody(removingSelf: boolean | undefined): string {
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

/** The roles a member or an invite can have, in the order they are offered. */
export const ROLE_OPTIONS = [
    { value: 'owner', label: 'Owner' },
    { value: 'editor', label: 'Editor' },
    { value: 'viewer', label: 'Viewer' },
] as const;

/** Why the sole owner's role and Remove are locked: a ledger must keep at least one owner. */
export const SOLE_OWNER_NOTE = 'A ledger must keep at least one owner.';

/**
 * Ledger → Settings → Members (ADR-0083): who can access this ledger and at what role
 * (owner / editor / viewer). Owners change roles, remove members, and invite new people
 * via a one-time link; everyone else sees the list read-only. A ledger must keep ≥1
 * owner, so the sole owner's controls are locked (the API enforces it too). The
 * endpoints are the authority — this is UX.
 *
 * The desktop panel and the phone's Members both read this; the drawings differ, the reads and the
 * writes are one.
 */
export function useMembers(ledgerId: string) {
    const queryClient = useQueryClient();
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
        // The result is the once-shown invite token, and a mutation's result stays in the client's
        // mutation cache for its garbage time once nothing observes it. Zero drops it the moment the
        // observer lets go (dismissInvite's reset, or the page unmounting), so the token is not kept
        // for minutes after Done (ADR-0135, the invite link's lifetime in the mutation cache).
        gcTime: 0,
        onSuccess: (data) => { setCreatedToken(data.token); invalidateInvites(); },
    });
    /** Done on the invite link: drops the token from the page's state and from the mutation's result. */
    const resetInvite = createInvite.reset;
    const dismissInvite = useCallback(() => {
        setCreatedToken(null);
        resetInvite();
    }, [resetInvite]);
    const revokeInvite = useMutation({
        mutationFn: (id: string) => revokeLedgerInvite(ledgerId, id),
        onSuccess: invalidateInvites,
    });

    const [removeTarget, setRemoveTarget] = useState<LedgerMember | null>(null);
    const removingSelf = me.data === undefined || removeTarget === null ? undefined : removeTarget.userId === me.data.id;

    const members = membersQuery.data;
    const ownerCount = members?.filter((m) => isLedgerOwner(m.role)).length ?? 0;

    return {
        isOwner,
        membersQuery, members,
        /** Whether this is the one owner the ledger has, whose role and Remove are locked. */
        isSoleOwner: (m: LedgerMember) => isLedgerOwner(m.role) && ownerCount <= 1,
        /** A role change and a removal write: each holds the other's controls while it is in flight. */
        busy: setRole.isPending || remove.isPending,
        changeRole: (userId: string, role: string) => setRole.mutate({ userId, role }),
        /** The failure of the last role change or removal, in words. */
        actionError: setRole.isError || remove.isError
            ? errorMessage(setRole.error ?? remove.error, 'Action failed.')
            : null,
        // Removal: pick a member, say what it does (removalBody(removingSelf)), then confirm.
        removeTarget, setRemoveTarget, removingSelf,
        removing: remove.isPending,
        /** Removes the picked member, and closes the question once it has landed. */
        confirmRemove: () => {
            if (removeTarget) {
                remove.mutate(removeTarget.userId, { onSuccess: () => setRemoveTarget(null) });
            }
        },
        // Invites (an owner's).
        invitesQuery,
        inviteRole, setInviteRole,
        /** The link just made, shown once; null once it is closed. */
        createdToken, setCreatedToken, dismissInvite,
        createInvite: () => createInvite.mutate(),
        creatingInvite: createInvite.isPending,
        createInviteError: createInvite.isError
            ? errorMessage(createInvite.error, 'Couldn’t create the invite.')
            : null,
        revokeInvite: (id: string) => revokeInvite.mutate(id),
        revokingInvite: revokeInvite.isPending,
        revokeInviteError: revokeInvite.isError
            ? errorMessage(revokeInvite.error, 'Couldn’t revoke the invite.')
            : null,
    };
}
