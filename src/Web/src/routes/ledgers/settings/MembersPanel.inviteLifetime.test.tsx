import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { QueryClient } from '@tanstack/react-query';

import { LEDGER_URL, currentStub, installHarness, renderSection, serve, type Layout } from './phone/generalMembersTestKit';

// Where a ledger invite's token may live while its link is shown and after Done (ADR-0135, the invite
// link's lifetime in the mutation cache). The token is the result of the create-invite mutation, and a
// mutation's result stays in the client's mutation cache for its garbage time once nothing observes it,
// so Done has to drop that copy too, not only the page's own state, on both drawings. The token is
// synthetic.

installHarness();

const TOKEN = 'tok-synthetic-lifetime-0002';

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

async function open(layout: Layout) {
    serve({ role: 'owner' });
    currentStub().on('POST', new RegExp(`^${LEDGER_URL}/invites$`), { token: TOKEN, expiresAt: '2026-12-08T00:00:00Z' });
    const view = renderSection(layout, 'members');
    await screen.findByText('User C');
    await screen.findByRole('button', { name: 'Create invite link' });
    return { ...view, user: userEvent.setup() };
}

describe.each<[string, Layout]>([
    ['MembersPanel', 'desktop'],
    ['MembersPhone', 'phone'],
])('%s, where the invite token lives', (_name, layout) => {
    it('keeps the token out of the mutation cache once Done is pressed', async () => {
        const { queryClient, user } = await open(layout);

        await user.click(screen.getByRole('button', { name: 'Create invite link' }));
        const shown = await screen.findByRole('dialog', { name: 'Invite link' });
        expect(within(shown).getByText(`${window.location.origin}/invite/${TOKEN}`)).toBeInTheDocument();
        await user.click(within(shown).getByRole('button', { name: 'Done' }));
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Invite link' })).toBeNull());
        await collected();

        expect(keptByClient(queryClient)).not.toContain(TOKEN);
    });

    it('keeps the token out of the mutation cache once the page is gone', async () => {
        const { queryClient, user, unmount } = await open(layout);
        await user.click(screen.getByRole('button', { name: 'Create invite link' }));
        await screen.findByRole('dialog', { name: 'Invite link' });

        unmount();
        await collected();

        expect(keptByClient(queryClient)).not.toContain(TOKEN);
    });
});
