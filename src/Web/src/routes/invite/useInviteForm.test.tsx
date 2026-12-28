import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';
import { QueryClient } from '@tanstack/react-query';

import * as authModule from '@/lib/auth';
import type { InviteCompleteResponse } from '@/lib/auth';
import { problem, stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';

import { renderHookInRouter } from '../publicHookTestKit';
import { useAcceptInvite, useInviteForm, useInviteLookup } from './useInviteForm';

// The invite's state, driven without a screen (ADR-0083): what the link says, the accept, the create
// form's validity and ceremony, the two-stage label, the codes, and when the layout is held. The
// desktop's page and the phone's frame draw these. Every name is synthetic; no money is written.

const held = vi.hoisted(() => ({ args: [] as boolean[] }));
vi.mock('@/lib/layoutMode', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/lib/layoutMode')>()),
    useLayoutHold: (active = true) => { held.args.push(active); },
}));

const TOKEN = 'tok-1';
const RESULT: InviteCompleteResponse = {
    userId: 'u2', username: 'user-b', recoveryCodes: ['ABCD-1234'], ledgerId: 'l1', ledgerName: 'Ledger A',
};
const lastHold = () => held.args[held.args.length - 1];
const mount = (client?: QueryClient) =>
    renderHookInRouter(() => useInviteForm(TOKEN), { path: '/invite/x', routes: ['/invite/x', '/'], client });
type Mounted = Awaited<ReturnType<typeof mount>>;
const fill = (hook: Mounted, username = 'user-b', displayName = 'User B') => {
    act(() => hook.current.setUsername(username));
    act(() => hook.current.setDisplayName(displayName));
};
const submit = (hook: Mounted) => act(async () => hook.current.submit({ preventDefault: () => {} } as never));

let stub: FetchStub;

beforeEach(() => {
    held.args = [];
    vi.restoreAllMocks();
});
afterEach(() => vi.unstubAllGlobals());

describe('useInviteLookup', () => {
    it('reads the preview, and takes a refused read of the current user as "not signed in"', async () => {
        stubFetch().on('GET', /\/api\/auth\/invite\/tok-1$/, { ledgerName: 'Ledger A', role: 'editor', grantsAdmin: false });
        const hook = await renderHookInRouter(() => useInviteLookup(TOKEN));
        await waitFor(() => expect(hook.current.previewQuery.data).toEqual({
            ledgerName: 'Ledger A', role: 'editor', grantsAdmin: false,
        }));
        await waitFor(() => expect(hook.current.meQuery.isPending).toBe(false));
        expect(hook.current.meQuery.data).toBeUndefined();
    });

    it('reads a signed-in user, and a refused invite as an error, once', async () => {
        stub = stubFetch()
            .on('GET', /\/api\/auth\/invite\/tok-1$/, problem(404, 'Used.'))
            .on('GET', /\/api\/auth\/me$/, { id: 'u1', username: 'user-a', displayName: 'User A', isAdmin: false });
        const hook = await renderHookInRouter(() => useInviteLookup(TOKEN));
        await waitFor(() => expect(hook.current.previewQuery.isError).toBe(true));
        expect(hook.current.meQuery.data?.username).toBe('user-a');
        expect(stub.callsTo('GET', /\/api\/auth\/invite\/tok-1$/)).toHaveLength(1);
    });
});

describe('useAcceptInvite', () => {
    it('posts the accept, reads the lists again and goes to the hub', async () => {
        stub = stubFetch().on('POST', /\/api\/auth\/invite\/tok-1\/accept$/, { ledgerId: 'l1', ledgerName: 'Ledger A' });
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const invalidate = vi.spyOn(client, 'invalidateQueries');
        const hook = await renderHookInRouter(() => useAcceptInvite(TOKEN), {
            path: '/invite/x', routes: ['/invite/x', '/'], client,
        });
        expect(hook.current.error).toBeNull();

        await act(async () => hook.current.accept());

        await screen.findByText('at /');
        expect(stub.callsTo('POST', /\/accept$/)).toHaveLength(1);
        expect(invalidate).toHaveBeenCalledWith({ queryKey: ['ledgers'] });
        expect(invalidate).toHaveBeenCalledWith({ queryKey: ['me'] });
    });

    it('prints a refusal and stays', async () => {
        stubFetch().on('POST', /\/accept$/, problem(409, 'You already have this access.'));
        const hook = await renderHookInRouter(() => useAcceptInvite(TOKEN), { path: '/invite/x', routes: ['/invite/x', '/'] });
        await act(async () => hook.current.accept());
        await waitFor(() => expect(hook.current.error).toBe('You already have this access.'));
        expect(hook.current.isPending).toBe(false);
    });
});

describe('useInviteForm: validity', () => {
    it('starts with the passkey name seeded, Create off and no complaint', async () => {
        const hook = await mount();
        expect(hook.current.nickname).toBe('This device');
        expect(hook.current.submitDisabled).toBe(true);
        expect(hook.current.usernameError).toBeNull();
        expect(hook.current.error).toBeNull();
    });

    it('says why a username is refused once there is text to refuse, with setup\'s words', async () => {
        const hook = await mount();
        act(() => hook.current.setUsername('ab'));
        expect(hook.current.usernameError).toBe('Username must be at least 3 characters.');
        expect(hook.current.submitDisabled).toBe(true);
        act(() => hook.current.setUsername('user-b'));
        expect(hook.current.usernameError).toBeNull();
        act(() => hook.current.setUsername(''));
        expect(hook.current.usernameError).toBeNull();
        expect(hook.current.submitDisabled).toBe(true);
    });

    it('keeps Create off until the display name has a character, and the passkey name is optional', async () => {
        const hook = await mount();
        act(() => hook.current.setUsername('user-b'));
        expect(hook.current.submitDisabled).toBe(true);
        act(() => hook.current.setDisplayName('   '));
        expect(hook.current.submitDisabled).toBe(true);
        act(() => hook.current.setDisplayName('User B'));
        expect(hook.current.submitDisabled).toBe(false);
        act(() => hook.current.setNickname(''));
        expect(hook.current.submitDisabled).toBe(false);
    });
});

describe('useInviteForm: the ceremony', () => {
    it('sends the trimmed fields, and "This device" for an emptied passkey name', async () => {
        const redeem = vi.spyOn(authModule, 'performInviteRedeem').mockResolvedValue(RESULT);
        const hook = await mount();
        fill(hook, '  user-b ', ' User B ');
        act(() => hook.current.setNickname('   '));
        await submit(hook);

        await waitFor(() => expect(hook.current.result).toEqual(RESULT));
        expect(redeem.mock.calls[0]![0]).toMatchObject({
            token: TOKEN, username: 'user-b', displayName: 'User B', credentialNickname: 'This device',
        });

        act(() => hook.current.setNickname(' Key B '));
        redeem.mockClear();
        await submit(hook);
        await waitFor(() => expect(redeem).toHaveBeenCalledTimes(1));
        expect(redeem.mock.calls[0]![0]).toMatchObject({ credentialNickname: 'Key B' });
    });

    it('reads the second stage from the ceremony starting, and drops it when the request settles', async () => {
        let finish: (value: InviteCompleteResponse) => void = () => {};
        vi.spyOn(authModule, 'performInviteRedeem').mockImplementation((input) => {
            input.onCeremonyStart?.();
            return new Promise((resolve) => { finish = resolve; });
        });
        const hook = await mount();
        fill(hook);
        expect(hook.current.ceremonyStarted).toBe(false);
        await submit(hook);

        await waitFor(() => expect(hook.current.ceremonyStarted).toBe(true));
        expect(hook.current.isPending).toBe(true);
        expect(hook.current.stageLabels).toEqual({
            first: 'Creating account…',
            second: 'Tap your authenticator…',
        });

        await act(async () => finish(RESULT));
        await waitFor(() => expect(hook.current.ceremonyStarted).toBe(false));
    });

    it('prints a refusal, gives the form back, and shows no result', async () => {
        vi.spyOn(authModule, 'performInviteRedeem').mockRejectedValue(new Error('That username is taken.'));
        const hook = await mount();
        fill(hook);
        await submit(hook);
        await waitFor(() => expect(hook.current.error).toBe('That username is taken.'));
        expect(hook.current.isPending).toBe(false);
        expect(hook.current.result).toBeNull();
    });

    it('finish reads the lists again and goes to the hub', async () => {
        vi.spyOn(authModule, 'performInviteRedeem').mockResolvedValue(RESULT);
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const invalidate = vi.spyOn(client, 'invalidateQueries');
        const hook = await mount(client);
        fill(hook);
        await submit(hook);
        await waitFor(() => expect(hook.current.result).toEqual(RESULT));

        await act(async () => { hook.current.finish(); });

        await screen.findByText('at /');
        expect(invalidate).toHaveBeenCalledWith({ queryKey: ['ledgers'] });
        expect(invalidate).toHaveBeenCalledWith({ queryKey: ['me'] });
    });
});

describe('useInviteForm: the layout hold', () => {
    it('is off with the form as it started and idle', async () => {
        await mount();
        expect(lastHold()).toBe(false);
    });

    it.each(['username', 'display name', 'passkey name'])('is on once the %s is changed', async (field) => {
        const hook = await mount();
        act(() => {
            if (field === 'username') hook.current.setUsername('u');
            if (field === 'display name') hook.current.setDisplayName('U');
            if (field === 'passkey name') hook.current.setNickname('Key B');
        });
        expect(lastHold()).toBe(true);
    });

    it('is off again when the fields are put back as they started', async () => {
        const hook = await mount();
        act(() => hook.current.setUsername('u'));
        act(() => hook.current.setUsername(''));
        act(() => hook.current.setNickname('Key B'));
        act(() => hook.current.setNickname('This device'));
        expect(lastHold()).toBe(false);
    });

    it('is on while the ceremony is in flight and while the codes are shown, even with the fields emptied', async () => {
        let finish: (value: InviteCompleteResponse) => void = () => {};
        vi.spyOn(authModule, 'performInviteRedeem').mockImplementation(
            () => new Promise((resolve) => { finish = resolve; }),
        );
        const hook = await mount();
        fill(hook);
        await submit(hook);
        await waitFor(() => expect(hook.current.isPending).toBe(true));
        expect(lastHold()).toBe(true);

        await act(async () => finish(RESULT));
        await waitFor(() => expect(hook.current.result).not.toBeNull());
        act(() => hook.current.setUsername(''));
        act(() => hook.current.setDisplayName(''));
        expect(lastHold()).toBe(true);
    });
});
