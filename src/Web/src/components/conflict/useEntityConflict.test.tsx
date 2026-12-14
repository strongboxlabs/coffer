import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { budgetCellKey, bulkCellConflictWords, entityConflictOf, isBulkCellConflict } from '@/lib/api/entityVersion';
import { request, type ApiError } from '@/lib/api/_request';

import { useEntityConflict, type EntityGuarded } from './useEntityConflict';

function problem(status: number, body: Record<string, unknown>): Response {
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/problem+json' } });
}

const conflictBody = (current: unknown, currentVersion = 5) => ({
    code: 'tags-version-conflict', detail: 'stale', entity: 'tags', entityId: 't-1', currentVersion, current,
});

afterEach(() => vi.unstubAllGlobals());

describe('entity conflict parsing', () => {
    it('reads entity, id, current version and current from a 409', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => problem(409, conflictBody({ name: 'B' }))));
        const error = await request('/x').catch((e: ApiError) => e);
        expect(entityConflictOf(error)).toEqual({
            entity: 'tags', entityId: 't-1', currentVersion: 5, current: { name: 'B' },
        });
    });

    it('reads a gone entity as null and a budget cell month', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => problem(409, {
            ...conflictBody(null, 0), code: 'budget-targets-version-conflict', entity: 'budget-targets', month: '2026-01-01',
        })));
        const error = await request('/x').catch((e: ApiError) => e);
        expect(entityConflictOf(error)).toMatchObject({ current: null, currentVersion: 0, month: '2026-01-01' });
    });

    it('reads a bulk cell conflict', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => problem(409, {
            code: 'bulk-version-conflict', detail: 'stale', entity: 'budget-targets', staleCount: 2,
            staleKeys: [budgetCellKey('c-1', '2026-01'), budgetCellKey('c-2', '2026-01')],
        })));
        const error = await request('/x').catch((e: ApiError) => e);
        expect(isBulkCellConflict(error)).toBe(true);
        expect(bulkCellConflictWords(error as ApiError))
            .toBe('2 of the cells changed since you loaded them. Nothing was changed.');
    });
});

function Harness({ send, onDone }: {
    send: (v: number) => Promise<string>;
    onDone: (r: EntityGuarded<string, { name: string }> | Error) => void;
}) {
    const { guard, dialog } = useEntityConflict();
    return (
        <>
            <button type="button" onClick={() => {
                guard<string, { name: string }>({
                    noun: 'tag', action: 'save', version: 3, send,
                    lines: (c) => (c.name === 'Mine' ? [] : [{ label: 'Name', mine: 'Mine', current: c.name }]),
                }).then(onDone, onDone);
            }}>go</button>
            {dialog}
        </>
    );
}

async function stale(version: number, current: unknown): Promise<never> {
    vi.stubGlobal('fetch', vi.fn(async () => problem(409, conflictBody(current, version))));
    return request('/x');
}

describe('useEntityConflict', () => {
    it('lists only differing fields, and Keep mine resends at the current version', async () => {
        const sent: number[] = [];
        const send = vi.fn(async (v: number) => {
            sent.push(v);
            if (v === 3) return stale(5, { name: 'Theirs' });
            return 'ok';
        });
        const onDone = vi.fn();
        render(<Harness send={send} onDone={onDone} />);
        await userEvent.click(screen.getByRole('button', { name: 'go' }));
        expect(await screen.findByText('This tag changed while you were editing.')).toBeTruthy();
        expect(screen.getByText('Theirs')).toBeTruthy();
        await userEvent.click(screen.getByRole('button', { name: 'Keep mine' }));
        await waitFor(() => expect(onDone).toHaveBeenCalledWith({ discarded: false, value: 'ok' }));
        expect(sent).toEqual([3, 5]);
    });

    it('Use current resolves discarded without sending again; a gone entity has no Keep mine', async () => {
        const send = vi.fn(async () => stale(5, null));
        const onDone = vi.fn();
        render(<Harness send={send} onDone={onDone} />);
        await userEvent.click(screen.getByRole('button', { name: 'go' }));
        await screen.findByText(/nothing to save your edit to/);
        expect(screen.queryByRole('button', { name: 'Keep mine' })).toBeNull();
        await userEvent.click(screen.getByRole('button', { name: 'Use current' }));
        await waitFor(() => expect(onDone).toHaveBeenCalled());
        expect(onDone.mock.calls[0]![0]).toMatchObject({ discarded: true, current: null });
        expect(send).toHaveBeenCalledTimes(1);
    });

    it('Cancel rejects with the original refusal; a second conflict reopens the dialog', async () => {
        let calls = 0;
        const send = vi.fn(async () => { calls += 1; return stale(4 + calls, { name: 'Theirs' }); });
        const onDone = vi.fn();
        render(<Harness send={send} onDone={onDone} />);
        await userEvent.click(screen.getByRole('button', { name: 'go' }));
        await userEvent.click(await screen.findByRole('button', { name: 'Keep mine' }));
        await act(async () => { await Promise.resolve(); });
        await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
        await userEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
        await waitFor(() => expect(onDone).toHaveBeenCalled());
        expect(onDone.mock.calls[0]![0]).toMatchObject({ status: 409, code: 'tags-version-conflict' });
    });
});
