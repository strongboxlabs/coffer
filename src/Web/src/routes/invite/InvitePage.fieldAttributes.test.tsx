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

// The invite's username field takes the same keyboard flags as setup's and sign-in's: a phone
// must not capitalise, correct or spell-check a username (ADR-0135, token, code and URL fields;
// the invite page's own characterisation suite is another file).

beforeEach(() => {
    // A visitor who is not signed in: the preview answers, and the current-user read is unrouted (404).
    stubFetch().on('GET', /\/api\/auth\/invite\/tok-1$/, { ledgerName: 'Ledger A', role: 'editor', grantsAdmin: false });
});
afterEach(() => vi.unstubAllGlobals());

describe('InvitePage username field', () => {
    it('turns off capitalisation, correction and spell checking, beside its autocomplete', async () => {
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const root = createRootRoute();
        const invite = createRoute({ getParentRoute: () => root, path: '/invite/$token', component: InvitePage });
        const router = createRouter({
            routeTree: root.addChildren([invite]),
            history: createMemoryHistory({ initialEntries: ['/invite/tok-1'] }),
        });
        render(
            <QueryClientProvider client={queryClient}>
                {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                <RouterProvider router={router as any} />
            </QueryClientProvider>,
        );
        const field = await screen.findByLabelText('Username');
        expect(field).toHaveAttribute('autocomplete', 'username');
        expect(field).toHaveAttribute('autocapitalize', 'off');
        expect(field).toHaveAttribute('autocorrect', 'off');
        expect(field).toHaveAttribute('spellcheck', 'false');
    });
});
