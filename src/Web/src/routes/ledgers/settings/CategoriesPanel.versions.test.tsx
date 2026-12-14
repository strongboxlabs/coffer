import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { problem, stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import type { AccountSummary, CategoryNode } from '@/lib/types';
import {
    LEDGER_ID,
    renderInRouter,
    seedRole,
    testQueryClient,
} from '../structure/structureTestFixtures';
import { CategoriesPanel } from './CategoriesPanel';

// Edit versions on the categories tab (FU-100, ADR-0126): each save names the version the
// list holds when the button is pressed, and a refusal for a stale one opens the shared
// dialog. The server is mocked at fetch; every name is invented.

const C1 = `/api/ledgers/${LEDGER_ID}/accounts/c1`;
const RENAME = /\/accounts\/c1$/;
const MOVE = /\/categories\/c2\/parent$/;
const MERGE = /\/categories\/c1\/merge$/;
const DELETE_C1 = /\/categories\/c1$/;
const LIST = /\/categories$/;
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

const conflictOf = (current: unknown, currentVersion: number, entityId = 'c1') => problem(
    409, 'This category was changed by someone else.', CONFLICT,
    { entity: 'categories', entityId, currentVersion, current },
);

/** The server: the categories as `state.nodes` holds them now, read again after every write. */
function serve(state: { nodes: CategoryNode[] }): FetchStub {
    return stubFetch()
        .on('GET', LIST, () => ({ categories: state.nodes, currencyCode: 'USD' }))
        .on('GET', /\/accounts$/, () => accountsOf(state.nodes));
}

function renderPanel() {
    for (const kind of ['income', 'expense', 'adjustment']) {
        window.localStorage.setItem(`coffer.categories.${LEDGER_ID}.${kind}.expanded`, 'true');
    }
    const queryClient = testQueryClient();
    seedRole(queryClient, 'owner');
    return { queryClient, ...renderInRouter(<CategoriesPanel ledgerId={LEDGER_ID} />, queryClient) };
}

beforeEach(() => { window.localStorage.clear(); });
afterEach(() => { vi.unstubAllGlobals(); });

const conflictDialog = () => screen.findByRole('dialog', { name: /changed while you were editing/i });

async function openRename(user: ReturnType<typeof userEvent.setup>, name: string, next: string) {
    await user.click(await screen.findByRole('button', { name: `Actions for ${name}` }));
    await user.click(await screen.findByRole('menuitem', { name: 'Rename…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Rename category' });
    const field = within(dialog).getByLabelText('Name');
    await user.clear(field);
    await user.type(field, next);
    return { dialog, field };
}

describe('what each save names', () => {
    it('a rename sends the category\'s version, and the next one the version the list was re-read at', async () => {
        const state = { nodes: [node({ id: 'c1', name: 'Groceries', version: 3 })] };
        const stub = serve(state);
        stub.on('PATCH', RENAME, () => { state.nodes = [node({ id: 'c1', name: 'Food', version: 4 })]; return { }; });
        renderPanel();
        const user = userEvent.setup();

        const { dialog } = await openRename(user, 'Groceries', 'Food');
        await user.click(within(dialog).getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(stub.callsTo('PATCH', RENAME)).toHaveLength(1));
        expect(stub.callsTo('PATCH', RENAME)[0]!.path).toBe(C1);
        expect(stub.callsTo('PATCH', RENAME)[0]!.body).toEqual({ name: 'Food', version: 3 });

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        const second = await openRename(user, 'Food', 'Meals');
        await user.click(within(second.dialog).getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(stub.callsTo('PATCH', RENAME)).toHaveLength(2));
        expect(stub.callsTo('PATCH', RENAME)[1]!.body).toEqual({ name: 'Meals', version: 4 });
    });

    it('a move names the category being moved', async () => {
        const state = {
            nodes: [
                node({ id: 'c1', name: 'Groceries', childCount: 1 }),
                node({ id: 'c2', name: 'Produce', parentId: 'c1', version: 6 }),
            ],
        };
        const stub = serve(state);
        stub.on('PATCH', MOVE, () => undefined);
        renderPanel();
        const user = userEvent.setup();

        await user.click(await screen.findByRole('button', { name: 'Actions for Groceries/Produce' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Move…' }));
        const dialog = await screen.findByRole('dialog');
        await user.click(within(dialog).getByRole('checkbox', { name: /top level/i }));
        await user.click(within(dialog).getByRole('button', { name: 'Move' }));

        await waitFor(() => expect(stub.callsTo('PATCH', MOVE)).toHaveLength(1));
        expect(stub.callsTo('PATCH', MOVE)[0]!.body).toEqual({ parentId: null, version: 6 });
    });

    it('a merge names the category folded away', async () => {
        const state = {
            nodes: [node({ id: 'c1', name: 'Groceries', version: 8 }), node({ id: 'c2', name: 'Dining', version: 2 })],
        };
        const stub = serve(state);
        stub.on('POST', MERGE, {
            transactionsMoved: 0, childrenReparented: 0, dryRun: false, budgetTargetsMoved: 0,
            budgetTargetsDropped: 0, savedReportsRepointed: 0,
        });
        renderPanel();
        const user = userEvent.setup();

        await user.click(await screen.findByRole('button', { name: 'Actions for Groceries' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Merge…' }));
        const dialog = await screen.findByRole('dialog');
        await user.click(within(dialog).getByRole('combobox'));
        await user.click(await screen.findByRole('option', { name: 'Dining' }));
        await user.click(within(dialog).getByRole('button', { name: 'Merge' }));

        await waitFor(() => expect(stub.callsTo('POST', MERGE)).toHaveLength(1));
        expect(stub.callsTo('POST', MERGE)[0]!.body).toEqual({ targetId: 'c2', version: 8 });
    });

    it('deactivating names the category\'s version, and a stale one asks about "category"', async () => {
        const state = { nodes: [node({ id: 'c1', name: 'Groceries', version: 3 })] };
        const stub = serve(state);
        stub.on('PATCH', /\/accounts\/c1\/active$/, conflictOf(node({ id: 'c1', name: 'Groceries', version: 5 }), 5));
        renderPanel();
        const user = userEvent.setup();

        await user.click(await screen.findByRole('button', { name: 'Actions for Groceries' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Deactivate' }));
        await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Deactivate' }));

        const conflict = await conflictDialog();
        expect(within(conflict).getByRole('heading', { name: 'This category changed while you were editing.' }))
            .toBeInTheDocument();
        const calls = stub.callsTo('PATCH', /\/accounts\/c1\/active$/);
        expect(calls).toHaveLength(1);
        expect(calls[0]!.body).toEqual({ active: false, version: 3 });
    });

    it('a delete carries the version in If-Match', async () => {
        const state = { nodes: [node({ id: 'c1', name: 'Groceries', version: 5 })] };
        const stub = serve(state);
        stub.on('DELETE', DELETE_C1, () => undefined);
        renderPanel();
        const user = userEvent.setup();

        await user.click(await screen.findByRole('button', { name: 'Actions for Groceries' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
        await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }));

        await waitFor(() => expect(stub.callsTo('DELETE', DELETE_C1)).toHaveLength(1));
        expect(stub.callsTo('DELETE', DELETE_C1)[0]!.headers.get('If-Match')).toBe('"5"');
    });

    it('names the version the dialog was opened at, not one a list refetch brought in while it was open', async () => {
        const state = { nodes: [node({ id: 'c1', name: 'Groceries', version: 3 })] };
        const stub = serve(state);
        stub.on('PATCH', RENAME, () => undefined);
        const { queryClient } = renderPanel();
        const user = userEvent.setup();
        const { dialog } = await openRename(user, 'Groceries', 'Food');

        // Another tab's write, read in while the dialog is open.
        state.nodes = [node({ id: 'c1', name: 'Groceries', version: 4 })];
        const reads = stub.callsTo('GET', LIST).length;
        await queryClient.invalidateQueries({ queryKey: ['categories', LEDGER_ID] });
        await waitFor(() => expect(stub.callsTo('GET', LIST).length).toBeGreaterThan(reads));
        await user.click(within(dialog).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(stub.callsTo('PATCH', RENAME)).toHaveLength(1));
        expect((stub.callsTo('PATCH', RENAME)[0]!.body as { version: number }).version).toBe(3);
    });
});

describe('a category changed meanwhile', () => {
    const rowAfter = (name: string, version: number) => node({ id: 'c1', name, version });

    async function renameIntoConflict(stub: FetchStub, state: { nodes: CategoryNode[] }, current: unknown, version: number) {
        stub.on('PATCH', RENAME, conflictOf(current, version));
        renderPanel();
        const user = userEvent.setup();
        const { dialog, field } = await openRename(user, state.nodes[0]!.name, 'Mine');
        await user.click(within(dialog).getByRole('button', { name: 'Save' }));
        return { user, dialog, field, conflict: await conflictDialog() };
    }

    it('lists only the name, mine beside the current one', async () => {
        const state = { nodes: [node({ id: 'c1', name: 'Groceries' })] };
        const stub = serve(state);
        const { conflict } = await renameIntoConflict(stub, state, rowAfter('Theirs', 5), 5);

        expect(within(conflict).getAllByRole('rowheader')).toHaveLength(1);
        expect(within(conflict).getByRole('rowheader', { name: 'Name' })).toBeInTheDocument();
        expect(within(conflict).getByText('Mine')).toBeInTheDocument();
        expect(within(conflict).getByText('Theirs')).toBeInTheDocument();
        expect(within(conflict).getByRole('button', { name: 'Use current' })).toBeInTheDocument();
        expect(within(conflict).getByRole('button', { name: 'Keep mine' })).toBeInTheDocument();
        expect(within(conflict).getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    });

    it('Use current puts the saved name in the editor and sends nothing more', async () => {
        const state = { nodes: [node({ id: 'c1', name: 'Groceries' })] };
        const stub = serve(state);
        const { user, field, conflict } = await renameIntoConflict(stub, state, rowAfter('Theirs', 5), 5);
        state.nodes = [rowAfter('Theirs', 5)];

        await user.click(within(conflict).getByRole('button', { name: 'Use current' }));

        await waitFor(() => expect(field).toHaveValue('Theirs'));
        expect(stub.callsTo('PATCH', RENAME)).toHaveLength(1);
        expect(screen.getByRole('dialog', { name: 'Rename category' })).toBeInTheDocument();
        // The list re-read what the other tab saved.
        expect(await screen.findByRole('link', { name: 'Theirs' })).toBeInTheDocument();
    });

    it('Keep mine saves again at the current version, and the next edit names the one it left', async () => {
        const state = { nodes: [node({ id: 'c1', name: 'Groceries' })] };
        const stub = serve(state);
        const { user, conflict } = await renameIntoConflict(stub, state, rowAfter('Theirs', 5), 5);
        stub.on('PATCH', RENAME, () => { state.nodes = [rowAfter('Mine', 6)]; return {}; });

        await user.click(within(conflict).getByRole('button', { name: 'Keep mine' }));

        await waitFor(() => expect(stub.callsTo('PATCH', RENAME)).toHaveLength(2));
        expect(stub.callsTo('PATCH', RENAME)[1]!.body).toEqual({ name: 'Mine', version: 5 });
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

        const next = await openRename(user, 'Mine', 'Later');
        await user.click(within(next.dialog).getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(stub.callsTo('PATCH', RENAME)).toHaveLength(3));
        expect(stub.callsTo('PATCH', RENAME)[2]!.body).toEqual({ name: 'Later', version: 6 });
    });

    it('asks again when Keep mine meets another change', async () => {
        const state = { nodes: [node({ id: 'c1', name: 'Groceries' })] };
        const stub = serve(state);
        const { user, conflict } = await renameIntoConflict(stub, state, rowAfter('Theirs', 5), 5);
        stub.on('PATCH', RENAME, conflictOf(rowAfter('Newest', 6), 6));

        await user.click(within(conflict).getByRole('button', { name: 'Keep mine' }));

        const again = await waitFor(async () => {
            const d = await conflictDialog();
            expect(within(d).getByText('Newest')).toBeInTheDocument();
            return d;
        });
        stub.on('PATCH', RENAME, () => undefined);
        await user.click(within(again).getByRole('button', { name: 'Keep mine' }));

        await waitFor(() => expect(stub.callsTo('PATCH', RENAME)).toHaveLength(3));
        expect((stub.callsTo('PATCH', RENAME)[2]!.body as { version: number }).version).toBe(6);
    });

    it('Cancel leaves the editor open with the edit, and says why', async () => {
        const state = { nodes: [node({ id: 'c1', name: 'Groceries' })] };
        const stub = serve(state);
        const { user, field, conflict } = await renameIntoConflict(stub, state, rowAfter('Theirs', 5), 5);

        await user.click(within(conflict).getByRole('button', { name: 'Cancel' }));

        const dialog = await screen.findByRole('dialog', { name: 'Rename category' });
        expect(within(dialog).getByRole('alert')).toHaveTextContent('This category was changed by someone else.');
        expect(field).toHaveValue('Mine');
        expect(stub.callsTo('PATCH', RENAME)).toHaveLength(1);
    });

    it('a category that is gone offers no Keep mine, and Use current closes the editor', async () => {
        const state = { nodes: [node({ id: 'c1', name: 'Groceries' })] };
        const stub = serve(state);
        const { user, conflict } = await renameIntoConflict(stub, state, null, 0);

        expect(within(conflict).queryByRole('button', { name: 'Keep mine' })).toBeNull();
        state.nodes = [];
        await user.click(within(conflict).getByRole('button', { name: 'Use current' }));

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(stub.callsTo('PATCH', RENAME)).toHaveLength(1);
    });

    it('a move that meets a changed category asks with no fields, and Use current closes it unmoved', async () => {
        const state = {
            nodes: [node({ id: 'c1', name: 'Groceries', childCount: 1 }), node({ id: 'c2', name: 'Produce', parentId: 'c1' })],
        };
        const stub = serve(state);
        stub.on('PATCH', MOVE, conflictOf(node({ id: 'c2', name: 'Produce', parentId: 'c1', version: 7 }), 7, 'c2'));
        renderPanel();
        const user = userEvent.setup();
        await user.click(await screen.findByRole('button', { name: 'Actions for Groceries/Produce' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Move…' }));
        const dialog = await screen.findByRole('dialog');
        await user.click(within(dialog).getByRole('checkbox', { name: /top level/i }));
        await user.click(within(dialog).getByRole('button', { name: 'Move' }));
        const conflict = await conflictDialog();
        expect(within(conflict).queryAllByRole('rowheader')).toHaveLength(0);

        await user.click(within(conflict).getByRole('button', { name: 'Use current' }));

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(stub.callsTo('PATCH', MOVE)).toHaveLength(1);
    });

    it('a delete that meets a changed category: Keep mine deletes at the current version', async () => {
        const state = { nodes: [node({ id: 'c1', name: 'Groceries', version: 5 })] };
        const stub = serve(state);
        stub.on('DELETE', DELETE_C1, conflictOf(rowAfter('Groceries', 9), 9));
        renderPanel();
        const user = userEvent.setup();
        await user.click(await screen.findByRole('button', { name: 'Actions for Groceries' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
        await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }));
        const conflict = await conflictDialog();
        stub.on('DELETE', DELETE_C1, () => undefined);

        await user.click(within(conflict).getByRole('button', { name: 'Keep mine' }));

        await waitFor(() => expect(stub.callsTo('DELETE', DELETE_C1)).toHaveLength(2));
        expect(stub.callsTo('DELETE', DELETE_C1)[1]!.headers.get('If-Match')).toBe('"9"');
    });
});
