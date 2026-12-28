import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import { POSITIONS } from '@/lib/boundaryTestFixtures';
import type { InvestmentRow, RegisterEntry } from '@/lib/types';
import type { UseWindowedRegisterResult } from '@/lib/useWindowedRegister';

import type { Guarded, GuardArgs } from '../shell/useTransactionConflict';
import {
    BROKERAGE, HEADER, SETTLED, buyHint, feedRow, leg,
} from './investmentAcceptFixtures';
import { useInvestmentEditorSession } from './useInvestmentEditorSession';

/**
 * Which transaction the investment register's editor is open on, apart from the page that
 * draws it: the open and close transitions, what a save or a create does to the window,
 * and the `mode` the editor is handed. Mocked at `fetch`, so the real client reads the
 * leg set the editor seeds from. The seed runs over the boundary matrix (engineering
 * standards 5.2.1): the shares and the settled figure it opens with are the feed's, to the
 * last place, and the entries a save hands the window are the server's, untouched. Every
 * name and figure is synthetic.
 */

const LEDGER = 'led-1';
const SURVIVOR = '00000000-0000-0000-0000-000000000bbb';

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

interface SetupOptions {
    entries?: RegisterEntry[];
    reseatIfMoved?: () => boolean;
}

function setup({ entries = [entryOf(row())], reseatIfMoved = () => false }: SetupOptions = {}) {
    stub = stubFetch();
    const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const invalidated = vi.spyOn(queryClient, 'invalidateQueries');
    // The window as the page holds it: the hook reads `entries` on every render, so a test
    // that moves the window mutates this object and renders again.
    const register = {
        entries,
        refresh: vi.fn(),
        replaceHeaderEntries: vi.fn(),
    } as unknown as UseWindowedRegisterResult;
    const refreshLoadedBalances = vi.fn(async () => undefined);
    const applySavedEntries = vi.fn();
    const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    const view = renderHook(() => useInvestmentEditorSession({
        ledgerId: LEDGER,
        accountId: BROKERAGE,
        register,
        refreshLoadedBalances,
        reseatIfMoved,
        applySavedEntries,
        conflicts: passThrough,
        conflictLabels: { accountName: () => '', securityName: () => '' },
    }), { wrapper });
    const keys = () => invalidated.mock.calls.map((c) => c[0]?.queryKey);
    return { ...view, register, refreshLoadedBalances, applySavedEntries, keys };
}

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('useInvestmentEditorSession: open and close', () => {
    it('opens a new-transaction editor, and opening a row editor closes it', () => {
        const { result } = setup();
        expect(result.current.isEditing).toBe(false);

        act(() => result.current.startCreate());
        expect(result.current.isCreatingNew).toBe(true);
        expect(result.current.isEditing).toBe(true);
        expect(result.current.newMode.kind).toBe('new');

        act(() => result.current.startEdit(HEADER));
        expect(result.current.isCreatingNew).toBe(false);
        expect(result.current.editingHeaderId).toBe(HEADER);

        act(() => result.current.startCreate());
        expect(result.current.editingHeaderId).toBeNull();
        expect(result.current.isCreatingNew).toBe(true);
    });

    it('seeds a new editor from a duplicated draft, and the next plain New starts blank', () => {
        const { result } = setup();
        const draft = { payee: 'Payee One' } as never;

        act(() => result.current.startDuplicate(draft));
        expect(result.current.isCreatingNew).toBe(true);
        expect(result.current.newMode.initialDraft).toBe(draft);

        act(() => result.current.cancelEdit());
        expect(result.current.isCreatingNew).toBe(false);
        expect(result.current.duplicateDraft).toBeNull();

        act(() => result.current.startCreate());
        expect(result.current.newMode.initialDraft).toBeUndefined();
    });

    it('closes a row editor without touching a new-transaction editor beside it', () => {
        const { result } = setup();
        act(() => result.current.startDuplicate({ payee: 'Payee One' } as never));
        act(() => result.current.cancelRowEdit());
        expect(result.current.isCreatingNew).toBe(true);
        expect(result.current.duplicateDraft).not.toBeNull();
    });

    it('holds the reminder a row hands over until it is cleared', () => {
        const { result } = setup();
        const reminder = { sourceAccountId: BROKERAGE, draft: { payee: 'Payee One' } as never };

        act(() => result.current.setReminder(reminder));
        expect(result.current.reminder).toBe(reminder);
        act(() => result.current.clearReminder());
        expect(result.current.reminder).toBeNull();
    });
});

describe('useInvestmentEditorSession: the row editor opens on the full leg set', () => {
    it.each(POSITIONS)('seeds a hint row of $name shares at the feed\'s figures, once its legs have landed', async (position) => {
        const { result } = setup();
        stub.on('GET', /\/transactions\/[^/]+\/legs$/, feedRow(buyHint(position), -SETTLED[position.name]!));

        act(() => result.current.startEdit(HEADER));
        // Not before the legs: the editor seeds its draft once.
        expect(result.current.editMode).toBeNull();

        await waitFor(() => expect(result.current.editMode).not.toBeNull());
        const call = stub.callsTo('GET', /\/legs$/)[0]!;
        expect(call.path).toBe(`/api/ledgers/${LEDGER}/transactions/${HEADER}/legs`);
        const mode = result.current.editMode!;
        expect(mode.kind).toBe('edit');
        expect(mode.headerId).toBe(HEADER);
        expect(mode.needsReview).toBe(true);
        expect(mode.initialDraft.shares).toBe(Number(position.quantity));
        // The settled figure the feed carried, and the per-share price it reconciles to
        // (the settled total over the shares, to six places), reach the draft untouched.
        expect(Math.abs(mode.initialDraft.amount!)).toBe(SETTLED[position.name]);
        expect(mode.initialDraft.price).toBe(Number(position.buyPrice));
    });

    it('names the version the window showed when it opened, whatever a later reload brings', async () => {
        const entries = [entryOf(row({ version: 3 }))];
        const { result, register, rerender } = setup({ entries });
        stub.on('GET', /\/legs$/, feedRow(buyHint(POSITIONS[0]!), -SETTLED['typical']!));

        act(() => result.current.startEdit(HEADER));
        await waitFor(() => expect(result.current.editMode).not.toBeNull());

        // The window reloads the row at a newer version while the editor is open.
        (register as { entries: RegisterEntry[] }).entries = [entryOf(row({ version: 4 }))];
        rerender();

        const { conflict } = result.current.editMode!;
        expect(conflict.versionOf(HEADER)).toBe(3);
        expect(conflict.windowVersionOf(HEADER)).toBe(4);
        // A header the editor was not opened on is read from the window as it is, and one the
        // window does not hold has no version to name.
        expect(() => conflict.versionOf(SURVIVOR)).toThrow(/not in the loaded window/);
    });
});

describe('useInvestmentEditorSession: applyEditorCreated', () => {
    it('closes the editor, drops the duplicate seed, and re-seeds the window on the new row', () => {
        const { result, register, keys } = setup();
        act(() => result.current.startDuplicate({ payee: 'Payee One' } as never));

        act(() => result.current.applyEditorCreated(SURVIVOR));

        expect(result.current.isEditing).toBe(false);
        expect(result.current.duplicateDraft).toBeNull();
        expect(register.refresh).toHaveBeenCalledWith(SURVIVOR);
        expect(keys()).toContainEqual(['register-index-buckets', LEDGER, BROKERAGE]);
    });

    it('is what the new editor calls on a create', () => {
        const { result, register } = setup();
        act(() => result.current.startCreate());

        act(() => result.current.newMode.onCreated(SURVIVOR));

        expect(result.current.isCreatingNew).toBe(false);
        expect(register.refresh).toHaveBeenCalledWith(SURVIVOR);
    });
});

describe('useInvestmentEditorSession: applyEditorSaved', () => {
    const saved = (headerId: string, position = POSITIONS[1]!): RegisterEntry[] => [entryOf(row({
        headerId, quantity: Number(position.quantity), unitPrice: Number(position.buyPrice),
        amount: -SETTLED[position.name]!,
    }))];

    it.each(POSITIONS)('hands an ordinary save of $name shares to the register\'s own refresh and closes the editor', (position) => {
        const { result, applySavedEntries, register } = setup();
        act(() => result.current.startEdit(HEADER));
        const entries = saved(HEADER, position);

        act(() => result.current.applyEditorSaved(HEADER, entries));

        expect(result.current.editingHeaderId).toBeNull();
        // The server's entries, untouched: the shares and the settled figure to the last place.
        expect(applySavedEntries).toHaveBeenCalledWith(HEADER, entries);
        expect(applySavedEntries.mock.calls[0]![1]).toBe(entries);
        expect((entries[0] as unknown as { txn: InvestmentRow }).txn.quantity).toBe(Number(position.quantity));
        expect(register.replaceHeaderEntries).not.toHaveBeenCalled();
    });

    it('drops the loser of a merge, seats the survivor and refreshes the balances behind it', () => {
        const { result, register, refreshLoadedBalances, applySavedEntries, keys } = setup();
        act(() => result.current.startEdit(HEADER));
        const entries = saved(SURVIVOR);

        act(() => result.current.applyEditorSaved(HEADER, entries, SURVIVOR));

        expect(register.replaceHeaderEntries).toHaveBeenNthCalledWith(1, HEADER, []);
        expect(register.replaceHeaderEntries).toHaveBeenNthCalledWith(2, SURVIVOR, entries);
        expect(refreshLoadedBalances).toHaveBeenCalledTimes(1);
        expect(keys()).toContainEqual(['register-index-buckets', LEDGER, BROKERAGE]);
        // Not the ordinary path, which would paint the survivor onto the loser's row.
        expect(applySavedEntries).not.toHaveBeenCalled();
        expect(result.current.editingHeaderId).toBeNull();
    });

    it('leaves the survivor to the window\'s re-seed when its sort slot moved', () => {
        const { result, register, refreshLoadedBalances, keys } = setup({ reseatIfMoved: () => true });
        act(() => result.current.startEdit(HEADER));

        act(() => result.current.applyEditorSaved(HEADER, saved(SURVIVOR), SURVIVOR));

        // The loser goes; the re-seed brings the survivor and fresh balances with it.
        expect(register.replaceHeaderEntries).toHaveBeenCalledTimes(1);
        expect(register.replaceHeaderEntries).toHaveBeenCalledWith(HEADER, []);
        expect(refreshLoadedBalances).not.toHaveBeenCalled();
        expect(keys()).toContainEqual(['register-index-buckets', LEDGER, BROKERAGE]);
    });

    it('seats the survivor named by a conflict\'s use-current, and keeps the edited row as it was', () => {
        const { result, register, applySavedEntries, refreshLoadedBalances } = setup();
        act(() => result.current.startEdit(HEADER));
        const entries = saved(SURVIVOR);

        act(() => result.current.applyEditorSaved(HEADER, entries, null, SURVIVOR));

        expect(register.replaceHeaderEntries).toHaveBeenCalledTimes(1);
        expect(register.replaceHeaderEntries).toHaveBeenCalledWith(SURVIVOR, entries);
        expect(applySavedEntries).not.toHaveBeenCalled();
        expect(refreshLoadedBalances).not.toHaveBeenCalled();
        expect(result.current.editingHeaderId).toBeNull();
    });

    it('is what the row editor calls on a save, for the row it was opened on', async () => {
        const { result, applySavedEntries } = setup();
        stub.on('GET', /\/legs$/, feedRow(buyHint(POSITIONS[0]!), -SETTLED['typical']!));
        act(() => result.current.startEdit(HEADER));
        await waitFor(() => expect(result.current.editMode).not.toBeNull());
        const entries = saved(HEADER);

        act(() => result.current.editMode!.onSaved(entries));

        expect(applySavedEntries).toHaveBeenCalledWith(HEADER, entries);
        expect(result.current.editingHeaderId).toBeNull();
    });
});
