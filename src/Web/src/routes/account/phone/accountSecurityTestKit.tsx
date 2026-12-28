import type { ReactNode } from 'react';
import { render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    RouterProvider,
} from '@tanstack/react-router';

import { problem, stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import type { CredentialSummary, SessionSummary } from '@/lib/auth';
import type { McpTokenSummary, OAuthGrantSummary } from '@/lib/api';

import { AccountSecurityPage } from '../AccountSecurityPage';
import { AccountSecurityPhone } from './AccountSecurityPhone';

// What the Account security tests of both layouts share: synthetic fixtures, the routes every read of
// the page makes, and a render of each layout over them. Names, tokens and codes are synthetic.

/** A browser's user-agent string, as `describeUserAgent` names it ("Chrome on Windows"). */
const UA_CHROME_WINDOWS =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';
const UA_SAFARI_IOS =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1';

export const PASSKEY_A: CredentialSummary = {
    id: 'c1', nickname: 'Phone A', createdAt: '2026-12-01T09:00:00Z', lastUsedAt: '2026-12-24T09:00:00Z',
};
export const PASSKEY_B: CredentialSummary = {
    id: 'c2', nickname: 'Laptop A', createdAt: '2026-12-10T09:00:00Z', lastUsedAt: null,
};

export const SESSION_HERE: SessionSummary = {
    id: 's-here', createdAt: '2026-12-20T09:00:00Z', lastSeenAt: '2026-12-25T09:15:00Z',
    userAgent: UA_CHROME_WINDOWS, authMethod: 'passkey', current: true,
};
export const SESSION_OTHER: SessionSummary = {
    id: 's-other', createdAt: '2026-12-18T09:00:00Z', lastSeenAt: '2026-12-24T18:40:00Z',
    userAgent: UA_SAFARI_IOS, authMethod: 'passkey', current: false,
};

export const TOKEN_A: McpTokenSummary = {
    id: 't1', name: 'Token A', scopes: 'coffer.read',
    createdAt: '2026-12-01T00:00:00Z', lastUsedAt: null, expiresAt: '2027-12-01T00:00:00Z',
};
export const GRANT_A: OAuthGrantSummary = {
    id: 'g1', appName: 'Client A', canWrite: true,
    connectedAt: '2026-12-10T00:00:00Z', expiresAt: '2027-03-10T00:00:00Z', label: null, lastUsedAt: '2026-12-24T15:15:00Z',
};

/** The one-time values a write answers with. */
export const NEW_CODES = ['SYNTH-CODE-0001', 'SYNTH-CODE-0002'];
export const NEW_TOKEN = 'tok-synthetic-account-0001';

export interface AccountRoutes {
    credentials?: readonly CredentialSummary[];
    /** The unused recovery codes the account holds. */
    remaining?: number;
    sessions?: SessionSummary[];
    tokens?: McpTokenSummary[];
    grants?: OAuthGrantSummary[];
    /** MCP is turned off for the deployment: the token and grant reads answer 404. */
    mcpOff?: boolean;
}

/**
 * Stubs `fetch` with every read the page makes, and the step-up ceremony's begin. A write is each
 * test's own route: it answers what that test is about.
 */
export function stubAccount({
    credentials = [PASSKEY_A, PASSKEY_B],
    remaining = 8,
    sessions = [SESSION_HERE, SESSION_OTHER],
    tokens = [TOKEN_A],
    grants = [GRANT_A],
    mcpOff = false,
}: AccountRoutes = {}): FetchStub {
    const stub = stubFetch()
        .on('GET', /^\/api\/auth\/credentials$/, () => credentials)
        .on('GET', /^\/api\/auth\/recovery-codes$/, () => ({ remaining, total: 10 }))
        .on('GET', /^\/api\/auth\/sessions$/, () => sessions)
        .on('POST', /^\/api\/auth\/step-up\/begin$/, {
            challengeId: 'challenge-1',
            assertionOptions: { challenge: 'Y2hhbGxlbmdl', allowCredentials: [] },
        });
    if (mcpOff) {
        stub
            .on('GET', /^\/api\/account\/mcp-tokens$/, () => problem(404, 'MCP is off.'))
            .on('GET', /^\/api\/account\/oauth-grants$/, () => problem(404, 'MCP is off.'));
    } else {
        stub
            .on('GET', /^\/api\/account\/mcp-tokens$/, () => tokens)
            .on('GET', /^\/api\/account\/oauth-grants$/, () => grants);
    }
    return stub;
}

/** The stub's routes for a passkey being added: begin, then complete. */
export function wireAddPasskey(stub: FetchStub): FetchStub {
    return stub
        .on('POST', /^\/api\/auth\/register\/begin$/, {
            challengeId: 'challenge-2',
            options: { challenge: 'Y2hhbGxlbmdl', rp: { name: 'Coffer' }, user: { id: 'dQ', name: 'user', displayName: 'User' }, pubKeyCredParams: [] },
        })
        .on('POST', /^\/api\/auth\/register\/complete$/, {
            id: 'c3', nickname: 'Second key', createdAt: '2026-12-26T00:00:00Z', lastUsedAt: null,
        });
}

function queryClient() {
    return new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
}

/** The desktop page, as its own tests draw it. */
export function renderDesktopAccount(search = '') {
    return renderIn(AccountSecurityPage, search);
}

/** The phone page, drawn in the same router. */
export function renderPhoneAccount(search = '') {
    return renderIn(AccountSecurityPhone, search);
}

/** Either layout through a component of the caller's choice (the dispatcher's tests). */
export function renderIn(component: () => ReactNode, search = '') {
    const client = queryClient();
    const root = createRootRoute();
    const securityRoute = createRoute({
        getParentRoute: () => root,
        path: '/account/security',
        component,
        validateSearch: (s: Record<string, unknown>): { recovered?: boolean } =>
            s.recovered === true || s.recovered === 'true' ? { recovered: true } : {},
    });
    const router = createRouter({
        routeTree: root.addChildren([securityRoute]),
        history: createMemoryHistory({ initialEntries: [`/account/security${search}`] }),
        context: { queryClient: client },
    });
    // The router scrolls to the top on a navigation; jsdom has no scroll.
    window.scrollTo = (() => {}) as typeof window.scrollTo;
    const rendered = render(
        <QueryClientProvider client={client}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <RouterProvider router={router as any} />
        </QueryClientProvider>,
    );
    return { ...rendered, queryClient: client, router };
}
