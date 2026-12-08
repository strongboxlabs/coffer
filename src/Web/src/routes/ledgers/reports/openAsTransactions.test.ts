import { describe, expect, it } from 'vitest';

import type { ReportResult, ReportSpec } from '@/types/report';

import { openAsTransactions } from './openAsTransactions';
import type { DrillGroup, DrillTarget } from './reportDrill';
import {
    ACCOUNTS, ACCOUNT_A, CARD_B, DINING, HOUSING, RENT, SALARY, TAG_A, TAG_B, UTILITIES, account, line,
} from './reportLinesTestFixtures';

// What a figure opens as: a Transactions report whose own filters list exactly the
// figure's lines, or nothing where no filter can say the figure (ADR-0117 D6). Every id and
// name is invented.

const REQUEST: ReportSpec = {
    measure: 'Spending', groupBy: 'Category', bucket: 'Quarter',
    dateMode: 'Sliding', windowCount: 1, windowUnit: 'Year', windowAlign: true, rollup: true,
};
/** Year to date on 25 November, quarterly. */
const RESULT: Pick<ReportResult, 'fromUtc' | 'toUtc' | 'previous'> = {
    fromUtc: '2026-01-01T00:00:00Z', toUtc: '2026-11-26T00:00:00Z', previous: null,
};
const BACK = { groupBy: 'Category' as const, saved: 'saved-1', name: 'Report A' };

const target = (group: DrillGroup, period: string | null = '2026-Q3', window: DrillTarget['window'] = 'current'): DrillTarget => ({
    group, period, window, name: { parents: [], leaf: 'Figure' }, amount: 10, currencyCode: 'USD',
});

const open = (over: {
    request?: Partial<ReportSpec>; target?: DrillTarget; result?: Partial<ReportResult>; lines?: ReturnType<typeof line>[];
} = {}) => openAsTransactions({
    request: { ...REQUEST, ...over.request },
    target: over.target ?? target({ by: 'group', groupId: DINING }),
    result: { ...RESULT, ...over.result },
    accounts: ACCOUNTS,
    lines: over.lines ?? [line()],
    name: 'Dining · 2026-Q3',
    back: BACK,
});

describe('a figure that opens', () => {
    it('opens as an unsaved Transactions report: the period as fixed dates, the measure as its kinds, a way back', () => {
        expect(open()).toEqual({
            kind: 'transactions',
            dateMode: 'Static',
            from: '2026-07-01T00:00:00Z',
            to: '2026-10-01T00:00:00Z',
            categoryIds: [DINING],
            kinds: ['Expense'],
            name: 'Dining · 2026-Q3',
            back: BACK,
        });
    });

    it('cuts a period short where the window does: the quarter to date', () => {
        const s = open({ target: target({ by: 'group', groupId: DINING }, '2026-Q4') })!;
        expect([s.from, s.to]).toEqual(['2026-10-01T00:00:00Z', '2026-11-26T00:00:00Z']);
    });

    it('takes the whole window for a Total, and leaves an open end open', () => {
        expect(open({ target: target({ by: 'total' }, null) })).toMatchObject({ from: '2026-01-01T00:00:00Z', to: '2026-11-26T00:00:00Z' });
        const allTime = open({ target: target({ by: 'total' }, null), result: { fromUtc: null, toUtc: null } })!;
        expect(allTime.from).toBeUndefined();
        expect(allTime.to).toBeUndefined();
        expect(allTime.dateMode).toBe('Static');
    });

    it('takes the compared window for a Previous figure', () => {
        const s = open({
            target: target({ by: 'group', groupId: DINING }, null, 'previous'),
            result: { previous: { fromUtc: '2025-01-01T00:00:00Z', toUtc: '2025-11-26T00:00:00Z', total: 5, change: 5, changePercent: 100 } },
        })!;
        expect([s.from, s.to]).toEqual(['2025-01-01T00:00:00Z', '2025-11-26T00:00:00Z']);
    });

    it('carries the report\'s own filters and date basis', () => {
        const s = open({
            target: target({ by: 'total' }),
            request: {
                accountIds: [ACCOUNT_A, CARD_B], payees: ['Payee A'], tagIds: [TAG_A], minAmount: 5, maxAmount: 50,
                text: 'lunch', cleared: 'NotCleared', dateBasis: 'Tax',
            },
        })!;
        expect(s).toMatchObject({
            accountIds: [ACCOUNT_A, CARD_B], payees: ['Payee A'], tagIds: [TAG_A], minAmount: 5, maxAmount: 50,
            text: 'lunch', cleared: 'NotCleared', dateBasis: 'Tax',
        });
        // No group was clicked, so no category was added.
        expect(s.categoryIds).toBeUndefined();
    });

    it('names both kinds for Both, and one for a category kind\'s figure', () => {
        expect(open({ request: { measure: 'Net' }, target: target({ by: 'total' }) })!.kinds).toEqual(['Expense', 'Income']);
        expect(open({ request: { measure: 'Income' }, target: target({ by: 'total' }) })!.kinds).toEqual(['Income']);
        expect(open({ request: { measure: 'Net', groupBy: 'CategoryKind' }, target: target({ by: 'kind', kind: 'Income' }) })!.kinds)
            .toEqual(['Income']);
    });

    it('opens a rolled-up parent as its whole subtree', () => {
        expect(open({ target: target({ by: 'group', groupId: HOUSING }) })!.categoryIds).toEqual([HOUSING]);
    });

    it('opens a category with no subcategory when the report does not roll up', () => {
        expect(open({ request: { rollup: false }, target: target({ by: 'group', groupId: RENT }) })!.categoryIds).toEqual([RENT]);
    });

    it('intersects a category with the report\'s own category filter', () => {
        // The filter holds the group: the group is the narrower.
        expect(open({ request: { categoryIds: [HOUSING] }, target: target({ by: 'group', groupId: RENT }) })!.categoryIds)
            .toEqual([RENT]);
        // The group holds the filter: the filter is.
        expect(open({ request: { categoryIds: [UTILITIES, DINING] }, target: target({ by: 'group', groupId: HOUSING }) })!.categoryIds)
            .toEqual([UTILITIES]);
    });

    it('opens an account and a payee as the filter that names each, in place of the report\'s', () => {
        // A posting has one account and one payee, so a group the report drew is inside its filter.
        expect(open({ request: { groupBy: 'Account', accountIds: [ACCOUNT_A, CARD_B] }, target: target({ by: 'group', groupId: CARD_B }) })!.accountIds)
            .toEqual([CARD_B]);
        expect(open({ request: { groupBy: 'Payee', noPayee: true }, target: target({ by: 'payee', payee: '(no payee)' }) }))
            .toMatchObject({ payees: ['(no payee)'] });
        expect(open({ request: { groupBy: 'Payee', noPayee: true }, target: target({ by: 'payee', payee: '(no payee)' }) })!.noPayee)
            .toBeUndefined();
    });

    it('opens a tag as that tag where the report has no tag filter', () => {
        const s = open({ request: { groupBy: 'Tag' }, target: target({ by: 'group', groupId: TAG_A }) })!;
        expect(s.tagIds).toEqual([TAG_A]);
        expect(s.untagged).toBeUndefined();
    });

    it('opens a tag the report\'s own tag filter holds as that tag: the tag and the filter is the tag', () => {
        const s = open({ request: { groupBy: 'Tag', tagIds: [TAG_B, TAG_A], untagged: true }, target: target({ by: 'group', groupId: TAG_A }) })!;
        expect(s.tagIds).toEqual([TAG_A]);
        expect(s.untagged).toBeUndefined();
    });

    it('opens the no-payee group as its flag', () => {
        const noPayee = open({ request: { groupBy: 'Payee', payees: ['Payee A'], noPayee: true }, target: target({ by: 'noPayee' }) })!;
        expect(noPayee.noPayee).toBe(true);
        expect(noPayee.payees).toBeUndefined();
    });

    it('opens the untagged group as its flag, with no tag filter or one that takes untagged postings in', () => {
        for (const filter of [{}, { tagIds: [TAG_A], untagged: true }]) {
            const untagged = open({ request: { groupBy: 'Tag', ...filter }, target: target({ by: 'untagged' }) })!;
            expect(untagged.untagged).toBe(true);
            expect(untagged.tagIds).toBeUndefined();
        }
    });
});

describe('a figure no filter can say exactly', () => {
    it('does not open Other: everything a cut did not draw', () => {
        expect(open({ request: { topN: 9 }, target: target({ by: 'rest' }) })).toBeNull();
        expect(open({ request: { groupBy: 'Tag', topN: 9 }, target: target({ by: 'rest' }) })).toBeNull();
    });

    it('does not open a Tag report\'s Total, which counts a transaction once for each tag it carries', () => {
        // A Transactions report lists a transaction once, so its totals could not be the figure.
        expect(open({ request: { groupBy: 'Tag' }, target: target({ by: 'total' }) })).toBeNull();
        expect(open({ request: { groupBy: 'Tag' }, target: target({ by: 'total' }, null) })).toBeNull();
        // Any other report's Total opens.
        expect(open({ request: { groupBy: 'Payee' }, target: target({ by: 'total' }) })).not.toBeNull();
    });

    it('does not open a tag outside the report\'s own tag filter: the tag AND one of the filter\'s is no one filter', () => {
        // A transaction the filter kept counts under every tag it carries, so a tag the
        // filter does not hold draws a row of the transactions that carry both.
        expect(open({ request: { groupBy: 'Tag', tagIds: [TAG_B] }, target: target({ by: 'group', groupId: TAG_A }) })).toBeNull();
        expect(open({ request: { groupBy: 'Tag', tagIds: [TAG_B], untagged: true }, target: target({ by: 'group', groupId: TAG_A }) }))
            .toBeNull();
        expect(open({ request: { groupBy: 'Tag', untagged: true }, target: target({ by: 'group', groupId: TAG_A }) })).toBeNull();
    });

    it('does not open the untagged group under a tag filter that leaves untagged transactions out', () => {
        expect(open({ request: { groupBy: 'Tag', tagIds: [TAG_A] }, target: target({ by: 'untagged' }) })).toBeNull();
    });

    it('does not open a category\'s own postings apart from its subcategories', () => {
        // Without roll-up, a parent's figure leaves out its subcategories, which a
        // category filter would take in.
        expect(open({ request: { rollup: false }, target: target({ by: 'group', groupId: HOUSING }) })).toBeNull();
    });

    it('does not open adjustments, which no kind names', () => {
        expect(open({ request: { groupBy: 'CategoryKind', measure: 'Net' }, target: target({ by: 'kind', kind: 'Adjustment' }) })).toBeNull();
    });

    it('does not open an account group that is a category, nor a figure with a line between two categories', () => {
        expect(open({ request: { groupBy: 'Account' }, target: target({ by: 'group', groupId: SALARY }) })).toBeNull();
        expect(open({ target: target({ by: 'total' }), lines: [line(), line({ status: null, accountId: SALARY, accountName: 'Salary' })] }))
            .toBeNull();
    });

    it('does not open before the accounts that say what a category holds are read', () => {
        expect(openAsTransactions({
            request: REQUEST, target: target({ by: 'group', groupId: DINING }), result: RESULT,
            accounts: undefined, lines: [line()], name: 'x', back: BACK,
        })).toBeNull();
    });

    it('does not open a Previous figure with no compared window', () => {
        expect(open({ target: target({ by: 'total' }, null, 'previous') })).toBeNull();
    });

    it('does not open an account group the ledger no longer has', () => {
        expect(openAsTransactions({
            request: { ...REQUEST, groupBy: 'Account' }, target: target({ by: 'group', groupId: 'acct-gone' }), result: RESULT,
            accounts: [...ACCOUNTS, account('acct-other', 'Other')], lines: [line()], name: 'x', back: BACK,
        })).toBeNull();
    });
});
