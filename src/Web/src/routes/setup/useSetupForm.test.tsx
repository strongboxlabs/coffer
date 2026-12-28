import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';
import { QueryClient } from '@tanstack/react-query';

import { ApiError } from '@/lib/api';
import * as authModule from '@/lib/auth';
import type { SetupCompleteResponse } from '@/lib/auth';

import { renderHookInRouter } from '../publicHookTestKit';
import { useSetupForm, useSetupInfo } from './useSetupForm';

// The first-run create form's state, driven without a screen (ADR-0088): validity, what a submit
// sends, the two-stage label, the result, and when the layout is held. The desktop's page and the
// phone's frame draw this one model. Every name is synthetic; no money is written.

const held = vi.hoisted(() => ({ args: [] as boolean[] }));
vi.mock('@/lib/layoutMode', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/lib/layoutMode')>()),
    useLayoutHold: (active = true) => { held.args.push(active); },
}));

const TOKEN = 'tok-1';
const RESULT: SetupCompleteResponse = {
    userId: 'u1', username: 'user-a', sessionId: 's1', sessionExpiresAt: '2026-12-31T00:00:00Z',
    masterKeyBase64: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=', recoveryCodes: ['ABCD-1234'],
};
const lastHold = () => held.args[held.args.length - 1];
const mount = () => renderHookInRouter(() => useSetupForm(TOKEN), { path: '/setup/x', routes: ['/setup/x', '/'] });
type Mounted = Awaited<ReturnType<typeof mount>>;
const fill = (hook: Mounted, username = 'user-a', displayName = 'User A', nickname = 'Key A') => {
    act(() => hook.current.setUsername(username));
    act(() => hook.current.setDisplayName(displayName));
    act(() => hook.current.setCredentialNickname(nickname));
};
const submit = (hook: Mounted) => act(async () => hook.current.submit({ preventDefault: () => {} } as never));

beforeEach(() => {
    held.args = [];
    vi.restoreAllMocks();
});

describe('useSetupForm: validity', () => {
    it('starts with Create off and no complaint about an empty field', async () => {
        const hook = await mount();
        expect(hook.current.submitDisabled).toBe(true);
        expect(hook.current.usernameError).toBeNull();
        expect(hook.current.setupError).toBeNull();
    });

    it('says why a username is refused once there is text to refuse, and not before', async () => {
        const hook = await mount();
        act(() => hook.current.setUsername('ab'));
        expect(hook.current.usernameError).toBe('Username must be at least 3 characters.');
        act(() => hook.current.setUsername('a b'));
        expect(hook.current.usernameError).not.toBeNull();
        act(() => hook.current.setUsername('user-a'));
        expect(hook.current.usernameError).toBeNull();
        act(() => hook.current.setUsername(''));
        expect(hook.current.usernameError).toBeNull();
    });

    it.each([
        ['a username that is too short', 'ab', 'User A', 'Key A'],
        ['no display name', 'user-a', '   ', 'Key A'],
        ['no passkey label', 'user-a', 'User A', '  '],
    ])('keeps Create off with %s', async (_label, username, displayName, nickname) => {
        const hook = await mount();
        fill(hook, username, displayName, nickname);
        expect(hook.current.submitDisabled).toBe(true);
    });

    it('turns Create on once every field is valid', async () => {
        const hook = await mount();
        fill(hook);
        expect(hook.current.submitDisabled).toBe(false);
    });
});

describe('useSetupForm: the ceremony', () => {
    it('sends the token and the trimmed fields, and reads the second stage from the ceremony starting', async () => {
        let finish: (value: SetupCompleteResponse) => void = () => {};
        const setup = vi.spyOn(authModule, 'performSetup').mockImplementation((input) => {
            input.onCeremonyStart?.();
            return new Promise((resolve) => { finish = resolve; });
        });
        const hook = await mount();
        fill(hook, '  user-a ', ' User A ', ' Key A ');
        expect(hook.current.ceremonyStarted).toBe(false);

        await submit(hook);

        await waitFor(() => expect(hook.current.ceremonyStarted).toBe(true));
        expect(hook.current.isPending).toBe(true);
        expect(setup).toHaveBeenCalledTimes(1);
        expect(setup.mock.calls[0]![0]).toMatchObject({
            token: TOKEN, username: 'user-a', displayName: 'User A', credentialNickname: 'Key A',
        });
        expect(hook.current.stageLabels).toEqual({
            first: 'Creating account…',
            second: 'Tap or insert your authenticator…',
        });

        await act(async () => finish(RESULT));
        await waitFor(() => expect(hook.current.result).toEqual(RESULT));
    });

    it('does not start with an invalid field', async () => {
        const setup = vi.spyOn(authModule, 'performSetup').mockResolvedValue(RESULT);
        const hook = await mount();
        fill(hook, 'ab', 'User A', 'Key A');
        await submit(hook);
        expect(setup).not.toHaveBeenCalled();
    });

    it('prints the refusal and puts the label back to the first stage', async () => {
        vi.spyOn(authModule, 'performSetup').mockImplementation(async (input) => {
            input.onCeremonyStart?.();
            throw new ApiError(409, 'That username is taken.');
        });
        const hook = await mount();
        fill(hook);
        await submit(hook);

        await waitFor(() => expect(hook.current.setupError).toBe('That username is taken.'));
        expect(hook.current.ceremonyStarted).toBe(false);
        expect(hook.current.isPending).toBe(false);
        expect(hook.current.result).toBeNull();
    });

    it('reads the current user again, keeps the result, and walks codes then welcome then the hub', async () => {
        vi.spyOn(authModule, 'performSetup').mockResolvedValue(RESULT);
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const invalidate = vi.spyOn(client, 'invalidateQueries');
        const hook = await renderHookInRouter(() => useSetupForm(TOKEN), {
            path: '/setup/x', routes: ['/setup/x', '/'], client,
        });
        fill(hook);
        await submit(hook);

        await waitFor(() => expect(hook.current.result).toEqual(RESULT));
        expect(invalidate).toHaveBeenCalledWith({ queryKey: ['me'] });
        expect(hook.current.savedRecoveryCodes).toBe(false);

        act(() => hook.current.saveRecoveryCodes());
        expect(hook.current.savedRecoveryCodes).toBe(true);

        await act(async () => { void hook.current.finish(); });
        await screen.findByText('at /');
    });
});

describe('useSetupForm: the layout hold', () => {
    it('is off with nothing typed and idle', async () => {
        await mount();
        expect(lastHold()).toBe(false);
    });

    it.each(['username', 'display name', 'passkey label'])('is on once the %s holds text', async (field) => {
        const hook = await mount();
        act(() => {
            if (field === 'username') hook.current.setUsername('u');
            if (field === 'display name') hook.current.setDisplayName('U');
            if (field === 'passkey label') hook.current.setCredentialNickname('K');
        });
        expect(lastHold()).toBe(true);
    });

    it('is on while the ceremony is in flight and for the whole result, even with the fields emptied', async () => {
        let finish: (value: SetupCompleteResponse) => void = () => {};
        vi.spyOn(authModule, 'performSetup').mockImplementation(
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
        act(() => hook.current.setCredentialNickname(''));
        // Nothing typed, nothing in flight: the codes shown once are what holds it.
        expect(lastHold()).toBe(true);
    });
});

describe('useSetupInfo', () => {
    it('reads the link once, with the restore part size, and does not retry a refusal', async () => {
        const info = vi.spyOn(authModule, 'fetchSetupInfo').mockResolvedValue({ restorePartSizeBytes: 1000 });
        const hook = await renderHookInRouter(() => useSetupInfo(TOKEN));
        await waitFor(() => expect(hook.current.data).toEqual({ restorePartSizeBytes: 1000 }));
        expect(info).toHaveBeenCalledWith(TOKEN);

        info.mockRejectedValue(new ApiError(404, 'Gone.'));
        const refused = await renderHookInRouter(() => useSetupInfo('tok-2'));
        await waitFor(() => expect(refused.current.error).not.toBeNull());
        expect(info.mock.calls.filter(([token]) => token === 'tok-2')).toHaveLength(1);
    });
});
