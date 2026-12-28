import type { ContextMenuItem } from '@/components/ui/ContextMenu';
import type { AccountSummary } from '@/lib/types';

/** What each item of an account row's menu does. The desktop's context menu and the phone's
 *  actions sheet take the same ones. */
export interface AccountRowMenuHandlers {
    openRegister: (account: AccountSummary) => void;
    edit: (account: AccountSummary) => void;
    /** Asks first: the host opens its Deactivate question. */
    deactivate: (account: AccountSummary) => void;
    /** Acts at once, at the version the list holds. */
    reactivate: (account: AccountSummary) => void;
}

/**
 * The items of an account row's menu, in the order and words of the desktop's: Open register,
 * Edit…, then Deactivate for a live account or Reactivate for an inactive one (ADR-0111 D4).
 * A system account has no menu at all, so the caller never asks for one.
 */
export function accountRowMenu(account: AccountSummary, handlers: AccountRowMenuHandlers): ContextMenuItem[] {
    return [
        { id: 'open', label: 'Open register', onSelect: () => handlers.openRegister(account) },
        { id: 'edit', label: 'Edit…', onSelect: () => handlers.edit(account) },
        account.isActive
            ? { id: 'deactivate', label: 'Deactivate', onSelect: () => handlers.deactivate(account) }
            : { id: 'reactivate', label: 'Reactivate', onSelect: () => handlers.reactivate(account) },
    ];
}
