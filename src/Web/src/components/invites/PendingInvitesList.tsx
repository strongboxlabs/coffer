import type { RefObject } from 'react';
import { Link2 } from 'lucide-react';

import type { PendingInvite } from '@/lib/api';
import { Button } from '@/components/ui/Button';
import { useRowRemovalFocus } from '@/components/ui/rowRemovalFocus';

/**
 * The list of outstanding (unredeemed) invite links, each with a Revoke action
 * (ADR-0083 slice B). Shared by the owner (Members panel) and admin (Users tab)
 * surfaces. Every row is one link; the link-icon + "Invite link" subtext keep it
 * visually distinct from the "create a new invite" control above it. <c>showLedger</c>
 * spells out the target ledger — useful on the admin view (which lists invites across
 * every ledger), redundant on a single ledger's Members panel.
 *
 * A revoked link takes its row's Revoke with it: focus goes to the next row's Revoke,
 * the previous row's, or the host's Create invite link (`addRef`, ADR-0023 §L).
 *
 * `touch` is the phone's drawing (ADR-0135 D1): the lines are at the phone's reading size and wrap
 * where the desktop's truncate, and Revoke is 44px tall. Revoke still acts at once, as the desktop's
 * does. The default draws the list as it always was.
 */
export function PendingInvitesList({
    invites,
    onRevoke,
    revoking,
    showLedger = false,
    addRef,
    touch = false,
}: {
    invites: PendingInvite[];
    onRevoke: (id: string) => void;
    revoking: boolean;
    showLedger?: boolean;
    /** The host's Create invite link, where focus goes when the last link is revoked. */
    addRef: RefObject<HTMLElement | null>;
    /** The phone's drawing: wrapping 13px and 16px lines and a 44px Revoke. Default false. */
    touch?: boolean;
}) {
    const revokeControl = useRowRemovalFocus(invites.map((inv) => inv.id), addRef);
    if (invites.length === 0) {
        return <p className="text-sm text-text-muted">No outstanding invite links.</p>;
    }
    return (
        <ul className="divide-y divide-border">
            {invites.map((inv) => (
                <li key={inv.id} className={touch ? 'flex items-center justify-between gap-3 py-2' : 'flex items-center justify-between gap-4 py-2'}>
                    <div className={touch ? 'flex min-w-0 items-center gap-2.5 text-base' : 'flex min-w-0 items-center gap-2.5 text-sm'}>
                        <Link2 className="size-icon-md shrink-0 text-text-muted" aria-hidden />
                        <div className="min-w-0">
                            <div className={touch ? 'break-words font-medium' : 'font-medium'}>{describeScope(inv, showLedger)}</div>
                            <div className={touch ? 'text-[0.8125rem] text-text-muted' : 'truncate text-xs text-text-muted'}>
                                Invite link · expires {new Date(inv.expiresAt).toLocaleDateString()}
                            </div>
                        </div>
                    </div>
                    <Button
                        ref={revokeControl(inv.id)}
                        variant="danger"
                        size={touch ? 'lg' : 'sm'}
                        className={touch ? 'flex-none px-4' : undefined}
                        pending={revoking}
                        onClick={() => onRevoke(inv.id)}
                    >
                        Revoke
                    </Button>
                </li>
            ))}
        </ul>
    );
}

function describeScope(inv: PendingInvite, showLedger: boolean): string {
    const role = inv.role ? inv.role[0].toUpperCase() + inv.role.slice(1) : null;
    // Owner (Members) view: the invite is always for this ledger, so just name the role.
    if (!showLedger) return role ? `${role} role` : 'Member';
    // Admin (Users) view: spell out ledger-vs-account, the role, and any admin grant.
    const parts: string[] = [inv.ledgerId ? (inv.ledgerName ?? 'A ledger') : 'Account only'];
    if (role) parts.push(`${role} role`);
    if (inv.grantsAdmin) parts.push('admin');
    return parts.join(' · ');
}
