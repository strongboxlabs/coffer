import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { problem, stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import type { TagDto } from '@/lib/types';
import {
    LEDGER_ID,
    renderInRouter,
    seedRole,
    testQueryClient,
} from '../structure/structureTestFixtures';
import { TagsPanel } from './TagsPanel';

// Edit versions on the tags tab (FU-100, ADR-0126): each save names the version the list
// holds when the button is pressed, and a refusal for a stale one opens the shared dialog.
// The server is mocked at fetch; every name is invented.

const LIST = /\/tags$/;
const T1 = /\/tags\/t1$/;
const MERGE = /\/tags\/t1\/merge$/;
const UNUSED = /\/tags\/unused$/;
const CONFLICT = 'tags-version-conflict';

const tag = (over: Partial<TagDto> & { id: string; name: string }): TagDto => ({
    color: null, version: 3, usageCount: 2, transactionCount: 2, ...over,
});

const conflictOf = (current: unknown, currentVersion: number) => problem(
    409, 'This tag was changed by someone else.', CONFLICT,
    { entity: 'tags', entityId: 't1', currentVersion, current },
);

function serve(state: { tags: TagDto[] }): FetchStub {
    return stubFetch().on('GET', LIST, () => state.tags);
}

function renderPanel() {
    const queryClient = testQueryClient();
    seedRole(queryClient, 'owner');
    return { queryClient, ...renderInRouter(<TagsPanel ledgerId={LEDGER_ID} />, queryClient) };
}

afterEach(() => { vi.unstubAllGlobals(); });

const conflictDialog = () => screen.findByRole('dialog', { name: /changed while you were editing/i });

async function openMenu(user: ReturnType<typeof userEvent.setup>, name: string, item: string) {
    await user.click(await screen.findByRole('button', { name: `Actions for ${name}` }));
    await user.click(await screen.findByRole('menuitem', { name: item }));
}

async function openEdit(user: ReturnType<typeof userEvent.setup>, name: string, next: string) {
    await openMenu(user, name, 'Edit…');
    const dialog = await screen.findByRole('dialog', { name: 'Edit tag' });
    const field = within(dialog).getByLabelText('Name');
    await user.clear(field);
    await user.type(field, next);
    return { dialog, field };
}

describe('what each write names', () => {
    it('an edit sends the tag\'s version, and the next one the version the list was re-read at', async () => {
        const state = { tags: [tag({ id: 't1', name: 'work', version: 3 })] };
        const stub = serve(state);
        stub.on('PATCH', T1, () => { state.tags = [tag({ id: 't1', name: 'office', version: 4 })]; });
        renderPanel();
        const user = userEvent.setup();

        const first = await openEdit(user, 'work', 'office');
        await user.click(within(first.dialog).getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(stub.callsTo('PATCH', T1)).toHaveLength(1));
        expect(stub.callsTo('PATCH', T1)[0]!.body).toEqual({ name: 'office', version: 3 });

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        const second = await openEdit(user, 'office', 'desk');
        await user.click(within(second.dialog).getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(stub.callsTo('PATCH', T1)).toHaveLength(2));
        expect(stub.callsTo('PATCH', T1)[1]!.body).toEqual({ name: 'desk', version: 4 });
    });

    it('names the version the dialog was opened at, not one a list refetch brought in while it was open', async () => {
        const state = { tags: [tag({ id: 't1', name: 'work', version: 3 })] };
        const stub = serve(state);
        stub.on('PATCH', T1, () => undefined);
        const { queryClient } = renderPanel();
        const user = userEvent.setup();
        const { dialog } = await openEdit(user, 'work', 'office');

        state.tags = [tag({ id: 't1', name: 'work', version: 4 })];
        const reads = stub.callsTo('GET', LIST).length;
        await queryClient.invalidateQueries({ queryKey: ['tags', LEDGER_ID] });
        await waitFor(() => expect(stub.callsTo('GET', LIST).length).toBeGreaterThan(reads));
        await user.click(within(dialog).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(stub.callsTo('PATCH', T1)).toHaveLength(1));
        expect((stub.callsTo('PATCH', T1)[0]!.body as { version: number }).version).toBe(3);
    });

    it('a colour-only edit never sends the name, even when another tab renamed the tag meanwhile', async () => {
        const state = { tags: [tag({ id: 't1', name: 'work', version: 3 })] };
        const stub = serve(state);
        stub.on('PATCH', T1, () => undefined);
        const { queryClient } = renderPanel();
        const user = userEvent.setup();
        await openMenu(user, 'work', 'Edit…');
        const dialog = await screen.findByRole('dialog', { name: 'Edit tag' });
        await user.click(within(dialog).getAllByRole('button', { name: /^Colour #/ })[0]!);

        state.tags = [tag({ id: 't1', name: 'trips', version: 4 })];
        const reads = stub.callsTo('GET', LIST).length;
        await queryClient.invalidateQueries({ queryKey: ['tags', LEDGER_ID] });
        await waitFor(() => expect(stub.callsTo('GET', LIST).length).toBeGreaterThan(reads));
        await user.click(within(dialog).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(stub.callsTo('PATCH', T1)).toHaveLength(1));
        const body = stub.callsTo('PATCH', T1)[0]!.body as { name?: string; color?: string; version: number };
        expect(body.name).toBeUndefined();
        expect(body.color).toBeDefined();
        expect(body.version).toBe(3);
    });

    it('a merge names the tag folded away', async () => {
        const state = {
            tags: [tag({ id: 't1', name: 'work', version: 8 }), tag({ id: 't2', name: 'office', version: 2 })],
        };
        const stub = serve(state);
        stub.on('POST', MERGE, { transactionsRepointed: 2, savedReportsRepointed: 0 });
        renderPanel();
        const user = userEvent.setup();

        await openMenu(user, 'work', 'Merge…');
        const dialog = await screen.findByRole('dialog');
        await user.selectOptions(within(dialog).getByLabelText('Merge into'), 't2');
        await user.click(within(dialog).getByRole('button', { name: /^merge$/i }));

        await waitFor(() => expect(stub.callsTo('POST', MERGE)).toHaveLength(1));
        expect(stub.callsTo('POST', MERGE)[0]!.body).toEqual({ intoTagId: 't2', version: 8 });
    });

    it('a delete carries the version in If-Match', async () => {
        const state = { tags: [tag({ id: 't1', name: 'work', version: 5 })] };
        const stub = serve(state);
        stub.on('DELETE', T1, () => undefined);
        renderPanel();
        const user = userEvent.setup();

        await openMenu(user, 'work', 'Delete');
        await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }));

        await waitFor(() => expect(stub.callsTo('DELETE', T1)).toHaveLength(1));
        expect(stub.callsTo('DELETE', T1)[0]!.headers.get('If-Match')).toBe('"5"');
    });

    it('removing the unused tags names no version', async () => {
        const state = { tags: [tag({ id: 't1', name: 'work' }), tag({ id: 't9', name: 'stale', usageCount: 0, transactionCount: 0 })] };
        const stub = serve(state);
        stub.on('DELETE', UNUSED, { tagsRemoved: 1 });
        renderPanel();
        const user = userEvent.setup();

        await user.click(await screen.findByRole('button', { name: /Remove 1 unused/i }));

        await waitFor(() => expect(stub.callsTo('DELETE', UNUSED)).toHaveLength(1));
        expect(stub.callsTo('DELETE', UNUSED)[0]!.headers.get('If-Match')).toBeNull();
    });
});

describe('a tag changed meanwhile', () => {
    const tagAfter = (name: string, version: number, color: string | null = null) =>
        tag({ id: 't1', name, version, color });

    async function editIntoConflict(stub: FetchStub, state: { tags: TagDto[] }, current: unknown, version: number) {
        stub.on('PATCH', T1, conflictOf(current, version));
        renderPanel();
        const user = userEvent.setup();
        const { dialog, field } = await openEdit(user, state.tags[0]!.name, 'Mine');
        await user.click(within(dialog).getByRole('button', { name: 'Save' }));
        return { user, dialog, field, conflict: await conflictDialog() };
    }

    it('lists only the fields the edit changed that differ: the name, not the colour it left alone', async () => {
        const state = { tags: [tag({ id: 't1', name: 'work', color: '#3b82f6' })] };
        const stub = serve(state);
        const { conflict } = await editIntoConflict(stub, state, tagAfter('Theirs', 5, '#ef4444'), 5);

        expect(within(conflict).getAllByRole('rowheader')).toHaveLength(1);
        expect(within(conflict).getByRole('rowheader', { name: 'Name' })).toBeInTheDocument();
        expect(within(conflict).getByText('Mine')).toBeInTheDocument();
        expect(within(conflict).getByText('Theirs')).toBeInTheDocument();
        expect(within(conflict).getByRole('button', { name: 'Use current' })).toBeInTheDocument();
        expect(within(conflict).getByRole('button', { name: 'Keep mine' })).toBeInTheDocument();
        expect(within(conflict).getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    });

    it('Use current puts the saved name in the editor and sends nothing more', async () => {
        const state = { tags: [tag({ id: 't1', name: 'work' })] };
        const stub = serve(state);
        const { user, field, conflict } = await editIntoConflict(stub, state, tagAfter('Theirs', 5), 5);
        state.tags = [tagAfter('Theirs', 5)];

        await user.click(within(conflict).getByRole('button', { name: 'Use current' }));

        await waitFor(() => expect(field).toHaveValue('Theirs'));
        expect(stub.callsTo('PATCH', T1)).toHaveLength(1);
        expect(screen.getByRole('dialog', { name: 'Edit tag' })).toBeInTheDocument();
        expect(await screen.findByRole('link', { name: 'Theirs' })).toBeInTheDocument();
    });

    it('Keep mine saves again at the current version, and the next edit names the one it left', async () => {
        const state = { tags: [tag({ id: 't1', name: 'work' })] };
        const stub = serve(state);
        const { user, conflict } = await editIntoConflict(stub, state, tagAfter('Theirs', 5), 5);
        stub.on('PATCH', T1, () => { state.tags = [tagAfter('Mine', 6)]; });

        await user.click(within(conflict).getByRole('button', { name: 'Keep mine' }));

        await waitFor(() => expect(stub.callsTo('PATCH', T1)).toHaveLength(2));
        expect(stub.callsTo('PATCH', T1)[1]!.body).toEqual({ name: 'Mine', version: 5 });
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

        const next = await openEdit(user, 'Mine', 'Later');
        await user.click(within(next.dialog).getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(stub.callsTo('PATCH', T1)).toHaveLength(3));
        expect(stub.callsTo('PATCH', T1)[2]!.body).toEqual({ name: 'Later', version: 6 });
    });

    it('asks again when Keep mine meets another change', async () => {
        const state = { tags: [tag({ id: 't1', name: 'work' })] };
        const stub = serve(state);
        const { user, conflict } = await editIntoConflict(stub, state, tagAfter('Theirs', 5), 5);
        stub.on('PATCH', T1, conflictOf(tagAfter('Newest', 6), 6));

        await user.click(within(conflict).getByRole('button', { name: 'Keep mine' }));

        const again = await waitFor(async () => {
            const d = await conflictDialog();
            expect(within(d).getByText('Newest')).toBeInTheDocument();
            return d;
        });
        stub.on('PATCH', T1, () => undefined);
        await user.click(within(again).getByRole('button', { name: 'Keep mine' }));

        await waitFor(() => expect(stub.callsTo('PATCH', T1)).toHaveLength(3));
        expect((stub.callsTo('PATCH', T1)[2]!.body as { version: number }).version).toBe(6);
    });

    it('Cancel leaves the editor open with the edit, and says why', async () => {
        const state = { tags: [tag({ id: 't1', name: 'work' })] };
        const stub = serve(state);
        const { user, field, conflict } = await editIntoConflict(stub, state, tagAfter('Theirs', 5), 5);

        await user.click(within(conflict).getByRole('button', { name: 'Cancel' }));

        const dialog = await screen.findByRole('dialog', { name: 'Edit tag' });
        expect(within(dialog).getByRole('alert')).toHaveTextContent('This tag was changed by someone else.');
        expect(field).toHaveValue('Mine');
        expect(stub.callsTo('PATCH', T1)).toHaveLength(1);
    });

    it('a tag that is gone offers no Keep mine, and Use current closes the editor', async () => {
        const state = { tags: [tag({ id: 't1', name: 'work' })] };
        const stub = serve(state);
        const { user, conflict } = await editIntoConflict(stub, state, null, 0);

        expect(within(conflict).queryByRole('button', { name: 'Keep mine' })).toBeNull();
        state.tags = [];
        await user.click(within(conflict).getByRole('button', { name: 'Use current' }));

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(stub.callsTo('PATCH', T1)).toHaveLength(1);
    });

    it('a merge that meets a changed tag: Keep mine merges at the current version', async () => {
        const state = {
            tags: [tag({ id: 't1', name: 'work', version: 3 }), tag({ id: 't2', name: 'office' })],
        };
        const stub = serve(state);
        stub.on('POST', MERGE, conflictOf(tagAfter('work', 9), 9));
        renderPanel();
        const user = userEvent.setup();
        await openMenu(user, 'work', 'Merge…');
        const dialog = await screen.findByRole('dialog');
        await user.selectOptions(within(dialog).getByLabelText('Merge into'), 't2');
        await user.click(within(dialog).getByRole('button', { name: /^merge$/i }));
        const conflict = await conflictDialog();
        expect(within(conflict).queryAllByRole('rowheader')).toHaveLength(0);
        stub.on('POST', MERGE, { transactionsRepointed: 2, savedReportsRepointed: 0 });

        await user.click(within(conflict).getByRole('button', { name: 'Keep mine' }));

        await waitFor(() => expect(stub.callsTo('POST', MERGE)).toHaveLength(2));
        expect(stub.callsTo('POST', MERGE)[1]!.body).toEqual({ intoTagId: 't2', version: 9 });
    });

    it('a delete that meets a changed tag: Use current sends nothing more and closes the confirm', async () => {
        const state = { tags: [tag({ id: 't1', name: 'work', version: 3 })] };
        const stub = serve(state);
        stub.on('DELETE', T1, conflictOf(tagAfter('work', 9), 9));
        renderPanel();
        const user = userEvent.setup();
        await openMenu(user, 'work', 'Delete');
        await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }));
        const conflict = await conflictDialog();

        await user.click(within(conflict).getByRole('button', { name: 'Use current' }));

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(stub.callsTo('DELETE', T1)).toHaveLength(1);
    });
});
