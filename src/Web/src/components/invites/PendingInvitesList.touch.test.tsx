import { useRef } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type { PendingInvite } from '@/lib/api';

import { PendingInvitesList } from './PendingInvitesList';

// The phone's drawing of the pending invites (ADR-0135 D1): the same list at the phone's reading size,
// wrapping where the desktop's truncates, with a 44px Revoke that still acts at once. The default draws
// the list as it always was. Every name is synthetic.

const INVITE: PendingInvite = {
    id: 'i1', ledgerId: 'l1', ledgerName: 'Ledger A', role: 'editor', grantsAdmin: false,
    createdAt: '2026-11-01T00:00:00Z', expiresAt: '2026-12-01T00:00:00Z',
};

function Host({ touch, onRevoke }: { touch?: boolean; onRevoke: (id: string) => void }) {
    const addRef = useRef<HTMLButtonElement | null>(null);
    return (
        <>
            <button ref={addRef} type="button">Create invite link</button>
            <PendingInvitesList
                invites={[INVITE]}
                onRevoke={onRevoke}
                revoking={false}
                addRef={addRef}
                showLedger
                touch={touch}
            />
        </>
    );
}

describe('PendingInvitesList: touch', () => {
    it('draws the default exactly as before: a 36px Revoke, 14px and 12px truncating lines', () => {
        render(<Host onRevoke={() => {}} />);

        const revoke = screen.getByRole('button', { name: 'Revoke' });
        expect(revoke.className).toContain('h-control-36px');
        const row = revoke.closest('li')!;
        expect(row.className).toBe('flex items-center justify-between gap-4 py-2');
        expect(screen.getByText('Ledger A · Editor role').parentElement!.parentElement!.className)
            .toBe('flex min-w-0 items-center gap-2.5 text-sm');
        expect(screen.getByText(/^Invite link · expires/).className).toBe('truncate text-xs text-text-muted');
        expect(screen.getByText('Ledger A · Editor role').className).toBe('font-medium');
    });

    it('draws a 44px Revoke and wrapping lines at the phone\'s size, and Revoke still acts at once', async () => {
        const onRevoke = vi.fn();
        render(<Host touch onRevoke={onRevoke} />);

        const revoke = screen.getByRole('button', { name: 'Revoke' });
        expect(revoke.className).toContain('h-control-44px');
        expect(revoke.className).not.toContain('h-control-36px');
        expect(screen.getByText('Ledger A · Editor role').className).toContain('break-words');
        const expires = screen.getByText(/^Invite link · expires/);
        expect(expires.className).toContain('text-[0.8125rem]');
        expect(expires.className).not.toContain('truncate');

        await userEvent.setup().click(revoke);
        expect(onRevoke).toHaveBeenCalledTimes(1);
        expect(onRevoke).toHaveBeenCalledWith('i1');
        expect(screen.queryByRole('dialog')).toBeNull();
    });
});
