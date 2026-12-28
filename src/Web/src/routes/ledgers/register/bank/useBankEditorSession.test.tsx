import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { SHAPE_CURRENCIES, type ShapeCurrency } from '@/lib/boundaryTestFixtures';
import type { DisplayRow } from '@/lib/splitCollapse';
import type {
    BankRow,
    CreateTransactionRequest,
    PatchTransactionRequest,
    RegisterEntry,
} from '@/lib/types';

import { CHECKING_A, bankRow, groupEntry, txnEntry } from './bankRegisterFixtures';
import { bankDisplayRows, narrowToBankEntries } from './bankRegisterModel';
import { useBankEditorSession } from './useBankEditorSession';

/**
 * Which transaction the bank register's editor is open on, apart from the page that draws
 * it: the open and close transitions, the version an edit opens on, what a save does to the
 * focus cursor, and what a create does to a Duplicate's seed. The bodies a save and a create
 * hand to the register's writes run over the boundary matrix (engineering standards 5.2.1:
 * the three currency scales): the editor's figures reach the write untouched, to the last
 * place. Every name and figure is synthetic.
 */

const H1 = '00000000-0000-0000-0000-000000000c01';

const displayOf = (...entries: RegisterEntry[]): DisplayRow<BankRow>[] =>
    bankDisplayRows(narrowToBankEntries(entries), new Set());

interface SetupOptions {
    entries?: RegisterEntry[];
    patch?: (h: string, b: PatchTransactionRequest, v: number | null) => Promise<RegisterEntry[]>;
    create?: (b: CreateTransactionRequest) => Promise<unknown>;
}

function setup({
    entries = [txnEntry(bankRow({ headerId: H1, version: 3 }))],
    patch = async () => [],
    create = async () => undefined,
}: SetupOptions = {}) {
    const patchSpy = vi.fn(patch);
    const createSpy = vi.fn(create);
    const setFocusedRowId = vi.fn();
    const view = renderHook(() => useBankEditorSession({
        accountId: CHECKING_A,
        displayRows: displayOf(...entries),
        patch: patchSpy,
        create: createSpy,
        focus: { setFocusedRowId },
    }));
    return { ...view, patchSpy, createSpy, setFocusedRowId };
}

describe('useBankEditorSession: open and close', () => {
    it('opens a new-transaction editor, and opening a row editor closes it', () => {
        const { result } = setup();
        expect(result.current.isEditing).toBe(false);

        act(() => result.current.startCreate());
        expect(result.current.isCreatingNew).toBe(true);
        expect(result.current.isEditing).toBe(true);

        act(() => result.current.startEdit(H1));
        expect(result.current.isCreatingNew).toBe(false);
        expect(result.current.editingHeaderId).toBe(H1);

        act(() => result.current.startCreate());
        expect(result.current.editingHeaderId).toBeNull();
        expect(result.current.isCreatingNew).toBe(true);
    });

    it('seeds a new editor from a duplicated row, and cancelling drops the seed', () => {
        const { result } = setup();

        act(() => result.current.startDuplicate([bankRow({ payee: 'Payee 2' })]));
        expect(result.current.isCreatingNew).toBe(true);
        expect(result.current.duplicateSource).not.toBeNull();

        act(() => result.current.cancelEdit());
        expect(result.current.isCreatingNew).toBe(false);
        expect(result.current.duplicateSource).toBeNull();

        act(() => result.current.startCreate());
        expect(result.current.duplicateSource).toBeNull();
    });

    it('opening a row editor drops a Duplicate seed: a later New is blank, not the stale copy', () => {
        const { result } = setup();

        act(() => result.current.startDuplicate([bankRow({ payee: 'Payee 2' })]));
        expect(result.current.duplicateSource).not.toBeNull();

        act(() => result.current.startEdit(H1));
        expect(result.current.editingHeaderId).toBe(H1);
        expect(result.current.duplicateSource).toBeNull();

        act(() => result.current.startCreate());
        expect(result.current.duplicateSource).toBeNull();
    });

    it('seeds the reminder from a whole split and holds it until it is cleared', () => {
        const legs = [
            bankRow({ headerId: H1, id: 'a', txnGroupId: 'grp-1', legIndex: 0, amount: -6 }),
            bankRow({ headerId: H1, id: 'b', txnGroupId: 'grp-1', legIndex: 1, amount: -4 }),
        ];
        const { result } = setup({ entries: [groupEntry('grp-1', legs)] });

        act(() => result.current.startReminder(legs));
        expect(result.current.reminderFrom?.sourceAccountId).toBe(CHECKING_A);
        expect(result.current.reminderFrom?.prefill).toBeDefined();

        act(() => result.current.clearReminder());
        expect(result.current.reminderFrom).toBeNull();
    });
});

describe('useBankEditorSession: save', () => {
    it('opens the edit on the version the window shows, and a save names it', async () => {
        const { result, patchSpy } = setup();
        const body = { payee: 'Payee 3' } as PatchTransactionRequest;

        act(() => result.current.startEdit(H1));
        await act(async () => { await result.current.saveEdit(H1, body); });

        expect(patchSpy).toHaveBeenCalledWith(H1, body, 3);
        expect(result.current.editingHeaderId).toBeNull();
        expect(result.current.saveError).toBeNull();
    });

    it('moves the cursor onto the saved row\'s new identity: a single that became a split is g:<group>', async () => {
        const legs = [
            bankRow({ headerId: H1, id: 'a', txnGroupId: 'grp-9', legIndex: 0 }),
            bankRow({ headerId: H1, id: 'b', txnGroupId: 'grp-9', legIndex: 1 }),
        ];
        const { result, setFocusedRowId } = setup({ patch: async () => [groupEntry('grp-9', legs)] });

        act(() => result.current.startEdit(H1));
        await act(async () => { await result.current.saveEdit(H1, {} as PatchTransactionRequest); });

        expect(setFocusedRowId).toHaveBeenCalledWith('g:grp-9');
    });

    it('keeps the editor open and shows the refusal when the save fails', async () => {
        const { result, setFocusedRowId } = setup({
            patch: async () => { throw new Error('The amount is required.'); },
        });

        act(() => result.current.startEdit(H1));
        await act(async () => { await result.current.saveEdit(H1, {} as PatchTransactionRequest); });

        expect(result.current.editingHeaderId).toBe(H1);
        expect(result.current.saveError).not.toBeNull();
        expect(setFocusedRowId).not.toHaveBeenCalled();
    });

    it.each(Object.entries(SHAPE_CURRENCIES) as [ShapeCurrency, number][])(
        'hands %s (%i places) figures to the write untouched', async (_code, places) => {
            const amount = Number((12.345 + 0.1 + 0.2).toFixed(places));
            const { result, patchSpy } = setup();
            const body = { postings: [{ accountId: CHECKING_A, amount }] } as unknown as PatchTransactionRequest;

            act(() => result.current.startEdit(H1));
            await act(async () => { await result.current.saveEdit(H1, body); });

            expect(patchSpy.mock.calls[0]![1]).toBe(body);
            expect((patchSpy.mock.calls[0]![1] as unknown as { postings: { amount: number }[] }).postings[0]!.amount).toBe(amount);
        });
});

describe('useBankEditorSession: create', () => {
    it('closes the new-transaction editor once the create is confirmed', async () => {
        const { result, createSpy } = setup();
        const body = { payee: 'Payee 4' } as CreateTransactionRequest;

        act(() => result.current.startCreate());
        await act(async () => { await result.current.saveCreate(body); });

        expect(createSpy).toHaveBeenCalledWith(body);
        expect(result.current.isCreatingNew).toBe(false);
    });

    it('drops the copy\'s seed once the copy is saved: the next New is blank', async () => {
        const { result } = setup();

        act(() => result.current.startDuplicate([bankRow({ payee: 'Payee 2' })]));
        expect(result.current.duplicateSource).not.toBeNull();
        await act(async () => { await result.current.saveCreate({} as CreateTransactionRequest); });

        expect(result.current.duplicateSource).toBeNull();
        act(() => result.current.startCreate());
        expect(result.current.duplicateSource).toBeNull();
    });

    it('keeps the form and its seed when the create is refused', async () => {
        const { result } = setup({ create: async () => { throw new Error('Refused.'); } });

        act(() => result.current.startDuplicate([bankRow({ payee: 'Payee 2' })]));
        await act(async () => { await result.current.saveCreate({} as CreateTransactionRequest); });

        expect(result.current.isCreatingNew).toBe(true);
        expect(result.current.duplicateSource).not.toBeNull();
        expect(result.current.saveError).not.toBeNull();
    });

    it.each(Object.entries(SHAPE_CURRENCIES) as [ShapeCurrency, number][])(
        'hands %s (%i places) figures to the create untouched', async (_code, places) => {
            const amount = Number((1234.5 + 0.1 + 0.2).toFixed(places));
            const { result, createSpy } = setup();
            const body = { postings: [{ accountId: CHECKING_A, amount }] } as unknown as CreateTransactionRequest;

            act(() => result.current.startCreate());
            await act(async () => { await result.current.saveCreate(body); });

            expect(createSpy.mock.calls[0]![0]).toBe(body);
            expect((createSpy.mock.calls[0]![0] as unknown as { postings: { amount: number }[] }).postings[0]!.amount).toBe(amount);
        });
});
