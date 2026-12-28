import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    Outlet,
    RouterProvider,
} from '@tanstack/react-router';

import { ShellRemount } from '@/components/ShellRemount';
import { problem, stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import type { LedgerConsistencyReport } from '@/lib/types';
import { useGeneralSettings, type GeneralStripTarget } from './useGeneralSettings';

// The state behind Settings → General (useGeneralSettings), which the desktop's panel and the
// phone's General both read: the rename, the check and repair, the drift notice, the delete, and the
// arrival check that runs once from a link. The server is mocked at fetch, so the request lines and
// bodies are the contract the two drawings share. No money is written by any of it. Every name is
// invented.

const LEDGER_ID = '00000000-0000-0000-0000-000000000010';
const LEDGER_URL = `/api/ledgers/${LEDGER_ID}`;

function projection(name: string, over: Record<string, unknown> = {}) {
    return { projection: name, healthy: true, checked: 5, mismatchedCount: 0, mismatches: [], ...over };
}
const CLEAN = {
    healthy: true,
    projections: [projection('balances'), projection('holdings')],
    unbackedPrices: [],
    oversold: [],
} as unknown as LedgerConsistencyReport;
const DRIFT = {
    healthy: false,
    projections: [
        projection('balances'),
        projection('posting_counts', {
            healthy: false, checked: 60, mismatchedCount: 2,
            mismatches: [{ scope: 'header A', field: 'header_total_postings', stored: 2, expected: 1, diff: -1 }],
        }),
    ],
    unbackedPrices: [],
    oversold: [],
} as unknown as LedgerConsistencyReport;

type Hook = ReturnType<typeof useGeneralSettings>;

let stub: FetchStub;
beforeEach(() => {
    stub = stubFetch();
    window.scrollTo = vi.fn();
});
afterEach(() => { vi.unstubAllGlobals(); });

function seedLedger(role: string, name = 'Ledger A') {
    stub.on('GET', /\/api\/ledgers$/, () => [{ id: LEDGER_ID, name, role, currencyCode: 'USD' }]);
}

/** The hook, mounted under a router that keeps a tab and the check flag in the search, as Settings does. */
function mountHook(options: { at?: string; stripTarget?: GeneralStripTarget } = {}) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const latest: { current: Hook | null } = { current: null };
    function Probe() {
        const hook = useGeneralSettings(
            LEDGER_ID,
            options.stripTarget === undefined ? undefined : { stripTarget: options.stripTarget },
        );
        useEffect(() => { latest.current = hook; });
        return null;
    }
    const root = createRootRoute({ component: () => <ShellRemount><Outlet /></ShellRemount> });
    const settings = createRoute({
        getParentRoute: () => root,
        path: '/settings',
        validateSearch: (s: Record<string, unknown>) => ({
            ...(s.tab === 'general' ? { tab: 'general' as const } : {}),
            ...(s.check === true || s.check === 'true' ? { check: true as const } : {}),
        }),
        component: Probe,
    });
    const home = createRoute({ getParentRoute: () => root, path: '/', component: () => <main>ledger list</main> });
    const router = createRouter({
        routeTree: root.addChildren([settings, home]),
        history: createMemoryHistory({ initialEntries: [options.at ?? '/settings'] }),
        context: { queryClient },
    });
    render(
        <QueryClientProvider client={queryClient}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <RouterProvider router={router as any} />
        </QueryClientProvider>,
    );
    const hook = () => latest.current!;
    return { hook, router, queryClient };
}

async function ready(hook: () => Hook | null) {
    await waitFor(() => expect(hook()?.ledger).toBeDefined());
}

describe('useGeneralSettings: identity', () => {
    it('renames with the trimmed name, and falls back to the stored name once it lands', async () => {
        seedLedger('owner');
        stub.on('PATCH', /\/api\/ledgers\/[^/]+$/, () => undefined);
        const { hook } = mountHook();
        await ready(hook);

        expect(hook().name).toBe('Ledger A');
        expect(hook().nameChanged).toBe(false);
        act(() => hook().setName('  Ledger B  '));
        expect(hook().trimmedName).toBe('Ledger B');
        expect(hook().nameChanged).toBe(true);

        // The stored name moves with the write, as the server's would.
        stub.on('GET', /\/api\/ledgers$/, () => [{ id: LEDGER_ID, name: 'Ledger B', role: 'owner', currencyCode: 'USD' }]);
        act(() => hook().rename());
        await waitFor(() => expect(stub.callsTo('PATCH', /\/api\/ledgers\/[^/]+$/)).toHaveLength(1));
        const call = stub.callsTo('PATCH', /\/api\/ledgers\/[^/]+$/)[0];
        expect(call.path).toBe(LEDGER_URL);
        expect(call.body).toEqual({ name: 'Ledger B' });
        await waitFor(() => expect(hook().ledger?.name).toBe('Ledger B'));
        expect(hook().nameChanged).toBe(false);
        expect(hook().name).toBe('Ledger B');
    });

    it('says why a refused rename failed, and keeps the typed name', async () => {
        seedLedger('owner');
        stub.on('PATCH', /\/api\/ledgers\/[^/]+$/, () => problem(409, 'A ledger is already called that.'));
        const { hook } = mountHook();
        await ready(hook);

        act(() => hook().setName('Ledger C'));
        act(() => hook().rename());
        await waitFor(() => expect(hook().renameError).toBe('A ledger is already called that.'));
        expect(hook().name).toBe('Ledger C');
    });

    it.each(['viewer', 'editor'])('reads a %s as no owner, and an editor as one who can repair', async (role) => {
        seedLedger(role);
        const { hook } = mountHook();
        await ready(hook);
        expect(hook().isOwner).toBe(false);
        expect(hook().canEdit).toBe(role === 'editor');
    });
});

describe('useGeneralSettings: check and repair', () => {
    it('checks the ledger, keeps the report, and clears it at the next press', async () => {
        seedLedger('owner');
        const held: { release: (() => void) | null } = { release: null };
        stub.on('GET', /\/notifications\/events/, () => []);
        stub.on('POST', /\/balances\/consistency$/, () => CLEAN);
        const { hook } = mountHook();
        await ready(hook);

        act(() => hook().check());
        await waitFor(() => expect(hook().report).not.toBeNull());
        expect(stub.callsTo('POST', /\/balances\/consistency$/)[0].path).toBe(`${LEDGER_URL}/balances/consistency`);

        // The next check takes the old report away at the press, before its answer.
        stub.on('POST', /\/balances\/consistency$/, () => new Promise((resolve) => { held.release = () => resolve(DRIFT); }));
        act(() => hook().check());
        await waitFor(() => expect(hook().consistencyMutation.isPending).toBe(true));
        expect(hook().report).toBeNull();
        await act(async () => { held.release!(); });
        await waitFor(() => expect(hook().report?.healthy).toBe(false));
    });

    it('repairs one projection, and the report becomes the repair\'s own', async () => {
        seedLedger('editor');
        stub.on('GET', /\/notifications\/events/, () => []);
        stub.on('POST', /\/balances\/consistency$/, () => DRIFT);
        stub.on('POST', /\/consistency\/posting_counts\/repair$/, () => ({
            projection: 'posting_counts', repaired: projection('posting_counts'), notRepaired: [], after: CLEAN,
        }));
        const { hook } = mountHook();
        await ready(hook);

        act(() => hook().check());
        await waitFor(() => expect(hook().report?.healthy).toBe(false));
        act(() => hook().repair('posting_counts'));
        await waitFor(() => expect(hook().report?.healthy).toBe(true));
        const repairCalls = stub.callsTo('POST', /\/repair$/);
        expect(repairCalls).toHaveLength(1);
        expect(repairCalls[0].path).toBe(`${LEDGER_URL}/balances/consistency/posting_counts/repair`);
        expect(hook().repairing).toBeNull();
        expect(hook().unreportedRepair).toBeNull();
    });

    it('keeps the report beside a repair that was refused before it started', async () => {
        seedLedger('editor');
        stub.on('GET', /\/notifications\/events/, () => []);
        stub.on('POST', /\/balances\/consistency$/, () => DRIFT);
        stub.on('POST', /\/repair$/, () => problem(409, 'Another repair of this ledger is still running.'));
        const { hook } = mountHook();
        await ready(hook);

        act(() => hook().check());
        await waitFor(() => expect(hook().report).not.toBeNull());
        act(() => hook().repair('posting_counts'));
        await waitFor(() => expect(hook().repairMutation.isError).toBe(true));
        expect(hook().report).not.toBeNull();
        expect(hook().unreportedRepair).toBeNull();
    });

    it('takes the report away, and says the rewrite may stand, when a repair fails partway', async () => {
        seedLedger('editor');
        stub.on('GET', /\/notifications\/events/, () => []);
        stub.on('POST', /\/balances\/consistency$/, () => DRIFT);
        stub.on('POST', /\/repair$/, () => problem(500, 'The repair failed.'));
        const { hook } = mountHook();
        await ready(hook);

        act(() => hook().check());
        await waitFor(() => expect(hook().report).not.toBeNull());
        act(() => hook().repair('posting_counts'));
        await waitFor(() => expect(hook().unreportedRepair).toEqual({ projection: 'posting_counts', outcome: 'failed' }));
        expect(hook().report).toBeNull();
        expect(hook().unreportedLabel).toBe('Posting counts');
    });

    it('says a repair may still be running when no answer came back from it', async () => {
        seedLedger('editor');
        stub.on('GET', /\/notifications\/events/, () => []);
        stub.on('POST', /\/balances\/consistency$/, () => DRIFT);
        stub.on('POST', /\/repair$/, () => problem(502, 'Bad gateway.'));
        const { hook } = mountHook();
        await ready(hook);

        act(() => hook().check());
        await waitFor(() => expect(hook().report).not.toBeNull());
        act(() => hook().repair('posting_counts'));
        await waitFor(() => expect(hook().unreportedRepair?.outcome).toBe('unknown'));
        expect(hook().report).toBeNull();
    });

    it('says what is known when the check after a repair did not finish, and lists what it could not rewrite', async () => {
        seedLedger('editor');
        stub.on('GET', /\/notifications\/events/, () => []);
        stub.on('POST', /\/balances\/consistency$/, () => DRIFT);
        const item = { scope: 'Security A', field: 'currency', stored: 0, expected: 0, diff: 0, reason: 'rate-limited' };
        stub.on('POST', /\/repair$/, () => ({
            projection: 'quote_currency', repaired: projection('quote_currency'), notRepaired: [item], after: null,
        }));
        const { hook } = mountHook();
        await ready(hook);

        act(() => hook().check());
        await waitFor(() => expect(hook().report).not.toBeNull());
        act(() => hook().repair('quote_currency'));
        await waitFor(() => expect(hook().unreportedRepair).toEqual({ projection: 'quote_currency', outcome: 'unchecked' }));
        expect(hook().report).toBeNull();
        expect(hook().notRepaired?.items).toEqual([item]);
        // The next check starts over: nothing of the last repair is left beside it.
        act(() => hook().check());
        await waitFor(() => expect(hook().report).not.toBeNull());
        expect(hook().notRepaired).toBeNull();
        expect(hook().unreportedRepair).toBeNull();
    });

    it('finds the drift the log has not since called healthy, and no other', async () => {
        seedLedger('owner');
        const event = (id: string, resolvedAt: string | null) => ({
            id, occurredAt: '2026-09-26T04:00:00Z', severity: 'warning', topic: 'consistency',
            eventKey: 'consistency.drift', summary: 'Drift.', resolvedAt,
        });
        stub.on('GET', /\/notifications\/events/, () => [event('e1', '2026-09-27T04:00:00Z'), event('e2', null)]);
        const { hook } = mountHook();
        await waitFor(() => expect(hook().unresolvedDrift?.id).toBe('e2'));
    });
});

describe('useGeneralSettings: the arrival check', () => {
    beforeEach(() => {
        stub.on('GET', /\/notifications\/events/, () => []);
        stub.on('POST', /\/balances\/consistency$/, () => CLEAN);
    });

    it('runs the check once from the link, and the desktop leaves the URL without a key', async () => {
        seedLedger('owner');
        const { hook, router } = mountHook({ at: '/settings?check=true' });
        await waitFor(() => expect(hook()?.report).toBeTruthy());
        expect(stub.callsTo('POST', /\/balances\/consistency$/)).toHaveLength(1);
        expect(router.state.location.search).toEqual({});
    });

    it('leaves the phone on the General section, not the index, once the check has run', async () => {
        seedLedger('owner');
        const { hook, router } = mountHook({ at: '/settings?check=true', stripTarget: { tab: 'general' } });
        await waitFor(() => expect(hook()?.report).toBeTruthy());
        expect(router.state.location.search).toEqual({ tab: 'general' });
        // Stripped, so a refresh does not run the walk again.
        expect(router.state.location.search).not.toHaveProperty('check');
        expect(stub.callsTo('POST', /\/balances\/consistency$/)).toHaveLength(1);
    });

    it('runs no check when the URL did not ask for one', async () => {
        seedLedger('owner');
        const { hook, router } = mountHook({ at: '/settings?tab=general', stripTarget: { tab: 'general' } });
        await ready(hook);
        expect(stub.callsTo('POST', /\/balances\/consistency$/)).toHaveLength(0);
        expect(router.state.location.search).toEqual({ tab: 'general' });
    });
});

describe('useGeneralSettings: delete', () => {
    it('deletes the ledger, then leaves for the ledger list', async () => {
        seedLedger('owner');
        stub.on('GET', /\/notifications\/events/, () => []);
        stub.on('DELETE', /\/api\/ledgers\/[^/]+$/, () => undefined);
        const { hook, router } = mountHook();
        await ready(hook);

        act(() => hook().setConfirmingDelete(true));
        expect(hook().confirmingDelete).toBe(true);
        act(() => hook().deleteMutation.mutate());
        await waitFor(() => expect(router.state.location.pathname).toBe('/'));
        const calls = stub.callsTo('DELETE', /\/api\/ledgers\/[^/]+$/);
        expect(calls).toHaveLength(1);
        expect(calls[0].path).toBe(LEDGER_URL);
        expect(calls[0].body).toBeUndefined();
    });

    it('says why a refused delete failed', async () => {
        seedLedger('owner');
        stub.on('GET', /\/notifications\/events/, () => []);
        stub.on('DELETE', /\/api\/ledgers\/[^/]+$/, () => problem(403, 'Only an owner can delete a ledger.'));
        const { hook } = mountHook();
        await ready(hook);

        act(() => hook().deleteMutation.mutate());
        await waitFor(() => expect(hook().deleteError).toBe('Only an owner can delete a ledger.'));
    });
});
