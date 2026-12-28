import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';

import { ApiError } from '@/lib/api';
import * as authModule from '@/lib/auth';

import { renderHookInRouter } from '../publicHookTestKit';
import { useRecoveryLogin } from './useRecoveryLogin';

// The recovery-code sign-in's state, driven without a screen (ADR-0013): what a submit sends,
// where a success goes, and when the layout is held. Every name is synthetic; no money is written.

const held = vi.hoisted(() => ({ args: [] as boolean[] }));
vi.mock('@/lib/layoutMode', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/lib/layoutMode')>()),
    useLayoutHold: (active = true) => { held.args.push(active); },
}));

const SIGNED_IN = {
    userId: 'u1', username: 'user-a', sessionId: 's1', sessionExpiresAt: '2026-12-31T00:00:00Z',
};
const lastHold = () => held.args[held.args.length - 1];
const submit = (hook: { current: ReturnType<typeof useRecoveryLogin> }) =>
    act(async () => hook.current.submit({ preventDefault: () => {} } as never));

beforeEach(() => {
    held.args = [];
    vi.restoreAllMocks();
});

describe('useRecoveryLogin', () => {
    it('needs both fields, and sends them trimmed', async () => {
        const login = vi.spyOn(authModule, 'performRecoveryLogin').mockResolvedValue(SIGNED_IN);
        const hook = await renderHookInRouter(useRecoveryLogin, {
            path: '/login/recovery',
            routes: ['/login/recovery', '/account/security'],
        });
        expect(hook.current.submitDisabled).toBe(true);

        act(() => hook.current.setUsername('user-a'));
        expect(hook.current.submitDisabled).toBe(true);
        await submit(hook);
        expect(login).not.toHaveBeenCalled();

        act(() => hook.current.setRecoveryCode('  ABCDE-FGHJK '));
        expect(hook.current.submitDisabled).toBe(false);
        await submit(hook);

        expect(login).toHaveBeenCalledWith('user-a', 'ABCDE-FGHJK');
        await screen.findByText('at /account/security');
        expect(hook.router.state.location.search).toEqual({ recovered: true });
    });

    it('prints the refusal, and the link goes back to the passkey sign-in', async () => {
        vi.spyOn(authModule, 'performRecoveryLogin').mockRejectedValue(new ApiError(401, 'That code is not valid.'));
        const hook = await renderHookInRouter(useRecoveryLogin, {
            path: '/login/recovery',
            routes: ['/login/recovery', '/login'],
        });
        act(() => hook.current.setUsername('user-a'));
        act(() => hook.current.setRecoveryCode('ABCDE-FGHJK'));
        await submit(hook);
        await waitFor(() => expect(hook.current.error).toBe('That code is not valid.'));

        await act(async () => { void hook.current.openPasskeyLogin(); });
        await screen.findByText('at /login');
    });

    it('holds the layout while either field holds text or the request is in flight, not when empty and idle', async () => {
        let refuse: (error: unknown) => void = () => {};
        vi.spyOn(authModule, 'performRecoveryLogin').mockImplementation(
            () => new Promise((_resolve, reject) => { refuse = reject; }),
        );
        const hook = await renderHookInRouter(useRecoveryLogin, { path: '/login/recovery' });
        expect(lastHold()).toBe(false);

        act(() => hook.current.setUsername('user-a'));
        expect(lastHold()).toBe(true);
        act(() => hook.current.setUsername(''));
        expect(lastHold()).toBe(false);

        act(() => hook.current.setRecoveryCode('ABCDE-FGHJK'));
        expect(lastHold()).toBe(true);

        act(() => hook.current.setUsername('user-a'));
        await submit(hook);
        await waitFor(() => expect(hook.current.isPending).toBe(true));
        expect(lastHold()).toBe(true);

        await act(async () => refuse(new ApiError(401, 'That code is not valid.')));
        await waitFor(() => expect(hook.current.isPending).toBe(false));
        act(() => hook.current.setUsername(''));
        act(() => hook.current.setRecoveryCode(''));
        expect(lastHold()).toBe(false);
    });
});
