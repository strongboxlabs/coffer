import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    RouterProvider,
} from '@tanstack/react-router';

import { stubFetch } from '@/lib/annotations/fetchStub';

import { InvitePage } from './InvitePage';

// A signed-in visitor who opens an invite is told which account accepting adds it to, above the
// explanation: "Signed in as <username>", the username and not the display name, so the two
// accounts of one person are told apart (ADR-0135). The new visitor has no account to name.

function renderInvite() {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = createRootRoute();
    const invite = createRoute({ getParentRoute: () => root, path: '/invite/$token', component: InvitePage });
    const router = createRouter({
        routeTree: root.addChildren([invite]),
        history: createMemoryHistory({ initialEntries: ['/invite/tok-1'] }),
        context: { queryClient },
    });
    return render(
        <QueryClientProvider client={queryClient}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <RouterProvider router={router as any} />
        </QueryClientProvider>,
    );
}

beforeEach(() => {
    stubFetch().on('GET', /\/api\/auth\/invite\/tok-1$/, { ledgerName: 'Ledger A', role: 'editor', grantsAdmin: false });
});
afterEach(() => vi.unstubAllGlobals());

describe('InvitePage: the account a signed-in visitor accepts into', () => {
    it('prints "Signed in as <username>" above the explanation, by username and not display name', async () => {
        stubFetch()
            .on('GET', /\/api\/auth\/invite\/tok-1$/, { ledgerName: 'Ledger A', role: 'editor', grantsAdmin: false })
            .on('GET', /\/api\/auth\/me$/, { id: 'u1', username: 'user-a', displayName: 'User A', isAdmin: false });
        renderInvite();

        // The card is settled first, so a missing line fails here as missing, not as late.
        await screen.findByRole('heading', { name: 'Accept invite' });
        const line = screen.getByText('Signed in as user-a');
        const explanation = screen.getByText('You\'re signed in — accepting adds this to your current account.');
        // The line comes first in the card.
        expect(line.compareDocumentPosition(explanation) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(screen.queryByText(/User A/)).toBeNull();
    });

    it('names no account for a new visitor', async () => {
        renderInvite();
        await screen.findByRole('heading', { name: 'Accept your invite' });
        expect(screen.queryByText(/^Signed in as/)).toBeNull();
    });
});
