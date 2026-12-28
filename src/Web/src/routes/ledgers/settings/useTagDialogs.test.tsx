import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClientProvider } from '@tanstack/react-query';

import { problem, stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import type { TagDto } from '@/lib/types';
import { LEDGER_ID, testQueryClient } from '../structure/structureTestFixtures';
import { useCreateTag, useEditTag, useMergeTag, useTagDialogs } from './useTagDialogs';

// The tag flows' state and writes (useTagDialogs), read through the hooks the desktop's dialogs and the
// phone's sheets share, the server mocked at fetch. No money is written, so the boundary matrix does not
// apply; what is held equal is each request's method, URL and body. Every name is invented.

const tag = (over: Partial<TagDto> & { id: string; name: string }): TagDto => ({
    color: null, version: 3, usageCount: 0, transactionCount: 0, ...over,
});
const TAG_A = tag({ id: 't1', name: 'Tag A', color: '#3b82f6', usageCount: 4, transactionCount: 2 });
const TAG_B = tag({ id: 't2', name: 'Tag B', version: 5 });
const TAG_C = tag({ id: 't3', name: 'Tag C' });
const ALL = [TAG_A, TAG_B, TAG_C];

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
    it('sends the trimmed name alone when no colour is chosen, and the colour when one is', async () => {
        stub.on('POST', /\/tags$/, () => tag({ id: 'new', name: 'Tag D' }));
        const onSaved = vi.fn();
        const onClose = vi.fn();
        const { Wrapper } = wrapper();
        const { result } = renderHook(
            () => useCreateTag({ ledgerId: LEDGER_ID, onClose, onSaved }), { wrapper: Wrapper });

        act(() => result.current.setName('  Tag D  '));
        act(() => result.current.submit());
        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
        expect(stub.calls[0]!.method).toBe('POST');
        expect(stub.calls[0]!.path).toBe(`/api/ledgers/${LEDGER_ID}/tags`);
        expect(stub.calls[0]!.body).toEqual({ name: 'Tag D' });
        expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ id: 'new' }));

        act(() => result.current.setColor('#22c55e'));
        act(() => result.current.submit());
        await waitFor(() => expect(stub.calls).toHaveLength(2));
        expect(stub.calls[1]!.body).toEqual({ name: 'Tag D', color: '#22c55e' });
    });

    it('refuses an empty name without a request', () => {
        const { Wrapper } = wrapper();
        const { result } = renderHook(
            () => useCreateTag({ ledgerId: LEDGER_ID, onClose: noop, onSaved: noop }), { wrapper: Wrapper });
        act(() => result.current.submit());
        expect(result.current.error).toBe('Name is required.');
        expect(stub.calls).toHaveLength(0);
    });

    it('says a taken name is taken, in the desktop\'s words, and other failures in the server\'s', async () => {
        stub.on('POST', /\/tags$/, () => problem(422, 'Name taken.', 'tag-name-exists'));
        const { Wrapper } = wrapper();
        const { result } = renderHook(
            () => useCreateTag({ ledgerId: LEDGER_ID, onClose: noop, onSaved: noop }), { wrapper: Wrapper });
        act(() => result.current.setName('Tag A'));
        act(() => result.current.submit());
        await waitFor(() => expect(result.current.error).toBe('A tag named “Tag A” already exists.'));

        stub.on('POST', /\/tags$/, () => problem(422, 'Not today.', 'other'));
        act(() => result.current.submit());
        await waitFor(() => expect(result.current.error).toBe('Not today.'));
    });
});

describe('edit', () => {
    it('sends only what changed, at the version the flow opened on', async () => {
        stub.on('PATCH', /\/tags\/t1$/, () => undefined);
        const onClose = vi.fn();
        const { Wrapper } = wrapper();
        const { result, rerender } = renderHook(
            ({ opened }: { opened: TagDto }) => useEditTag({
                ledgerId: LEDGER_ID, tag: opened, allTags: ALL, onClose, onSaved: noop,
            }),
            { wrapper: Wrapper, initialProps: { opened: TAG_A } },
        );
        rerender({ opened: { ...TAG_A, version: 8, name: 'Moved on' } });
        expect(result.current.base.version).toBe(3);

        act(() => result.current.setName('Tag Z'));
        expect(result.current.nameChanged).toBe(true);
        expect(result.current.colorChanged).toBe(false);
        act(() => result.current.submit());
        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
        expect(stub.calls[0]!.path).toBe(`/api/ledgers/${LEDGER_ID}/tags/t1`);
        expect(stub.calls[0]!.body).toEqual({ version: 3, name: 'Tag Z' });
    });

    it('sends the colour only when it is not the stored one, and never clears it', async () => {
        stub.on('PATCH', /\/tags\/t1$/, () => undefined);
        const { Wrapper } = wrapper();
        const { result } = renderHook(
            () => useEditTag({ ledgerId: LEDGER_ID, tag: TAG_A, allTags: ALL, onClose: noop, onSaved: noop }),
            { wrapper: Wrapper },
        );
        act(() => result.current.setColor('#3b82f6'));
        expect(result.current.colorChanged).toBe(false);
        act(() => result.current.setColor(null));
        expect(result.current.colorChanged).toBe(false);
        act(() => result.current.setColor('#22c55e'));
        expect(result.current.colorChanged).toBe(true);
        act(() => result.current.submit());
        await waitFor(() => expect(stub.calls).toHaveLength(1));
        expect(stub.calls[0]!.body).toEqual({ version: 3, color: '#22c55e' });
    });

    it('closes without a request when nothing changed, and refuses an empty name', () => {
        const onClose = vi.fn();
        const { Wrapper } = wrapper();
        const { result } = renderHook(
            () => useEditTag({ ledgerId: LEDGER_ID, tag: TAG_A, allTags: ALL, onClose, onSaved: noop }),
            { wrapper: Wrapper },
        );
        act(() => result.current.submit());
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(stub.calls).toHaveLength(0);

        act(() => result.current.setName('  '));
        act(() => result.current.submit());
        expect(result.current.refusal).toEqual({ message: 'Name is required.', collision: null });
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('offers the tag a taken name collided with, so the form can merge into it', async () => {
        stub.on('PATCH', /\/tags\/t1$/, () => problem(422, 'Name taken.', 'tag-name-exists'));
        const { Wrapper } = wrapper();
        const { result } = renderHook(
            () => useEditTag({ ledgerId: LEDGER_ID, tag: TAG_A, allTags: ALL, onClose: noop, onSaved: noop }),
            { wrapper: Wrapper },
        );
        act(() => result.current.setName('tag b'));
        act(() => result.current.submit());
        await waitFor(() => expect(result.current.refusal).not.toBeNull());
        expect(result.current.refusal).toEqual({ message: 'A tag named “tag b” already exists.', collision: TAG_B });
    });
});

describe('merge', () => {
    it('lists the other tags A to Z, sends the target at the source\'s version, and reports what it did', async () => {
        stub.on('POST', /\/tags\/t1\/merge$/, () => ({ transactionsRepointed: 4, savedReportsRepointed: 1 }));
        const onMerged = vi.fn();
        const onSaved = vi.fn();
        const { Wrapper } = wrapper();
        const { result } = renderHook(
            () => useMergeTag({
                ledgerId: LEDGER_ID, tag: TAG_A, allTags: [TAG_C, TAG_A, TAG_B], onClose: noop, onSaved, onMerged,
            }),
            { wrapper: Wrapper },
        );
        expect(result.current.targets.map((t) => t.id)).toEqual(['t2', 't3']);
        expect(result.current.target).toBeNull();

        act(() => result.current.setTargetId('t2'));
        expect(result.current.target).toEqual(TAG_B);
        act(() => result.current.submit());
        await waitFor(() => expect(onMerged).toHaveBeenCalledTimes(1));
        expect(onMerged).toHaveBeenCalledWith({
            from: 'Tag A', into: 'Tag B', assignmentsMoved: 4, savedReportsRepointed: 1,
        });
        expect(onSaved).toHaveBeenCalledTimes(1);
        expect(stub.calls[0]!.body).toEqual({ intoTagId: 't2', version: 3 });
    });

    it('starts on a preset target, and has none to offer for the only tag', () => {
        const { Wrapper } = wrapper();
        const preset = renderHook(
            () => useMergeTag({
                ledgerId: LEDGER_ID, tag: TAG_A, allTags: ALL, presetTargetId: 't3', onClose: noop, onSaved: noop,
            }),
            { wrapper: Wrapper },
        );
        expect(preset.result.current.targetId).toBe('t3');
        const lone = renderHook(
            () => useMergeTag({ ledgerId: LEDGER_ID, tag: TAG_A, allTags: [TAG_A], onClose: noop, onSaved: noop }),
            { wrapper: Wrapper },
        );
        expect(lone.result.current.targets).toEqual([]);
    });

    it('shows the server\'s sentence when the merge fails', async () => {
        stub.on('POST', /\/tags\/t1\/merge$/, () => problem(422, 'Cannot merge.', 'tag-merge-self'));
        const { Wrapper } = wrapper();
        const { result } = renderHook(
            () => useMergeTag({
                ledgerId: LEDGER_ID, tag: TAG_A, allTags: ALL, presetTargetId: 't2', onClose: noop, onSaved: noop,
            }),
            { wrapper: Wrapper },
        );
        act(() => result.current.submit());
        await waitFor(() => expect(result.current.error).toBe('Cannot merge.'));
    });
});

describe('the host', () => {
    it('refreshes the tags, register, tag pages and home reads after a save, and the saved reports after a merge', () => {
        const { queryClient, Wrapper } = wrapper();
        const spy = vi.spyOn(queryClient, 'invalidateQueries');
        const { result } = renderHook(() => useTagDialogs({ ledgerId: LEDGER_ID }), { wrapper: Wrapper });

        act(() => result.current.onSaved());
        const keys = () => spy.mock.calls.map((c) => JSON.stringify((c[0] as { queryKey: unknown[] }).queryKey));
        expect(keys()).toEqual(expect.arrayContaining([
            JSON.stringify(['tags', LEDGER_ID]),
            JSON.stringify(['register', LEDGER_ID]),
            JSON.stringify(['tag-transactions', LEDGER_ID]),
        ]));
        expect(keys()).not.toContain(JSON.stringify(['saved-reports', LEDGER_ID]));

        act(() => result.current.onMergeSaved());
        expect(keys()).toEqual(expect.arrayContaining([
            JSON.stringify(['saved-reports', LEDGER_ID]),
            JSON.stringify(['report-pins', LEDGER_ID]),
        ]));
    });

    it('deletes at the version the confirm opened on, with If-Match, then closes the confirm', async () => {
        stub.on('DELETE', /\/tags\/t2$/, () => undefined);
        const { Wrapper } = wrapper();
        const { result } = renderHook(() => useTagDialogs({ ledgerId: LEDGER_ID }), { wrapper: Wrapper });
        act(() => result.current.askDelete(TAG_B));
        expect(result.current.deleteTarget).toEqual(TAG_B);
        act(() => result.current.deleteMut.mutate(TAG_B));
        await waitFor(() => expect(result.current.deleteTarget).toBeNull());
        expect(stub.calls[0]!.method).toBe('DELETE');
        expect(stub.calls[0]!.path).toBe(`/api/ledgers/${LEDGER_ID}/tags/t2`);
        expect(stub.calls[0]!.headers.get('If-Match')).not.toBeNull();
    });

    it('removes the unused tags with a bodiless DELETE', async () => {
        stub.on('DELETE', /\/tags\/unused$/, () => ({ removed: 1 }));
        const { Wrapper } = wrapper();
        const { result } = renderHook(() => useTagDialogs({ ledgerId: LEDGER_ID }), { wrapper: Wrapper });
        act(() => result.current.cleanupMut.mutate());
        await waitFor(() => expect(result.current.cleanupMut.isSuccess).toBe(true));
        expect(stub.calls[0]!.method).toBe('DELETE');
        expect(stub.calls[0]!.path).toBe(`/api/ledgers/${LEDGER_ID}/tags/unused`);
        expect(stub.calls[0]!.body).toBeUndefined();
    });

    it('clears the last delete failure when a delete is asked again', async () => {
        stub.on('DELETE', /\/tags\/t2$/, () => problem(422, 'Gone.', 'tag-not-found'));
        const { Wrapper } = wrapper();
        const { result } = renderHook(() => useTagDialogs({ ledgerId: LEDGER_ID }), { wrapper: Wrapper });
        act(() => result.current.askDelete(TAG_B));
        act(() => result.current.deleteMut.mutate(TAG_B));
        await waitFor(() => expect(result.current.deleteMut.isError).toBe(true));
        act(() => result.current.askDelete(TAG_B));
        await waitFor(() => expect(result.current.deleteMut.isError).toBe(false));
    });
});

describe('where the version-conflict dialog sits', () => {
    function Host({ placement }: { placement?: 'sheet' }) {
        const edit = useEditTag({
            ledgerId: LEDGER_ID, tag: TAG_A, allTags: ALL, onClose: noop, onSaved: noop, placement,
        });
        return (
            <>
                <button type="button" onClick={() => edit.setName('Tag Z')}>Edit</button>
                <button type="button" onClick={edit.submit}>Save</button>
                {edit.conflictDialog}
            </>
        );
    }
    async function conflictDialog(placement?: 'sheet') {
        const { Wrapper } = wrapper();
        stub.on('PATCH', /\/tags\/t1$/, () => problem(409, 'Changed.', 'tags-version-conflict', {
            entity: 'tags', entityId: 't1', currentVersion: 5, current: { name: 'Tag Y', color: null, version: 5 },
        }));
        render(<Wrapper><Host placement={placement} /></Wrapper>);
        const user = userEvent.setup();
        await user.click(screen.getByRole('button', { name: 'Edit' }));
        await user.click(screen.getByRole('button', { name: 'Save' }));
        return screen.findByRole('dialog', { name: /changed while you were editing/i });
    }

    it('is a centred dialog by default', async () => {
        const dialog = await conflictDialog();
        expect(dialog.className).toContain('rounded-lg');
        expect(dialog.className).not.toContain('rounded-t-lg');
    });

    it('is a sheet when the host asks for one', async () => {
        const dialog = await conflictDialog('sheet');
        expect(dialog.className).toContain('rounded-t-lg');
    });
});
