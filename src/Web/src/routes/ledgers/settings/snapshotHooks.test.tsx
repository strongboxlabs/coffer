import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { problem, stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import type { SnapshotSummary } from '@/lib/types';
import {
    AT_CAP_TEXT,
    canRetryRestore,
    deleteSnapshotBody,
    restoreFailureMessage,
    snapshotsAutoPaused,
} from './snapshotModel';
import { useCreateSnapshot } from './useCreateSnapshot';
import { useRestoreSnapshot } from './useRestoreSnapshot';
import { useSnapshots } from './useSnapshots';

// The snapshots' state and writes (useSnapshots, useCreateSnapshot, useRestoreSnapshot) and their pure rules
// (snapshotModel), which the desktop's panel and dialogs and the phone's Snapshots and sheets share, the
// server mocked at fetch. The request lines and bodies are the contract both drawings send. No money is
// written. Every name is invented.

const LEDGER_ID = '00000000-0000-0000-0000-000000000010';
const SNAPSHOTS_URL = `/api/ledgers/${LEDGER_ID}/snapshots`;

function snap(id: string, over: Partial<SnapshotSummary> = {}): SnapshotSummary {
    return {
        id, createdAt: '2026-03-04T10:00:00Z', createdByUserId: 'u1', kind: 'manual', description: null,
        schemaVersion: '200_schema.sql', contentSizeStored: 2048, restorable: true, ...over,
    } as SnapshotSummary;
}
const FIVE_MANUAL = ['s1', 's2', 's3', 's4', 's5'].map((id) => snap(id));

let stub: FetchStub;
let queryClient: QueryClient;
beforeEach(() => {
    stub = stubFetch();
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
});
afterEach(() => { vi.unstubAllGlobals(); });

const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
);

function seed(role: string, snapshots: SnapshotSummary[]) {
    stub
        .on('GET', /\/api\/ledgers$/, () => [{ id: LEDGER_ID, name: 'Ledger A', role, currencyCode: 'USD' }])
        .on('GET', /\/snapshots$/, () => snapshots);
}

describe('snapshotModel', () => {
    it('pauses the automatic snapshot only when five manual ones fill the pool', () => {
        expect(snapshotsAutoPaused(FIVE_MANUAL)).toBe(true);
        expect(snapshotsAutoPaused([...FIVE_MANUAL.slice(0, 4), snap('s5', { kind: 'auto' })])).toBe(false);
        expect(snapshotsAutoPaused(FIVE_MANUAL.slice(0, 4))).toBe(false);
        expect(snapshotsAutoPaused([])).toBe(false);
    });

    it('confirms a delete by the snapshot\'s kind', () => {
        expect(deleteSnapshotBody(snap('s1'))).toBe('Delete this manual snapshot? You can\'t undo this.');
        expect(deleteSnapshotBody(snap('s2', { kind: 'auto' }))).toBe('Delete this auto snapshot? You can\'t undo this.');
    });

    it('offers another try for every refusal but the two that will not fix themselves', () => {
        expect(canRetryRestore(undefined)).toBe(true);
        expect(canRetryRestore('snapshot-not-found')).toBe(true);
        expect(canRetryRestore('snapshot-schema-version-mismatch')).toBe(false);
        expect(canRetryRestore('snapshot-payload-corrupt')).toBe(false);
    });

    it('words each refusal, and shows the error\'s own message for any other', () => {
        expect(restoreFailureMessage('snapshot-schema-version-mismatch', null)).toMatch(/different schema version/);
        expect(restoreFailureMessage('snapshot-payload-corrupt', null)).toMatch(/could not be decoded/);
        expect(restoreFailureMessage('snapshot-not-found', null)).toMatch(/deleted in another session/);
        expect(restoreFailureMessage(undefined, new Error('Gateway timeout.'))).toBe('Gateway timeout.');
        expect(restoreFailureMessage(undefined, 'not an error')).toBe('Restore failed.');
    });
});

describe('useSnapshots', () => {
    it('reads the snapshots and says when the pool is full of manual ones, with the reason Create is off', async () => {
        seed('owner', FIVE_MANUAL);
        const { result } = renderHook(() => useSnapshots(LEDGER_ID), { wrapper });
        expect(result.current.loading).toBe(true);
        await waitFor(() => expect(result.current.snapshots).toHaveLength(5));
        expect(result.current.loading).toBe(false);
        expect(result.current.autoPaused).toBe(true);
        expect(result.current.atCap).toBe(true);
        expect(result.current.capHint).toBe(AT_CAP_TEXT);
        expect(result.current.loadError).toBeNull();
    });

    it('offers Create below the cap with no hint', async () => {
        seed('editor', FIVE_MANUAL.slice(0, 2));
        const { result } = renderHook(() => useSnapshots(LEDGER_ID), { wrapper });
        await waitFor(() => expect(result.current.snapshots).toHaveLength(2));
        expect(result.current.atCap).toBe(false);
        expect(result.current.capHint).toBeUndefined();
        expect(result.current.autoPaused).toBe(false);
    });

    it('lets an owner restore and an editor delete, and a viewer neither', async () => {
        for (const [role, canEdit, isOwner] of [['owner', true, true], ['editor', true, false], ['viewer', false, false]] as const) {
            queryClient.clear();
            seed(role, []);
            const { result, unmount } = renderHook(() => useSnapshots(LEDGER_ID), { wrapper });
            await waitFor(() => expect(result.current.loading).toBe(false));
            await waitFor(() => expect(result.current.canEdit).toBe(canEdit));
            expect(result.current.isOwner).toBe(isOwner);
            unmount();
        }
    });

    it('says why the list could not be read', async () => {
        seed('owner', []);
        stub.on('GET', /\/snapshots$/, () => problem(500, 'The snapshots could not be read.'));
        const { result } = renderHook(() => useSnapshots(LEDGER_ID), { wrapper });
        await waitFor(() => expect(result.current.loadError).toBe('The snapshots could not be read.'));
    });

    it('deletes the picked snapshot, closes the question, and reads the list again', async () => {
        seed('owner', FIVE_MANUAL.slice(0, 2));
        stub.on('DELETE', /\/snapshots\/[^/]+$/, () => undefined);
        const { result } = renderHook(() => useSnapshots(LEDGER_ID), { wrapper });
        await waitFor(() => expect(result.current.snapshots).toHaveLength(2));

        // Nothing picked: nothing is sent.
        act(() => result.current.confirmDelete());
        expect(stub.callsTo('DELETE', /\/snapshots\//)).toHaveLength(0);

        const before = stub.callsTo('GET', /\/snapshots$/).length;
        act(() => result.current.setDeleteTarget(FIVE_MANUAL[1]));
        act(() => result.current.confirmDelete());
        await waitFor(() => expect(result.current.deleteTarget).toBeNull());
        const calls = stub.callsTo('DELETE', /\/snapshots\/[^/]+$/);
        expect(calls).toHaveLength(1);
        expect(calls[0].path).toBe(`${SNAPSHOTS_URL}/s2`);
        expect(calls[0].body).toBeUndefined();
        await waitFor(() => expect(stub.callsTo('GET', /\/snapshots$/).length).toBeGreaterThan(before));
        expect(result.current.deleteError).toBeNull();
    });

    it('says why a refused delete failed, and closes the question all the same', async () => {
        seed('owner', FIVE_MANUAL.slice(0, 2));
        stub.on('DELETE', /\/snapshots\/[^/]+$/, () => problem(403, 'Only an owner or editor can delete.'));
        const { result } = renderHook(() => useSnapshots(LEDGER_ID), { wrapper });
        await waitFor(() => expect(result.current.snapshots).toHaveLength(2));

        act(() => result.current.setDeleteTarget(FIVE_MANUAL[0]));
        act(() => result.current.confirmDelete());
        await waitFor(() => expect(result.current.deleteError).toBe('Only an owner or editor can delete.'));
        await waitFor(() => expect(result.current.deleteTarget).toBeNull());
    });

    it('reads again what a restore replaced: the register, the list and the securities', async () => {
        seed('owner', []);
        const { result } = renderHook(() => useSnapshots(LEDGER_ID), { wrapper });
        await waitFor(() => expect(result.current.loading).toBe(false));
        const invalidated = vi.spyOn(queryClient, 'invalidateQueries');
        result.current.refreshAfterRestore();
        const keys = invalidated.mock.calls.map((c) => JSON.stringify((c[0] as { queryKey: unknown }).queryKey));
        expect(keys).toContain(JSON.stringify(['snapshots', LEDGER_ID]));
        expect(keys).toContain(JSON.stringify(['securities', LEDGER_ID]));
        // The register's rows too: more than the two lists above.
        expect(keys.length).toBeGreaterThan(2);
    });

    it('hands both drawings the one schedule: its key, its requests, its words', async () => {
        seed('owner', []);
        stub.on('GET', /\/schedules\/snapshot$/, () => ({ enabled: false, hourLocal: 3, minuteLocal: 0, timezone: 'UTC' }));
        stub.on('PUT', /\/schedules\/snapshot$/, () => ({ enabled: true, hourLocal: 4, minuteLocal: 30, timezone: 'UTC' }));
        const { result } = renderHook(() => useSnapshots(LEDGER_ID), { wrapper });
        const { schedule } = result.current;
        expect(schedule.queryKey).toEqual(['schedule', LEDGER_ID, 'snapshot']);
        expect(schedule.label).toBe('Take an automatic snapshot each day');
        expect(schedule.note).toBe('oldest auto-snapshot rotates out at the 5 cap');
        await schedule.load();
        await schedule.save({ enabled: true, hourLocal: 4, minuteLocal: 30, timezone: 'UTC' });
        expect(stub.callsTo('GET', /\/schedules\/snapshot$/)[0].path).toBe(`/api/ledgers/${LEDGER_ID}/schedules/snapshot`);
        expect(stub.callsTo('PUT', /\/schedules\/snapshot$/)[0].body)
            .toEqual({ enabled: true, hourLocal: 4, minuteLocal: 30, timezone: 'UTC' });
    });
});

describe('useCreateSnapshot', () => {
    it('posts the trimmed description, and an empty one as null', async () => {
        stub.on('POST', /\/snapshots$/, () => ({ snapshot: snap('s9') }));
        const onCreated = vi.fn();
        const { result } = renderHook(() => useCreateSnapshot(LEDGER_ID, onCreated), { wrapper });

        act(() => result.current.setDescription('  Before the import  '));
        act(() => result.current.create());
        await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));
        expect(onCreated.mock.calls[0][0].id).toBe('s9');
        let posts = stub.callsTo('POST', /\/snapshots$/);
        expect(posts[0].path).toBe(SNAPSHOTS_URL);
        expect(posts[0].body).toEqual({ description: 'Before the import' });

        act(() => result.current.setDescription('   '));
        act(() => result.current.create());
        await waitFor(() => expect(stub.callsTo('POST', /\/snapshots$/)).toHaveLength(2));
        posts = stub.callsTo('POST', /\/snapshots$/);
        expect(posts[1].body).toEqual({ description: null });
    });

    it('stays pending until what the host does with the new snapshot has settled, and sends one per press', async () => {
        stub.on('POST', /\/snapshots$/, () => ({ snapshot: snap('s9') }));
        const held: { release: (() => void) | null } = { release: null };
        const onCreated = vi.fn(() => new Promise<void>((resolve) => { held.release = resolve; }));
        const { result } = renderHook(() => useCreateSnapshot(LEDGER_ID, onCreated), { wrapper });

        act(() => result.current.create());
        await waitFor(() => expect(onCreated).toHaveBeenCalled());
        expect(result.current.pending).toBe(true);
        act(() => result.current.create());
        expect(stub.callsTo('POST', /\/snapshots$/)).toHaveLength(1);
        await act(async () => { held.release!(); });
        await waitFor(() => expect(result.current.pending).toBe(false));
    });

    it('words the refusal at the cap, and shows any other failure\'s message', async () => {
        stub.on('POST', /\/snapshots$/, () => problem(422, 'At the cap.', 'snapshot-manual-at-cap'));
        const { result } = renderHook(() => useCreateSnapshot(LEDGER_ID, vi.fn()), { wrapper });
        expect(result.current.error).toBeNull();
        act(() => result.current.create());
        await waitFor(() => expect(result.current.error).toBe(AT_CAP_TEXT));

        stub.on('POST', /\/snapshots$/, () => problem(500, 'The snapshot could not be taken.'));
        act(() => result.current.create());
        await waitFor(() => expect(result.current.error).toBe('The snapshot could not be taken.'));
    });
});

describe('useRestoreSnapshot', () => {
    const SNAPSHOT = snap('s3');
    const RESTORE_PATH = /\/snapshots\/s3\/restore$/;

    it('restores only once the box is ticked by the drawing, and acknowledges what landed', async () => {
        stub.on('POST', RESTORE_PATH, () => undefined);
        const { result } = renderHook(() => useRestoreSnapshot(LEDGER_ID, SNAPSHOT), { wrapper });
        expect(result.current.phase).toBe('idle');
        expect(result.current.confirmed).toBe(false);
        expect(result.current.failureMessage).toBeNull();
        act(() => result.current.setConfirmed(true));
        expect(result.current.confirmed).toBe(true);

        act(() => result.current.restore());
        await waitFor(() => expect(result.current.phase).toBe('success'));
        const calls = stub.callsTo('POST', RESTORE_PATH);
        expect(calls).toHaveLength(1);
        expect(calls[0].path).toBe(`${SNAPSHOTS_URL}/s3/restore`);
        expect(calls[0].body).toBeUndefined();
        expect(result.current.pending).toBe(false);
    });

    it('is pending while the server runs the restore', async () => {
        const held: { release: (() => void) | null } = { release: null };
        stub.on('POST', RESTORE_PATH, () => new Promise<undefined>((resolve) => { held.release = () => resolve(undefined); }));
        const { result } = renderHook(() => useRestoreSnapshot(LEDGER_ID, SNAPSHOT), { wrapper });

        act(() => result.current.restore());
        await waitFor(() => expect(result.current.pending).toBe(true));
        expect(result.current.phase).toBe('idle');
        await act(async () => { held.release!(); });
        await waitFor(() => expect(result.current.phase).toBe('success'));
    });

    it.each([
        ['snapshot-schema-version-mismatch', /different schema version/, false],
        ['snapshot-payload-corrupt', /could not be decoded/, false],
        ['snapshot-not-found', /deleted in another session/, true],
    ])('says what a %s refusal means, and whether another try is offered', async (code, words, retry) => {
        stub.on('POST', RESTORE_PATH, () => problem(422, 'Refused.', code));
        const { result } = renderHook(() => useRestoreSnapshot(LEDGER_ID, SNAPSHOT), { wrapper });
        act(() => result.current.restore());
        await waitFor(() => expect(result.current.phase).toBe('failure'));
        expect(result.current.errorCode).toBe(code);
        expect(result.current.failureMessage).toMatch(words);
        expect(result.current.canRetry).toBe(retry);
    });

    it('shows the server\'s own words for a failure it has no sentence for, and a retry that lands ends in success', async () => {
        stub.on('POST', RESTORE_PATH, () => problem(500, 'The restore step failed.'));
        const { result } = renderHook(() => useRestoreSnapshot(LEDGER_ID, SNAPSHOT), { wrapper });
        act(() => result.current.restore());
        await waitFor(() => expect(result.current.phase).toBe('failure'));
        expect(result.current.failureMessage).toBe('The restore step failed.');
        expect(result.current.canRetry).toBe(true);

        stub.on('POST', RESTORE_PATH, () => undefined);
        act(() => result.current.restore());
        await waitFor(() => expect(result.current.phase).toBe('success'));
        expect(result.current.failureMessage).toBeNull();
        expect(result.current.canRetry).toBe(false);
        expect(stub.callsTo('POST', RESTORE_PATH)).toHaveLength(2);
    });
});
