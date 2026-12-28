import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    RouterProvider,
} from '@tanstack/react-router';

import { problem, stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';

import { InvitePage } from './InvitePage';

// InvitePage: the states of `/invite/$token` as they are today (ADR-0083), written before the form
// moved into a hook so the move changes none of them. The API is stubbed at fetch, so the page's own
// calls run as they do in the browser; the authenticator's answer is mocked (jsdom has no WebAuthn).
// Every name is synthetic.

vi.mock('@simplewebauthn/browser', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@simplewebauthn/browser')>()),
    startRegistration: vi.fn(async () => ({ id: 'cred-1', rawId: 'cred-1', type: 'public-key', response: {} })),
}));

const PREVIEW = { ledgerName: 'Ledger A', role: 'editor', grantsAdmin: false };
const ME = { id: 'u1', username: 'user-a', displayName: 'User A', isAdmin: false };

function renderInvite() {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = createRootRoute();
    const invite = createRoute({ getParentRoute: () => root, path: '/invite/$token', component: InvitePage });
    const hub = createRoute({ getParentRoute: () => root, path: '/', component: () => <main>ledger hub</main> });
    const router = createRouter({
        routeTree: root.addChildren([invite, hub]),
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

let stub: FetchStub;

afterEach(() => vi.unstubAllGlobals());

describe('InvitePage: checking and unavailable', () => {
    it('says it is checking while the invite is read', async () => {
        stub = stubFetch().on('GET', /\/api\/auth\/invite\/tok-1$/, new Promise(() => {}));
        renderInvite();
        expect(await screen.findByText('Checking your invite…')).toBeInTheDocument();
        expect(screen.queryByLabelText('Username')).toBeNull();
    });

    it('prints the server\'s sentence in an alert and how to get a fresh link', async () => {
        stub = stubFetch().on('GET', /\/api\/auth\/invite\/tok-1$/, problem(404, 'This invite has already been used.'));
        renderInvite();
        expect(await screen.findByRole('heading', { name: 'Invite unavailable' })).toBeInTheDocument();
        expect(screen.getByRole('alert')).toHaveTextContent('This invite has already been used.');
        expect(screen.getByText('Ask whoever invited you for a fresh link.')).toBeInTheDocument();
    });
});

describe('InvitePage: a signed-in visitor', () => {
    beforeEach(() => {
        stub = stubFetch()
            .on('GET', /\/api\/auth\/invite\/tok-1$/, PREVIEW)
            .on('GET', /\/api\/auth\/me$/, ME)
            .on('POST', /\/api\/auth\/invite\/tok-1\/accept$/, { ledgerId: 'l1', ledgerName: 'Ledger A' });
    });

    it('describes the invite and posts Accept, then goes to the hub', async () => {
        renderInvite();
        const user = userEvent.setup();
        expect(await screen.findByRole('heading', { name: 'Accept invite' })).toBeInTheDocument();
        expect(screen.getByText('You\'ve been invited to “Ledger A” as editor.')).toBeInTheDocument();
        expect(screen.getByText('You\'re signed in — accepting adds this to your current account.')).toBeInTheDocument();

        await user.click(screen.getByRole('button', { name: 'Accept invitation' }));

        expect(await screen.findByText('ledger hub')).toBeInTheDocument();
        const accepts = stub.callsTo('POST', /\/api\/auth\/invite\/tok-1\/accept$/);
        expect(accepts).toHaveLength(1);
        expect(accepts[0]!.body).toBeUndefined();
    });

    it('prints a refusal in an alert and stays on the page', async () => {
        stub.on('POST', /\/api\/auth\/invite\/tok-1\/accept$/, problem(409, 'You already have this access.'));
        renderInvite();
        const user = userEvent.setup();
        await user.click(await screen.findByRole('button', { name: 'Accept invitation' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('You already have this access.');
        expect(screen.queryByText('ledger hub')).toBeNull();
    });
});

describe('InvitePage: a new visitor', () => {
    beforeEach(() => {
        stub = stubFetch()
            .on('GET', /\/api\/auth\/invite\/tok-1$/, PREVIEW)
            .on('POST', /\/api\/auth\/invite\/tok-1\/begin$/, { challengeId: 'challenge-1', options: { challenge: 'Y2hhbGxlbmdl' } })
            .on('POST', /\/api\/auth\/invite\/tok-1\/complete$/, {
                userId: 'u2', username: 'user-b', recoveryCodes: ['ABCD-1234', 'EFGH-5678'], ledgerId: 'l1', ledgerName: 'Ledger A',
            });
    });

    it('describes the invite and offers the three fields, the passkey name seeded', async () => {
        renderInvite();
        expect(await screen.findByRole('heading', { name: 'Accept your invite' })).toBeInTheDocument();
        expect(screen.getByText('You\'ve been invited to “Ledger A” as editor.')).toBeInTheDocument();
        expect(screen.getByLabelText('Username')).toHaveValue('');
        expect(screen.getByLabelText('Display name')).toHaveValue('');
        expect(screen.getByLabelText('Passkey name')).toHaveValue('This device');
        expect(screen.getByRole('button', { name: 'Create account' })).toBeDisabled();
    });

    it('says why a username is refused as it is typed, and keeps Create off', async () => {
        renderInvite();
        const user = userEvent.setup();
        const username = await screen.findByLabelText('Username');
        // Before anything is typed the hint stands, not an error.
        expect(screen.getByText(/An email address or a handle/)).toBeInTheDocument();
        await user.type(username, 'ab');
        expect(await screen.findByRole('alert')).toHaveTextContent('Username must be at least 3 characters.');
        expect(username).toHaveAttribute('aria-invalid', 'true');
        await user.type(screen.getByLabelText('Display name'), 'User B');
        expect(screen.getByRole('button', { name: 'Create account' })).toBeDisabled();

        await user.type(username, 'c');
        expect(screen.queryByRole('alert')).toBeNull();
        expect(screen.getByRole('button', { name: 'Create account' })).toBeEnabled();
    });

    it('keeps Create off until a display name is typed', async () => {
        renderInvite();
        const user = userEvent.setup();
        await user.type(await screen.findByLabelText('Username'), 'user-b');
        expect(screen.getByRole('button', { name: 'Create account' })).toBeDisabled();
        await user.type(screen.getByLabelText('Display name'), '   ');
        expect(screen.getByRole('button', { name: 'Create account' })).toBeDisabled();
        await user.type(screen.getByLabelText('Display name'), 'User B');
        expect(screen.getByRole('button', { name: 'Create account' })).toBeEnabled();
    });

    it('sends the trimmed username, display name and passkey name, begin then complete', async () => {
        renderInvite();
        const user = userEvent.setup();
        await user.type(await screen.findByLabelText('Username'), '  user-b  ');
        await user.type(screen.getByLabelText('Display name'), '  User B ');
        const nickname = screen.getByLabelText('Passkey name');
        await user.clear(nickname);
        await user.type(nickname, ' Key B ');
        await user.click(screen.getByRole('button', { name: 'Create account' }));

        await screen.findByRole('heading', { name: 'Save your recovery codes' });
        const begin = stub.callsTo('POST', /\/api\/auth\/invite\/tok-1\/begin$/);
        const complete = stub.callsTo('POST', /\/api\/auth\/invite\/tok-1\/complete$/);
        expect(begin).toHaveLength(1);
        expect(begin[0]!.body).toEqual({ username: 'user-b', displayName: 'User B' });
        expect(complete).toHaveLength(1);
        expect(complete[0]!.body).toMatchObject({ challengeId: 'challenge-1', credentialNickname: 'Key B' });
    });

    it('sends "This device" when the passkey name is emptied', async () => {
        renderInvite();
        const user = userEvent.setup();
        await user.type(await screen.findByLabelText('Username'), 'user-b');
        await user.type(screen.getByLabelText('Display name'), 'User B');
        await user.clear(screen.getByLabelText('Passkey name'));
        await user.click(screen.getByRole('button', { name: 'Create account' }));
        await screen.findByRole('heading', { name: 'Save your recovery codes' });
        expect(stub.callsTo('POST', /\/complete$/)[0]!.body).toMatchObject({ credentialNickname: 'This device' });
    });

    it('labels the button in two stages: Creating account, then Tap your authenticator', async () => {
        // The authenticator's prompt is held open, so the second stage can be read.
        const browser = await import('@simplewebauthn/browser');
        let finish: (value: never) => void = () => {};
        vi.mocked(browser.startRegistration).mockImplementationOnce(
            () => new Promise((resolve) => { finish = resolve as never; }),
        );
        let release: (value: unknown) => void = () => {};
        stub.on('POST', /\/api\/auth\/invite\/tok-1\/begin$/, new Promise((resolve) => { release = resolve; }));

        renderInvite();
        const user = userEvent.setup();
        await user.type(await screen.findByLabelText('Username'), 'user-b');
        await user.type(screen.getByLabelText('Display name'), 'User B');
        await user.click(screen.getByRole('button', { name: 'Create account' }));

        const busy = await screen.findByRole('button', { name: /creating account/i });
        expect(busy).toHaveAttribute('aria-busy', 'true');
        // Only the stage in force is the button's accessible name; the other is laid out, hidden.
        expect(screen.queryByRole('button', { name: /tap your authenticator/i })).toBeNull();

        release({ challengeId: 'challenge-1', options: { challenge: 'Y2hhbGxlbmdl' } });
        await waitFor(() => expect(screen.getByRole('button', { name: /tap your authenticator/i })).toBeInTheDocument());
        finish({} as never);
    });

    it('prints a refusal in an alert and gives Create back', async () => {
        stub.on('POST', /\/api\/auth\/invite\/tok-1\/begin$/, problem(409, 'That username is taken.'));
        renderInvite();
        const user = userEvent.setup();
        await user.type(await screen.findByLabelText('Username'), 'user-b');
        await user.type(screen.getByLabelText('Display name'), 'User B');
        await user.click(screen.getByRole('button', { name: 'Create account' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('That username is taken.');
        expect(screen.getByRole('button', { name: 'Create account' })).toBeEnabled();
    });

    it('shows the recovery codes once redeemed, and Continue goes to the hub after the acknowledgement', async () => {
        renderInvite();
        const user = userEvent.setup();
        await user.type(await screen.findByLabelText('Username'), 'user-b');
        await user.type(screen.getByLabelText('Display name'), 'User B');
        await user.click(screen.getByRole('button', { name: 'Create account' }));

        expect(await screen.findByRole('heading', { name: 'Save your recovery codes' })).toBeInTheDocument();
        expect(screen.getByText('ABCD-1234')).toBeInTheDocument();
        expect(screen.getByText('EFGH-5678')).toBeInTheDocument();
        // The form is gone.
        expect(screen.queryByLabelText('Username')).toBeNull();

        const proceed = screen.getByRole('button', { name: /continue/i });
        expect(proceed).toBeDisabled();
        await user.click(screen.getByRole('checkbox'));
        await user.click(proceed);
        expect(await screen.findByText('ledger hub')).toBeInTheDocument();
    });
});
