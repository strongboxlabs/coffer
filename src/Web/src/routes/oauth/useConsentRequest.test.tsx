import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { waitFor } from '@testing-library/react';

import * as apiModule from '@/lib/api';
import * as mcpModule from '@/lib/api/mcp';
import { ApiError } from '@/lib/api/_request';

import { renderHookInRouter } from '../publicHookTestKit';
import { useConsentRequest } from './useConsentRequest';

// The OAuth consent request (ADR-0063, ADR-0105 D5), driven without a screen: when it has expired,
// what the SERVER registered under the ticket, who is signed in, and what a decision posts. The
// desktop's page and the phone's frame draw this one model. Every name is synthetic; no money is
// written.

const INFO: mcpModule.OAuthConsentInfo = {
    clientId: 'abc123',
    clientName: 'App A',
    redirectUri: 'http://localhost:35535/cb',
    redirectHost: 'localhost:35535',
    scopes: ['coffer.read'],
};

function at(query: string) {
    window.history.replaceState({}, '', `/oauth/consent${query}`);
}

beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(apiModule, 'fetchCurrentUser').mockResolvedValue({
        id: 'u1', username: 'user-a', displayName: 'User A', isAdmin: false,
    });
});
afterEach(() => {
    window.history.replaceState({}, '', '/');
    document.body.querySelectorAll('form').forEach((form) => form.remove());
});

describe('useConsentRequest: status', () => {
    it('has expired when the link carries no ticket, and asks the server nothing', async () => {
        const info = vi.spyOn(mcpModule, 'fetchOAuthConsentInfo').mockResolvedValue(INFO);
        at('?client_id=abc123');
        const hook = await renderHookInRouter(useConsentRequest);
        expect(hook.current.status).toBe('expired');
        expect(info).not.toHaveBeenCalled();
    });

    it('is loading while the ticket is read', async () => {
        vi.spyOn(mcpModule, 'fetchOAuthConsentInfo').mockReturnValue(new Promise(() => {}));
        at('?client_id=abc123&consent_ticket=t1');
        const hook = await renderHookInRouter(useConsentRequest);
        expect(hook.current.status).toBe('loading');
        expect(hook.current.info).toBeUndefined();
    });

    it('has expired when the server refuses the ticket', async () => {
        vi.spyOn(mcpModule, 'fetchOAuthConsentInfo').mockRejectedValue(new ApiError(404, 'No such approval.'));
        at('?client_id=abc123&consent_ticket=t1');
        const hook = await renderHookInRouter(useConsentRequest);
        await waitFor(() => expect(hook.current.status).toBe('expired'));
    });

    it('reads the last ticket on the link, and is ready with what the server registered', async () => {
        const info = vi.spyOn(mcpModule, 'fetchOAuthConsentInfo').mockResolvedValue(INFO);
        at('?consent_ticket=forged&client_id=abc123&consent_ticket=t2');
        const hook = await renderHookInRouter(useConsentRequest);
        await waitFor(() => expect(hook.current.status).toBe('ready'));
        expect(info).toHaveBeenCalledWith('t2');
        expect(hook.current.info).toEqual(INFO);
    });

    it('names the signed-in user by display name, else username', async () => {
        vi.spyOn(mcpModule, 'fetchOAuthConsentInfo').mockResolvedValue(INFO);
        at('?consent_ticket=t1');
        const named = await renderHookInRouter(useConsentRequest);
        await waitFor(() => expect(named.current.who).toBe('User A'));

        vi.mocked(apiModule.fetchCurrentUser).mockResolvedValue({
            id: 'u1', username: 'user-a', displayName: null, isAdmin: false,
        } as never);
        const bare = await renderHookInRouter(useConsentRequest);
        await waitFor(() => expect(bare.current.who).toBe('user-a'));
    });
});

describe('useConsentRequest: a decision', () => {
    function submitted() {
        const form = document.body.querySelector('form')!;
        expect(form.method).toBe('post');
        expect(form.action).toContain('/oauth/authorize');
        return Object.fromEntries(Array.from(form.querySelectorAll('input')).map((input) => [input.name, input.value]));
    }

    it('replays the request as a form POST with exactly one ticket and the decision, never the link\'s name', async () => {
        const post = vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => {});
        vi.spyOn(mcpModule, 'fetchOAuthConsentInfo').mockResolvedValue(INFO);
        at('?client_name=Claude&client_id=abc123&scope=coffer.read&state=s&consent_ticket=old&consent_ticket=t1');
        const hook = await renderHookInRouter(useConsentRequest);
        await waitFor(() => expect(hook.current.status).toBe('ready'));

        hook.current.decide('allow');

        expect(post).toHaveBeenCalledTimes(1);
        const fields = submitted();
        expect(fields).toMatchObject({
            decision: 'allow', consent_ticket: 't1', client_id: 'abc123', scope: 'coffer.read', state: 's',
        });
        expect(fields.client_name).toBeUndefined();
        // A control named "submit" would shadow the form's own submit().
        expect(fields.submit).toBeUndefined();
        const tickets = Array.from(document.body.querySelectorAll('input[name="consent_ticket"]'));
        expect(tickets).toHaveLength(1);
    });

    it('posts a deny decision', async () => {
        vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => {});
        vi.spyOn(mcpModule, 'fetchOAuthConsentInfo').mockResolvedValue(INFO);
        at('?client_id=abc123&consent_ticket=t1');
        const hook = await renderHookInRouter(useConsentRequest);
        await waitFor(() => expect(hook.current.status).toBe('ready'));

        hook.current.decide('deny');

        expect(submitted().decision).toBe('deny');
    });
});
