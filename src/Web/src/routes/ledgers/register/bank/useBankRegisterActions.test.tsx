import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { problem, stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import { SHAPE_CURRENCIES, type ShapeCurrency } from '@/lib/boundaryTestFixtures';
import type {
    BankRow,
    CreateTransactionRequest,
    PatchTransactionRequest,
    RegisterEntry,
} from '@/lib/types';
import type { UseSelectionResult } from '@/lib/useSelection';
import type { UseWindowedRegisterResult } from '@/lib/useWindowedRegister';

import type { Guarded, GuardArgs } from '../shell/useTransactionConflict';
import { CATEGORY_A, CHECKING_A, bankRow, txnEntry } from './bankRegisterFixtures';
import { useBankRegisterActions } from './useBankRegisterActions';

/**
 * Every write the bank register runs, apart from the page that draws them: the request each
 * one sends and the refreshes it owes the rest of the app. Mocked at `fetch`, so the real
 * client builds the URLs and reads the answers. The create and the save run over the
 * boundary matrix (engineering standards 5.2.1: the three currency scales): the figures the
 * editor hands over reach the wire untouched, to the last place. Every name and figure is
 * synthetic.
 */

const navigate = vi.hoisted(() => vi.fn());
vi.mock('@tanstack/react-router', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@tanstack/react-router')>()),
    useNavigate: () => navigate,
}));

const LEDGER = 'led-1';
const H1 = '00000000-0000-0000-0000-000000000e01';
const NEW_HEADER = '00000000-0000-0000-0000-000000000e99';

const row = (over: Partial<BankRow> = {}): BankRow => bankRow({ headerId: H1, version: 3, ...over });

/** The window's guard with no stale version: sends once, at the version it was given. */
const passThrough = {
    guard: async <T,>(args: GuardArgs<T>): Promise<Guarded<T>> =>
        ({ discarded: false, value: await args.send(args.version) }),
};

let stub: FetchStub;

function setup(entries: RegisterEntry[] = [txnEntry(row())], selectedHeaderIds: string[] = [H1]) {
    stub = stubFetch();
    navigate.mockClear();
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
        selection: { kind: 'explicit', accountId: CHECKING_A, headerIds: selectedHeaderIds },
        isSelected: (headerId: string) => selectedHeaderIds.includes(headerId),
        clear,
    } as unknown as UseSelectionResult;
    const refreshLoadedBalances = vi.fn(async () => undefined);
    const patchHeadersStatus = vi.fn();
    const reseatIfMoved = vi.fn(() => false);
    const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useBankRegisterActions({
        ledgerId: LEDGER,
        accountId: CHECKING_A,
        accounts: [],
        isCategory: false,
        currency: 'USD',
        register,
        refreshLoadedBalances,
        reseatIfMoved,
        patchHeadersStatus,
        selection,
        conflicts: passThrough,
        conflictLabels: { accountName: () => '', securityName: () => '' },
    }), { wrapper });
    const keys = () => invalidated.mock.calls.map((c) => c[0]?.queryKey);
    return { result, register, selection, clear, keys, refreshLoadedBalances, reseatIfMoved };
}

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('useBankRegisterActions: create', () => {
    it.each(Object.entries(SHAPE_CURRENCIES) as [ShapeCurrency, number][])(
        'posts the editor\'s %s (%i places) figures as they are, then follows the new header',
        async (code, places) => {
            const { result, keys } = setup();
            stub.on('POST', /\/transactions$/, { headerId: NEW_HEADER });
            const amount = Number((-(1234.5 + 0.1 + 0.2)).toFixed(places));
            const body = {
                sourceAccountId: CHECKING_A,
                postedAt: '2026-05-10',
                payee: 'Payee 1',
                currencyCode: code,
                postings: [{ counterpartyAccountId: CATEGORY_A, amount }],
            } as unknown as CreateTransactionRequest;

            await act(async () => { await result.current.create(body); });

            const [call] = stub.callsTo('POST', /\/transactions$/);
            expect(call!.path).toBe(`/api/ledgers/${LEDGER}/transactions`);
            expect(call!.body).toEqual(body);
            expect((call!.body as { postings: { amount: number }[] }).postings[0]!.amount).toBe(amount);
            expect(keys()).toContainEqual(['accounts', LEDGER]);
            expect(keys()).toContainEqual(['home', LEDGER]);
            expect(keys()).toContainEqual(['register-index-buckets', LEDGER, CHECKING_A]);
            expect(navigate).toHaveBeenCalledWith(expect.objectContaining({
                params: { ledgerId: LEDGER, accountId: CHECKING_A },
                search: { focus: NEW_HEADER },
            }));
        },
    );

    it('rejects, and follows nothing, when the server refuses the create', async () => {
        const { result } = setup();
        stub.on('POST', /\/transactions$/, problem(422, 'Refused.', 'transaction-postings-empty'));

        await expect(act(async () => { await result.current.create({} as CreateTransactionRequest); }))
            .rejects.toBeDefined();
        expect(navigate).not.toHaveBeenCalled();
    });
});

describe('useBankRegisterActions: save', () => {
    it.each(Object.entries(SHAPE_CURRENCIES) as [ShapeCurrency, number][])(
        'patches at the version the editor opened on with the %s (%i places) figures untouched, and swaps the answer in place',
        async (code, places) => {
            const { result, register, refreshLoadedBalances } = setup();
            const amount = Number((-(12.345 + 0.1 + 0.2)).toFixed(places));
            const saved = [txnEntry(row({ amount, currencyCode: code, version: 4 }))];
            stub.on('PATCH', /\/transactions\/[^/]+$/, { entries: saved });
            const body = { postings: [{ counterpartyAccountId: CATEGORY_A, amount }] } as unknown as PatchTransactionRequest;

            let answered: RegisterEntry[] = [];
            await act(async () => { answered = await result.current.patch(H1, body, 2); });

            const [call] = stub.callsTo('PATCH', /\/transactions\/[^/]+$/);
            expect(call!.path).toBe(`/api/ledgers/${LEDGER}/transactions/${H1}`);
            expect(call!.search.get('account_id')).toBe(CHECKING_A);
            // The version the editor OPENED on, not the window's (3).
            expect((call!.body as { version: number }).version).toBe(2);
            expect((call!.body as { postings: { amount: number }[] }).postings[0]!.amount).toBe(amount);
            expect(answered).toEqual(saved);
            expect(register.replaceHeaderEntries).toHaveBeenCalledWith(H1, saved);
            // A posting change is balance-affecting: the loaded balances are re-read.
            expect(refreshLoadedBalances).toHaveBeenCalledTimes(1);
        },
    );

    it('re-seats the window instead of patching in place when the save moved the row', async () => {
        const { result, register, reseatIfMoved, refreshLoadedBalances } = setup();
        reseatIfMoved.mockReturnValue(true);
        stub.on('PATCH', /\/transactions\/[^/]+$/, { entries: [txnEntry(row())] });

        await act(async () => { await result.current.patch(H1, { payee: 'Payee 2' } as PatchTransactionRequest, null); });

        expect(register.replaceHeaderEntries).not.toHaveBeenCalled();
        expect(refreshLoadedBalances).not.toHaveBeenCalled();
        // Without an opened version, the window's own (3) is named.
        expect((stub.callsTo('PATCH', /\/transactions\/[^/]+$/)[0]!.body as { version: number }).version).toBe(3);
    });
});

describe('useBankRegisterActions: Accept', () => {
    it('approves at the version the window shows, clears the flag in place and refreshes the accounts and the home screen', async () => {
        const { result, register, keys } = setup([txnEntry(row({ needsReview: true }))]);
        stub.on('POST', /\/transactions\/[^/]+\/approve$/, { entries: [] });

        act(() => result.current.approveMutation.mutate({ headerId: H1 }));

        await waitFor(() => expect(stub.callsTo('POST', /\/approve$/)).toHaveLength(1));
        const [call] = stub.callsTo('POST', /\/approve$/);
        expect(call!.path).toBe(`/api/ledgers/${LEDGER}/transactions/${H1}/approve`);
        expect(call!.search.get('account_id')).toBe(CHECKING_A);
        expect(call!.headers.get('If-Match')).toBe('"3"');
        expect(register.mutateEntries).toHaveBeenCalled();
        await waitFor(() => expect(keys()).toContainEqual(['accounts', LEDGER]));
        expect(keys()).toContainEqual(['home', LEDGER]);
        // The window is not re-read: the row does not move.
        expect(register.refresh).not.toHaveBeenCalled();
    });
});

describe('useBankRegisterActions: delete', () => {
    it('deletes at the version the confirm showed and drops the row in place', async () => {
        const { result, register, refreshLoadedBalances, keys } = setup();
        stub.on('DELETE', /\/transactions\/[^/]+$/, { kind: 'hard' });

        await act(async () => { await result.current.deleteMutation.mutateAsync(row()); });

        const [call] = stub.callsTo('DELETE', /\/transactions\/[^/]+$/);
        expect(call!.path).toBe(`/api/ledgers/${LEDGER}/transactions/${H1}`);
        expect(call!.headers.get('If-Match')).toBe('"3"');
        expect(register.removeEntries).toHaveBeenCalledTimes(1);
        expect(refreshLoadedBalances).toHaveBeenCalledTimes(1);
        expect(keys()).toContainEqual(['accounts', LEDGER]);
        expect(keys()).toContainEqual(['register-index-buckets', LEDGER, CHECKING_A]);
    });

    it('says why when the server refuses, and keeps the row', async () => {
        const { result, register } = setup();
        stub.on('DELETE', /\/transactions\/[^/]+$/, problem(422, 'This row cannot be deleted.', 'not-deletable'));

        await act(async () => { await result.current.deleteMutation.mutateAsync(row()).catch(() => undefined); });

        await waitFor(() => expect(result.current.deleteError).toBe('This row cannot be deleted.'));
        expect(register.removeEntries).not.toHaveBeenCalled();

        act(() => result.current.clearDeleteError());
        expect(result.current.deleteError).toBeNull();
    });
});

describe('useBankRegisterActions: bulk delete', () => {
    it('names each selected header\'s version, then clears the selection and re-reads the window', async () => {
        const { result, register, clear, keys } = setup();
        stub.on('POST', /\/transactions\/bulk-delete$/, { deleted: 1, hidden: 0 });

        await act(async () => { await result.current.bulkDeleteMutation.mutateAsync(); });

        const [call] = stub.callsTo('POST', /\/bulk-delete$/);
        expect(call!.body).toMatchObject({
            selection: { kind: 'explicit', headerIds: [H1], headerVersions: { [H1]: 3 } },
        });
        expect(clear).toHaveBeenCalled();
        expect(register.refresh).toHaveBeenCalled();
        expect(keys()).toContainEqual(['accounts', LEDGER]);
    });

    it('says the selection is out of date when the server names a changed row, and reloads', async () => {
        const { result, register, clear } = setup();
        stub.on('POST', /\/bulk-delete$/, problem(409, 'Changed.', 'bulk-version-conflict', { staleCount: 1 }));

        await act(async () => { await result.current.bulkDeleteMutation.mutateAsync().catch(() => undefined); });

        await waitFor(() => expect(result.current.staleSelectionNotice).not.toBeNull());
        expect(clear).toHaveBeenCalled();
        expect(register.refresh).toHaveBeenCalled();
        expect(result.current.deleteError).toBeNull();

        act(() => result.current.dismissStaleSelection());
        expect(result.current.staleSelectionNotice).toBeNull();
    });
});

describe('useBankRegisterActions: refreshAfterAccountChange', () => {
    it('re-reads the window and refreshes the accounts, the home screen and the scroll track', () => {
        const { result, register, keys } = setup();

        act(() => result.current.refreshAfterAccountChange());

        expect(register.refresh).toHaveBeenCalledTimes(1);
        expect(keys()).toContainEqual(['accounts', LEDGER]);
        expect(keys()).toContainEqual(['home', LEDGER]);
        expect(keys()).toContainEqual(['register-index-buckets', LEDGER, CHECKING_A]);
    });
});
