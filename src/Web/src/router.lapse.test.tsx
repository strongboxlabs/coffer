import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';

import { problem, stubFetch } from '@/lib/annotations/fetchStub';
import * as authModule from '@/lib/auth';
import { createAppRouter } from '@/router';

// A session that lapses sends the reader to sign-in and, once they have signed in, back to the page
// they were on, search string included (ADR-0135, the lapse redirect). `next` is written into the
// address bar by anyone, so what sign-in follows is checked (safeNextPath). Every name is invented.

const LEDGER_A = '00000000-0000-0000-0000-00000000000a';
const BUDGET = `/ledgers/${LEDGER_A}/budget`;
const READER = { id: 'user-1', username: 'reader', displayName: 'Reader', isAdmin: false };

let signedIn = false;

beforeEach(() => {
    window.scrollTo = vi.fn();
    Element.prototype.scrollIntoView = vi.fn();
    localStorage.clear();
    signedIn = false;
    stubFetch()
        .on('GET', /^\/api\/auth\/me$/, () => (signedIn ? READER : problem(401, 'Not signed in.')))
        .on('GET', /^\/api\/ledgers$/, [{ id: LEDGER_A, name: 'Ledger A', role: 'owner', currencyCode: 'USD' }])
        .on('GET', /^\/api\/ledgers\/attention$/, [])
        .on('GET', /\/accounts$/, [])
        .on('GET', /\/reports\/pins$/, [])
        .on('GET', /\/notifications\/events$/, []);
    // The ceremony needs a real authenticator: signing in is the one seam replaced.
    vi.spyOn(authModule, 'performLogin').mockImplementation(async () => {
        signedIn = true;
        return undefined as never;
    });
});
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    window.history.replaceState(null, '', '/');
});

function renderAt(url: string) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    window.history.replaceState(null, '', url);
    const router = createAppRouter(queryClient);
    render(
        <QueryClientProvider client={queryClient}>
            <RouterProvider router={router} />
        </QueryClientProvider>,
    );
    return router;
}

async function signIn() {
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText(/username/i), 'reader');
    await user.click(screen.getByRole('button', { name: /sign in/i }));
}

describe('the lapse redirect', () => {
    it('carries the path and its search string into `next`', async () => {
        const router = renderAt(`${BUDGET}?month=2026-12`);
        await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
        expect(router.state.location.search).toEqual({ next: `${BUDGET}?month=2026-12` });
    });

    it('carries a path with no search as the bare path, as it always has', async () => {
        const router = renderAt('/launch');
        await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
        expect(router.state.location.search).toEqual({ next: '/launch' });
    });

    it('does not carry the hash', async () => {
        const router = renderAt(`${BUDGET}?month=2026-12#top`);
        await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
        expect(router.state.location.search).toEqual({ next: `${BUDGET}?month=2026-12` });
    });

    it('brings the reader back to the page they were on, with its search parsed', async () => {
        const router = renderAt(`${BUDGET}?month=2026-12`);
        await signIn();
        await waitFor(() => expect(router.state.location.pathname).toBe(BUDGET));
        expect(router.state.location.search).toEqual({ month: '2026-12' });
    });
});

describe('sign-in following `next`', () => {
    it('lands on a path with a search string, the search parsed', async () => {
        const router = renderAt(`/login?next=${encodeURIComponent(`${BUDGET}?month=2026-11`)}`);
        await signIn();
        await waitFor(() => expect(router.state.location.pathname).toBe(BUDGET));
        expect(router.state.location.search).toEqual({ month: '2026-11' });
    });

    it('lands on a search-less path', async () => {
        const router = renderAt(`/login?next=${encodeURIComponent('/imports/moneydance')}`);
        await signIn();
        await waitFor(() => expect(router.state.location.pathname).toBe('/imports/moneydance'));
    });

    it('lands on the root when there is no `next`', async () => {
        const router = renderAt('/login');
        await signIn();
        await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    });

    it.each([
        ['a protocol-relative host', '//evil.example'],
        ['a backslash host', '/\\evil.example'],
        ['an absolute address', 'https://evil.example/launch'],
        ['a javascript scheme', 'javascript:alert(1)'],
    ])('lands on the root, not elsewhere, for %s', async (_name, next) => {
        const router = renderAt(`/login?next=${encodeURIComponent(next)}`);
        await signIn();
        await waitFor(() => expect(router.state.location.pathname).toBe('/'));
        expect(router.state.location.search).toEqual({});
    });
});
