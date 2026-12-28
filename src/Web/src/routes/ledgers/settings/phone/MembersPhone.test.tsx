import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { problem } from '@/lib/annotations/fetchStub';

import { SOLE_OWNER_NOTE, removalBody } from '../useMembers';
import {
    LEDGER_URL, MEMBERS, currentStub, here, installHarness, member, renderSection, serve, type Role,
} from './generalMembersTestKit';

// Settings, Members on a phone (ADR-0135; ADR-0083): a card per member, an owner's tap opening an
// actions sheet, the role and removal sheets, the invite and the pending invites. The request bodies are held
// equal to the desktop's in MembersPhone.contract.test.tsx. Every name is synthetic.

installHarness();

const memberPath = (id: string) => new RegExp(`^${LEDGER_URL}/members/${id}$`);
const invitesPath = new RegExp(`^${LEDGER_URL}/invites$`);
const invitePath = (id: string) => new RegExp(`^${LEDGER_URL}/invites/${id}$`);

const TWO_OWNERS = [
    member('u1', 'User A', 'owner', 'user-a'),
    member('u2', 'User B', 'owner', 'user-b'),
    member('u3', 'User C', 'viewer', 'user-c'),
];

const INVITE = {
    id: 'i1', ledgerId: 'x', ledgerName: 'Ledger A', role: 'editor', grantsAdmin: false,
    createdAt: '2026-12-01T00:00:00Z', expiresAt: '2026-12-08T00:00:00Z',
};

async function open(role: Role = 'owner', { members = MEMBERS, invites = [] as unknown[] } = {}) {
    serve({ role, members });
    currentStub().on('GET', /\/invites$/, invites);
    const view = renderSection('phone', 'members');
    await screen.findByRole('heading', { name: 'Members' });
    await screen.findByText('User C');
    // Settled: the ledger read has landed, so the owner's parts are drawn for an owner.
    if (role === 'owner') await screen.findByRole('button', { name: 'Create invite link' });
    else await waitFor(() => expect(currentStub().callsTo('GET', /^\/api\/ledgers$/)).toHaveLength(1));
    return { user: userEvent.setup(), ...view };
}

const card = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}`) });

async function actionsOf(user: ReturnType<typeof userEvent.setup>, name: string) {
    await user.click(card(name));
    return screen.findByRole('dialog', { name });
}

describe('MembersPhone, the cards', () => {
    it('draws every member with the name, the username line and the role word', async () => {
        await open('viewer');

        const rows = screen.getAllByRole('listitem').filter((li) => li.textContent?.includes('user-'));
        expect(rows.map((r) => r.textContent)).toEqual(['User Auser-aOwner', 'User Buser-bEditor', 'User Cuser-cViewer']);
    });

    it('leaves out the username line for a member who has none', async () => {
        await open('viewer', { members: [member('u1', 'User A', 'owner', null), member('u3', 'User C', 'viewer', 'user-c')] });

        const row = screen.getByText('User A').closest('li')!;
        expect(row.textContent).toBe('User AOwner');
    });

    it('makes each card of an owner a 44px tap target that opens a sheet', async () => {
        await open('owner');

        const b = card('User B');
        expect(b).toHaveAttribute('aria-haspopup', 'dialog');
        expect(b.className).toContain('min-h-control-44px');
    });

    it.each(['editor', 'viewer'] as const)('gives %s the cards to read, with no tap, no invite and no invites read', async (role) => {
        await open(role);

        // Anchored: the cards and their role words are on screen.
        expect(screen.getByText('User B').closest('li')).toHaveTextContent('Editor');
        expect(screen.queryByRole('button', { name: /^User B/ })).toBeNull();
        expect(screen.queryByText('Invite to this ledger')).toBeNull();
        expect(screen.queryByText('Pending invites')).toBeNull();
        expect(screen.queryByRole('button', { name: 'Create invite link' })).toBeNull();
        expect(currentStub().callsTo('GET', /\/invites$/)).toHaveLength(0);
    });
});

describe('MembersPhone, the actions sheet', () => {
    it('offers Role and Remove for a member, and sends nothing by opening them', async () => {
        const { user } = await open('owner');

        const sheet = await actionsOf(user, 'User B');

        expect(within(sheet).getByRole('button', { name: 'Role' })).not.toHaveAttribute('aria-disabled', 'true');
        expect(within(sheet).getByRole('button', { name: 'Remove' })).not.toHaveAttribute('aria-disabled', 'true');
        expect(currentStub().calls.filter((c) => c.method !== 'GET')).toHaveLength(0);
    });

    it('locks the only owner\'s Role and Remove, each with the reason, and sends nothing for a tap on them', async () => {
        const { user } = await open('owner');

        const sheet = await actionsOf(user, 'User A');

        expect(within(sheet).getByRole('button', { name: /^Role/ })).toHaveAttribute('aria-disabled', 'true');
        expect(within(sheet).getByRole('button', { name: /^Remove/ })).toHaveAttribute('aria-disabled', 'true');
        expect(within(sheet).getAllByText(SOLE_OWNER_NOTE)).toHaveLength(2);
        await user.click(within(sheet).getByRole('button', { name: /^Remove/ }));
        await user.click(within(sheet).getByRole('button', { name: /^Role/ }));
        expect(screen.queryByRole('dialog', { name: /^Remove/ })).toBeNull();
        expect(screen.queryByRole('dialog', { name: 'Role for User A' })).toBeNull();
        expect(currentStub().calls.filter((c) => c.method !== 'GET')).toHaveLength(0);
    });

    it('does not lock an owner when another owner stands', async () => {
        const { user } = await open('owner', { members: TWO_OWNERS });

        const sheet = await actionsOf(user, 'User A');

        expect(within(sheet).getByRole('button', { name: 'Role' })).not.toHaveAttribute('aria-disabled', 'true');
        expect(within(sheet).getByRole('button', { name: 'Remove' })).not.toHaveAttribute('aria-disabled', 'true');
        expect(within(sheet).queryByText(SOLE_OWNER_NOTE)).toBeNull();
    });
});

describe('MembersPhone, the role', () => {
    it('opens a choice sheet with the three roles and sends the pick', async () => {
        const { user } = await open('owner');
        currentStub().on('PUT', memberPath('u2'), undefined);
        const sheet = await actionsOf(user, 'User B');

        await user.click(within(sheet).getByRole('button', { name: 'Role' }));
        const choice = await screen.findByRole('dialog', { name: 'Role for User B' });
        for (const word of ['Owner', 'Editor', 'Viewer']) {
            expect(within(choice).getByRole('button', { name: word })).toBeInTheDocument();
        }
        // The member's own role is the one marked.
        expect(within(choice).getByRole('button', { name: 'Editor' })).toHaveAttribute('aria-pressed', 'true');
        await user.click(within(choice).getByRole('button', { name: 'Viewer' }));

        await waitFor(() => expect(currentStub().callsTo('PUT', memberPath('u2'))).toHaveLength(1));
        expect(currentStub().callsTo('PUT', memberPath('u2'))[0]!.body).toEqual({ role: 'viewer' });
    });

    it('sends nothing for the role the member already has', async () => {
        const { user } = await open('owner');
        currentStub().on('PUT', memberPath('u2'), undefined);
        const sheet = await actionsOf(user, 'User B');
        await user.click(within(sheet).getByRole('button', { name: 'Role' }));
        const choice = await screen.findByRole('dialog', { name: 'Role for User B' });

        await user.click(within(choice).getByRole('button', { name: 'Editor' }));

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(currentStub().callsTo('PUT', memberPath('u2'))).toHaveLength(0);
    });

    it('says a refusal under the list', async () => {
        const { user } = await open('owner');
        currentStub().on('PUT', memberPath('u2'), problem(422, 'A ledger must keep at least one owner.', 'last-owner'));
        const sheet = await actionsOf(user, 'User B');
        await user.click(within(sheet).getByRole('button', { name: 'Role' }));
        const choice = await screen.findByRole('dialog', { name: 'Role for User B' });

        await user.click(within(choice).getByRole('button', { name: 'Owner' }));

        expect(await screen.findByText('A ledger must keep at least one owner.')).toBeInTheDocument();
    });
});

describe('MembersPhone, remove', () => {
    it('asks in a sheet with the desktop\'s hand-over copy, and removes on Remove', async () => {
        const { user } = await open('owner');
        currentStub().on('DELETE', memberPath('u2'), undefined);
        const sheet = await actionsOf(user, 'User B');

        await user.click(within(sheet).getByRole('button', { name: 'Remove' }));

        const confirm = await screen.findByRole('dialog', { name: 'Remove “User B”?' });
        expect(confirm).toHaveTextContent(removalBody(false));
        expect(currentStub().callsTo('DELETE', memberPath('u2'))).toHaveLength(0);
        await user.click(within(confirm).getByRole('button', { name: 'Remove' }));
        await waitFor(() => expect(currentStub().callsTo('DELETE', memberPath('u2'))).toHaveLength(1));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });

    it('sends nothing for a cancel', async () => {
        const { user } = await open('owner');
        const sheet = await actionsOf(user, 'User B');
        await user.click(within(sheet).getByRole('button', { name: 'Remove' }));
        const confirm = await screen.findByRole('dialog', { name: 'Remove “User B”?' });

        await user.click(within(confirm).getByRole('button', { name: 'Cancel' }));

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(currentStub().calls.filter((c) => c.method !== 'GET')).toHaveLength(0);
    });

    it('says an owner removing themselves is told it in the second person, and leaves the ledger once it lands', async () => {
        const { user, router } = await open('owner', { members: TWO_OWNERS });
        currentStub().on('DELETE', memberPath('u1'), undefined);
        const sheet = await actionsOf(user, 'User A');

        await user.click(within(sheet).getByRole('button', { name: 'Remove' }));

        const confirm = await screen.findByRole('dialog', { name: 'Remove yourself from this ledger?' });
        expect(confirm).toHaveTextContent(removalBody(true));
        await user.click(within(confirm).getByRole('button', { name: 'Remove' }));
        await screen.findByText('ledger list');
        expect(here(router)).toBe('/');
    });

    it('says the refusal inside the sheet, where the reader is looking', async () => {
        const { user } = await open('owner');
        currentStub().on('DELETE', memberPath('u2'), problem(422, 'Could not remove that member.', 'member-busy'));
        const sheet = await actionsOf(user, 'User B');
        await user.click(within(sheet).getByRole('button', { name: 'Remove' }));
        const confirm = await screen.findByRole('dialog', { name: 'Remove “User B”?' });

        await user.click(within(confirm).getByRole('button', { name: 'Remove' }));

        expect(await within(confirm).findByText('Could not remove that member.')).toBeInTheDocument();
    });
});

describe('MembersPhone, the invite', () => {
    it('defaults the role to Viewer, takes another from a sheet, and sends it', async () => {
        const { user } = await open('owner');
        currentStub().on('POST', invitesPath, { token: 'tok-1', expiresAt: '2026-12-08T00:00:00Z' });
        const row = screen.getByRole('button', { name: /^Role/ });
        expect(row).toHaveTextContent('Viewer');

        await user.click(row);
        const choice = await screen.findByRole('dialog', { name: 'Invite role' });
        await user.click(within(choice).getByRole('button', { name: 'Editor' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(screen.getByRole('button', { name: /^Role/ })).toHaveTextContent('Editor');
        await user.click(screen.getByRole('button', { name: 'Create invite link' }));

        await waitFor(() => expect(currentStub().callsTo('POST', invitesPath)).toHaveLength(1));
        expect(currentStub().callsTo('POST', invitesPath)[0]!.body).toEqual({ role: 'editor' });
    });

    it('shows the link once, in a sheet that only Done closes', async () => {
        const { user } = await open('owner');
        currentStub().on('POST', invitesPath, { token: 'tok-1', expiresAt: '2026-12-08T00:00:00Z' });

        await user.click(screen.getByRole('button', { name: 'Create invite link' }));

        const sheet = await screen.findByRole('dialog', { name: 'Invite link' });
        expect(within(sheet).getByText(`${window.location.origin}/invite/tok-1`)).toBeInTheDocument();
        await user.keyboard('{Escape}');
        expect(screen.getByRole('dialog', { name: 'Invite link' })).toBeInTheDocument();
        await user.click(within(sheet).getByRole('button', { name: 'Done' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(screen.queryByText(/\/invite\/tok-1/)).toBeNull();
    });

    it('says a refusal under Create invite link', async () => {
        const { user } = await open('owner');
        currentStub().on('POST', invitesPath, problem(422, 'Too many invites.', 'too-many'));

        await user.click(screen.getByRole('button', { name: 'Create invite link' }));

        expect(await screen.findByText('Too many invites.')).toBeInTheDocument();
    });
});

describe('MembersPhone, the pending invites', () => {
    it('lists each with its role and expiry, and Revoke acts at once, with no question', async () => {
        const { user } = await open('owner', { invites: [INVITE] });
        currentStub().on('DELETE', invitePath('i1'), undefined);

        expect(await screen.findByText('Editor role')).toBeInTheDocument();
        const revoke = screen.getByRole('button', { name: 'Revoke' });
        await user.click(revoke);

        await waitFor(() => expect(currentStub().callsTo('DELETE', invitePath('i1'))).toHaveLength(1));
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('says there are none, in the desktop\'s words', async () => {
        await open('owner');

        expect(await screen.findByText('No outstanding invite links.')).toBeInTheDocument();
    });

    it('says a refusal under the list', async () => {
        const { user } = await open('owner', { invites: [INVITE] });
        currentStub().on('DELETE', invitePath('i1'), problem(404, 'That invite is gone.', 'invite-missing'));

        await user.click(await screen.findByRole('button', { name: 'Revoke' }));

        expect(await screen.findByText('That invite is gone.')).toBeInTheDocument();
    });
});
