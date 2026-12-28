import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { stubFetch } from '@/lib/annotations/fetchStub';
import type { AdminUser } from '@/lib/api';

import { UsersPanel } from './UsersPanel';
import { UsersPhone } from './phone/UsersPhone';
import { newQueryClient, renderSection, settleHistory } from './phone/sysCTestKit';

// Where an invite's token may live while its link is shown and after Done (ADR-0135, the invite link's
// lifetime in the mutation cache). The token is the result of the create-invite mutation, and a
// mutation's result stays in the client's mutation cache for its garbage time once nothing observes
// it, so Done has to drop that copy too, not only the page's own state, on both drawings. The token is
// synthetic.

const TOKEN = 'tok-synthetic-lifetime-0001';
const USER_A: AdminUser = { id: 'u1', displayName: 'User A', username: 'user-a', isAdmin: true, isDisabled: false, ledgerCount: 2 };

function stubUsers() {
    return stubFetch()
        .on('GET', /^\/api\/admin\/users$/, [USER_A])
        .on('GET', /^\/api\/admin\/invites$/, [])
        .on('POST', /^\/api\/admin\/invites$/, { token: TOKEN, expiresAt: '2026-12-10T00:00:00Z' });
}

/** Everything the client keeps that a token could be in: each mutation's result and each query's data. */
function keptByClient(queryClient: QueryClient): string {
    return JSON.stringify([
        ...queryClient.getMutationCache().getAll().map((m) => m.state.data ?? null),
        ...queryClient.getQueryCache().getAll().map((q) => q.state.data ?? null),
    ]);
}

/** Lets a mutation that lost its last observer be collected: collection runs on a timer of its own. */
async function collected() {
    await new Promise((resolve) => setTimeout(resolve, 20));
}

afterEach(async () => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    cleanup();
    await settleHistory();
    window.history.replaceState(null, '', '/');
});

describe('UsersPanel, where the invite token lives', () => {
    async function openPanel() {
        stubUsers();
        const queryClient = newQueryClient();
        const view = render(
            <QueryClientProvider client={queryClient}>
                <UsersPanel />
            </QueryClientProvider>,
        );
        await screen.findByText('User A');
        return { ...view, queryClient };
    }

    it('keeps the token out of the mutation cache once Done is pressed', async () => {
        const { queryClient } = await openPanel();
        const user = userEvent.setup();

        await user.click(screen.getByRole('button', { name: 'Create invite link' }));
        const dialog = await screen.findByRole('dialog', { name: 'Invite link' });
        expect(within(dialog).getByText(`${window.location.origin}/invite/${TOKEN}`)).toBeInTheDocument();
        await user.click(within(dialog).getByRole('button', { name: 'Done' }));
        await collected();

        expect(screen.queryByRole('dialog', { name: 'Invite link' })).toBeNull();
        expect(keptByClient(queryClient)).not.toContain(TOKEN);
    });

    it('keeps the token out of the mutation cache once the panel is gone', async () => {
        const { queryClient, unmount } = await openPanel();
        const user = userEvent.setup();
        await user.click(screen.getByRole('button', { name: 'Create invite link' }));
        await screen.findByRole('dialog', { name: 'Invite link' });

        unmount();
        await collected();

        expect(keptByClient(queryClient)).not.toContain(TOKEN);
    });
});

describe('UsersPhone, where the invite token lives', () => {
    async function openPage() {
        stubUsers();
        const rendered = await renderSection(<UsersPhone />);
        await screen.findByText('User A');
        return rendered;
    }

    it('keeps the token out of the mutation cache once Done is pressed', async () => {
        const { queryClient } = await openPage();
        const user = userEvent.setup();

        await user.click(screen.getByRole('button', { name: 'Create invite link' }));
        const sheet = await screen.findByRole('dialog', { name: 'Invite link' });
        expect(within(sheet).getByLabelText('Invite link')).toHaveTextContent(TOKEN);
        await user.click(within(sheet).getByRole('button', { name: 'Done' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        await collected();

        expect(keptByClient(queryClient)).not.toContain(TOKEN);
    });

    it('keeps the token out of the mutation cache once the page is gone', async () => {
        const { queryClient, unmount } = await openPage();
        const user = userEvent.setup();
        await user.click(screen.getByRole('button', { name: 'Create invite link' }));
        await screen.findByRole('dialog', { name: 'Invite link' });

        unmount();
        await collected();

        expect(keptByClient(queryClient)).not.toContain(TOKEN);
    });
});
