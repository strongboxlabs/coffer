import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import {
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    Outlet,
    RouterProvider,
} from '@tanstack/react-router';

import { MembersPanel } from './MembersPanel';
import { ShellRemount } from '@/components/ShellRemount';
import * as apiModule from '@/lib/api';
import type { LedgerMember } from '@/lib/api';
import type { LedgerSummary } from '@/lib/types/ledger';

// Smoke tests for the ledger Members panel (ADR-0083):
//   * an owner gets role pickers + Remove and can change a role;
//   * a non-owner sees the list read-only;
//   * the sole owner's controls are locked (the ≥1-owner guard, mirrored in the UI);
//   * what a removal does is said before it is done, to the reader when they remove themselves;
//   * an owner who removes themselves leaves the ledger for the ledger list.

const LEDGER_ID = '00000000-0000-0000-0000-000000000010';
const OTHER_LEDGER: LedgerSummary = { id: '00000000-0000-0000-0000-000000000020', name: 'Ledger B', role: 'viewer', currencyCode: 'USD' };

const ALICE: LedgerMember = { userId: 'u1', displayName: 'Alice', username: 'alice', role: 'owner' };
const BOB: LedgerMember = { userId: 'u2', displayName: 'Bob', username: 'bob', role: 'editor' };
const OWNER_C: LedgerMember = { userId: 'u3', displayName: 'Member C', username: 'member-c', role: 'owner' };

/** The ledger list at `/`, as the landing page reads it, so leaving a ledger shows where it lands. */
function LedgerListStub() {
    const ledgers = useQuery({ queryKey: ['ledgers'], queryFn: apiModule.fetchVisibleLedgers });
    return (
        <main aria-label="Ledger list">
            {ledgers.data?.map((l) => <p key={l.id}>{l.name}</p>)}
        </main>
    );
}

function renderPanel(members: LedgerMember[], callerRole: string, { readerKnown = true } = {}) {
    // As the app's client (main.tsx): a read within 30 seconds is not read again on its
    // own, so the ledger list is read afresh only when something drops or invalidates it.
    const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false, staleTime: 30_000 }, mutations: { retry: false } },
    });
    vi.spyOn(apiModule, 'fetchLedgerMembers').mockResolvedValue(members);
    // The reader is the first member; not known at all while their read is held.
    const reader = { id: members[0]!.userId, username: members[0]!.username ?? '', displayName: members[0]!.displayName, isAdmin: false };
    vi.spyOn(apiModule, 'fetchCurrentUser').mockImplementation(() => (readerKnown ? Promise.resolve(reader) : new Promise(() => {})));
    vi.spyOn(apiModule, 'fetchLedgerInvites').mockResolvedValue([]);
    vi.spyOn(apiModule, 'fetchVisibleLedgers').mockResolvedValue([
        { id: LEDGER_ID, name: 'Books', role: callerRole } as LedgerSummary,
    ]);
    // jsdom has no scrolling; the router restores scroll on every navigation.
    window.scrollTo = vi.fn();
    // As the app's signed-in shell (AuthedOutlet), which leaving the ledger mounts afresh.
    const root = createRootRoute({ component: () => <ShellRemount><Outlet /></ShellRemount> });
    // As the app's signed-in layout: every navigation reads the reader first, from the
    // cache or, once the cache is cleared, from the server. A test of the panel before
    // the reader is known skips that wait.
    const authed = createRoute({
        getParentRoute: () => root,
        id: '_authed',
        beforeLoad: readerKnown
            ? () => queryClient.fetchQuery({ queryKey: ['me'], queryFn: apiModule.fetchCurrentUser, staleTime: 30_000 })
            : undefined,
    });
    const router = createRouter({
        routeTree: root.addChildren([
            authed.addChildren([
                createRoute({ getParentRoute: () => authed, path: '/', component: LedgerListStub }),
                createRoute({
                    getParentRoute: () => authed,
                    path: '/ledgers/$ledgerId/settings',
                    component: () => <MembersPanel ledgerId={LEDGER_ID} />,
                }),
            ]),
        ]),
        history: createMemoryHistory({ initialEntries: [`/ledgers/${LEDGER_ID}/settings`] }),
        context: { queryClient },
    });
    return {
        queryClient,
        router,
        ...render(
            <QueryClientProvider client={queryClient}>
                {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                <RouterProvider router={router as any} />
            </QueryClientProvider>,
        ),
    };
}

describe('MembersPanel', () => {
    beforeEach(() => vi.restoreAllMocks());

    it('lets an owner change a member role', async () => {
        const setRole = vi.spyOn(apiModule, 'setLedgerMemberRole').mockResolvedValue(undefined);
        renderPanel([ALICE, BOB], 'owner');

        const select = await screen.findByLabelText('Role for Bob');
        fireEvent.change(select, { target: { value: 'viewer' } });
        await waitFor(() => expect(setRole).toHaveBeenCalledWith(LEDGER_ID, 'u2', 'viewer'));
    });

    it('shows the list read-only to a non-owner', async () => {
        renderPanel([ALICE, BOB], 'viewer');
        expect(await screen.findByText('Alice')).toBeInTheDocument();
        expect(screen.queryByLabelText('Role for Bob')).toBeNull();
        expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
    });

    it('locks the sole owner (>=1-owner guard)', async () => {
        renderPanel([ALICE, BOB], 'owner'); // Alice is the only owner
        expect(await screen.findByLabelText('Role for Alice')).toBeDisabled();
        expect(screen.getByLabelText('Role for Bob')).not.toBeDisabled();
    });

    it('reads the saved reports and the pins again once a member is removed', async () => {
        // The removal hands the member's shared reports to the remover (renamed on a clash)
        // and deletes their private ones and their pins (ADR-0104 D3), so the Reports page's
        // cards and the rail's pins as read before it are out of date.
        const remove = vi.spyOn(apiModule, 'removeLedgerMember').mockResolvedValue(undefined);
        const { queryClient, router } = renderPanel([ALICE, BOB], 'owner');
        queryClient.setQueryData(['saved-reports', LEDGER_ID], []);
        queryClient.setQueryData(['report-pins', LEDGER_ID], []);
        const stale = (key: string) => queryClient.getQueryState([key, LEDGER_ID])?.isInvalidated;
        expect(stale('saved-reports')).toBe(false);

        // The editor's row is the second; the first, the only owner, cannot be removed.
        const buttons = await screen.findAllByRole('button', { name: 'Remove' });
        fireEvent.click(buttons[1]!);
        fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Remove' }));

        await waitFor(() => expect(remove).toHaveBeenCalledWith(LEDGER_ID, 'u2'));
        await waitFor(() => expect(stale('saved-reports')).toBe(true));
        expect(stale('report-pins')).toBe(true);
        // Removing someone else keeps the reader where they are.
        expect(router.state.location.pathname).toBe(`/ledgers/${LEDGER_ID}/settings`);
    });

    // What the removal does to the member's saved reports (ADR-0104 D3), said before it
    // is done: the shared ones pass to whoever removes them, or, when an owner removes
    // themselves, to the ledger's longest-standing other owner; the private ones and the
    // member's pins are deleted.
    it('says the member\'s shared reports pass to the owner removing them, and the rest are deleted', async () => {
        renderPanel([ALICE, BOB], 'owner');

        const buttons = await screen.findAllByRole('button', { name: 'Remove' });
        fireEvent.click(buttons[1]!);

        const dialog = await screen.findByRole('dialog');
        expect(within(dialog).getByRole('heading')).toHaveTextContent('Remove “Bob”?');
        expect(dialog).toHaveTextContent('They lose access to this ledger. You can invite them back later.');
        expect(dialog).toHaveTextContent(
            'Their shared reports pass to you, renamed where you already have a report of that name, '
            + 'and their private reports and their pins are deleted.',
        );
    });

    // Removing themselves, the reader is told what happens to them, in the second person:
    // they cannot invite themselves back, so it says who can.
    it('tells an owner removing themselves what they lose and where their shared reports go', async () => {
        renderPanel([ALICE, OWNER_C], 'owner');

        // The reader's own row is the first; with a second owner it can be removed.
        const buttons = await screen.findAllByRole('button', { name: 'Remove' });
        await waitFor(() => expect(buttons[0]!).not.toBeDisabled());
        fireEvent.click(buttons[0]!);

        const dialog = await screen.findByRole('dialog');
        await waitFor(() => expect(dialog).toHaveTextContent('Remove yourself from this ledger?'));
        expect(within(dialog).getByRole('heading')).toHaveTextContent('Remove yourself from this ledger?');
        expect(dialog).toHaveTextContent(
            'You lose access to this ledger. Another owner can invite you back later. '
            + 'Your shared reports pass to the ledger’s longest-standing other owner, renamed where that owner '
            + 'already has a report of that name, and your private reports and your pins are deleted.',
        );
        expect(dialog).not.toHaveTextContent(/\bthey\b|\btheir\b|\bthem\b/i);
        expect(dialog).not.toHaveTextContent('pass to you');
    });

    // Before the reader is known, the dialog cannot tell a removal of oneself from one of
    // someone else, so it says only what holds either way.
    it('names only an owner as the heir and as who can invite back, until the reader is known', async () => {
        renderPanel([ALICE, BOB], 'owner', { readerKnown: false });

        const buttons = await screen.findAllByRole('button', { name: 'Remove' });
        fireEvent.click(buttons[1]!);

        const dialog = await screen.findByRole('dialog');
        expect(dialog).toHaveTextContent(
            'They lose access to this ledger. An owner can invite them back later. '
            + 'Their shared reports pass to an owner of this ledger, renamed where that owner already has a '
            + 'report of that name, and their private reports and their pins are deleted.',
        );
    });

    // The ledger is no longer theirs to read: the app leaves it as it leaves a deleted one,
    // for the ledger list, which reads afresh what the reader can open.
    it('leaves the ledger for the ledger list once an owner has removed themselves', async () => {
        const remove = vi.spyOn(apiModule, 'removeLedgerMember').mockResolvedValue(undefined);
        const { router } = renderPanel([ALICE, OWNER_C], 'owner');
        const buttons = await screen.findAllByRole('button', { name: 'Remove' });
        await waitFor(() => expect(buttons[0]!).not.toBeDisabled());
        fireEvent.click(buttons[0]!);
        const dialog = await screen.findByRole('dialog');
        // Settled once the dialog knows the reader is removing themselves.
        await waitFor(() => expect(dialog).toHaveTextContent('longest-standing other owner'));

        // Once removed, the server no longer lists the ledger to the reader, nor lets them read it.
        const members = vi.spyOn(apiModule, 'fetchLedgerMembers').mockRejectedValue(new apiModule.ApiError(404, 'Not found.'));
        members.mockClear();
        vi.spyOn(apiModule, 'fetchVisibleLedgers').mockResolvedValue([OTHER_LEDGER]);
        fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));

        await waitFor(() => expect(remove).toHaveBeenCalledWith(LEDGER_ID, 'u1'));
        const list = await screen.findByRole('main', { name: 'Ledger list' });
        expect(router.state.location.pathname).toBe('/');
        expect(await within(list).findByText('Ledger B')).toBeInTheDocument();
        expect(within(list).queryByText('Books')).toBeNull();
        // Nothing of the ledger left behind is read again.
        expect(members).not.toHaveBeenCalled();
    });
});
