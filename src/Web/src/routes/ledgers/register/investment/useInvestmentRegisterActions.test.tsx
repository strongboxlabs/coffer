import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { problem, stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import { POSITIONS } from '@/lib/boundaryTestFixtures';
import type { InvestmentRow, RegisterEntry } from '@/lib/types';
import type { UseSelectionResult } from '@/lib/useSelection';
import type { UseWindowedRegisterResult } from '@/lib/useWindowedRegister';

import type { Guarded, GuardArgs } from '../shell/useTransactionConflict';
import {
    ACCOUNTS, BROKERAGE, HEADER, SETTLED, buyHint, feedRow, leg,
} from './investmentAcceptFixtures';
import { judgeInvestmentAccept } from './investmentAcceptJudgement';
import { useInvestmentRegisterActions } from './useInvestmentRegisterActions';

/**
 * Every write the investment register runs, apart from the page that draws them: the
 * request each one sends and the refreshes it owes the rest of the app. Mocked at
 * `fetch`, so the real client builds the URLs and reads the answers. The Accept of a
 * hint row runs over the boundary matrix (engineering standards 5.2.1): the shares and
 * the settled figure it saves are the feed's, to the last place. Every name and figure
 * is synthetic.
 */

const LEDGER = 'led-1';

const row = (over: Partial<InvestmentRow> = {}): InvestmentRow => leg({
    accountId: BROKERAGE, amount: -10, investmentAction: 'misc', version: 3, ...over,
});

const entryOf = (txn: InvestmentRow): RegisterEntry =>
    ({ kind: 'txn', txn, groupId: null, legs: null }) as unknown as RegisterEntry;

/** The window's guard with no stale version: sends once, at the version it was given. */
const passThrough = {
    guard: async <T,>(args: GuardArgs<T>): Promise<Guarded<T>> =>
        ({ discarded: false, value: await args.send(args.version) }),
};

let stub: FetchStub;

function setup(entries: RegisterEntry[] = [entryOf(row())], selectedHeaderIds: string[] = [HEADER]) {
    stub = stubFetch();
    const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const invalidated = vi.spyOn(queryClient, 'invalidateQueries');
    const register = {
        entries,
        refresh: vi.fn(),
        replaceHeaderEntries: vi.fn(),
        removeEntries: vi.fn(),
        mutateEntries: vi.fn(),
    } as unknown as UseWindowedRegisterResult;
    const clear = vi.fn();
    const selection = {
        selection: { kind: 'explicit', accountId: BROKERAGE, headerIds: selectedHeaderIds },
        isSelected: (headerId: string) => selectedHeaderIds.includes(headerId),
        clear,
    } as unknown as UseSelectionResult;
    const refreshLoadedBalances = vi.fn(async () => undefined);
    const patchHeadersStatus = vi.fn();
    const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useInvestmentRegisterActions({
        ledgerId: LEDGER,
        accountId: BROKERAGE,
        accounts: ACCOUNTS,
        register,
        refreshLoadedBalances,
        reseatIfMoved: () => false,
        patchHeadersStatus,
        selection,
        conflicts: passThrough,
        conflictLabels: { accountName: () => '', securityName: () => '' },
    }), { wrapper });
    const keys = () => invalidated.mock.calls.map((c) => c[0]?.queryKey);
    return { result, register, selection, clear, keys, refreshLoadedBalances, patchHeadersStatus };
}

afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
});

describe('useInvestmentRegisterActions: Accept', () => {
    it('approves at the version the window shows, flips the flag in place and refreshes the accounts and the home screen', async () => {
        const { result, register, keys } = setup();
        stub.on('POST', /\/investment-transactions\/[^/]+\/approve$/, { entries: [] });

        act(() => result.current.approveMutation.mutate(HEADER));

        await waitFor(() => expect(register.mutateEntries).toHaveBeenCalled());
        const [call] = stub.callsTo('POST', /\/approve$/);
        expect(call!.path).toBe(`/api/ledgers/${LEDGER}/investment-transactions/${HEADER}/approve`);
        expect(call!.search.get('account_id')).toBe(BROKERAGE);
        expect(call!.headers.get('If-Match')).toBe('"3"');
        expect(keys()).toContainEqual(['accounts', LEDGER]);
        expect(keys()).toContainEqual(['home', LEDGER]);
        // The window is not re-read: the row does not move.
        expect(register.refresh).not.toHaveBeenCalled();
    });

    it.each(POSITIONS)('saves a hint row of $name shares through the editor\'s save, at the feed\'s figures', async (position) => {
        const { result, register, keys } = setup();
        stub.on('PATCH', /\/investment-transactions\/[^/]+$/, { entries: [] });
        const legs = feedRow(buyHint(position), -SETTLED[position.name]!);
        const judgement = judgeInvestmentAccept(HEADER, BROKERAGE, legs, ACCOUNTS);
        if (judgement.state !== 'ready') throw new Error('the fixture hint row must be acceptable');

        act(() => result.current.acceptHintMutation.mutate({ headerId: HEADER, body: judgement.verdict.body }));

        await waitFor(() => expect(register.replaceHeaderEntries).toHaveBeenCalled());
        const [call] = stub.callsTo('PATCH', /\/investment-transactions\//);
        expect(call!.body).toMatchObject({
            action: 'buy', shares: Number(position.quantity), amount: SETTLED[position.name], approve: true, version: 3,
        });
        // What the editor's save moves, the Accept refreshes.
        for (const key of [['payees', LEDGER], ['securities', LEDGER], ['open-lots', LEDGER], ['holdings']]) {
            expect(keys()).toContainEqual(key);
        }
    });

    it('says why when the server refuses a hint row\'s Accept, and clears the words on dismissal', async () => {
        const { result } = setup();
        stub.on('PATCH', /\/investment-transactions\/[^/]+$/, problem(422, 'The security is closed.'));

        act(() => result.current.acceptHintMutation.mutate({ headerId: HEADER, body: { action: 'buy' } }));

        await waitFor(() => expect(result.current.acceptError).toBe('The security is closed.'));
        act(() => result.current.clearAcceptError());
        expect(result.current.acceptError).toBeNull();
    });

    it('leaves the words to the conflict dialog when a hint row\'s Accept or a delete meets a stale version', async () => {
        const target = row();
        const { result, register } = setup([entryOf(target)]);
        const conflict = problem(409, 'The row changed.', 'transaction-version-conflict',
            { headerId: HEADER, currentVersion: 4, currentEntries: [] });
        stub
            .on('PATCH', /\/investment-transactions\/[^/]+$/, conflict)
            .on('DELETE', /\/investment-transactions\/[^/]+$/, conflict);

        act(() => result.current.acceptHintMutation.mutate({ headerId: HEADER, body: { action: 'buy' } }));
        await waitFor(() => expect(stub.callsTo('PATCH', /\/investment-transactions\//)).toHaveLength(1));
        act(() => result.current.deleteMutation.mutate(target));
        await waitFor(() => expect(stub.callsTo('DELETE', /./)).toHaveLength(1));

        await waitFor(() => expect(result.current.deleteMutation.isError).toBe(true));
        expect(result.current.acceptError).toBeNull();
        expect(result.current.deleteError).toBeNull();
        expect(register.removeEntries).not.toHaveBeenCalled();
    });
});

describe('useInvestmentRegisterActions: bulk Accept', () => {
    it.each(POSITIONS)('judges a hint row of $name shares by the same Accept as the menu and saves it at the feed\'s figures', async (position) => {
        const hintRow = row({ needsReview: true, isReadOnly: false, payee: 'Payee One' });
        const { result, keys } = setup([entryOf(hintRow)]);
        stub
            .on('GET', /\/transactions\/[^/]+\/legs$/, feedRow(buyHint(position), -SETTLED[position.name]!))
            .on('PATCH', /\/investment-transactions\/[^/]+$/, { entries: [] });

        act(() => result.current.recovery.onBulkApprove());

        await waitFor(() => expect(stub.callsTo('PATCH', /\/investment-transactions\//)).toHaveLength(1));
        const [patch] = stub.callsTo('PATCH', /\/investment-transactions\//);
        expect(patch!.body).toMatchObject({
            action: 'buy', shares: Number(position.quantity), amount: SETTLED[position.name], approve: true, version: 3,
        });
        // Nothing was left to accept as a plain flag.
        expect(stub.callsTo('POST', /bulk-approve$/)).toHaveLength(0);
        await waitFor(() => expect(keys()).toContainEqual(['open-lots', LEDGER]));
    });

    it('leaves a row whose editor would not accept it in the queue, and says so', async () => {
        const { result } = setup([entryOf(row({ needsReview: true, isReadOnly: false }))]);
        stub.on('GET', /\/transactions\/[^/]+\/legs$/, feedRow({}, -10));

        act(() => result.current.recovery.onBulkApprove());

        await waitFor(() => expect(result.current.recovery.acceptNotice).toMatch(/left in the queue/));
        expect(result.current.recovery.acceptNotice).toMatch(/Pick an action\./);
        expect(stub.callsTo('PATCH', /\/investment-transactions\//)).toHaveLength(0);
        expect(stub.callsTo('POST', /bulk-approve$/)).toHaveLength(0);
    });
});

describe('useInvestmentRegisterActions: delete', () => {
    it('deletes an investment-shape row through the investment route, drops it from the window and refreshes what a lot moves', async () => {
        const target = row({ investmentAction: 'buy' });
        const { result, register, keys, refreshLoadedBalances } = setup([entryOf(target)]);
        stub.on('DELETE', /\/investment-transactions\/[^/]+$/, { kind: 'hard-deleted' });

        act(() => result.current.deleteMutation.mutate(target));

        await waitFor(() => expect(register.removeEntries).toHaveBeenCalled());
        const [call] = stub.callsTo('DELETE', /./);
        expect(call!.path).toBe(`/api/ledgers/${LEDGER}/investment-transactions/${HEADER}`);
        expect(call!.headers.get('If-Match')).toBe('"3"');
        expect(refreshLoadedBalances).toHaveBeenCalled();
        for (const key of [['accounts', LEDGER], ['home', LEDGER], ['holdings', LEDGER, BROKERAGE],
            ['register-index-buckets', LEDGER, BROKERAGE]]) {
            expect(keys()).toContainEqual(key);
        }
    });

    it('deletes a bank-shape row (no investment action) through the universal route', async () => {
        const target = row({ investmentAction: null });
        const { result, register } = setup([entryOf(target)]);
        stub.on('DELETE', /\/transactions\/[^/]+$/, { kind: 'soft-hidden' });

        act(() => result.current.deleteMutation.mutate(target));

        await waitFor(() => expect(register.removeEntries).toHaveBeenCalled());
        expect(stub.callsTo('DELETE', /./)[0]!.path).toBe(`/api/ledgers/${LEDGER}/transactions/${HEADER}`);
    });

    it('keeps the row and says why when the server refuses, until the words are dismissed', async () => {
        const target = row();
        const { result, register } = setup([entryOf(target)]);
        stub.on('DELETE', /\/investment-transactions\/[^/]+$/, problem(422, 'The lot is locked.'));

        act(() => result.current.deleteMutation.mutate(target));

        await waitFor(() => expect(result.current.deleteError).toBe('The lot is locked.'));
        expect(register.removeEntries).not.toHaveBeenCalled();
        act(() => result.current.clearDeleteError());
        expect(result.current.deleteError).toBeNull();
    });
});

describe('useInvestmentRegisterActions: bulk writes', () => {
    it('a bulk delete that lands clears the selection, re-reads the window and refreshes the accounts and holdings', async () => {
        const { result, register, clear, keys } = setup();
        stub.on('POST', /\/transactions\/bulk-delete$/, { deleted: 1 });

        act(() => result.current.bulkDeleteMutation.mutate());

        await waitFor(() => expect(clear).toHaveBeenCalled());
        expect(register.refresh).toHaveBeenCalledTimes(1);
        for (const key of [['accounts', LEDGER], ['home', LEDGER], ['holdings', LEDGER, BROKERAGE]]) {
            expect(keys()).toContainEqual(key);
        }
        expect(stub.callsTo('POST', /bulk-delete$/)[0]!.body).toMatchObject({
            selection: { kind: 'explicit', headerIds: [HEADER], headerVersions: { [HEADER]: 3 } },
        });
    });

    it('a bulk delete refused for rows that changed says so once, re-reads the window and clears the selection', async () => {
        const { result, register, clear } = setup();
        stub.on('POST', /\/transactions\/bulk-delete$/,
            problem(409, 'Rows changed.', 'bulk-version-conflict', { staleCount: 2, staleHeaderIds: [HEADER] }));

        act(() => result.current.bulkDeleteMutation.mutate());

        await waitFor(() => expect(result.current.staleSelectionNotice)
            .toBe('2 of the selected rows changed since you loaded them. Nothing was changed.'));
        expect(clear).toHaveBeenCalled();
        expect(register.refresh).toHaveBeenCalledTimes(1);
        expect(result.current.deleteError).toBeNull();
        act(() => result.current.dismissStaleSelection());
        expect(result.current.staleSelectionNotice).toBeNull();
    });

    it('a bulk delete refused for any other reason says what the server said', async () => {
        const { result } = setup();
        stub.on('POST', /\/transactions\/bulk-delete$/, problem(422, 'A selected row is read-only.'));

        act(() => result.current.bulkDeleteMutation.mutate());

        await waitFor(() => expect(result.current.deleteError).toBe('A selected row is read-only.'));
    });

    it('a bulk status change flips the loaded rows at once, then clears the selection and recounts the status views', async () => {
        const { result, clear, keys, patchHeadersStatus } = setup();
        stub.on('POST', /\/transactions\/bulk-recon-status$/, { updated: 1 });

        act(() => result.current.bulkReconStatusMutation.mutate('cleared'));

        await waitFor(() => expect(clear).toHaveBeenCalled());
        expect(patchHeadersStatus).toHaveBeenCalledWith(new Set([HEADER]), 'cleared');
        expect(stub.callsTo('POST', /bulk-recon-status$/)[0]!.body).toMatchObject({
            status: 'cleared', accountId: BROKERAGE,
        });
        expect(keys().some((k) => Array.isArray(k) && k.includes('status-counts'))).toBe(true);
    });
});

describe('useInvestmentRegisterActions: sync and import refreshes', () => {
    it('a landed sync re-reads the window and refreshes the accounts, the home screen, the buckets and the holdings', async () => {
        const { result, register, keys } = setup();
        stub.on('POST', /\/accounts\/[^/]+\/sync$/, {});

        act(() => result.current.syncAccountMutation.mutate());

        await waitFor(() => expect(register.refresh).toHaveBeenCalledTimes(1));
        expect(stub.callsTo('POST', /\/sync$/)[0]!.path).toBe(`/api/ledgers/${LEDGER}/accounts/${BROKERAGE}/sync`);
        for (const key of [['accounts', LEDGER], ['home', LEDGER], ['register-index-buckets', LEDGER, BROKERAGE],
            ['holdings', LEDGER, BROKERAGE]]) {
            expect(keys()).toContainEqual(key);
        }
    });

    it('an import or its undo refreshes the same five things a sync does', () => {
        const { result, register, keys } = setup();

        act(() => result.current.refreshAfterAccountChange());

        expect(register.refresh).toHaveBeenCalledTimes(1);
        for (const key of [['accounts', LEDGER], ['home', LEDGER], ['register-index-buckets', LEDGER, BROKERAGE],
            ['holdings', LEDGER, BROKERAGE]]) {
            expect(keys()).toContainEqual(key);
        }
    });
});

describe('useInvestmentRegisterActions: the drafts a row hands on', () => {
    it('Duplicate seeds a draft of the row dated today, with no tax date', async () => {
        const target = row({ investmentAction: 'misc', postedAt: '2020-01-02T00:00:00Z' });
        const { result } = setup([entryOf(target)]);
        stub.on('GET', /\/transactions\/[^/]+\/legs$/, [
            row({ investmentAction: 'misc', postingRole: 'income', postedAt: '2020-01-02T00:00:00Z' }),
        ]);

        // Only the clock is faked: the fetch and the awaits run on real timers.
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date(2026, 4, 20, 12, 0, 0));

        const draft = await result.current.duplicateDraftOf(target, 'misc');

        expect(draft.postedAt).toBe('2026-05-20');
        expect(draft.transactedAt).toBe('');
    });

    it('Create reminder keeps the row\'s own date', async () => {
        const target = row({ investmentAction: 'misc', postedAt: '2020-01-02T00:00:00Z' });
        const { result } = setup([entryOf(target)]);
        stub.on('GET', /\/transactions\/[^/]+\/legs$/, [
            row({ investmentAction: 'misc', postingRole: 'income', postedAt: '2020-01-02T00:00:00Z' }),
        ]);

        const draft = await result.current.draftFromRow(target, 'misc');

        expect(draft.postedAt).toBe('2020-01-02');
    });
});
