import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { stubFetch, type StubbedCall } from '@/lib/annotations/fetchStub';
import { DESKTOP, HANDSET, installScreen, type Screen } from '@/lib/layoutModeTestKit';

import {
    expectDesktopShell, expectPhoneFrame, renderPublicPage, resetLayoutPreference,
} from '../../publicPhoneTestKit';
import { LoginRouter } from '../LoginRouter';
import { RecoveryLoginRouter } from '../RecoveryLoginRouter';

/**
 * The sign-in pages' requests, desktop drawing against phone drawing (ADR-0135), mocked at `fetch`:
 * the method, the URL, the headers and the body of every request are equal, because both layouts
 * draw one card over one hook. No money is written here, so there is no amount to run the boundary
 * matrix over; the cases hold body equality alone. Every name is synthetic.
 */

vi.mock('@simplewebauthn/browser', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@simplewebauthn/browser')>()),
    startAuthentication: vi.fn(async () => ({ id: 'cred-1', rawId: 'cred-1', type: 'public-key', response: {} })),
}));

afterEach(() => {
    cleanup();
    resetLayoutPreference();
});

/** What a request is, for comparing two of them: everything the server would see. */
function wire(call: StubbedCall) {
    return {
        method: call.method,
        path: call.path,
        search: call.search.toString(),
        body: call.body,
        headers: Object.fromEntries([...call.headers.entries()].sort(([a], [b]) => a.localeCompare(b))),
    };
}

const SESSION = { userId: 'u1', username: 'user-a', sessionId: 's1', sessionExpiresAt: '2026-12-31T00:00:00Z' };
const ME = { id: 'u1', username: 'user-a', displayName: 'User A', isAdmin: false };

async function signInOn(device: Screen) {
    installScreen(device);
    const stub = stubFetch()
        .on('POST', /\/api\/auth\/login\/begin$/, { challengeId: 'challenge-1', options: { challenge: 'Y2hhbGxlbmdl' } })
        .on('POST', /\/api\/auth\/login\/complete$/, SESSION)
        .on('GET', /\/api\/auth\/me$/, ME);
    const { router } = renderPublicPage({ path: '/login', component: LoginRouter });
    const user = userEvent.setup();
    const username = await screen.findByLabelText('Username');
    if (device === HANDSET) expectPhoneFrame();
    else expectDesktopShell();

    await user.type(username, 'user-a');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    return stub.calls.map(wire);
}

async function recoverOn(device: Screen) {
    installScreen(device);
    const stub = stubFetch()
        .on('POST', /\/api\/auth\/login\/recovery$/, SESSION)
        .on('GET', /\/api\/auth\/me$/, ME);
    const { router } = renderPublicPage({
        path: '/login/recovery',
        component: RecoveryLoginRouter,
        routes: ['/', '/account/security'],
    });
    const user = userEvent.setup();
    const username = await screen.findByLabelText('Username');
    if (device === HANDSET) expectPhoneFrame();
    else expectDesktopShell();

    await user.type(username, 'user-a');
    await user.type(screen.getByLabelText('Recovery code'), 'ABCDE-FGHJK');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/account/security'));
    return { calls: stub.calls.map(wire), search: router.state.location.search };
}

describe('sign-in: the desktop drawing and the phone drawing send the same requests', () => {
    it('begins with {username} and completes with the challenge and the assertion', async () => {
        const desktop = await signInOn(DESKTOP);
        cleanup();
        vi.unstubAllGlobals();
        const phone = await signInOn(HANDSET);

        expect(phone).toEqual(desktop);
        const post = (calls: typeof desktop, tail: string) => calls.find((c) => c.method === 'POST' && c.path.endsWith(tail));
        expect(post(phone, '/login/begin')?.body).toEqual({ username: 'user-a' });
        expect(post(phone, '/login/complete')?.body).toEqual({
            challengeId: 'challenge-1',
            assertionResponse: { id: 'cred-1', rawId: 'cred-1', type: 'public-key', response: {} },
        });
    });
});

describe('recovery-code sign-in: the desktop drawing and the phone drawing send the same request', () => {
    it('sends {username, recoveryCode} and lands on Account security with ?recovered', async () => {
        const desktop = await recoverOn(DESKTOP);
        cleanup();
        vi.unstubAllGlobals();
        const phone = await recoverOn(HANDSET);

        expect(phone.calls).toEqual(desktop.calls);
        expect(phone.search).toEqual(desktop.search);
        expect(phone.search).toEqual({ recovered: true });
        const request = phone.calls.find((c) => c.method === 'POST');
        expect(request?.path).toBe('/api/auth/login/recovery');
        expect(request?.body).toEqual({ username: 'user-a', recoveryCode: 'ABCDE-FGHJK' });
    });
});
