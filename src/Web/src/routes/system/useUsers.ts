import { useCallback, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import {
    createAdminInvite,
    fetchAdminInvites,
    fetchAdminUsers,
    revokeAdminInvite,
    setUserAdmin,
    setUserDisabled,
    signUserOutEverywhere,
    type AdminUser,
} from '@/lib/api';
import { useMutation } from '@/lib/mutation';

const USERS_KEY = ['admin-users'] as const;
const INVITES_KEY = ['admin-invites'] as const;

/** Why the sole enabled admin's Remove admin and Disable are off. */
export const SOLE_ADMIN_LOCK = 'The deployment must keep at least one enabled admin.';

/**
 * System, Users (admin, ADR-0083): every user on this deployment, read and written for the Users
 * section of either layout: enable/disable, sign out everywhere, grant or revoke the instance admin
 * flag, and invite a new user by a one-time link (optionally granting them admin). The instance
 * always keeps at least one enabled admin (the API refuses the last one, surfaced as an error).
 * Admin-only; the endpoints are the boundary.
 *
 * Disabling ends the user's sessions and app connections, not just future sign-ins (ADR-0105 D3);
 * "Sign out" does the same without disabling. Making someone an admin, and an invite that does, ask
 * for a passkey tap (ADR-0105 D1).
 */
export function useUsers() {
    const queryClient = useQueryClient();
    const query = useQuery({ queryKey: USERS_KEY, queryFn: fetchAdminUsers, retry: false });
    const invalidateUsers = () => queryClient.invalidateQueries({ queryKey: USERS_KEY });

    const disabled = useMutation({
        mutationFn: (v: { userId: string; disabled: boolean }) => setUserDisabled(v.userId, v.disabled),
        onSuccess: invalidateUsers,
    });
    const admin = useMutation({
        mutationFn: (v: { userId: string; isAdmin: boolean }) => setUserAdmin(v.userId, v.isAdmin),
        onSuccess: invalidateUsers,
    });
    const [signedOut, setSignedOut] = useState<string | null>(null);
    const signOut = useMutation({
        mutationFn: (v: { userId: string; name: string }) => signUserOutEverywhere(v.userId),
        onSuccess: (result, v) => {
            setSignedOut(
                `Signed ${v.name} out: ${result.sessionsEnded} session(s) ended, `
                + `${result.mcpTokensRevoked + result.appConnectionsRevoked} app connection(s) revoked.`,
            );
        },
    });

    // Invites.
    const invitesQuery = useQuery({ queryKey: INVITES_KEY, queryFn: fetchAdminInvites, retry: false });
    const invalidateInvites = () => queryClient.invalidateQueries({ queryKey: INVITES_KEY });
    const [grantAdmin, setGrantAdmin] = useState(false);
    const [createdToken, setCreatedToken] = useState<string | null>(null);
    const createInvite = useMutation({
        mutationFn: () => createAdminInvite({ grantsAdmin: grantAdmin }),
        // The result is the once-shown invite token, and a mutation's result stays in the client's
        // mutation cache for its garbage time once nothing observes it. Zero drops it the moment the
        // observer lets go (dismissInvite's reset, or the page unmounting), so the token is not kept
        // for minutes after Done (ADR-0135, the invite link's lifetime in the mutation cache).
        gcTime: 0,
        onSuccess: (data) => { setCreatedToken(data.token); setGrantAdmin(false); invalidateInvites(); },
    });
    /** Done on the invite link: drops the token from the page's state and from the mutation's result. */
    const resetInvite = createInvite.reset;
    const dismissInvite = useCallback(() => {
        setCreatedToken(null);
        resetInvite();
    }, [resetInvite]);
    const revokeInvite = useMutation({
        mutationFn: (id: string) => revokeAdminInvite(id),
        onSuccess: invalidateInvites,
    });

    const users = query.data;
    const enabledAdminCount = users?.filter((u) => u.isAdmin && !u.isDisabled).length ?? 0;
    const busy = disabled.isPending || admin.isPending || signOut.isPending;
    // The deployment must keep >=1 enabled admin, so the sole enabled admin's "Remove admin" /
    // "Disable" are locked (the API enforces it too; this mirrors the sole-owner lock in MembersPanel).
    const isSoleEnabledAdmin = (u: AdminUser) => u.isAdmin && !u.isDisabled && enabledAdminCount <= 1;

    return {
        query, users, busy, isSoleEnabledAdmin,
        disabled, admin, signOut, signedOut,
        invitesQuery, grantAdmin, setGrantAdmin, createdToken, dismissInvite, createInvite, revokeInvite,
    };
}
