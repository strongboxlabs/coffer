import type { ContextMenuItem } from '@/components/ui/ContextMenu';
import type { AdminUser } from '@/lib/api';

import { SOLE_ADMIN_LOCK } from '../useUsers';

/**
 * What a tap on a user's card offers, as the desktop's three buttons in the desktop's words and order
 * (`UsersPanel`): Sign out (offered only for a user who is not disabled, and never locked), Make admin
 * or Remove admin, Disable or Enable. The sole enabled admin's Remove admin and Disable are off, and
 * the desktop's lock sentence prints under each as the reason (a phone has no hover title). Each item
 * calls what the desktop's button calls; Sign out and the rest act at once, with no confirm, as the
 * desktop's do.
 */
export function userActions(
    user: AdminUser,
    locked: boolean,
    act: {
        signOut: (u: AdminUser) => void;
        setAdmin: (u: AdminUser) => void;
        setDisabled: (u: AdminUser) => void;
    },
): ContextMenuItem[] {
    const items: ContextMenuItem[] = [];
    if (!user.isDisabled) {
        items.push({ id: 'sign-out', label: 'Sign out', onSelect: () => act.signOut(user) });
    }
    items.push({
        id: 'admin',
        label: user.isAdmin ? 'Remove admin' : 'Make admin',
        disabled: locked,
        title: locked ? SOLE_ADMIN_LOCK : undefined,
        onSelect: () => act.setAdmin(user),
    });
    items.push({
        id: 'disable',
        label: user.isDisabled ? 'Enable' : 'Disable',
        danger: !user.isDisabled,
        disabled: locked,
        title: locked ? SOLE_ADMIN_LOCK : undefined,
        onSelect: () => act.setDisabled(user),
    });
    return items;
}
