import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as apiModule from '@/lib/api';
import type { BulkEditResponse, RegisterEntry } from '@/lib/types';
import type { UseSelectionResult } from '@/lib/useSelection';

import { useRegisterBulkEdit } from './useRegisterBulkEdit';

/**
 * FU-027: a bulk edit refreshes the register as the other bulk actions do, keeps a refusal in
 * its dialog without touching the selection, and holds a select-all's left-out rows until Done.
 */

const LEDGER = 'led-1';
const ACCOUNT = 'acc-1';

const entryOf = (headerId: string, version: number): RegisterEntry => ({
    kind: 'txn', groupId: null, legs: null, txn: { headerId, version } as never,
});

function setup(entries: RegisterEntry[] = [entryOf('h-1', 1), entryOf('h-2', 1)]) {
    const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    const invalidated = vi.spyOn(queryClient, 'invalidateQueries');
    const selection = {
        selection: { kind: 'explicit', accountId: ACCOUNT, headerIds: ['h-1', 'h-2'] },
        clear: vi.fn(),
    } as unknown as UseSelectionResult;
    const onRefresh = vi.fn();
    const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(
        () => useRegisterBulkEdit({ ledgerId: LEDGER, accountId: ACCOUNT, selection, onRefresh, entries }),
        { wrapper },
    );
    const keys = () => invalidated.mock.calls.map((c) => c[0]?.queryKey);
    return { result, keys, onRefresh, selection };
}

describe('useRegisterBulkEdit', () => {
    beforeEach(() => vi.restoreAllMocks());

    it('sends the selection and the value, then clears, reloads and closes', async () => {
        const edit = vi.spyOn(apiModule, 'bulkEditTransactions').mockResolvedValue({
            changed: 2, unchanged: 0, excluded: 0, excludedBy: [],
        });
        const { result, keys, onRefresh, selection } = setup();

        act(() => result.current.open('memo'));
        expect(result.current.field).toBe('memo');
        act(() => result.current.apply({ field: 'memo', memo: 'note' }));

        await waitFor(() => expect(result.current.field).toBeNull());
        // An explicit selection goes out with its headers' versions.
        expect(edit).toHaveBeenCalledWith(
            LEDGER, { ...selection.selection, headerVersions: { 'h-1': 1, 'h-2': 1 } }, { field: 'memo', memo: 'note' });
        expect(selection.clear).toHaveBeenCalledTimes(1);
        expect(onRefresh).toHaveBeenCalledTimes(1);
        expect(keys()).toContainEqual(['tags', LEDGER]);
        expect(keys()).toContainEqual(['home', LEDGER]);
        expect(keys()).toContainEqual(['register-index-buckets', LEDGER, ACCOUNT]);
    });

    it('keeps a refusal in the dialog and leaves the selection as it was', async () => {
        vi.spyOn(apiModule, 'bulkEditTransactions').mockRejectedValue(
            new apiModule.ApiError(422, '1 of the selected rows cannot take this date edit.', 'bulk-edit-refused'),
        );
        const { result, onRefresh, selection } = setup();

        act(() => result.current.open('date'));
        act(() => result.current.apply({ field: 'date', date: '2026-02-15' }));

        await waitFor(() => expect(result.current.error).toBe('1 of the selected rows cannot take this date edit.'));
        expect(result.current.field).toBe('date');
        expect(selection.clear).not.toHaveBeenCalled();
        expect(onRefresh).not.toHaveBeenCalled();
    });

    it('names each selected header\'s version from the window (FU-100)', async () => {
        const edit = vi.spyOn(apiModule, 'bulkEditTransactions').mockResolvedValue({
            changed: 2, unchanged: 0, excluded: 0, excludedBy: [],
        });
        const { result, selection } = setup([entryOf('h-1', 4), entryOf('h-2', 9)]);

        act(() => result.current.open('memo'));
        act(() => result.current.apply({ field: 'memo', memo: 'note' }));

        await waitFor(() => expect(edit).toHaveBeenCalled());
        expect(edit).toHaveBeenCalledWith(
            LEDGER,
            { ...selection.selection, headerVersions: { 'h-1': 4, 'h-2': 9 } },
            { field: 'memo', memo: 'note' },
        );
    });

    it('sends nothing, and says why, when a selected header is no longer in the window', async () => {
        const edit = vi.spyOn(apiModule, 'bulkEditTransactions').mockResolvedValue({
            changed: 2, unchanged: 0, excluded: 0, excludedBy: [],
        });
        const { result } = setup([entryOf('h-1', 4)]);

        act(() => result.current.open('memo'));
        act(() => result.current.apply({ field: 'memo', memo: 'note' }));

        await waitFor(() => expect(result.current.error).toMatch(/no longer loaded here/));
        expect(edit).not.toHaveBeenCalled();
    });

    it('says nothing was changed and reloads the window when rows changed since it loaded', async () => {
        vi.spyOn(apiModule, 'bulkEditTransactions').mockRejectedValue(
            new apiModule.ApiError(
                409, 'Rows changed.', 'bulk-version-conflict', undefined, [], [], undefined, [], undefined,
                { staleCount: 2, staleHeaderIds: ['h-1', 'h-2'], staleKeys: [] }),
        );
        const { result, onRefresh, selection } = setup();

        act(() => result.current.open('date'));
        act(() => result.current.apply({ field: 'date', date: '2026-02-15' }));

        await waitFor(() => expect(result.current.error)
            .toBe('2 of the selected rows changed since you loaded them. Nothing was changed.'));
        expect(onRefresh).toHaveBeenCalledTimes(1);
        expect(selection.clear).not.toHaveBeenCalled();
        expect(result.current.field).toBe('date');
    });

    it('holds a select-all\'s left-out rows until the dialog is closed', async () => {
        const response = {
            changed: 4, unchanged: 0, excluded: 2, excludedBy: [{ reason: 'split', count: 2 }],
        };
        vi.spyOn(apiModule, 'bulkEditTransactions').mockResolvedValue(response);
        const { result, onRefresh } = setup();

        act(() => result.current.open('category'));
        act(() => result.current.apply({ field: 'category', categoryId: 'c-1' }));

        await waitFor(() => expect(result.current.result).toEqual(response));
        expect(result.current.field).toBe('category');
        expect(onRefresh).toHaveBeenCalledTimes(1);

        act(() => result.current.close());
        expect(result.current.field).toBeNull();
        expect(result.current.result).toBeNull();
    });

    it('does not rewrite the next dialog with the answer to one closed meanwhile', async () => {
        let resolve!: (r: BulkEditResponse) => void;
        vi.spyOn(apiModule, 'bulkEditTransactions').mockReturnValue(new Promise((r) => { resolve = r; }));
        const { result, onRefresh } = setup();

        act(() => result.current.open('payee'));
        act(() => result.current.apply({ field: 'payee', payee: 'x' }));
        act(() => result.current.close());
        act(() => result.current.open('memo'));
        await act(async () => resolve({ changed: 1, unchanged: 0, excluded: 1, excludedBy: [{ reason: 'split', count: 1 }] }));

        await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(1));
        expect(result.current.field).toBe('memo');
        expect(result.current.result).toBeNull();
    });
});
