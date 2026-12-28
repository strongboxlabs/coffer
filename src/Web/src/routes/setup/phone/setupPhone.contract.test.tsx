import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { stubFetch, type StubbedCall } from '@/lib/annotations/fetchStub';
import { DESKTOP, HANDSET, installScreen, type Screen } from '@/lib/layoutModeTestKit';

import {
    expectDesktopShell, expectPhoneFrame, renderPublicPage, resetLayoutPreference,
} from '../../publicPhoneTestKit';
import { SetupRouter } from '../SetupRouter';

/**
 * First-run setup's requests, desktop drawing against phone drawing (ADR-0135), mocked at `fetch`:
 * the method, the URL, the headers and the body of every request are equal, because both layouts
 * draw one set of cards over one hook. No money is written here, so there is no amount to run the
 * boundary matrix over; the case holds body equality alone. Every name is synthetic.
 */

vi.mock('@simplewebauthn/browser', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@simplewebauthn/browser')>()),
    startRegistration: vi.fn(async () => ({ id: 'cred-1', rawId: 'cred-1', type: 'public-key', response: {} })),
}));

afterEach(() => {
    cleanup();
    resetLayoutPreference();
});

function wire(call: StubbedCall) {
    return {
        method: call.method,
        path: call.path,
        search: call.search.toString(),
        body: call.body,
        headers: Object.fromEntries([...call.headers.entries()].sort(([a], [b]) => a.localeCompare(b))),
    };
}

const RESULT = {
    userId: 'u1', username: 'user-a', sessionId: 's1', sessionExpiresAt: '2026-12-31T00:00:00Z',
    masterKeyBase64: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=', recoveryCodes: ['ABCDE-12345'],
};

async function setUpOn(device: Screen) {
    installScreen(device);
    const stub = stubFetch()
        .on('GET', /\/api\/auth\/setup\/tok-1\/info$/, { restorePartSizeBytes: 1000 })
        .on('POST', /\/api\/auth\/setup\/tok-1\/begin$/, { challengeId: 'challenge-1', options: { challenge: 'Y2hhbGxlbmdl' } })
        .on('POST', /\/api\/auth\/setup\/tok-1\/complete$/, RESULT)
        .on('GET', /\/api\/auth\/me$/, { id: 'u1', username: 'user-a', displayName: 'User A', isAdmin: false });
    renderPublicPage({ path: '/setup/tok-1', pattern: '/setup/$token', component: SetupRouter });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /set up a new install/i }));
    if (device === HANDSET) expectPhoneFrame();
    else expectDesktopShell();

    await user.type(await screen.findByLabelText('Username'), '  user-a ');
    await user.type(screen.getByLabelText('Display name'), ' User A ');
    await user.type(screen.getByLabelText('Passkey label'), ' Phone A ');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    await screen.findByRole('heading', { name: 'Save your recovery codes' });
    return stub.calls.map(wire);
}

describe('first-run setup: the desktop drawing and the phone drawing send the same requests', () => {
    it('reads the link, begins with the trimmed names and completes with the challenge, the nickname and the attestation', async () => {
        const desktop = await setUpOn(DESKTOP);
        cleanup();
        vi.unstubAllGlobals();
        const phone = await setUpOn(HANDSET);

        expect(phone).toEqual(desktop);
        const post = (tail: string) => phone.find((c) => c.method === 'POST' && c.path.endsWith(tail));
        expect(post('/begin')?.body).toEqual({ username: 'user-a', displayName: 'User A' });
        expect(post('/complete')?.body).toEqual({
            challengeId: 'challenge-1',
            credentialNickname: 'Phone A',
            attestationResponse: { id: 'cred-1', rawId: 'cred-1', type: 'public-key', response: {} },
        });
    });
});
