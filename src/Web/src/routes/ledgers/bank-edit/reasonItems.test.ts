import { describe, expect, it } from 'vitest';

import type { SecondAmountSide } from '@/lib/secondAmount';

import { notesIssueItems, notesIssues } from './notesBody';
import { emptyDraft, type PostingDraft } from './postingDraft';
import { bankReasonItems, NO_POSTINGS } from './reasonItems';
import { DATE_REQUIRED, postedDateIssue, postingIssues, validatePostings } from './validation';

/**
 * The footer's reasons as items. They must be the editor's own sentences, in its order, with
 * the posting each is about, so a tap on one can open that split line (ADR-0134 C23). Every name and
 * figure is synthetic.
 */

const posting = (over: Partial<PostingDraft> = {}): PostingDraft => ({ ...emptyDraft(), ...over });
const TAGS = (n: number) => Array.from({ length: n }, (_, i) => `tag${i}`);

/** The sentences the editor has always listed (TxnRowEdit's `saveBlockers`). */
function legacySentences(postedAt: string, postings: readonly PostingDraft[], tags: readonly string[], tagBaseline: number,
    sideOf?: (p: PostingDraft) => SecondAmountSide | null): string[] {
    const validation = [
        ...validatePostings(postings, sideOf),
        ...notesIssues({ tags, tagBaseline, postings }),
    ];
    const date = postedDateIssue(postedAt);
    return date === null ? validation : [date, ...validation];
}

function items(postedAt: string, postings: readonly PostingDraft[], tags: readonly string[], tagBaseline: number,
    sideOf?: (p: PostingDraft) => SecondAmountSide | null) {
    return bankReasonItems({
        dateIssue: postedDateIssue(postedAt),
        postings,
        issues: postingIssues(postings, 'category', sideOf),
        notes: notesIssueItems({ tags, tagBaseline, postings }),
    });
}

describe('notesIssueItems', () => {
    it('keeps the sentences of notesIssues and adds the posting each names', () => {
        const postings = [posting({ key: 'a' }), posting({ key: 'b', tags: TAGS(21), tagBaseline: 0 }), posting({ key: 'c' })];
        const found = notesIssueItems({ tags: TAGS(21), tagBaseline: 0, postings });
        expect(found.map((i) => i.message)).toEqual(notesIssues({ tags: TAGS(21), tagBaseline: 0, postings }));
        expect(found).toHaveLength(2);
        expect(found[0]).toEqual({ message: expect.stringMatching(/^This tag set can't grow past \d+ tags\.$/), postingIndex: null });
        expect(found[1]).toEqual({ message: expect.stringMatching(/^Posting 2: this tag set/), postingIndex: 1 });
    });

    it('names no posting on a one-posting transaction', () => {
        expect(notesIssueItems({ tags: TAGS(21), tagBaseline: 0, postings: [posting({ tags: TAGS(21) })] }))
            .toEqual([{ message: expect.stringMatching(/^This tag set/), postingIndex: null }]);
    });

    it('is empty while nothing grows past the limit', () => {
        expect(notesIssueItems({ tags: [], tagBaseline: 0, postings: [posting()] })).toEqual([]);
    });
});

describe('bankReasonItems', () => {
    it('lists the date first, then each posting\'s sentences, then the tag limits, as the editor always did', () => {
        const postings = [posting({ key: 'a' }), posting({ key: 'b', amount: '-5', counterpartyId: 'cat-1', tags: TAGS(21) })];
        const found = items('', postings, TAGS(21), 0);
        expect(found.map((i) => i.text)).toEqual(legacySentences('', postings, TAGS(21), 0));
        expect(found.map((i) => [i.kind, i.postingKey, i.n])).toEqual([
            ['date', null, null],
            ['amount', 'a', 1],
            ['counterparty', 'a', 1],
            ['tags', null, null],
            ['tags', 'b', 2],
        ]);
        expect(found[0]!.text).toBe(DATE_REQUIRED);
    });

    it('carries the posting key of a second-amount sentence and of a split line', () => {
        const side: SecondAmountSide = { accountId: 'acc-2', accountName: 'Savings A', currency: 'EUR', direction: 'received' };
        const postings = [
            posting({ key: 'a', amount: '-5', counterpartyId: 'acc-2' }),
            posting({ key: 'b', amount: '-5', counterpartyId: 'cat-1' }),
        ];
        const sideOf = (p: PostingDraft) => (p.key === 'a' ? side : null);
        const found = items('2026-12-24', postings, [], 0, sideOf);
        expect(found).toHaveLength(1);
        expect(found[0]).toMatchObject({ kind: 'second', postingKey: 'a', n: 1 });
        expect(found[0]!.text).toMatch(/^Posting 1: enter the amount in EUR that arrived in Savings A\.$/);
        expect(found.map((i) => i.text)).toEqual(legacySentences('2026-12-24', postings, [], 0, sideOf));
    });

    it('is empty for a valid draft', () => {
        expect(items('2026-12-24', [posting({ amount: '-5', counterpartyId: 'cat-1' })], [], 0)).toEqual([]);
    });

    it('holds a posting-less list to the guard sentence', () => {
        expect(items('2026-12-24', [], [], 0)).toEqual([
            { text: NO_POSTINGS, postingKey: null, n: null, kind: 'empty' },
        ]);
        expect(items('2026-12-24', [], [], 0).map((i) => i.text)).toEqual(legacySentences('2026-12-24', [], [], 0));
    });

    it('names every line of a 25-line split in row order', () => {
        const postings = Array.from({ length: 25 }, (_, i) => posting({ key: `k${i}`, amount: i % 2 === 0 ? '' : '-1.00' }));
        const found = items('2026-12-24', postings, [], 0);
        expect(found.map((i) => i.text)).toEqual(legacySentences('2026-12-24', postings, [], 0));
        // 13 blank amounts and 25 missing counterparties, row then rule order.
        expect(found).toHaveLength(13 + 25);
        expect(found[0]).toMatchObject({ kind: 'amount', postingKey: 'k0', n: 1 });
        expect(found[1]).toMatchObject({ kind: 'counterparty', postingKey: 'k0', n: 1 });
        expect(found.at(-1)).toMatchObject({ kind: 'counterparty', postingKey: 'k24', n: 25 });
    });
});
