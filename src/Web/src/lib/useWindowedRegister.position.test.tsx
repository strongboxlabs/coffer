import { describe, it, expect, beforeEach, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';

import { useWindowedRegister } from './useWindowedRegister';
import * as apiModule from '@/lib/api';
import type { RegisterEntry, RegisterRow } from './types/register';

const LEDGER_ID = '00000000-0000-0000-0000-000000000010';
const ACCOUNT_ID = '00000000-0000-0000-0000-000000000100';

function entry(i: number): RegisterEntry {
    const txn = { kind: 'bank', id: `leg-${i}`, headerId: `h-${i}`, postedAt: '2026-05-01T12:00:00Z' } as unknown as RegisterRow;
    return { kind: 'txn', txn, groupId: null, legs: null };
}

/**
 * A register of `total` entries answered the way the API answers: each page carries
 * its first entry's rank and the total, and cursors that continue from either edge.
 * `state.total` can be changed between requests, as another user's write would.
 */
function serve(state: { total: number }) {
    return vi.spyOn(apiModule, 'fetchRegister').mockImplementation(async (args) => {
        const limit = args.limit ?? 100;
        let start = 0;
        if (args.cursor?.startsWith('o')) start = Number(args.cursor.slice(1));
        else if (args.cursor?.startsWith('n')) start = Math.max(0, Number(args.cursor.slice(1)) - limit);
        const end = Math.min(state.total, start + limit);
        return {
            entries: Array.from({ length: end - start }, (_, k) => entry(start + k)),
            cursorForOlder: end < state.total ? `o${end}` : null,
            cursorForNewer: start > 0 ? `n${start}` : null,
            firstEntryRank: start,
            totalEntries: state.total,
        };
    });
}

describe('useWindowedRegister — position', () => {
    beforeEach(() => {
        vi.restoreAllMocks();
    });

    const render = (sort?: { column: string; dir: 'asc' | 'desc' }) =>
        renderHook(() => useWindowedRegister({ ledgerId: LEDGER_ID, accountId: ACCOUNT_ID, pageSize: 100, sort }));

    async function loadOlderOnce(result: { current: ReturnType<typeof useWindowedRegister> }) {
        const before = result.current.position?.last;
        act(() => result.current.loadOlder());
        // The window's last entry moves whether or not the other edge evicts.
        await waitFor(() => expect(result.current.position?.last).not.toBe(before));
    }

    it('is null until the first page is in, then the first page\'s place in the whole', async () => {
        serve({ total: 2_500 });
        const { result } = render({ column: 'payee', dir: 'asc' });
        expect(result.current.position).toBeNull();

        await waitFor(() => expect(result.current.initialLoaded).toBe(true));
        expect(result.current.position).toEqual({ first: 1, last: 100, total: 2_500 });
    });

    it('follows the window as pages load at the older edge and evict from the newer', async () => {
        serve({ total: 2_500 });
        const { result } = render({ column: 'payee', dir: 'asc' });
        await waitFor(() => expect(result.current.initialLoaded).toBe(true));

        // Eleven pages are 1100 entries, the most the window holds without evicting.
        for (let page = 2; page <= 11; page++) await loadOlderOnce(result);
        expect(result.current.entries).toHaveLength(1_100);
        expect(result.current.position).toEqual({ first: 1, last: 1_100, total: 2_500 });

        // The twelfth makes 1200: the first page goes, the window is entries 101 to 1200.
        await loadOlderOnce(result);
        expect(result.current.entries).toHaveLength(1_100);
        expect(result.current.position).toEqual({ first: 101, last: 1_200, total: 2_500 });
        expect(result.current.entries[0]).toEqual(entry(100));

        // Back toward the head: a newer page comes in and the oldest goes.
        act(() => result.current.loadNewer());
        await waitFor(() => expect(result.current.position?.first).toBe(1));
        expect(result.current.position).toEqual({ first: 1, last: 1_100, total: 2_500 });
        expect(result.current.entries[0]).toEqual(entry(0));
    }, 30_000);

    it('takes the total from the latest answer, so a register that grew is not mis-sized', async () => {
        const state = { total: 300 };
        serve(state);
        const { result } = render({ column: 'amount', dir: 'desc' });
        await waitFor(() => expect(result.current.initialLoaded).toBe(true));
        expect(result.current.position?.total).toBe(300);

        state.total = 340;
        await loadOlderOnce(result);
        expect(result.current.position).toEqual({ first: 1, last: 200, total: 340 });
    });

    it('re-seeds on refresh from the new answer, and drops a removed entry from the total', async () => {
        const state = { total: 300 };
        serve(state);
        const { result } = render({ column: 'amount', dir: 'desc' });
        await waitFor(() => expect(result.current.initialLoaded).toBe(true));

        act(() => result.current.removeEntries((e) => e.kind === 'txn' && e.txn.id === 'leg-3'));
        expect(result.current.position).toEqual({ first: 1, last: 99, total: 299 });

        state.total = 250;
        act(() => result.current.refresh());
        await waitFor(() => expect(result.current.position?.total).toBe(250));
        expect(result.current.position).toEqual({ first: 1, last: 100, total: 250 });
    });

    it('shows no position for a page that carried none', async () => {
        vi.spyOn(apiModule, 'fetchRegister').mockResolvedValue({
            entries: [entry(0), entry(1)],
            cursorForOlder: null,
            cursorForNewer: null,
        });
        const { result } = render();
        await waitFor(() => expect(result.current.initialLoaded).toBe(true));
        expect(result.current.entries).toHaveLength(2);
        expect(result.current.position).toBeNull();
    });
});
