import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';

import { ApiError } from '@/lib/api';
import * as authModule from '@/lib/auth';

import { renderHookInRouter } from '../publicHookTestKit';
import { useLoginForm } from './useLoginForm';

// The sign-in form's state, driven without a screen: what a submit sends, where a success goes,
// and when the layout is held. Both layouts draw this one model. Every name is synthetic; no money
// is written.

const held = vi.hoisted(() => ({ args: [] as boolean[] }));
vi.mock('@/lib/layoutMode', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/lib/layoutMode')>()),
    useLayoutHold: (active = true) => { held.args.push(active); },
}));

const SIGNED_IN = {
    userId: 'u1', username: 'user-a', sessionId: 's1', sessionExpiresAt: '2026-12-31T00:00:00Z',
};

const lastHold = () => held.args[held.args.length - 1];

beforeEach(() => {
    held.args = [];
    vi.restoreAllMocks();
});
afterEach(() => vi.unstubAllGlobals());

describe('useLoginForm', () => {
    it('refuses an empty or blank username without starting the ceremony', async () => {
        const login = vi.spyOn(authModule, 'performLogin').mockResolvedValue(SIGNED_IN);
        const hook = await renderHookInRouter(useLoginForm, { path: '/login' });
        expect(hook.current.submitDisabled).toBe(true);

        act(() => hook.current.setUsername('   '));
        expect(hook.current.submitDisabled).toBe(true);
        await act(async () => hook.current.submit({ preventDefault: () => {} } as never));

        expect(login).not.toHaveBeenCalled();
        expect(hook.current.isPending).toBe(false);
    });

    it('sends the trimmed username and goes to the page the session lapsed on, search kept', async () => {
        const login = vi.spyOn(authModule, 'performLogin').mockResolvedValue(SIGNED_IN);
        const hook = await renderHookInRouter(useLoginForm, {
            path: '/login?next=%2Fledgers%2Fl1%2Fbudget%3Fmonth%3D2026-12',
            routes: ['/login', '/ledgers/$ledgerId/budget'],
        });

        act(() => hook.current.setUsername('  user-a  '));
        await act(async () => hook.current.submit({ preventDefault: () => {} } as never));

        expect(login).toHaveBeenCalledWith('user-a');
        await waitFor(() => expect(hook.router.state.location.pathname).toBe('/ledgers/l1/budget'));
        expect(hook.router.state.location.search).toEqual({ month: '2026-12' });
    });

    it('goes to the landing page with no next, and refuses a next that leaves this origin', async () => {
        vi.spyOn(authModule, 'performLogin').mockResolvedValue(SIGNED_IN);
        const hook = await renderHookInRouter(useLoginForm, {
            path: '/login?next=https%3A%2F%2Felsewhere.example%2F',
            routes: ['/login', '/'],
        });

        act(() => hook.current.setUsername('user-a'));
        await act(async () => hook.current.submit({ preventDefault: () => {} } as never));

        await waitFor(() => expect(hook.router.state.location.pathname).toBe('/'));
        expect(window.location.hostname).not.toBe('elsewhere.example');
    });

    it('prints the refusal, gives the form back, and the link goes to the recovery-code sign-in', async () => {
        vi.spyOn(authModule, 'performLogin').mockRejectedValue(new ApiError(401, 'Authentication failed.'));
        const hook = await renderHookInRouter(useLoginForm, { path: '/login', routes: ['/login', '/login/recovery'] });

        act(() => hook.current.setUsername('user-a'));
        await act(async () => hook.current.submit({ preventDefault: () => {} } as never));
        await waitFor(() => expect(hook.current.error).toBe('Authentication failed.'));
        expect(hook.current.isPending).toBe(false);

        await act(async () => hook.current.openRecovery());
        await screen.findByText('at /login/recovery');
    });

    it('holds the layout while a username is typed and while the ceremony is in flight, and not when empty and idle', async () => {
        let refuse: (error: unknown) => void = () => {};
        vi.spyOn(authModule, 'performLogin').mockImplementation(
            () => new Promise((_resolve, reject) => { refuse = reject; }),
        );
        const hook = await renderHookInRouter(useLoginForm, { path: '/login' });
        expect(lastHold()).toBe(false);

        act(() => hook.current.setUsername('user-a'));
        expect(lastHold()).toBe(true);

        await act(async () => hook.current.submit({ preventDefault: () => {} } as never));
        await waitFor(() => expect(hook.current.isPending).toBe(true));
        expect(lastHold()).toBe(true);

        await act(async () => refuse(new ApiError(401, 'Authentication failed.')));
        await waitFor(() => expect(hook.current.isPending).toBe(false));
        // The text is still in the field, so the layout is still held.
        expect(lastHold()).toBe(true);

        act(() => hook.current.setUsername(''));
        expect(lastHold()).toBe(false);
    });
});
