import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    Outlet,
    RouterProvider,
} from '@tanstack/react-router';

import { ShellRemount } from '@/components/ShellRemount';
import { problem, stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import { ROLE_OPTIONS, SOLE_OWNER_NOTE, removalBody, useMembers } from './useMembers';

// The state behind Settings → Members (useMembers), which the desktop's panel and the phone's Members
// both read: the members and their roles, a role change, a removal (of another member, and of oneself,
// which leaves the ledger), and the invites. The server is mocked at fetch, so the request lines and
// bodies are the contract both drawings share. No money is written. Every name is invented.

const LEDGER_ID = '00000000-0000-0000-0000-000000000010';
const MEMBERS_URL = `/api/ledgers/${LEDGER_ID}/members`;
const INVITES_URL = `/api/ledgers/${LEDGER_ID}/invites`;

const USER_A = { userId: 'u1', displayName: 'User A', username: 'user-a', role: 'owner' };
const USER_B = { userId: 'u2', displayName: 'User B', username: 'user-b', role: 'editor' };
const USER_C = { userId: 'u3', displayName: 'User C', username: 'user-c', role: 'owner' };

type Hook = ReturnType<typeof useMembers>;

let stub: FetchStub;
beforeEach(() => {
    stub = stubFetch();
    window.scrollTo = vi.fn();
});
afterEach(() => { vi.unstubAllGlobals(); });

function seed(role: string, members = [USER_A, USER_B], readerId = 'u1') {
    stub
        .on('GET', /\/api\/ledgers$/, () => [{ id: LEDGER_ID, name: 'Ledger A', role, currencyCode: 'USD' }])
        .on('GET', /\/members$/, () => members)
        .on('GET', /\/api\/auth\/me$/, () => ({ id: readerId, username: 'reader', displayName: 'Reader', isAdmin: false }))
        .on('GET', /\/invites$/, () => []);
}

function mountHook() {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const latest: { current: Hook | null } = { current: null };
    function Probe() {
        const hook = useMembers(LEDGER_ID);
        useEffect(() => { latest.current = hook; });
        return null;
    }
    const root = createRootRoute({ component: () => <ShellRemount><Outlet /></ShellRemount> });
    const settings = createRoute({ getParentRoute: () => root, path: '/settings', component: Probe });
    const home = createRoute({ getParentRoute: () => root, path: '/', component: () => <main>ledger list</main> });
    const router = createRouter({
        routeTree: root.addChildren([settings, home]),
        history: createMemoryHistory({ initialEntries: ['/settings'] }),
        context: { queryClient },
    });
    render(
        <QueryClientProvider client={queryClient}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <RouterProvider router={router as any} />
        </QueryClientProvider>,
    );
    return { hook: () => latest.current!, router, queryClient };
}

async function ready(hook: () => Hook | null) {
    await waitFor(() => expect(hook()?.members).toBeDefined());
    await waitFor(() => expect(hook()?.isOwner !== undefined).toBe(true));
}

describe('useMembers: the list', () => {
    it('locks the one owner a ledger has, and no owner once there are two', async () => {
        seed('owner', [USER_A, USER_B]);
        const { hook } = mountHook();
        await ready(hook);
        expect(hook().members).toHaveLength(2);
        expect(hook().isSoleOwner(USER_A)).toBe(true);
        expect(hook().isSoleOwner(USER_B)).toBe(false);

        stub.on('GET', /\/members$/, () => [USER_A, USER_B, USER_C]);
        await act(async () => { await hook().membersQuery.refetch(); });
        await waitFor(() => expect(hook().members).toHaveLength(3));
        expect(hook().isSoleOwner(USER_A)).toBe(false);
        expect(hook().isSoleOwner(USER_C)).toBe(false);
    });

    it('says why the sole owner is locked, and offers the three roles in order', () => {
        expect(SOLE_OWNER_NOTE).toBe('A ledger must keep at least one owner.');
        expect(ROLE_OPTIONS.map((o) => o.label)).toEqual(['Owner', 'Editor', 'Viewer']);
    });

    it('reads the invites for an owner only', async () => {
        seed('viewer');
        const { hook } = mountHook();
        await ready(hook);
        expect(hook().isOwner).toBe(false);
        expect(stub.callsTo('GET', /\/invites$/)).toHaveLength(0);
    });
});

describe('useMembers: a role change', () => {
    it('puts the role, and reads the members again', async () => {
        seed('owner');
        stub.on('PUT', /\/members\/[^/]+$/, () => undefined);
        const { hook } = mountHook();
        await ready(hook);

        const before = stub.callsTo('GET', /\/members$/).length;
        act(() => hook().changeRole('u2', 'viewer'));
        await waitFor(() => expect(stub.callsTo('PUT', /\/members\/[^/]+$/)).toHaveLength(1));
        const call = stub.callsTo('PUT', /\/members\/[^/]+$/)[0];
        expect(call.path).toBe(`${MEMBERS_URL}/u2`);
        expect(call.body).toEqual({ role: 'viewer' });
        await waitFor(() => expect(stub.callsTo('GET', /\/members$/).length).toBeGreaterThan(before));
        expect(hook().actionError).toBeNull();
    });

    it('says why a refused change failed', async () => {
        seed('owner');
        stub.on('PUT', /\/members\/[^/]+$/, () => problem(409, 'A ledger must keep at least one owner.'));
        const { hook } = mountHook();
        await ready(hook);

        act(() => hook().changeRole('u1', 'viewer'));
        await waitFor(() => expect(hook().actionError).toBe('A ledger must keep at least one owner.'));
    });
});

describe('useMembers: a removal', () => {
    it('removes another member, then closes the question and reads the members and the saved reports again', async () => {
        seed('owner');
        stub.on('DELETE', /\/members\/[^/]+$/, () => undefined);
        stub.on('GET', /\/reports\/saved/, () => []);
        const { hook, queryClient } = mountHook();
        await ready(hook);
        await waitFor(() => expect(hook().removingSelf).toBeUndefined());

        act(() => hook().setRemoveTarget(USER_B));
        await waitFor(() => expect(hook().removingSelf).toBe(false));
        const invalidated = vi.spyOn(queryClient, 'invalidateQueries');
        act(() => hook().confirmRemove());
        await waitFor(() => expect(stub.callsTo('DELETE', /\/members\/[^/]+$/)).toHaveLength(1));
        expect(stub.callsTo('DELETE', /\/members\/[^/]+$/)[0].path).toBe(`${MEMBERS_URL}/u2`);
        await waitFor(() => expect(hook().removeTarget).toBeNull());
        const keys = invalidated.mock.calls.map((c) => JSON.stringify((c[0] as { queryKey: unknown }).queryKey));
        expect(keys).toContain(JSON.stringify(['ledger-members', LEDGER_ID]));
        expect(keys).toContain(JSON.stringify(['saved-reports', LEDGER_ID]));
        expect(keys).toContain(JSON.stringify(['report-pins', LEDGER_ID]));
    });

    it('does not know whether the reader removes themselves until the reader is known', async () => {
        seed('owner');
        stub.on('GET', /\/api\/auth\/me$/, () => new Promise(() => { /* held: the reader is not known */ }));
        const { hook } = mountHook();
        await ready(hook);
        act(() => hook().setRemoveTarget(USER_B));
        expect(hook().removingSelf).toBeUndefined();
    });

    it('leaves the ledger for the ledger list when an owner removes themselves', async () => {
        seed('owner', [USER_A, USER_C]);
        stub.on('DELETE', /\/members\/[^/]+$/, () => undefined);
        const { hook, router } = mountHook();
        await ready(hook);
        await waitFor(() => expect(hook().isSoleOwner(USER_A)).toBe(false));
        // The reader is the first owner, once their read has landed.
        act(() => hook().setRemoveTarget(USER_A));
        await waitFor(() => expect(hook().removingSelf).toBe(true));

        act(() => hook().confirmRemove());
        await waitFor(() => expect(router.state.location.pathname).toBe('/'));
        expect(stub.callsTo('DELETE', /\/members\/[^/]+$/)[0].path).toBe(`${MEMBERS_URL}/u1`);
    });

    it('keeps the question open and says why when the removal is refused', async () => {
        seed('owner');
        stub.on('DELETE', /\/members\/[^/]+$/, () => problem(403, 'Only an owner can remove a member.'));
        const { hook } = mountHook();
        await ready(hook);

        act(() => hook().setRemoveTarget(USER_B));
        act(() => hook().confirmRemove());
        await waitFor(() => expect(hook().actionError).toBe('Only an owner can remove a member.'));
        expect(hook().removeTarget).toEqual(USER_B);
    });

    it('confirms nothing when no member is picked', async () => {
        seed('owner');
        const { hook } = mountHook();
        await ready(hook);
        act(() => hook().confirmRemove());
        expect(stub.callsTo('DELETE', /\/members\//)).toHaveLength(0);
    });
});

describe('removalBody', () => {
    it('speaks to the reader when they remove themselves, and names the heir when they remove another', () => {
        expect(removalBody(true)).toMatch(/^You lose access to this ledger\. Another owner can invite you back later\./);
        expect(removalBody(false)).toMatch(/^They lose access to this ledger\. You can invite them back later\./);
        expect(removalBody(false)).toContain('Their shared reports pass to you, renamed where you already have a report of that name');
    });

    it('names only "an owner" until the reader is known', () => {
        expect(removalBody(undefined)).toMatch(/^They lose access to this ledger\. An owner can invite them back later\./);
        expect(removalBody(undefined)).toContain('pass to an owner of this ledger, renamed where that owner already has');
    });
});

describe('useMembers: invites', () => {
    it('creates a link at the picked role, shows it once, and reads the invites again', async () => {
        seed('owner');
        stub.on('POST', /\/invites$/, () => ({ token: 'token-a', expiresAt: '2027-01-01T00:00:00Z' }));
        const { hook } = mountHook();
        await ready(hook);
        await waitFor(() => expect(stub.callsTo('GET', /\/invites$/)).toHaveLength(1));
        expect(hook().inviteRole).toBe('viewer');

        act(() => hook().setInviteRole('editor'));
        act(() => hook().createInvite());
        await waitFor(() => expect(hook().createdToken).toBe('token-a'));
        const call = stub.callsTo('POST', /\/invites$/)[0];
        expect(call.path).toBe(INVITES_URL);
        expect(call.body).toEqual({ role: 'editor' });
        await waitFor(() => expect(stub.callsTo('GET', /\/invites$/).length).toBeGreaterThan(1));

        act(() => hook().setCreatedToken(null));
        expect(hook().createdToken).toBeNull();
    });

    it('says why a refused invite failed, and shows no link', async () => {
        seed('owner');
        stub.on('POST', /\/invites$/, () => problem(403, 'Only an owner can invite.'));
        const { hook } = mountHook();
        await ready(hook);

        act(() => hook().createInvite());
        await waitFor(() => expect(hook().createInviteError).toBe('Only an owner can invite.'));
        expect(hook().createdToken).toBeNull();
    });

    it('revokes a link at once, and says why a refused revoke failed', async () => {
        seed('owner');
        stub.on('DELETE', /\/invites\/[^/]+$/, () => undefined);
        const { hook } = mountHook();
        await ready(hook);

        act(() => hook().revokeInvite('i1'));
        await waitFor(() => expect(stub.callsTo('DELETE', /\/invites\/[^/]+$/)).toHaveLength(1));
        expect(stub.callsTo('DELETE', /\/invites\/[^/]+$/)[0].path).toBe(`${INVITES_URL}/i1`);
        expect(hook().revokeInviteError).toBeNull();

        stub.on('DELETE', /\/invites\/[^/]+$/, () => problem(404, 'That invite is gone.'));
        act(() => hook().revokeInvite('i2'));
        await waitFor(() => expect(hook().revokeInviteError).toBe('That invite is gone.'));
    });
});
