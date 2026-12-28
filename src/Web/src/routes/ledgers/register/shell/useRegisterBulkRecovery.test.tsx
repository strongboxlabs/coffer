import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as apiModule from '@/lib/api';
import type { RegisterEntry } from '@/lib/types';
import type { SelectionRequest } from '@/lib/types/selection';
import type { UseSelectionResult } from '@/lib/useSelection';

import type { AcceptVerdict, ReviewRow } from './acceptSelection';
import { useRegisterBulkRecovery } from './useRegisterBulkRecovery';

/**
 * The bulk recovery actions both registers share. Each is a precise writer
 * (ADR-0079 as amended 2026-11-03): it refreshes its own register in place and
 * the home screen's reads, and never the register's window key, which would move
 * the reader off their rows.
 */

const LEDGER = 'led-1';
const ACCOUNT = 'acc-1';

/** A register entry that still needs review, as the window holds it. */
function entry(
    headerId: string,
    version: number,
    payee = `Payee ${headerId}`,
    over: Record<string, unknown> = {},
): RegisterEntry {
    return {
        kind: 'txn', groupId: null, legs: null,
        txn: {
            headerId, version, payee, needsReview: true, isReadOnly: false,
            createdAt: '2026-01-02T00:00:00.000Z', ...over,
        },
    } as unknown as RegisterEntry;
}

function setup(options: {
    entries?: RegisterEntry[];
    selected?: string[];
    judge?: (row: ReviewRow) => Promise<AcceptVerdict>;
} = {}) {
    const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    const invalidated = vi.spyOn(queryClient, 'invalidateQueries');
    const selected = options.selected ?? ['h-1'];
    const clear = vi.fn();
    const setExplicit = vi.fn();
    const selection = {
        selection: { kind: 'explicit', accountId: ACCOUNT, headerIds: selected },
        isSelected: (headerId: string) => selected.includes(headerId),
        clear,
        setExplicit,
    } as unknown as UseSelectionResult;
    const onRefresh = vi.fn();
    const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(
        () => useRegisterBulkRecovery({
            ledgerId: LEDGER, accountId: ACCOUNT, selection, onRefresh,
            entries: options.entries ?? [entry('h-1', 3)],
            accept: { judge: options.judge ?? (async () => ({ kind: 'plain' })) },
        }),
        { wrapper },
    );
    const keys = () => invalidated.mock.calls.map((c) => c[0]?.queryKey);
    return { result, keys, onRefresh, setExplicit };
}

function expectHomeRefreshedNotRegister(keys: () => unknown[]) {
    expect(keys()).toContainEqual(['home', LEDGER]);
    expect(keys()).toContainEqual(['overview', LEDGER]);
    expect(keys()).toContainEqual(['budget-progress', LEDGER]);
    expect(keys().some((k) => Array.isArray(k) && k[0] === 'register')).toBe(false);
}

describe('useRegisterBulkRecovery', () => {
    beforeEach(() => vi.restoreAllMocks());

    it('a landed unhide refreshes the home screen\'s reads, not the register\'s window', async () => {
        vi.spyOn(apiModule, 'bulkUnhideTransactions').mockResolvedValue({} as never);
        const { result, keys, onRefresh } = setup();

        act(() => result.current.onBulkUnhide());

        await waitFor(() => expect(onRefresh).toHaveBeenCalled());
        expectHomeRefreshedNotRegister(keys);
    });

    it('a landed approve refreshes the home screen\'s reads, not the register\'s window', async () => {
        vi.spyOn(apiModule, 'bulkApproveTransactions').mockResolvedValue({ approved: 1 });
        const { result, keys, onRefresh } = setup();

        act(() => result.current.onBulkApprove());

        await waitFor(() => expect(onRefresh).toHaveBeenCalled());
        expectHomeRefreshedNotRegister(keys);
        // The rows the editor would accept, by id and at the version the window showed.
        expect(apiModule.bulkApproveTransactions).toHaveBeenCalledWith(LEDGER, {
            kind: 'explicit', accountId: ACCOUNT, headerIds: ['h-1'], headerVersions: { 'h-1': 3 },
            includeSubcategories: undefined,
        });
        expect(result.current.acceptNotice).toBeNull();
    });

    it('a landed move refreshes the home screen\'s reads, not the register\'s window', async () => {
        vi.spyOn(apiModule, 'bulkMoveToAccount').mockResolvedValue({} as never);
        const { result, keys, onRefresh } = setup();

        act(() => result.current.onMoveConfirm('acc-2'));

        await waitFor(() => expect(onRefresh).toHaveBeenCalled());
        expectHomeRefreshedNotRegister(keys);
    });
});

describe('useRegisterBulkRecovery: Accept follows the editor\'s Accept', () => {
    beforeEach(() => vi.restoreAllMocks());

    it('accepts the rows whose editor would accept them and leaves the others, named', async () => {
        const approve = vi.spyOn(apiModule, 'bulkApproveTransactions').mockResolvedValue({ approved: 1 });
        const { result, onRefresh, setExplicit } = setup({
            entries: [entry('h-1', 3), entry('h-2', 5, 'Fund A')],
            selected: ['h-1', 'h-2'],
            judge: async (row) => (row.headerId === 'h-2'
                ? { kind: 'skip', reasons: ['Security is required.'] }
                : { kind: 'plain' }),
        });

        act(() => result.current.onBulkApprove());

        await waitFor(() => expect(onRefresh).toHaveBeenCalled());
        // Only the accepted row goes to the server; the skipped one is never named.
        expect(approve).toHaveBeenCalledTimes(1);
        expect(approve.mock.calls[0]![1]).toMatchObject({ headerIds: ['h-1'], headerVersions: { 'h-1': 3 } });
        expect(result.current.acceptNotice).toContain('1 accepted.');
        expect(result.current.acceptNotice).toContain('Fund A (Security is required.)');
        // Not kept selected: the reloaded window may not hold it, and a selection naming a row
        // that is not loaded is refused by every bulk action after it.
        expect(setExplicit).not.toHaveBeenCalled();
    });

    it('accepts a row through its save at the version the window showed, not through the bulk approve', async () => {
        const approve = vi.spyOn(apiModule, 'bulkApproveTransactions').mockResolvedValue({ approved: 0 });
        const save = vi.fn().mockResolvedValue(undefined);
        const { result, onRefresh } = setup({
            entries: [entry('h-1', 7)],
            judge: async () => ({ kind: 'save', save }),
        });

        act(() => result.current.onBulkApprove());

        await waitFor(() => expect(onRefresh).toHaveBeenCalled());
        expect(save).toHaveBeenCalledWith(7);
        expect(approve).not.toHaveBeenCalled();
        expect(result.current.acceptNotice).toBeNull();
    });

    it('names a row whose save the server refused', async () => {
        vi.spyOn(apiModule, 'bulkApproveTransactions').mockResolvedValue({ approved: 0 });
        const { result, onRefresh } = setup({
            judge: async () => ({ kind: 'save', save: async () => { throw new Error('It changed since you loaded it.'); } }),
        });

        act(() => result.current.onBulkApprove());

        await waitFor(() => expect(onRefresh).toHaveBeenCalled());
        expect(result.current.acceptNotice).toContain('could not be saved');
        expect(result.current.acceptNotice).toContain('It changed since you loaded it.');
    });

    it('leaves the legs an open editor was seeded from alone: it holds a draft built from them', async () => {
        vi.spyOn(apiModule, 'bulkApproveTransactions').mockResolvedValue({ approved: 1 });
        const removed = vi.spyOn(QueryClient.prototype, 'removeQueries');
        const { result, onRefresh } = setup();

        act(() => result.current.onBulkApprove());

        await waitFor(() => expect(onRefresh).toHaveBeenCalled());
        expect(removed).not.toHaveBeenCalled();
    });

    it('refuses a selection naming a row that is not loaded, before anything is judged or sent', async () => {
        const approve = vi.spyOn(apiModule, 'bulkApproveTransactions').mockResolvedValue({ approved: 0 });
        const judge = vi.fn(async (): Promise<AcceptVerdict> => ({ kind: 'plain' }));
        const { result } = setup({ entries: [entry('h-1', 3)], selected: ['h-1', 'h-gone'], judge });

        act(() => result.current.onBulkApprove());

        await waitFor(() => expect(result.current.acceptNotice).toContain('no longer loaded'));
        expect(judge).not.toHaveBeenCalled();
        expect(approve).not.toHaveBeenCalled();
    });

    describe('a select-all', () => {
        const SELECTED_AT = '2026-01-03T00:00:00.000Z';
        const page = (entries: RegisterEntry[], next: string | null) =>
            ({ entries, cursorForOlder: next, cursorForNewer: null });

        function setupAll(judge: (row: ReviewRow) => Promise<AcceptVerdict>) {
            const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
            const onRefresh = vi.fn();
            const picked: SelectionRequest = {
                kind: 'all', accountId: ACCOUNT, statusFilter: 'all', selectedAt: SELECTED_AT,
                excludeIds: ['h-9'], search: 'fund',
            };
            const selection = {
                selection: picked,
                // The selection's own rule: unchecked rows, and the cut-off on created_at.
                isSelected: (headerId: string, createdAt: string) =>
                    !picked.excludeIds.includes(headerId) && createdAt <= SELECTED_AT,
                clear: vi.fn(), setExplicit: vi.fn(),
            } as unknown as UseSelectionResult;
            const { result } = renderHook(
                () => useRegisterBulkRecovery({
                    ledgerId: LEDGER, accountId: ACCOUNT, selection, onRefresh, entries: [], accept: { judge },
                }),
                { wrapper: ({ children }: { children: ReactNode }) => (
                    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
                ) },
            );
            return { result, onRefresh };
        }

        it('judges every row of its view, loaded or not, within its cut-off and its unchecked rows', async () => {
            const approve = vi.spyOn(apiModule, 'bulkApproveTransactions').mockResolvedValue({ approved: 2 });
            const fetchRegister = vi.spyOn(apiModule, 'fetchRegister')
                .mockResolvedValueOnce(page([
                    entry('h-1', 3),
                    entry('h-9', 1),
                    // Landed after the select-all was pressed: not part of it.
                    entry('h-late', 1, 'Late', { createdAt: '2026-01-04T00:00:00.000Z' }),
                ], 'c-1'))
                .mockResolvedValueOnce(page([entry('h-2', 4)], null));
            const judged: string[] = [];
            const { result, onRefresh } = setupAll(async (row) => {
                judged.push(row.headerId);
                return { kind: 'plain' };
            });

            act(() => result.current.onBulkApprove());

            await waitFor(() => expect(onRefresh).toHaveBeenCalled());
            // The view is read under the selection's own filter, at its status, page by page.
            expect(fetchRegister.mock.calls[0]![0]).toMatchObject({
                ledgerId: LEDGER, accountId: ACCOUNT, limit: 500,
                filter: { search: 'fund', status: 'needs_review' },
            });
            expect(fetchRegister.mock.calls[1]![0]).toMatchObject({ cursor: 'c-1', direction: 'before' });
            expect(judged.sort()).toEqual(['h-1', 'h-2']);
            // Still a select-all: the server's own predicate narrows it as it always did.
            expect(approve.mock.calls[0]![1]).toEqual(expect.objectContaining({
                kind: 'all', selectedAt: SELECTED_AT, excludeIds: ['h-9'],
            }));
        });

        it('names the rows it is not to take, and leaves a read-only row to the server', async () => {
            const approve = vi.spyOn(apiModule, 'bulkApproveTransactions').mockResolvedValue({ approved: 1 });
            vi.spyOn(apiModule, 'fetchRegister').mockResolvedValue(page([
                entry('h-1', 3),
                entry('h-2', 4, 'Fund A'),
                entry('h-3', 5),
                // The register shows it read-only: its editor never opens and the server skips it.
                entry('h-ro', 1, 'Counterpart', { isReadOnly: true }),
            ], null));
            const judge = vi.fn(async (row: ReviewRow): Promise<AcceptVerdict> => {
                if (row.headerId === 'h-2') return { kind: 'skip', reasons: ['Security is required.'] };
                if (row.headerId === 'h-3') return { kind: 'save', save: async () => undefined };
                return { kind: 'plain' };
            });
            const { result, onRefresh } = setupAll(judge);

            act(() => result.current.onBulkApprove());

            await waitFor(() => expect(onRefresh).toHaveBeenCalled());
            // The skipped row and the row saved on its own are left out of the approve; the
            // read-only row is neither judged nor named, so it cannot refuse the batch.
            expect(approve.mock.calls[0]![1]).toMatchObject({ kind: 'all', excludeIds: ['h-9', 'h-2', 'h-3'] });
            expect(judge.mock.calls.map((c) => c[0].headerId).sort()).toEqual(['h-1', 'h-2', 'h-3']);
            expect(result.current.acceptNotice).toContain('Fund A (Security is required.)');
        });
    });
});
