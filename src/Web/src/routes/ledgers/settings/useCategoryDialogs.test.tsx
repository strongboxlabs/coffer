import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClientProvider } from '@tanstack/react-query';

import { problem, stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import type { AccountSummary, CategoryNode } from '@/lib/types';
import { LEDGER_ID, testQueryClient } from '../structure/structureTestFixtures';
import {
    useCategoryDialogs,
    useCreateCategory,
    useMergeCategory,
    useMoveCategory,
    useRenameCategory,
} from './useCategoryDialogs';

// The category flows' state and writes (useCategoryDialogs), read through the hooks the desktop's
// dialogs and the phone's sheets share, the server mocked at fetch. No money is written: a created
// category carries an opening balance of the constant 0, so the boundary matrix does not apply. Every
// name is invented.

const CONFLICT = 'categories-version-conflict';

function node(over: Partial<CategoryNode> & { id: string; name: string }): CategoryNode {
    return {
        parentId: null, isSystem: false, isActive: true, categoryKind: 'expense', version: 3,
        transactionCount: 0, childCount: 0, total: 0, ...over,
    } as CategoryNode;
}

const accountsOf = (nodes: CategoryNode[]): AccountSummary[] => nodes.map((c) => ({
    id: c.id, ledgerId: LEDGER_ID, parentId: c.parentId, name: c.name, accountType: 'category',
    categoryKind: c.categoryKind, currencyCode: 'USD', isActive: c.isActive, isSystem: c.isSystem,
    feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null, isTradeCommission: false,
    institutionName: null, version: c.version,
} as AccountSummary));

const CATEGORY_A = node({ id: 'c1', name: 'Category A', version: 3, childCount: 1, transactionCount: 2 });
const CATEGORY_A1 = node({ id: 'c2', name: 'Category A1', parentId: 'c1', version: 6 });
const CATEGORY_B = node({ id: 'c3', name: 'Category B', version: 4 });
const INCOME_A = node({ id: 'c4', name: 'Income A', categoryKind: 'income', version: 2 });
const ALL = [CATEGORY_A, CATEGORY_A1, CATEGORY_B, INCOME_A];
const ACCOUNTS = accountsOf(ALL);

let stub: FetchStub;
beforeEach(() => { stub = stubFetch(); });
afterEach(() => { vi.unstubAllGlobals(); });

function wrapper() {
    const queryClient = testQueryClient();
    return {
        queryClient,
        Wrapper: ({ children }: { children: ReactNode }) => (
            <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
        ),
    };
}

const noop = () => undefined;

describe('create', () => {
    it('sends a top-level category with the constant 0 opening balance, then saves and closes', async () => {
        stub.on('POST', /\/accounts$/, () => ({ id: 'new' }));
        const onSaved = vi.fn();
        const onClose = vi.fn();
        const { Wrapper } = wrapper();
        const { result } = renderHook(
            () => useCreateCategory({ ledgerId: LEDGER_ID, accounts: ACCOUNTS, onClose, onSaved }),
            { wrapper: Wrapper },
        );

        act(() => result.current.setName('  Category C  '));
        act(() => result.current.submit());

        await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
        expect(onClose).toHaveBeenCalledTimes(1);
        const calls = stub.callsTo('POST', /\/accounts$/);
        expect(calls).toHaveLength(1);
        expect(calls[0]!.path).toBe(`/api/ledgers/${LEDGER_ID}/accounts`);
        expect(calls[0]!.body).toEqual({
            name: 'Category C', accountType: 'category', categoryKind: 'expense', parentId: null, openingBalance: 0,
        });
    });

    it('names what is missing from the first render, and refuses with the same sentence', () => {
        const { Wrapper } = wrapper();
        const { result } = renderHook(
            () => useCreateCategory({ ledgerId: LEDGER_ID, accounts: ACCOUNTS, onClose: noop, onSaved: noop }),
            { wrapper: Wrapper },
        );
        expect(result.current.unmet).toBe('Name is required.');
        expect(result.current.error).toBeNull();

        act(() => result.current.submit());
        expect(result.current.error).toBe('Name is required.');

        act(() => result.current.setName('Category C'));
        expect(result.current.unmet).toBeNull();

        act(() => result.current.setTopLevel(false));
        expect(result.current.unmet).toBe('Pick a parent category, or choose Top level.');
        act(() => result.current.submit());
        expect(result.current.error).toBe('Pick a parent category, or choose Top level.');
        expect(stub.calls).toHaveLength(0);

        act(() => result.current.setParentId('c1'));
        expect(result.current.unmet).toBeNull();
    });

    it('locks the preset parent, takes its kind, and sends that parent', async () => {
        stub.on('POST', /\/accounts$/, () => ({ id: 'new' }));
        const { Wrapper } = wrapper();
        const { result } = renderHook(
            () => useCreateCategory({
                ledgerId: LEDGER_ID, accounts: ACCOUNTS, presetParentId: 'c4', presetKind: 'expense',
                onClose: noop, onSaved: noop,
            }),
            { wrapper: Wrapper },
        );
        expect(result.current.parentLocked).toBe(true);
        expect(result.current.kind).toBe('income');
        expect(result.current.topLevel).toBe(false);
        expect(result.current.categoryPath('c4', '?')).toBe('Income A');

        act(() => result.current.setName('Income A1'));
        act(() => result.current.submit());
        await waitFor(() => expect(stub.callsTo('POST', /\/accounts$/)).toHaveLength(1));
        expect(stub.calls[0]!.body).toMatchObject({ parentId: 'c4', categoryKind: 'income' });
    });

    it('drops a parent picked under another kind when the kind changes', () => {
        const { Wrapper } = wrapper();
        const { result } = renderHook(
            () => useCreateCategory({ ledgerId: LEDGER_ID, accounts: ACCOUNTS, onClose: noop, onSaved: noop }),
            { wrapper: Wrapper },
        );
        act(() => result.current.setTopLevel(false));
        act(() => result.current.setParentId('c1'));
        expect(result.current.isEligible(ACCOUNTS[0]!)).toBe(true);
        act(() => result.current.changeKind('income'));
        expect(result.current.kind).toBe('income');
        expect(result.current.parentId).toBeNull();
        expect(result.current.isEligible(ACCOUNTS[0]!)).toBe(false);
        expect(result.current.isEligible(ACCOUNTS[3]!)).toBe(true);
    });

    it('shows the server\'s sentence when the write fails', async () => {
        stub.on('POST', /\/accounts$/, () => problem(422, 'A category named that exists.', 'name-exists'));
        const onSaved = vi.fn();
        const { Wrapper } = wrapper();
        const { result } = renderHook(
            () => useCreateCategory({ ledgerId: LEDGER_ID, accounts: ACCOUNTS, onClose: noop, onSaved }),
            { wrapper: Wrapper },
        );
        act(() => result.current.setName('Category A'));
        act(() => result.current.submit());
        await waitFor(() => expect(result.current.error).toBe('A category named that exists.'));
        expect(onSaved).not.toHaveBeenCalled();
    });
});

describe('rename', () => {
    it('sends the trimmed name at the version the flow opened on, ignoring a later list refetch', async () => {
        stub.on('PATCH', /\/accounts\/c1$/, () => ({}));
        const onSaved = vi.fn();
        const onClose = vi.fn();
        const { Wrapper } = wrapper();
        const { result, rerender } = renderHook(
            ({ opened }: { opened: CategoryNode }) =>
                useRenameCategory({ ledgerId: LEDGER_ID, node: opened, onClose, onSaved }),
            { wrapper: Wrapper, initialProps: { opened: CATEGORY_A } },
        );
        // The list refetches under the open flow: the version it names is still the one it opened on.
        rerender({ opened: { ...CATEGORY_A, version: 9, name: 'Moved on' } });
        expect(result.current.node.version).toBe(3);

        act(() => result.current.setName('  Category Z  '));
        act(() => result.current.submit());
        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
        expect(onSaved).toHaveBeenCalledTimes(1);
        expect(stub.calls[0]!.method).toBe('PATCH');
        expect(stub.calls[0]!.path).toBe(`/api/ledgers/${LEDGER_ID}/accounts/c1`);
        expect(stub.calls[0]!.body).toEqual({ name: 'Category Z', version: 3 });
    });

    it('refuses an empty name, and closes without a request for an unchanged one', () => {
        const onClose = vi.fn();
        const { Wrapper } = wrapper();
        const { result } = renderHook(
            () => useRenameCategory({ ledgerId: LEDGER_ID, node: CATEGORY_A, onClose, onSaved: noop }),
            { wrapper: Wrapper },
        );
        act(() => result.current.setName('   '));
        act(() => result.current.submit());
        expect(result.current.error).toBe('Name is required.');
        expect(onClose).not.toHaveBeenCalled();

        act(() => result.current.setName(' Category A '));
        act(() => result.current.submit());
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(stub.calls).toHaveLength(0);
    });
});

describe('move', () => {
    it('stays unchanged until the parent differs, refuses no pick, and sends null for the top level', async () => {
        stub.on('PATCH', /\/categories\/c2\/parent$/, () => undefined);
        const onSaved = vi.fn();
        const { Wrapper } = wrapper();
        const { result } = renderHook(
            () => useMoveCategory({
                ledgerId: LEDGER_ID, node: CATEGORY_A1, accounts: ACCOUNTS, onClose: noop, onSaved,
            }),
            { wrapper: Wrapper },
        );
        expect(result.current.unchanged).toBe(true);
        expect(result.current.needsPick).toBe(false);

        act(() => result.current.setParentId(null));
        expect(result.current.needsPick).toBe(true);
        act(() => result.current.submit());
        expect(result.current.error).toBe('Pick a parent category, or choose Top level.');
        expect(stub.calls).toHaveLength(0);

        act(() => result.current.setTopLevel(true));
        expect(result.current.unchanged).toBe(false);
        act(() => result.current.submit());
        await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
        expect(stub.calls[0]!.body).toEqual({ parentId: null, version: 6 });
    });

    it('leaves the category and its subtree out of the parents it offers', () => {
        const { Wrapper } = wrapper();
        const { result } = renderHook(
            () => useMoveCategory({
                ledgerId: LEDGER_ID, node: CATEGORY_A, accounts: ACCOUNTS, onClose: noop, onSaved: noop,
            }),
            { wrapper: Wrapper },
        );
        const offered = ACCOUNTS.filter(result.current.isEligible).map((a) => a.id);
        expect(offered).toEqual(['c3']);
    });
});

describe('merge', () => {
    it('sends the target at the source\'s version and reports what it did', async () => {
        stub.on('POST', /\/categories\/c1\/merge$/, () => ({
            transactionsMoved: 2, childrenReparented: 1, savedReportsRepointed: 0,
        }));
        const onSaved = vi.fn();
        const onMerged = vi.fn();
        const { Wrapper } = wrapper();
        const { result } = renderHook(
            () => useMergeCategory({
                ledgerId: LEDGER_ID, node: CATEGORY_A, accounts: ACCOUNTS, onClose: noop, onSaved, onMerged,
            }),
            { wrapper: Wrapper },
        );
        expect(result.current.hasTarget).toBe(true);
        expect(result.current.targetName).toBeNull();

        act(() => result.current.setTargetId('c4'));
        expect(result.current.targetName).toBe('Income A');
        expect(result.current.kindChanges).toBe(true);
        expect(result.current.txns).toBe(2);
        expect(result.current.kids).toBe(1);

        act(() => result.current.submit());
        await waitFor(() => expect(onMerged).toHaveBeenCalledTimes(1));
        expect(onMerged).toHaveBeenCalledWith({
            from: 'Category A', into: 'Income A', transactionsMoved: 2, childrenReparented: 1, savedReportsRepointed: 0,
        });
        expect(onSaved).toHaveBeenCalledTimes(1);
        expect(stub.calls[0]!.body).toEqual({ targetId: 'c4', version: 3 });
    });

    it('keeps a missing-rate refusal apart from other failures', async () => {
        const rate = { fromCurrency: 'EUR', toCurrency: 'USD', date: '2026-01-05', reason: 'rate_unavailable' };
        stub.on('POST', /\/categories\/c1\/merge$/, () => problem(
            422, 'No rate.', 'rate-unavailable', { rateUnavailable: rate }));
        const { Wrapper } = wrapper();
        const { result } = renderHook(
            () => useMergeCategory({
                ledgerId: LEDGER_ID, node: CATEGORY_A, accounts: ACCOUNTS, onClose: noop, onSaved: noop,
            }),
            { wrapper: Wrapper },
        );
        act(() => result.current.setTargetId('c3'));
        act(() => result.current.submit());
        await waitFor(() => expect(result.current.error).not.toBeNull());
        expect(result.current.error).toEqual({ kind: 'rate', missing: rate });

        stub.on('POST', /\/categories\/c1\/merge$/, () => problem(422, 'Not allowed.', 'something-else'));
        act(() => result.current.submit());
        await waitFor(() => expect(result.current.error).toEqual({ kind: 'text', message: 'Not allowed.' }));
    });

    it('has no target when the ledger holds no other category of the kind to merge into', () => {
        const lone = [CATEGORY_B];
        const { Wrapper } = wrapper();
        const { result } = renderHook(
            () => useMergeCategory({
                ledgerId: LEDGER_ID, node: CATEGORY_B, accounts: accountsOf(lone), onClose: noop, onSaved: noop,
            }),
            { wrapper: Wrapper },
        );
        expect(result.current.hasTarget).toBe(false);
    });
});

describe('the host', () => {
    it('refreshes the categories, accounts and register together after a save, and the saved reports after a merge', () => {
        const { queryClient, Wrapper } = wrapper();
        const spy = vi.spyOn(queryClient, 'invalidateQueries');
        const { result } = renderHook(
            () => useCategoryDialogs({ ledgerId: LEDGER_ID, categories: ALL }), { wrapper: Wrapper });

        act(() => result.current.onSaved());
        const keys = spy.mock.calls.map((c) => JSON.stringify((c[0] as { queryKey: unknown[] }).queryKey));
        expect(keys).toEqual(expect.arrayContaining([
            JSON.stringify(['categories', LEDGER_ID]),
            JSON.stringify(['accounts', LEDGER_ID]),
            JSON.stringify(['register', LEDGER_ID]),
        ]));
        const afterSave = spy.mock.calls.length;

        act(() => result.current.onMergeSaved());
        expect(spy.mock.calls.length).toBeGreaterThan(afterSave * 2);
    });

    it('deletes at the version the confirm opened on, with If-Match, then closes the confirm', async () => {
        stub.on('DELETE', /\/categories\/c3$/, () => undefined);
        const { Wrapper } = wrapper();
        const { result } = renderHook(
            () => useCategoryDialogs({ ledgerId: LEDGER_ID, categories: ALL }), { wrapper: Wrapper });

        act(() => result.current.askDelete(CATEGORY_B));
        expect(result.current.deleteTarget).toEqual(CATEGORY_B);
        act(() => result.current.deleteMut.mutate(CATEGORY_B));
        await waitFor(() => expect(result.current.deleteTarget).toBeNull());
        const call = stub.calls[0]!;
        expect(call.method).toBe('DELETE');
        expect(call.path).toBe(`/api/ledgers/${LEDGER_ID}/categories/c3`);
        expect(call.headers.get('If-Match')).not.toBeNull();
    });

    it('clears the last delete failure when a delete is asked again', async () => {
        stub.on('DELETE', /\/categories\/c3$/, () => problem(422, 'Still in use.', 'category-in-use'));
        const { Wrapper } = wrapper();
        const { result } = renderHook(
            () => useCategoryDialogs({ ledgerId: LEDGER_ID, categories: ALL }), { wrapper: Wrapper });
        act(() => result.current.askDelete(CATEGORY_B));
        act(() => result.current.deleteMut.mutate(CATEGORY_B));
        await waitFor(() => expect(result.current.deleteMut.isError).toBe(true));

        act(() => result.current.askDelete(CATEGORY_B));
        await waitFor(() => expect(result.current.deleteMut.isError).toBe(false));
    });

    it('reactivates at the version the list holds now, but deactivates at the version the confirm opened on', async () => {
        stub.on('PATCH', /\/accounts\/c3\/active$/, () => undefined);
        const inactive = { ...CATEGORY_B, isActive: false, version: 4 };
        const listNow = [CATEGORY_A, { ...inactive, version: 7 }];
        const { Wrapper } = wrapper();
        const { result } = renderHook(
            () => useCategoryDialogs({ ledgerId: LEDGER_ID, categories: listNow }), { wrapper: Wrapper });

        act(() => result.current.reactivate(inactive));
        await waitFor(() => expect(stub.calls).toHaveLength(1));
        expect(stub.calls[0]!.body).toEqual({ active: true, version: 7 });

        act(() => result.current.askDeactivate(CATEGORY_B));
        expect(result.current.deactivating).toEqual(CATEGORY_B);
        act(() => result.current.confirmDeactivate(CATEGORY_B));
        await waitFor(() => expect(result.current.deactivating).toBeNull());
        expect(stub.calls[1]!.body).toEqual({ active: false, version: 4 });
    });

    it('hands a delete over to the merge flow on the same row', () => {
        const { Wrapper } = wrapper();
        const { result } = renderHook(
            () => useCategoryDialogs({ ledgerId: LEDGER_ID, categories: ALL }), { wrapper: Wrapper });
        act(() => result.current.askDelete(CATEGORY_A));
        act(() => result.current.mergeInstead(CATEGORY_A));
        expect(result.current.deleteTarget).toBeNull();
        expect(result.current.dialog).toEqual({ kind: 'merge', node: CATEGORY_A });
    });
});

describe('where the version-conflict dialog sits', () => {
    function Host({ placement }: { placement?: 'sheet' }) {
        const rename = useRenameCategory({
            ledgerId: LEDGER_ID, node: CATEGORY_A, onClose: noop, onSaved: noop, placement,
        });
        return (
            <>
                <button type="button" onClick={() => { rename.setName('Category Z'); }}>Edit</button>
                <button type="button" onClick={rename.submit}>Save</button>
                {rename.conflictDialog}
            </>
        );
    }
    function renderHost(placement?: 'sheet') {
        const { Wrapper } = wrapper();
        stub.on('PATCH', /\/accounts\/c1$/, () => problem(409, 'Changed.', CONFLICT, {
            entity: 'categories', entityId: 'c1', currentVersion: 5, current: { name: 'Category Y', version: 5 },
        }));
        render(<Wrapper><Host placement={placement} /></Wrapper>);
    }

    it('is a centred dialog by default', async () => {
        renderHost();
        const user = userEvent.setup();
        await user.click(screen.getByRole('button', { name: 'Edit' }));
        await user.click(screen.getByRole('button', { name: 'Save' }));
        const dialog = await screen.findByRole('dialog', { name: /changed while you were editing/i });
        expect(dialog.className).toContain('rounded-lg');
        expect(dialog.className).not.toContain('rounded-t-lg');
    });

    it('is a sheet when the host asks for one', async () => {
        renderHost('sheet');
        const user = userEvent.setup();
        await user.click(screen.getByRole('button', { name: 'Edit' }));
        await user.click(screen.getByRole('button', { name: 'Save' }));
        const dialog = await screen.findByRole('dialog', { name: /changed while you were editing/i });
        expect(dialog.className).toContain('rounded-t-lg');
    });
});
