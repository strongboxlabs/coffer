import { describe, expect, it } from 'vitest';

import { counterpartyWords } from '@/lib/counterparty';

import { issueGroups } from './issueGroups';
import type { PostingIssue } from './validation';

/**
 * The groups the split editor's issue summary prints, on the desktop strip and the phone's
 * summary alike. Plain issue objects stand in for `postingIssues`, so the grouping rule is
 * tested alone. Every name is synthetic.
 */

const issue = (n: number, kind: PostingIssue['kind'], hint = ''): PostingIssue => ({
    key: `k${n}`,
    n,
    kind,
    message: `Posting ${n}: ${kind}.`,
    hint: hint || (kind === 'amount' ? 'Enter an amount for this split' : 'Pick a category for this split'),
});

const CATEGORY = counterpartyWords('category');
const ACCOUNT = counterpartyWords('account');

describe('issueGroups', () => {
    it('is empty when nothing is wrong', () => {
        expect(issueGroups([], CATEGORY)).toEqual([]);
    });

    it('groups a defect by kind, the numbers in the order they arrive', () => {
        const groups = issueGroups([issue(4, 'amount'), issue(7, 'amount'), issue(11, 'amount')], CATEGORY);
        expect(groups).toHaveLength(1);
        expect(groups[0]).toMatchObject({ kind: 'amount', label: 'Enter an amount' });
        expect(groups[0]!.hits.map((h) => h.n)).toEqual([4, 7, 11]);
    });

    it('keeps the fixed groups in rule order whichever defect arrives first', () => {
        const groups = issueGroups([issue(1, 'counterparty'), issue(2, 'amount')], CATEGORY);
        expect(groups.map((g) => g.kind)).toEqual(['amount', 'counterparty']);
    });

    it('names the counterparty the register faces', () => {
        expect(issueGroups([issue(1, 'counterparty')], CATEGORY)[0]!.label).toBe('Pick a category');
        expect(issueGroups([issue(1, 'counterparty')], ACCOUNT)[0]!.label).toBe('Pick an account');
    });

    it('heads a second-amount group with the field\'s own sentence, one group per sentence', () => {
        const received = 'Enter the amount in EUR that arrived in Savings A';
        const sent = 'Enter the amount in EUR that left Savings A';
        const groups = issueGroups([
            issue(3, 'second', sent),
            issue(1, 'second', received),
            issue(2, 'second', received),
            issue(5, 'amount'),
        ], CATEGORY);
        // The fixed group first, then the second-amount groups in the order they arrive.
        expect(groups.map((g) => [g.kind, g.label, g.hits.map((h) => h.n)])).toEqual([
            ['amount', 'Enter an amount', [5]],
            ['second', sent, [3]],
            ['second', received, [1, 2]],
        ]);
    });
});
