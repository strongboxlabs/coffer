import { describe, expect, it, vi } from 'vitest';

import type { RegisterEntry } from '@/lib/types';

import {
    acceptOutcomeWords,
    reviewRowOf,
    runAccept,
    selectedReviewRows,
    type AcceptVerdict,
    type ReviewRow,
} from './acceptSelection';

/**
 * Accepting a selection: every row is judged by the editor's rule, the rows it accepts are
 * written (plain ones in one request, hint rows through their own save), the rest are left
 * and named.
 */

const row = (headerId: string, version = 1, label = `Row ${headerId}`): ReviewRow => ({
    headerId, version, label, createdAt: '2026-01-02T00:00:00.000Z', readOnly: false,
    entry: {} as RegisterEntry,
});

describe('reviewRowOf', () => {
    const txn = (over: Record<string, unknown>) => ({
        kind: 'txn', groupId: null, legs: null,
        txn: { headerId: 'h-1', version: 4, payee: ' Payee One ', needsReview: true, createdAt: 'c', ...over },
    }) as unknown as RegisterEntry;

    it('is the row of an entry that needs review, named by its payee', () => {
        expect(reviewRowOf(txn({}))).toMatchObject({ headerId: 'h-1', version: 4, label: 'Payee One' });
    });

    it('is nothing for an entry that does not need review', () => {
        expect(reviewRowOf(txn({ needsReview: false }))).toBeNull();
    });

    it('knows a row the register shows read-only', () => {
        expect(reviewRowOf(txn({ isReadOnly: true }))!.readOnly).toBe(true);
        expect(reviewRowOf(txn({ isReadOnly: false }))!.readOnly).toBe(false);
    });

    it('reads a split by its lines: it needs review when any line does, at its first line\'s header', () => {
        const split = {
            kind: 'group', txn: null, groupId: 'g',
            legs: [
                { headerId: 'h-2', version: 2, payee: null, needsReview: false, createdAt: 'c' },
                { headerId: 'h-2', version: 2, payee: null, needsReview: true, createdAt: 'c' },
            ],
        } as unknown as RegisterEntry;

        expect(reviewRowOf(split)).toMatchObject({ headerId: 'h-2', label: 'Untitled transaction' });
    });
});

describe('selectedReviewRows: a hand-picked selection', () => {
    const entry = (headerId: string, over: Record<string, unknown> = {}) => ({
        kind: 'txn', groupId: null, legs: null,
        txn: { headerId, version: 1, payee: headerId, needsReview: true, isReadOnly: false, createdAt: 'c', ...over },
    }) as unknown as RegisterEntry;
    const read = (entries: RegisterEntry[], picked: string[]) => selectedReviewRows({
        ledgerId: 'l', accountId: 'a',
        selection: { kind: 'explicit', accountId: 'a', headerIds: picked },
        isSelected: (headerId) => picked.includes(headerId),
        entries,
    });

    it('is the picked rows that need review, and not the ones that do not', async () => {
        const rows = await read(
            [entry('h-1'), entry('h-2', { needsReview: false }), entry('h-3')], ['h-1', 'h-2']);

        expect(rows.map((r) => r.headerId)).toEqual(['h-1']);
    });

    it('leaves out a row the register shows read-only: its editor never opens', async () => {
        const rows = await read([entry('h-1'), entry('h-2', { isReadOnly: true })], ['h-1', 'h-2']);

        expect(rows.map((r) => r.headerId)).toEqual(['h-1']);
    });

    it('takes a header shown as several entries once', async () => {
        const rows = await read([entry('h-1'), entry('h-1'), entry('h-2')], ['h-1', 'h-2']);

        expect(rows.map((r) => r.headerId)).toEqual(['h-1', 'h-2']);
    });
});

describe('runAccept', () => {
    it('hands the approve every row it is not to take: the skipped and the saved', async () => {
        const approvePlain = vi.fn().mockResolvedValue(1);
        const verdicts: Record<string, AcceptVerdict> = {
            a: { kind: 'plain' },
            b: { kind: 'skip', reasons: ['Pick an action.'] },
            c: { kind: 'save', save: async () => undefined },
        };

        await runAccept({
            rows: [row('a'), row('b'), row('c')],
            judge: async (r) => verdicts[r.headerId]!,
            approvePlain,
        });

        expect(approvePlain.mock.calls[0]![0].map((r: ReviewRow) => r.headerId)).toEqual(['a']);
        expect(approvePlain.mock.calls[0]![1].map((r: ReviewRow) => r.headerId)).toEqual(['b', 'c']);
    });

    it('sends every plain row in one approve and each save row on its own, at its version', async () => {
        const approvePlain = vi.fn().mockResolvedValue(2);
        const save = vi.fn().mockResolvedValue(undefined);
        const verdicts: Record<string, AcceptVerdict> = {
            a: { kind: 'plain' }, b: { kind: 'plain' }, c: { kind: 'save', save },
        };

        const outcome = await runAccept({
            rows: [row('a', 3), row('b', 4), row('c', 9)],
            judge: async (r) => verdicts[r.headerId]!,
            approvePlain,
        });

        expect(approvePlain).toHaveBeenCalledTimes(1);
        expect(approvePlain.mock.calls[0]![0].map((r: ReviewRow) => r.headerId)).toEqual(['a', 'b']);
        expect(save).toHaveBeenCalledWith(9);
        expect(outcome).toEqual({ accepted: 3, skipped: [], failed: [] });
    });

    it('never names a skipped row to the server', async () => {
        const approvePlain = vi.fn().mockResolvedValue(1);

        const outcome = await runAccept({
            rows: [row('a'), row('b', 1, 'Fund A')],
            judge: async (r) => (r.headerId === 'b'
                ? { kind: 'skip', reasons: ['Security is required.'] }
                : { kind: 'plain' }),
            approvePlain,
        });

        expect(approvePlain.mock.calls[0]![0].map((r: ReviewRow) => r.headerId)).toEqual(['a']);
        expect(outcome.skipped).toEqual([{ headerId: 'b', label: 'Fund A', reasons: ['Security is required.'] }]);
    });

    it('treats a row that cannot be judged as skipped with the reason, not as acceptable', async () => {
        const approvePlain = vi.fn();

        const outcome = await runAccept({
            rows: [row('a')],
            judge: async () => { throw new Error('The transaction could not be read.'); },
            approvePlain,
        });

        expect(approvePlain).not.toHaveBeenCalled();
        expect(outcome.accepted).toBe(0);
        expect(outcome.skipped[0]!.reasons).toEqual(['The transaction could not be read.']);
    });

    it('lets a refused plain approve through, before any save is sent', async () => {
        const save = vi.fn();

        await expect(runAccept({
            rows: [row('a'), row('c')],
            judge: async (r) => (r.headerId === 'a' ? { kind: 'plain' } : { kind: 'save', save }),
            approvePlain: async () => { throw new Error('stale'); },
        })).rejects.toThrow('stale');

        expect(save).not.toHaveBeenCalled();
    });

    it('names a save the server refused and goes on with the next', async () => {
        const first = vi.fn().mockRejectedValue(new Error('It changed.'));
        const second = vi.fn().mockResolvedValue(undefined);

        const outcome = await runAccept({
            rows: [row('c', 1, 'One'), row('d', 1, 'Two')],
            judge: async (r) => ({ kind: 'save', save: r.headerId === 'c' ? first : second }),
            approvePlain: vi.fn(),
        });

        expect(second).toHaveBeenCalled();
        expect(outcome).toEqual({
            accepted: 1, skipped: [],
            failed: [{ headerId: 'c', label: 'One', message: 'It changed.' }],
        });
    });

    it('judges no more than `concurrency` rows at once', async () => {
        let running = 0;
        let peak = 0;
        const rows = Array.from({ length: 20 }, (_, i) => row(`h-${i}`));

        await runAccept({
            rows,
            concurrency: 4,
            judge: async () => {
                running += 1;
                peak = Math.max(peak, running);
                await Promise.resolve();
                running -= 1;
                return { kind: 'plain' };
            },
            approvePlain: async (plain) => plain.length,
        });

        expect(peak).toBeLessThanOrEqual(4);
        expect(peak).toBeGreaterThan(1);
    });
});

describe('acceptOutcomeWords', () => {
    it('says nothing when everything was accepted: the rows leaving the queue say so', () => {
        expect(acceptOutcomeWords({ accepted: 5, skipped: [], failed: [] })).toBeNull();
    });

    it('names what was left and why, and what could not be saved', () => {
        const words = acceptOutcomeWords({
            accepted: 7,
            skipped: [{ headerId: 'b', label: 'Fund A', reasons: ['Security is required.', 'Shares are required.'] }],
            failed: [{ headerId: 'c', label: 'Fund B', message: 'It changed.' }],
        });

        expect(words).toBe(
            '7 accepted. 1 transaction was left in the queue because its editor would not accept it yet: '
            + 'Fund A (Security is required.). Open it to complete. '
            + '1 transaction could not be saved: Fund B (It changed.).');
    });

    it('lists the first five of many and counts the rest', () => {
        const skipped = Array.from({ length: 8 }, (_, i) => ({
            headerId: `h-${i}`, label: `Row ${i}`, reasons: ['Pick an action.'],
        }));

        const words = acceptOutcomeWords({ accepted: 0, skipped, failed: [] })!;

        expect(words).toContain('8 transactions were left in the queue');
        expect(words).toContain('Row 4 (Pick an action.); and 3 more.');
        expect(words).not.toContain('Row 5');
    });
});
