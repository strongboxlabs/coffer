import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClientProvider } from '@tanstack/react-query';

import { problem, stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import { pressBack } from '@/components/ui/sheetHistoryTestKit';
import type { AdminUser, PendingInvite } from '@/lib/api';

import { UsersPanel } from '../UsersPanel';
import { SOLE_ADMIN_LOCK } from '../useUsers';
import { UsersPhone } from './UsersPhone';
import { grabBarOf, newQueryClient, renderSection, settleHistory, sheetDepth } from './sysCTestKit';

// The phone's Users page (ADR-0135 D1; ADR-0083, ADR-0105): every user as a card with an actions sheet,
// the invite link shown once, and the pending invites. Every write is held against the desktop panel's
// request at `fetch`; Sign out and Revoke invite act at once, as the desktop's buttons do. The page
// writes no money. Every name, username and token is synthetic.

const USERS_ROUTE = /^\/api\/admin\/users$/;
const INVITES_ROUTE = /^\/api\/admin\/invites$/;
const TOKEN = 'tok-synthetic-0001';

const USER_A: AdminUser = { id: 'u1', displayName: 'User A', username: 'user-a', isAdmin: true, isDisabled: false, ledgerCount: 2 };
const USER_B: AdminUser = { id: 'u2', displayName: 'User B', username: 'user-b', isAdmin: false, isDisabled: false, ledgerCount: 1 };
const USER_C: AdminUser = { id: 'u3', displayName: 'User C', username: 'user-c', isAdmin: true, isDisabled: false, ledgerCount: 0 };
const USER_D: AdminUser = { id: 'u4', displayName: 'User D', username: null, isAdmin: false, isDisabled: true, ledgerCount: 3 };

const INVITE_1: PendingInvite = {
    id: 'i1', ledgerId: null, ledgerName: null, role: null, grantsAdmin: true,
    createdAt: '2026-11-01T00:00:00Z', expiresAt: '2026-12-01T00:00:00Z',
};
const INVITE_2: PendingInvite = {
    id: 'i2', ledgerId: 'l1', ledgerName: 'Ledger A', role: 'editor', grantsAdmin: false,
    createdAt: '2026-11-01T00:00:00Z', expiresAt: '2026-12-02T00:00:00Z',
};

function stubUsers(users: AdminUser[] = [USER_A, USER_B, USER_C, USER_D], invites: PendingInvite[] = [INVITE_1, INVITE_2]): FetchStub {
    return stubFetch()
        .on('GET', USERS_ROUTE, users)
        .on('GET', INVITES_ROUTE, invites)
        .on('PUT', /^\/api\/admin\/users\/[^/]+\/(disabled|admin)$/, undefined)
        .on('POST', /^\/api\/admin\/users\/[^/]+\/sign-out$/, { sessionsEnded: 2, mcpTokensRevoked: 1, appConnectionsRevoked: 2 })
        .on('POST', INVITES_ROUTE, { token: TOKEN, expiresAt: '2026-12-10T00:00:00Z' })
        .on('DELETE', /^\/api\/admin\/invites\/[^/]+$/, undefined);
}

const writes = (stub: FetchStub) => stub.calls.filter((c) => c.method !== 'GET');
const sent = (stub: FetchStub) => writes(stub).map((c) => ({ method: c.method, path: c.path, body: c.body }));

beforeEach(() => {
    sessionStorage.clear();
});

afterEach(async () => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    cleanup();
    // A closed sheet gives its history entry back a moment later.
    await settleHistory();
    window.history.replaceState(null, '', '/');
});

async function openPage(users?: AdminUser[], invites?: PendingInvite[]) {
    const stub = stubUsers(users, invites);
    const rendered = await renderSection(<UsersPhone />);
    await screen.findByText('User A');
    return { stub, ...rendered };
}

const card = (name: string) => screen.getByText(name, { selector: 'span.font-medium' }).closest('button')!;

/** Taps a user's card and takes an item from the sheet that opens. */
async function choose(user: ReturnType<typeof userEvent.setup>, name: string, item: string | RegExp) {
    await user.click(card(name));
    const sheet = await screen.findByRole('dialog', { name });
    await user.click(within(sheet).getByRole('button', { name: item }));
}

describe('UsersPhone: the users', () => {
    it('draws a card per user with the desktop\'s badges, username and ledger count', async () => {
        await openPage();

        const a = card('User A');
        expect(within(a).getByText('Admin')).toBeInTheDocument();
        expect(within(a).getByText('user-a · 2 ledger(s)')).toBeInTheDocument();
        expect(within(card('User B')).queryByText('Admin')).toBeNull();
        const d = card('User D');
        expect(within(d).getByText('Disabled')).toBeInTheDocument();
        expect(within(d).getByText('— · 3 ledger(s)')).toBeInTheDocument();
        expect(a.className).toMatch(/min-h-control-44px/);
    });

    it('opens with the desktop panel\'s own sentence', async () => {
        stubUsers();
        render(<QueryClientProvider client={newQueryClient()}><UsersPanel /></QueryClientProvider>);
        const intro = (await screen.findByText(/^Everyone on this deployment/)).textContent;
        const invite = screen.getByText(/^Create a one-time link to add someone/).textContent;
        cleanup();
        vi.unstubAllGlobals();

        await openPage();
        expect(screen.getByText(/^Everyone on this deployment/).textContent).toBe(intro);
        expect(screen.getByText(/^Create a one-time link to add someone/).textContent).toBe(invite);
    });

    it('offers the desktop\'s three buttons from a sheet with a grab bar, Sign out only for a user who is not disabled', async () => {
        await openPage();
        const user = userEvent.setup();

        await user.click(card('User B'));
        const sheet = await screen.findByRole('dialog', { name: 'User B' });
        expect(grabBarOf(sheet)).not.toBeNull();
        expect(within(sheet).getByRole('button', { name: 'Sign out' })).toBeInTheDocument();
        expect(within(sheet).getByRole('button', { name: 'Make admin' })).toBeInTheDocument();
        expect(within(sheet).getByRole('button', { name: 'Disable' })).toBeInTheDocument();
        await pressBack();
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

        await user.click(card('User D'));
        const disabledSheet = await screen.findByRole('dialog', { name: 'User D' });
        expect(within(disabledSheet).queryByRole('button', { name: 'Sign out' })).toBeNull();
        expect(within(disabledSheet).getByRole('button', { name: 'Enable' })).toBeInTheDocument();
        expect(within(disabledSheet).getByRole('button', { name: 'Make admin' })).toBeInTheDocument();
    });

    it('signs a user out at once, with no confirm, and says what it ended', async () => {
        const { stub } = await openPage();
        const user = userEvent.setup();

        await choose(user, 'User B', 'Sign out');

        expect(await screen.findByRole('status')).toHaveTextContent(
            'Signed User B out: 2 session(s) ended, 3 app connection(s) revoked.',
        );
        expect(sent(stub)).toEqual([{ method: 'POST', path: '/api/admin/users/u2/sign-out', body: undefined }]);
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it.each([
        ['User B', 'Make admin', { method: 'PUT', path: '/api/admin/users/u2/admin', body: { isAdmin: true } }],
        ['User C', 'Remove admin', { method: 'PUT', path: '/api/admin/users/u3/admin', body: { isAdmin: false } }],
        ['User B', 'Disable', { method: 'PUT', path: '/api/admin/users/u2/disabled', body: { disabled: true } }],
        ['User D', 'Enable', { method: 'PUT', path: '/api/admin/users/u4/disabled', body: { disabled: false } }],
    ])('%s, %s: acts at once', async (who, item, request) => {
        const { stub } = await openPage();
        const user = userEvent.setup();

        await choose(user, who, item);

        await waitFor(() => expect(sent(stub)).toEqual([request]));
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('says why an action was refused, once the sheet has gone', async () => {
        const { stub } = await openPage();
        stub.on('PUT', /disabled$/, problem(409, 'The deployment must keep at least one enabled admin.'));
        const user = userEvent.setup();

        await choose(user, 'User B', 'Disable');

        expect(await screen.findByText('The deployment must keep at least one enabled admin.')).toBeInTheDocument();
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });

    it('opens no second sheet while an action is still being sent', async () => {
        const { stub } = await openPage();
        stub.on('PUT', /disabled$/, () => new Promise(() => {}));
        const user = userEvent.setup();

        await choose(user, 'User B', 'Disable');
        await waitFor(() => expect(stub.callsTo('PUT', /disabled$/)).toHaveLength(1));
        await user.click(card('User C'));

        expect(screen.queryByRole('dialog')).toBeNull();
        expect(stub.callsTo('PUT', /disabled$|admin$/)).toHaveLength(1);
    });
});

describe('UsersPhone: the sole enabled admin', () => {
    it('is locked: Remove admin and Disable are off, each with the reason beneath it, and tapping them sends nothing', async () => {
        const { stub } = await openPage([USER_A, USER_B]);
        const user = userEvent.setup();

        await user.click(card('User A'));
        const sheet = await screen.findByRole('dialog', { name: 'User A' });
        const removeAdmin = within(sheet).getByRole('button', { name: new RegExp(`^Remove admin${SOLE_ADMIN_LOCK}$`) });
        const disable = within(sheet).getByRole('button', { name: new RegExp(`^Disable${SOLE_ADMIN_LOCK}$`) });
        expect(removeAdmin).toHaveAttribute('aria-disabled', 'true');
        expect(disable).toHaveAttribute('aria-disabled', 'true');
        // The reason is a line of text, not a hover title.
        expect(within(sheet).getAllByText(SOLE_ADMIN_LOCK)).toHaveLength(2);
        // Sign out is not a lock: the admin can be signed out and stays enabled.
        expect(within(sheet).getByRole('button', { name: 'Sign out' })).not.toHaveAttribute('aria-disabled');

        await user.click(removeAdmin);
        await user.click(disable);
        expect(writes(stub)).toEqual([]);
        expect(screen.getByRole('dialog', { name: 'User A' })).toBeInTheDocument();
    });

    it('is not locked where a second admin is enabled, and the other user\'s items never are', async () => {
        await openPage([USER_A, USER_C, USER_B]);
        const user = userEvent.setup();

        await user.click(card('User A'));
        let sheet = await screen.findByRole('dialog', { name: 'User A' });
        expect(within(sheet).getByRole('button', { name: 'Remove admin' })).not.toHaveAttribute('aria-disabled');
        expect(within(sheet).getByRole('button', { name: 'Disable' })).not.toHaveAttribute('aria-disabled');
        expect(within(sheet).queryByText(SOLE_ADMIN_LOCK)).toBeNull();
        await pressBack();
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

        await user.click(card('User B'));
        sheet = await screen.findByRole('dialog', { name: 'User B' });
        expect(within(sheet).queryByText(SOLE_ADMIN_LOCK)).toBeNull();
    });

    it('is still locked where the other admin is disabled: a disabled admin is not one the deployment keeps', async () => {
        await openPage([USER_A, { ...USER_C, isDisabled: true }]);

        await userEvent.setup().click(card('User A'));
        const sheet = await screen.findByRole('dialog', { name: 'User A' });
        expect(within(sheet).getAllByText(SOLE_ADMIN_LOCK)).toHaveLength(2);
    });
});

describe('UsersPhone: inviting', () => {
    it('creates a link, shows it once in a sheet that only Done closes, and keeps it nowhere else', async () => {
        const { stub } = await openPage();
        const user = userEvent.setup();
        const link = `${window.location.origin}/invite/${TOKEN}`;
        // Anchor: nothing on the page holds the link before it is made.
        expect(screen.queryByText(link)).toBeNull();

        await user.click(screen.getByRole('button', { name: 'Create invite link' }));

        const sheet = await screen.findByRole('dialog', { name: 'Invite link' });
        expect(within(sheet).getByLabelText('Invite link')).toHaveTextContent(link);
        expect(within(sheet).getByText(/It works once, expires in\s+7 days, and won't be shown again/)).toBeInTheDocument();
        // The one-time-link sentence is the desktop's 14px, not the sheet body's 16px.
        expect(within(sheet).getByText(/It works once, expires in\s+7 days/)).toHaveClass('text-sm');
        expect(within(sheet).getByText(/It works once, expires in\s+7 days/)).not.toHaveClass('text-base');
        expect(sent(stub)).toEqual([{ method: 'POST', path: '/api/admin/invites', body: { grantsAdmin: false } }]);
        // Exactly one place on screen holds the token.
        expect(document.body.textContent!.split(TOKEN)).toHaveLength(2);

        // Back, Escape and the backdrop leave it on screen.
        await pressBack();
        await user.keyboard('{Escape}');
        expect(screen.getByRole('dialog', { name: 'Invite link' })).toBeInTheDocument();

        await user.click(within(sheet).getByRole('button', { name: 'Done' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(document.body.textContent).not.toContain(TOKEN);
        expect(JSON.stringify({ ...sessionStorage, ...localStorage })).not.toContain(TOKEN);
        await settleHistory();
        expect(sheetDepth()).toBe(0);
    });

    it('copies the link', async () => {
        await openPage();
        const user = userEvent.setup();
        await user.click(screen.getByRole('button', { name: 'Create invite link' }));
        const sheet = await screen.findByRole('dialog', { name: 'Invite link' });

        await user.click(within(sheet).getByRole('button', { name: 'Copy' }));
        expect(await within(sheet).findByRole('button', { name: 'Copied' })).toBeInTheDocument();
        expect(await navigator.clipboard.readText()).toBe(`${window.location.origin}/invite/${TOKEN}`);
    });

    it('grants admin only when the box is ticked, and clears the box once the link is made', async () => {
        const { stub } = await openPage();
        const user = userEvent.setup();

        await user.click(screen.getByRole('checkbox', { name: 'Grant admin' }));
        expect(screen.getByRole('checkbox', { name: 'Grant admin' })).toBeChecked();
        await user.click(screen.getByRole('button', { name: 'Create invite link' }));
        await user.click(within(await screen.findByRole('dialog', { name: 'Invite link' })).getByRole('button', { name: 'Done' }));

        expect(sent(stub)).toEqual([{ method: 'POST', path: '/api/admin/invites', body: { grantsAdmin: true } }]);
        expect(screen.getByRole('checkbox', { name: 'Grant admin' })).not.toBeChecked();
    });

    it('says why an invite could not be made, and shows no link', async () => {
        const { stub } = await openPage();
        stub.on('POST', INVITES_ROUTE, problem(500, 'The invite could not be created.'));

        await userEvent.setup().click(screen.getByRole('button', { name: 'Create invite link' }));

        expect(await screen.findByText('The invite could not be created.')).toBeInTheDocument();
        expect(screen.queryByRole('dialog')).toBeNull();
    });
});

describe('UsersPhone: pending invites', () => {
    it('lists each link as the desktop does, at the phone\'s size', async () => {
        await openPage();

        expect(screen.getByText('Account only · admin')).toBeInTheDocument();
        expect(screen.getByText('Ledger A · Editor role')).toBeInTheDocument();
        const revokes = screen.getAllByRole('button', { name: 'Revoke' });
        expect(revokes).toHaveLength(2);
        for (const revoke of revokes) expect(revoke.className).toMatch(/h-control-44px/);
    });

    it('revokes a link at once, with no confirm, and sends only that one', async () => {
        const { stub } = await openPage();

        const row = screen.getByText('Ledger A · Editor role').closest('li')!;
        await userEvent.setup().click(within(row).getByRole('button', { name: 'Revoke' }));

        await waitFor(() => expect(sent(stub)).toEqual([{ method: 'DELETE', path: '/api/admin/invites/i2', body: undefined }]));
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('says when there are none', async () => {
        await openPage([USER_A], []);
        expect(await screen.findByText('No outstanding invite links.')).toBeInTheDocument();
    });
});

describe('UsersPhone: the same requests as the desktop panel', () => {
    async function requestsOf(draw: () => Promise<unknown>, steps: () => Promise<void>) {
        const stub = stubUsers();
        await draw();
        await steps();
        await waitFor(() => expect(writes(stub).length).toBeGreaterThan(0));
        await act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 20)); });
        const out = writes(stub).map((c) => ({ method: c.method, path: c.path, body: c.body, headers: Object.fromEntries(c.headers) }));
        cleanup();
        vi.unstubAllGlobals();
        await settleHistory();
        return out;
    }
    const drawDesktop = async () => {
        render(<QueryClientProvider client={newQueryClient()}><UsersPanel /></QueryClientProvider>);
    };
    const drawPhone = () => renderSection(<UsersPhone />);
    /** The desktop's button in `name`'s row. */
    const rowButton = async (name: string, label: string) => {
        const row = (await screen.findByText(name, { selector: 'span.font-medium' })).closest('li')!;
        await userEvent.setup().click(within(row).getByRole('button', { name: label }));
    };

    it.each([
        ['Sign out', 'User B', 'Sign out'],
        ['Make admin', 'User B', 'Make admin'],
        ['Remove admin', 'User C', 'Remove admin'],
        ['Disable', 'User B', 'Disable'],
        ['Enable', 'User D', 'Enable'],
    ])('%s sends what the desktop\'s button sends', async (_label, who, item) => {
        const desktop = await requestsOf(drawDesktop, () => rowButton(who, item));
        const phone = await requestsOf(drawPhone, async () => {
            await screen.findByText(who, { selector: 'span.font-medium' });
            await choose(userEvent.setup(), who, item);
        });

        expect(phone).toEqual(desktop);
        expect(phone).toHaveLength(1);
    });

    it('Create invite link, with Grant admin ticked, sends what the desktop\'s does', async () => {
        const desktop = await requestsOf(drawDesktop, async () => {
            const user = userEvent.setup();
            await user.click(await screen.findByRole('checkbox', { name: 'Grant admin' }));
            await user.click(screen.getByRole('button', { name: 'Create invite link' }));
        });
        const phone = await requestsOf(drawPhone, async () => {
            const user = userEvent.setup();
            await user.click(await screen.findByRole('checkbox', { name: 'Grant admin' }));
            await user.click(screen.getByRole('button', { name: 'Create invite link' }));
        });

        expect(phone).toEqual(desktop);
        expect(phone[0].body).toEqual({ grantsAdmin: true });
    });

    it('Revoke invite sends what the desktop\'s does', async () => {
        const revokeFirst = async () => {
            const row = (await screen.findByText('Account only · admin')).closest('li')!;
            fireEvent.click(within(row).getByRole('button', { name: 'Revoke' }));
        };
        const desktop = await requestsOf(drawDesktop, revokeFirst);
        const phone = await requestsOf(drawPhone, revokeFirst);

        expect(phone).toEqual(desktop);
        expect(phone[0]).toMatchObject({ method: 'DELETE', path: '/api/admin/invites/i1' });
    });
});
