import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { stubFetch, type StubbedCall } from '@/lib/annotations/fetchStub';
import { DESKTOP, HANDSET, installScreen, type Screen } from '@/lib/layoutModeTestKit';

import {
    expectDesktopShell, expectPhoneFrame, renderPublicPage, resetLayoutPreference,
} from '../../publicPhoneTestKit';
import { InviteRouter } from '../InviteRouter';

/**
 * An invite's requests, desktop drawing against phone drawing (ADR-0135), mocked at `fetch`: the
 * method, the URL, the headers and the body of every request are equal, because both layouts draw
 * one set of cards over the same hooks. No money is written here, so there is no amount to run the
 * boundary matrix over; the cases hold body equality alone. Every name is synthetic.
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

const PREVIEW = { ledgerName: 'Ledger A', role: 'editor', grantsAdmin: false };

async function redeemOn(device: Screen) {
    installScreen(device);
    const stub = stubFetch()
        .on('GET', /\/api\/auth\/invite\/tok-1$/, PREVIEW)
        .on('POST', /\/api\/auth\/invite\/tok-1\/begin$/, { challengeId: 'challenge-1', options: { challenge: 'Y2hhbGxlbmdl' } })
        .on('POST', /\/api\/auth\/invite\/tok-1\/complete$/, {
            userId: 'u2', username: 'user-b', recoveryCodes: ['ABCDE-12345'], ledgerId: null, ledgerName: null,
        });
    renderPublicPage({ path: '/invite/tok-1', pattern: '/invite/$token', component: InviteRouter });
    const user = userEvent.setup();
    const username = await screen.findByLabelText('Username');
    if (device === HANDSET) expectPhoneFrame();
    else expectDesktopShell();

    await user.type(username, ' user-b ');
    await user.type(screen.getByLabelText('Display name'), ' User B ');
    await user.clear(screen.getByLabelText('Passkey name'));
    await user.type(screen.getByLabelText('Passkey name'), ' Phone B ');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    await screen.findByRole('heading', { name: 'Save your recovery codes' });
    return stub.calls.map(wire);
}

async function acceptOn(device: Screen) {
    installScreen(device);
    const stub = stubFetch()
        .on('GET', /\/api\/auth\/invite\/tok-1$/, PREVIEW)
        .on('GET', /\/api\/auth\/me$/, { id: 'u1', username: 'user-a', displayName: 'User A', isAdmin: false })
        .on('GET', /\/api\/ledgers$/, [])
        .on('POST', /\/api\/auth\/invite\/tok-1\/accept$/, { ledgerId: 'ledger-a', ledgerName: 'Ledger A' });
    const { router } = renderPublicPage({ path: '/invite/tok-1', pattern: '/invite/$token', component: InviteRouter });
    const accept = await screen.findByRole('button', { name: 'Accept invitation' });
    if (device === HANDSET) expectPhoneFrame();
    else expectDesktopShell();

    await userEvent.click(accept);
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    return stub.calls.map(wire);
}

describe('an invite: the desktop drawing and the phone drawing send the same requests', () => {
    it('redeems with the trimmed names: begin {username, displayName}, complete with the nickname and attestation', async () => {
        const desktop = await redeemOn(DESKTOP);
        cleanup();
        vi.unstubAllGlobals();
        const phone = await redeemOn(HANDSET);

        expect(phone).toEqual(desktop);
        const post = (tail: string) => phone.find((c) => c.method === 'POST' && c.path.endsWith(tail));
        expect(post('/begin')?.body).toEqual({ username: 'user-b', displayName: 'User B' });
        expect(post('/complete')?.body).toEqual({
            challengeId: 'challenge-1',
            credentialNickname: 'Phone B',
            attestationResponse: { id: 'cred-1', rawId: 'cred-1', type: 'public-key', response: {} },
        });
    });

    it('accepts with one POST and no body', async () => {
        const desktop = await acceptOn(DESKTOP);
        cleanup();
        vi.unstubAllGlobals();
        const phone = await acceptOn(HANDSET);

        expect(phone).toEqual(desktop);
        const accepts = phone.filter((c) => c.method === 'POST');
        expect(accepts).toHaveLength(1);
        expect(accepts[0]?.path).toBe('/api/auth/invite/tok-1/accept');
        expect(accepts[0]?.body).toBeUndefined();
    });
});
