import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    RouterProvider,
} from '@tanstack/react-router';

import { LoginPage } from './login/LoginPage';
import { RecoveryLoginPage } from './login/RecoveryLoginPage';
import { SetupPage } from './setup/SetupPage';
import { InvitePage } from './invite/InvitePage';
import { ConsentPage } from './oauth/ConsentPage';
import { ApiError } from '@/lib/api';
import * as apiModule from '@/lib/api';
import * as authModule from '@/lib/auth';
import * as mcpModule from '@/lib/api/mcp';
import { problem, stubFetch } from '@/lib/annotations/fetchStub';

// The desktop drawing of every public page keeps the card it has and the shell around it: the
// same `<main>` classes, the brand mark, the Panel and its body. The pages are being split into a
// shell and shell-free card bodies that the phone frame mounts as well (ADR-0135), and this
// suite holds the desktop's side of that split: the shell's classes and the card's own first
// level, state by state. Every name is synthetic.

vi.mock('@simplewebauthn/browser', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@simplewebauthn/browser')>()),
    startRegistration: vi.fn(async () => ({ id: 'cred-1', rawId: 'cred-1', type: 'public-key', response: {} })),
}));

const CENTRED = 'mx-auto flex min-h-dvh max-w-md flex-col justify-center px-6 py-12';
const WIDE = 'mx-auto max-w-xl px-6 py-12';
const BRAND = 'mb-6 flex items-center gap-2';
const PANEL = 'bg-surface border border-border shadow-[0_1px_2px_rgba(15,23,42,0.025)]';

interface Shape {
    main: string;
    body: string;
    /** The tags of the card body's children, in order. */
    children: string[];
}

/** The shell and the card's first level, read from the page's one `<main>`. */
function shapeOf(): Shape & { brand: string; panel: string } {
    const mains = document.querySelectorAll('main');
    expect(mains).toHaveLength(1);
    const main = mains[0]!;
    const [brand, panel] = Array.from(main.children);
    expect(main.children).toHaveLength(2);
    const body = panel!.firstElementChild!;
    return {
        main: main.className,
        brand: brand!.className,
        panel: panel!.className,
        body: body.className,
        children: Array.from(body.children).map((child) => child.tagName.toLowerCase()),
    };
}

function shape(main: string, body: string, children: string[]) {
    return { main, brand: BRAND, panel: PANEL, body, children };
}

function mount(path: string, pattern: string, component: () => React.ReactElement | null) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = createRootRoute();
    const route = createRoute({ getParentRoute: () => root, path: pattern, component });
    const hub = createRoute({ getParentRoute: () => root, path: '/', component: () => <div>hub</div> });
    const router = createRouter({
        routeTree: root.addChildren([route, hub]),
        history: createMemoryHistory({ initialEntries: [path] }),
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
    vi.restoreAllMocks();
    sessionStorage.clear();
});
afterEach(() => {
    vi.unstubAllGlobals();
    window.history.replaceState({}, '', '/');
});

describe('sign-in pages', () => {
    it('Sign in', async () => {
        mount('/login', '/login', LoginPage);
        await screen.findByLabelText('Username');
        expect(shapeOf()).toEqual(shape(CENTRED, 'p-4 space-y-5', ['header', 'form', 'button']));
    });

    it('Recovery-code sign in', async () => {
        mount('/login/recovery', '/login/recovery', RecoveryLoginPage);
        await screen.findByLabelText('Recovery code');
        expect(shapeOf()).toEqual(shape(CENTRED, 'p-4 space-y-5', ['header', 'form', 'button']));
    });
});

describe('first-run setup', () => {
    const RESULT = {
        userId: 'u1', username: 'user-a', sessionId: 's1', sessionExpiresAt: '2026-12-31T00:00:00Z',
        masterKeyBase64: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=', recoveryCodes: ['ABCD-1234'],
    };

    it('while the link is verified', async () => {
        vi.spyOn(authModule, 'fetchSetupInfo').mockReturnValue(new Promise(() => {}));
        mount('/setup/tok', '/setup/$token', SetupPage);
        await screen.findByText('Verifying setup link…');
        expect(shapeOf()).toEqual(shape(CENTRED, 'p-4', ['p']));
    });

    it('when the link is unavailable', async () => {
        vi.spyOn(authModule, 'fetchSetupInfo').mockRejectedValue(new ApiError(404, 'Gone.'));
        mount('/setup/tok', '/setup/$token', SetupPage);
        await screen.findByText('Setup link unavailable');
        expect(shapeOf()).toEqual(shape(CENTRED, 'p-4 space-y-3', ['h1', 'p', 'p']));
    });

    it('the chooser, the form and the result', async () => {
        vi.spyOn(authModule, 'fetchSetupInfo').mockResolvedValue({ restorePartSizeBytes: 1000 });
        vi.spyOn(authModule, 'performSetup').mockResolvedValue(RESULT);
        mount('/setup/tok', '/setup/$token', SetupPage);
        const user = userEvent.setup();

        await screen.findByText('Welcome to Coffer');
        expect(shapeOf()).toEqual(shape(CENTRED, 'p-4 space-y-5', ['header', 'div']));

        await user.click(screen.getByRole('button', { name: /set up a new install/i }));
        await user.type(await screen.findByLabelText(/username/i), 'user-a');
        expect(shapeOf()).toEqual(shape(CENTRED, 'p-4 space-y-5', ['header', 'form']));

        await user.type(screen.getByLabelText(/display name/i), 'User A');
        await user.type(screen.getByLabelText(/passkey label/i), 'Key A');
        await user.click(screen.getByRole('button', { name: /create account/i }));
        await screen.findByText(/save your recovery codes/i);
        // The result is the page itself: wider, not centred.
        expect(shapeOf()).toEqual(shape(WIDE, 'p-4 space-y-6', ['header', 'section']));

        await user.click(screen.getByRole('checkbox'));
        await user.click(screen.getByRole('button', { name: /continue/i }));
        await screen.findByText(/you're set up/i);
        expect(shapeOf()).toEqual(shape(WIDE, 'p-4 space-y-6', ['header', 'section']));
    });
});

describe('invite', () => {
    const PREVIEW = { ledgerName: 'Ledger A', role: 'editor', grantsAdmin: false };

    it('while it is checked', async () => {
        stubFetch().on('GET', /\/api\/auth\/invite\/tok-1$/, new Promise(() => {}));
        mount('/invite/tok-1', '/invite/$token', InvitePage);
        await screen.findByText('Checking your invite…');
        expect(shapeOf()).toEqual(shape(CENTRED, 'p-4', ['p']));
    });

    it('when it is unavailable', async () => {
        stubFetch().on('GET', /\/api\/auth\/invite\/tok-1$/, problem(404, 'Used.'));
        mount('/invite/tok-1', '/invite/$token', InvitePage);
        await screen.findByText('Invite unavailable');
        expect(shapeOf()).toEqual(shape(CENTRED, 'p-4 space-y-3', ['h1', 'p', 'p']));
    });

    it('for a signed-in visitor', async () => {
        stubFetch()
            .on('GET', /\/api\/auth\/invite\/tok-1$/, PREVIEW)
            .on('GET', /\/api\/auth\/me$/, { id: 'u1', username: 'user-a', displayName: 'User A', isAdmin: false });
        mount('/invite/tok-1', '/invite/$token', InvitePage);
        await screen.findByRole('heading', { name: 'Accept invite' });
        // The signed-in line (ADR-0135, the invite names the account it joins) is tested in InvitePage.signedInAs.test.tsx; this test checks the card's other parts.
        expect(shapeOf().main).toBe(CENTRED);
        expect(shapeOf().body).toBe('p-4 space-y-4');
        expect(shapeOf().children.slice(-1)).toEqual(['button']);
    });

    it('for a new visitor, the form and the codes', async () => {
        stubFetch()
            .on('GET', /\/api\/auth\/invite\/tok-1$/, PREVIEW)
            .on('POST', /\/begin$/, { challengeId: 'challenge-1', options: { challenge: 'Y2hhbGxlbmdl' } })
            .on('POST', /\/complete$/, {
                userId: 'u2', username: 'user-b', recoveryCodes: ['ABCD-1234'], ledgerId: null, ledgerName: null,
            });
        mount('/invite/tok-1', '/invite/$token', InvitePage);
        const user = userEvent.setup();
        await screen.findByRole('heading', { name: 'Accept your invite' });
        expect(shapeOf()).toEqual(shape(CENTRED, 'p-4 space-y-4', ['div', 'form']));

        await user.type(screen.getByLabelText('Username'), 'user-b');
        await user.type(screen.getByLabelText('Display name'), 'User B');
        await user.click(screen.getByRole('button', { name: 'Create account' }));
        await screen.findByRole('heading', { name: 'Save your recovery codes' });
        expect(shapeOf()).toEqual(shape(CENTRED, 'p-4', ['section']));
    });
});

describe('the OAuth consent page', () => {
    beforeEach(() => {
        vi.spyOn(apiModule, 'fetchCurrentUser').mockResolvedValue({
            id: 'u1', username: 'user-a', displayName: 'User A', isAdmin: false,
        });
    });

    function renderConsent(query: string) {
        window.history.replaceState({}, '', `/oauth/consent${query}`);
        return render(
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                <ConsentPage />
            </QueryClientProvider>,
        );
    }

    it('when the approval has expired', async () => {
        renderConsent('?client_id=c1');
        await screen.findByText('This approval has expired');
        expect(shapeOf()).toEqual(shape(CENTRED, 'p-4 space-y-5', ['header']));
    });

    it('while the request is read, and with the request', async () => {
        vi.spyOn(mcpModule, 'fetchOAuthConsentInfo').mockResolvedValue({
            clientId: 'abc123', clientName: 'App A', redirectUri: 'http://localhost:35535/cb',
            redirectHost: 'localhost:35535', scopes: ['coffer.read'],
        });
        renderConsent('?client_id=c1&consent_ticket=t1');
        expect(shapeOf()).toEqual(shape(CENTRED, 'p-4 space-y-5', ['p']));
        await screen.findByText(/Connect App A to Coffer\?/);
        expect(shapeOf()).toEqual(shape(CENTRED, 'p-4 space-y-5', ['header', 'div', 'dl', 'div']));
    });
});
