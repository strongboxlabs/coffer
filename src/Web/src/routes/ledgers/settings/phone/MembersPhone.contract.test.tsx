import { describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type { FetchStub } from '@/lib/annotations/fetchStub';

import {
    LEDGER_URL, MEMBERS, currentStub, installHarness, member, renderSection, serve, type Layout, type Role,
} from './generalMembersTestKit';

/**
 * Settings, Members: the write contract, mocked at `fetch` (ADR-0135). Every flow runs on the
 * desktop panel and on the phone section over the same stub, and the requests each sent (method, path,
 * query and body) are held equal: the phone draws the desktop's hook, so a role, a removal, an invite and
 * a revoke are written one way whichever layout draws the controls.
 *
 * No money is written here: the writes carry a role word, and the ids in the path. So the boundary matrix
 * does not apply; what is held is body and path equality. Every name is synthetic.
 */

installHarness();

interface Sent {
    method: string;
    path: string;
    query: string;
    body: unknown;
}

function writes(stub: FetchStub): Sent[] {
    return stub.calls
        .filter((c) => c.method !== 'GET')
        .map((c) => ({ method: c.method, path: c.path, query: c.search.toString(), body: c.body }));
}

type User = ReturnType<typeof userEvent.setup>;

const TWO_OWNERS = [
    member('u1', 'User A', 'owner', 'user-a'),
    member('u2', 'User B', 'owner', 'user-b'),
    member('u3', 'User C', 'viewer', 'user-c'),
];

const INVITE = {
    id: 'i1', ledgerId: 'x', ledgerName: 'Ledger A', role: 'editor', grantsAdmin: false,
    createdAt: '2026-12-01T00:00:00Z', expiresAt: '2026-12-08T00:00:00Z',
};

/** The row of a member on the desktop panel. */
const rowOf = (name: string) => within(screen.getByText(name).closest('li')!);

/** Takes Role for a member to a role: the desktop's is a native select, the phone's a sheet. */
async function chooseRole(user: User, layout: Layout, name: string, label: string, value: string) {
    if (layout === 'desktop') {
        await user.selectOptions(screen.getByLabelText(`Role for ${name}`), value);
        return;
    }
    await user.click(screen.getByRole('button', { name: new RegExp(`^${name}`) }));
    const actions = await screen.findByRole('dialog', { name });
    await user.click(within(actions).getByRole('button', { name: 'Role' }));
    const choice = await screen.findByRole('dialog', { name: `Role for ${name}` });
    await user.click(within(choice).getByRole('button', { name: label }));
}

/** Presses Remove for a member and answers its question. */
async function removeMember(user: User, layout: Layout, name: string) {
    if (layout === 'desktop') {
        await user.click(rowOf(name).getByRole('button', { name: 'Remove' }));
    } else {
        await user.click(screen.getByRole('button', { name: new RegExp(`^${name}`) }));
        const actions = await screen.findByRole('dialog', { name });
        await user.click(within(actions).getByRole('button', { name: 'Remove' }));
    }
    const confirm = await screen.findByRole('dialog', { name: /^Remove/ });
    await user.click(within(confirm).getByRole('button', { name: 'Remove' }));
}

async function chooseInviteRole(user: User, layout: Layout, label: string, value: string) {
    if (layout === 'desktop') {
        await user.selectOptions(screen.getByLabelText('Invite role'), value);
        return;
    }
    await user.click(screen.getByRole('button', { name: /^Role/ }));
    const choice = await screen.findByRole('dialog', { name: 'Invite role' });
    await user.click(within(choice).getByRole('button', { name: label }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
}

interface Flow {
    name: string;
    members?: typeof MEMBERS;
    /** How many writes it sends. */
    sends: number;
    run: (user: User, layout: Layout) => Promise<void>;
}

const FLOWS: Flow[] = [
    {
        name: 'make an editor a viewer',
        sends: 1,
        run: (user, layout) => chooseRole(user, layout, 'User B', 'Viewer', 'viewer'),
    },
    {
        name: 'make an editor an owner',
        sends: 1,
        run: (user, layout) => chooseRole(user, layout, 'User B', 'Owner', 'owner'),
    },
    {
        name: 'make an owner an editor while another owner stands',
        members: TWO_OWNERS,
        sends: 1,
        run: (user, layout) => chooseRole(user, layout, 'User B', 'Editor', 'editor'),
    },
    {
        name: 'remove an editor',
        sends: 1,
        run: (user, layout) => removeMember(user, layout, 'User B'),
    },
    {
        name: 'remove a viewer',
        sends: 1,
        run: (user, layout) => removeMember(user, layout, 'User C'),
    },
    {
        name: 'remove yourself while another owner stands',
        members: TWO_OWNERS,
        sends: 1,
        run: (user, layout) => removeMember(user, layout, 'User A'),
    },
    {
        name: 'create an invite at the default role',
        sends: 1,
        run: async (user) => {
            await user.click(screen.getByRole('button', { name: 'Create invite link' }));
            await screen.findByRole('dialog', { name: 'Invite link' });
        },
    },
    {
        name: 'create an invite at another role',
        sends: 1,
        run: async (user, layout) => {
            await chooseInviteRole(user, layout, 'Owner', 'owner');
            await user.click(screen.getByRole('button', { name: 'Create invite link' }));
            await screen.findByRole('dialog', { name: 'Invite link' });
        },
    },
    {
        name: 'revoke a pending invite',
        sends: 1,
        run: async (user) => {
            await user.click(await screen.findByRole('button', { name: 'Revoke' }));
        },
    },
];

describe('the Members flows send the same requests on both layouts', () => {
    it.each(FLOWS)('$name', async ({ members = MEMBERS, sends, run }) => {
        const stub = serve({ role: 'owner', members });
        stub
            .on('GET', /\/invites$/, [INVITE])
            .on('PUT', /\/members\/[^/]+$/, undefined)
            .on('DELETE', /\/members\/[^/]+$/, undefined)
            .on('POST', /\/invites$/, { token: 'tok-1', expiresAt: '2026-12-08T00:00:00Z' })
            .on('DELETE', /\/invites\/[^/]+$/, undefined);

        const sent: Record<Layout, Sent[]> = { desktop: [], phone: [] };
        for (const layout of ['desktop', 'phone'] as const) {
            renderSection(layout, 'members');
            await screen.findByRole('button', { name: 'Create invite link' });
            await screen.findByText('User C');
            await run(userEvent.setup(), layout);
            // Let a request the last press started reach the stub before it is read.
            await waitFor(() => expect(writes(currentStub())).toHaveLength(sends));
            await new Promise((resolve) => setTimeout(resolve, 20));
            sent[layout] = writes(currentStub());
            cleanup();
            currentStub().calls.splice(0);
        }

        expect(sent.desktop).toHaveLength(sends);
        expect(sent.phone).toEqual(sent.desktop);
    });
});

describe('what the Members bodies carry', () => {
    it.each(['desktop', 'phone'] as const)('%s: a role change sends the role alone, to the member\'s path', async (layout) => {
        const stub = serve({ role: 'owner' }).on('PUT', /\/members\/[^/]+$/, undefined);
        const user = userEvent.setup();
        renderSection(layout, 'members');
        await screen.findByText('User C');

        await chooseRole(user, layout, 'User B', 'Viewer', 'viewer');

        await waitFor(() => expect(writes(stub)).toHaveLength(1));
        expect(writes(stub)[0]).toEqual({ method: 'PUT', path: `${LEDGER_URL}/members/u2`, query: '', body: { role: 'viewer' } });
    });

    it.each(['desktop', 'phone'] as const)('%s: a removal and a revoke send no body', async (layout) => {
        const stub = serve({ role: 'owner' })
            .on('GET', /\/invites$/, [INVITE])
            .on('DELETE', /\/members\/[^/]+$/, undefined)
            .on('DELETE', /\/invites\/[^/]+$/, undefined);
        const user = userEvent.setup();
        renderSection(layout, 'members');
        await screen.findByText('User C');

        await removeMember(user, layout, 'User C');
        await user.click(await screen.findByRole('button', { name: 'Revoke' }));

        await waitFor(() => expect(writes(stub)).toHaveLength(2));
        expect(writes(stub)).toEqual([
            { method: 'DELETE', path: `${LEDGER_URL}/members/u3`, query: '', body: undefined },
            { method: 'DELETE', path: `${LEDGER_URL}/invites/i1`, query: '', body: undefined },
        ]);
    });

    it.each(['desktop', 'phone'] as const)('%s: an invite sends the role alone', async (layout) => {
        const stub = serve({ role: 'owner' }).on('POST', /\/invites$/, { token: 'tok-1', expiresAt: '2026-12-08T00:00:00Z' });
        const user = userEvent.setup();
        renderSection(layout, 'members');
        await screen.findByText('User C');

        await chooseInviteRole(user, layout, 'Editor', 'editor');
        await user.click(await screen.findByRole('button', { name: 'Create invite link' }));

        await waitFor(() => expect(writes(stub)).toHaveLength(1));
        expect(writes(stub)[0]).toEqual({ method: 'POST', path: `${LEDGER_URL}/invites`, query: '', body: { role: 'editor' } });
    });
});

describe('a reader who is not an owner sends nothing and reads nothing owner-only', () => {
    it.each([
        ['phone', 'editor'], ['phone', 'viewer'], ['desktop', 'editor'], ['desktop', 'viewer'],
    ] as const)('%s, %s: no invites read and no write offered', async (layout, role: Role) => {
        const stub = serve({ role }).on('GET', /\/invites$/, [INVITE]);
        renderSection(layout, 'members');
        await screen.findByText('User C');
        await new Promise((resolve) => setTimeout(resolve, 30));

        expect(stub.callsTo('GET', /\/invites$/)).toHaveLength(0);
        expect(screen.queryByRole('button', { name: 'Create invite link' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Revoke' })).toBeNull();
        expect(writes(stub)).toHaveLength(0);
    });
});
