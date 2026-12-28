import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    RouterProvider,
} from '@tanstack/react-router';

import { stubFetch } from '@/lib/annotations/fetchStub';

import { collected, keptByClient } from '../system/keptByClientTestKit';
import { AccountSecurityPage } from './AccountSecurityPage';

// Where a once-shown secret may live while it is on screen and after it is dismissed (ADR-0135, the
// regenerated recovery codes' and the issued token's lifetime in the mutation cache). Regenerated
// recovery codes and an issued token are each the result of a mutation, and a mutation's result stays
// in the client's mutation cache for its garbage time once nothing observes it, so dismissing the
// codes or the token has to drop that copy too, not only the page's own state, and so does leaving the
// page with either on screen. Every value is synthetic.

vi.mock('@simplewebauthn/browser', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@simplewebauthn/browser')>()),
    startAuthentication: vi.fn(async () => ({ id: 'cred-1', rawId: 'cred-1', type: 'public-key', response: {} })),
}));

const CODES = ['SYNTH-CODE-0001', 'SYNTH-CODE-0002'];
const TOKEN = 'tok-synthetic-lifetime-0001';

function stubAccount() {
    return stubFetch()
        .on('GET', /^\/api\/auth\/credentials$/, [
            { id: 'c1', nickname: 'Key A', createdAt: '2026-06-01T00:00:00Z', lastUsedAt: null },
        ])
        .on('GET', /^\/api\/auth\/recovery-codes$/, { remaining: 8, total: 10 })
        .on('GET', /^\/api\/auth\/sessions$/, [])
        .on('GET', /^\/api\/account\/mcp-tokens$/, [])
        .on('GET', /^\/api\/account\/oauth-grants$/, [])
        .on('POST', /^\/api\/auth\/step-up\/begin$/, {
            challengeId: 'challenge-1',
            assertionOptions: { challenge: 'Y2hhbGxlbmdl', allowCredentials: [] },
        })
        .on('POST', /^\/api\/auth\/recovery-codes\/regenerate$/, { recoveryCodes: CODES })
        .on('POST', /^\/api\/account\/mcp-tokens$/, {
            id: 't1', name: 'Token A', scopes: 'read', expiresAt: null, token: TOKEN,
        });
}

async function openPage() {
    stubAccount();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = createRootRoute();
    const securityRoute = createRoute({
        getParentRoute: () => root,
        path: '/account/security',
        component: AccountSecurityPage,
    });
    const router = createRouter({
        routeTree: root.addChildren([securityRoute]),
        history: createMemoryHistory({ initialEntries: ['/account/security'] }),
        context: { queryClient },
    });
    const view = render(
        <QueryClientProvider client={queryClient}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <RouterProvider router={router as any} />
        </QueryClientProvider>,
    );
    await screen.findByText(/8 of 10 remaining/);
    return { ...view, queryClient };
}

beforeEach(() => {
    vi.restoreAllMocks();
});

afterEach(() => vi.unstubAllGlobals());

describe('AccountSecurityPage, where the regenerated recovery codes live', () => {
    async function showCodes() {
        const opened = await openPage();
        const user = userEvent.setup();
        await user.click(screen.getByRole('button', { name: 'Regenerate codes' }));
        await user.click(await screen.findByRole('button', { name: /^regenerate$/i }));
        const dialog = await screen.findByRole('dialog', { name: 'Save your recovery codes' });
        expect(within(dialog).getByText(CODES[0]!)).toBeInTheDocument();
        return { ...opened, user, dialog };
    }

    it('keeps the codes out of the mutation cache once they are acknowledged and dismissed', async () => {
        const { queryClient, user, dialog } = await showCodes();

        await user.click(within(dialog).getByRole('checkbox', { name: /I have saved my recovery codes/ }));
        await user.click(within(dialog).getByRole('button', { name: 'Continue' }));
        await collected();

        expect(screen.queryByRole('dialog')).toBeNull();
        expect(keptByClient(queryClient)).not.toContain(CODES[0]);
        expect(keptByClient(queryClient)).not.toContain(CODES[1]);
    });

    it('keeps the codes out of the mutation cache once the page is gone', async () => {
        const { queryClient, unmount } = await showCodes();

        unmount();
        await collected();

        expect(keptByClient(queryClient)).not.toContain(CODES[0]);
        expect(keptByClient(queryClient)).not.toContain(CODES[1]);
    });
});

describe('AccountSecurityPage, where the issued token lives', () => {
    async function showToken() {
        const opened = await openPage();
        const user = userEvent.setup();
        await user.type(await screen.findByLabelText('Generate a token'), 'Token A');
        await user.click(screen.getByRole('button', { name: 'Generate' }));
        const dialog = await screen.findByRole('dialog', { name: 'Copy your token now' });
        expect(within(dialog).getByDisplayValue(TOKEN)).toBeInTheDocument();
        return { ...opened, user, dialog };
    }

    it('keeps the token out of the mutation cache once Done is pressed', async () => {
        const { queryClient, user, dialog } = await showToken();

        await user.click(within(dialog).getByRole('button', { name: 'Done' }));
        await collected();

        expect(screen.queryByRole('dialog')).toBeNull();
        expect(keptByClient(queryClient)).not.toContain(TOKEN);
    });

    it('keeps the token out of the mutation cache once the page is gone', async () => {
        const { queryClient, unmount } = await showToken();

        unmount();
        await collected();

        expect(keptByClient(queryClient)).not.toContain(TOKEN);
    });
});
