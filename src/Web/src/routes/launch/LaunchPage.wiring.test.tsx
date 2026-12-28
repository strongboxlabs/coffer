import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';

import { problem, stubFetch } from '@/lib/annotations/fetchStub';
import { writeLaunchRegister } from '@/lib/launchRegister';
import { createAppRouter } from '@/router';
import type { AccountSummary } from '@/lib/types';

// /launch as the real route tree has it: authed like every other surface, and the manifest's
// start_url takes the reader where they left off. Every name is invented.

const LEDGER_A = '00000000-0000-0000-0000-00000000000a';
const BROKERAGE_A = '00000000-0000-0000-0000-0000000000a1';
const READER = { id: 'user-1', username: 'reader', displayName: 'Reader', isAdmin: false };

const BROKERAGE: AccountSummary = {
    id: BROKERAGE_A,
    ledgerId: LEDGER_A,
    parentId: null,
    name: 'Brokerage A',
    accountType: 'investment',
    categoryKind: null,
    currencyCode: 'USD',
    isActive: true,
    isSystem: false,
    feedConnectionId: null,
    needsReviewCount: 0,
    holdingsAccountId: null,
    isTradeCommission: false,
    version: 1,
};

beforeEach(() => {
    window.scrollTo = vi.fn();
    Element.prototype.scrollIntoView = vi.fn();
    localStorage.clear();
});
afterEach(() => {
    vi.unstubAllGlobals();
    window.history.replaceState(null, '', '/');
});

function renderApp(signedIn: boolean) {
    stubFetch()
        .on('GET', /^\/api\/auth\/me$/, signedIn ? READER : problem(401, 'Not signed in.'))
        .on('GET', /^\/api\/ledgers$/, [{ id: LEDGER_A, name: 'Ledger A', role: 'owner', currencyCode: 'USD' }])
        .on('GET', /^\/api\/ledgers\/attention$/, [])
        .on('GET', /\/accounts$/, [BROKERAGE])
        .on('GET', /\/reports\/pins$/, [])
        .on('GET', /\/notifications\/events$/, []);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    window.history.replaceState(null, '', '/launch');
    const router = createAppRouter(queryClient);
    render(
        <QueryClientProvider client={queryClient}>
            <RouterProvider router={router} />
        </QueryClientProvider>,
    );
    return router;
}

describe('/launch in the app', () => {
    it('opens the remembered investment register when signed in', async () => {
        writeLaunchRegister(LEDGER_A, BROKERAGE_A);
        const router = renderApp(true);
        await waitFor(() => {
            expect(router.state.location.pathname).toBe(`/ledgers/${LEDGER_A}/accounts/${BROKERAGE_A}`);
        });
    });

    it('opens the ledger list when nothing is remembered', async () => {
        const router = renderApp(true);
        await waitFor(() => {
            expect(router.state.location.pathname).toBe('/');
        });
    });

    it('goes through sign-in when signed out, and asks to come back to /launch', async () => {
        writeLaunchRegister(LEDGER_A, BROKERAGE_A);
        const router = renderApp(false);
        await waitFor(() => {
            expect(router.state.location.pathname).toBe('/login');
        });
        expect(router.state.location.search).toEqual({ next: '/launch' });
    });
});
