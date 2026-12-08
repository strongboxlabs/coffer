import { describe, expect, it } from 'vitest';

import type { ReportGroupTotal, ReportRest, ReportResult, ReportRow } from '@/types/report';

import { chartRowsOf, pivot } from './reportPivot';
import { groupTotal } from './reportTestFixtures';

// The rows as the table and the chart take them. Every name and figure is invented.

const cell = (period: string | null, groupId: string | null, groupName: string, amount: number | null, extra: Partial<ReportRow> = {}): ReportRow => ({
    period, groupId, groupName, groupPath: [groupName], parentId: null, amount, currencyCode: 'USD', ...extra,
});

describe('a row\'s total is the server\'s group total (ADR-0104 D4)', () => {
    it('takes the group total, not the sum of the cells, which can be a cent away from it', () => {
        // Three cells of a third each, each rounded on its own: they add up to less than
        // the group's own figure, which the server rounds once.
        const cells = ['2026-01', '2026-02', '2026-03'].map((p) => cell(p, 'cat-a', 'Category A', 33.33));
        const [row] = pivot(cells, { groupTotals: [groupTotal({ groupId: 'cat-a', groupName: 'Category A', amount: 100 })] });

        expect(cells.reduce((s, c) => s + c.amount!, 0)).toBeCloseTo(99.99, 2);
        expect(row!.total).toBe(100);
        expect(row!.byPeriod.get('2026-02')).toBe(33.33);
    });

    it('carries the group\'s other figures with it', () => {
        const total = groupTotal({ groupId: 'cat-a', groupName: 'Category A', amount: 90, average: 30, percent: 45.5 });
        const [row] = pivot([cell(null, 'cat-a', 'Category A', 90)], { groupTotals: [total] });
        expect(row!.group).toBe(total);
    });

    it('has no total for a group the server sent none for, rather than a sum', () => {
        const [row] = pivot([cell('2026-01', 'cat-a', 'Category A', 10)], { groupTotals: [] });
        expect(row!.byPeriod.get('2026-01')).toBe(10);
        expect(row!.total).toBeNull();
        expect(row!.group).toBeUndefined();
    });

    it('gives a chart its rows only when every total and cell has a figure', () => {
        const missing = { fromCurrency: 'EUR', toCurrency: 'USD', date: '2026-01-30', reason: 'rate_unavailable' as const };
        const ok = pivot([cell('2026-01', 'cat-a', 'Category A', 10)], { groupTotals: [groupTotal({ groupId: 'cat-a', groupName: 'Category A', amount: 10 })] });
        const noRate = pivot([cell('2026-01', 'cat-a', 'Category A', 10)], {
            groupTotals: [groupTotal({ groupId: 'cat-a', groupName: 'Category A', amount: null, rateUnavailable: [missing] })],
        });
        expect(chartRowsOf(ok)).toHaveLength(1);
        expect(noRate[0]!.total).toBeNull();
        expect(chartRowsOf(noRate)).toBeNull();
    });
});

describe('a group with money only in the compared window', () => {
    // The server marks such a group `previousOnly`; the totals hold it whenever the cut
    // has room for it, as a group total with no cell.
    const previousOnly = groupTotal({
        groupId: 'cat-g', groupName: 'Category G', amount: 0, previous: 75, change: -75, changePercent: -100, previousOnly: true,
    });
    const kept = groupTotal({ groupId: 'cat-a', groupName: 'Category A', amount: 10, previous: 5, change: 5, changePercent: 100 });
    /** The summary's totals and its rest, as the server answers them; the pivot reads the totals. */
    const answered = (groupTotals: ReportGroupTotal[], rest: ReportRest | null): Pick<ReportResult, 'groupTotals' | 'rest'> =>
        ({ groupTotals, rest });

    it('is a row with no cell when nothing was cut', () => {
        const rows = pivot([cell('2026-01', 'cat-a', 'Category A', 10)], answered([kept, previousOnly], null));
        expect(rows.map((r) => [r.name, r.previousOnly ?? false])).toEqual([['Category A', false], ['Category G', true]]);
        const g = rows.find((r) => r.name === 'Category G')!;
        expect(g.byPeriod.size).toBe(0);
        expect(g.group).toBe(previousOnly);
    });

    it('is a row under a cap that cut nothing', () => {
        // Show Top 10 over two groups: the server answers a rest of none.
        const rows = pivot([cell('2026-01', 'cat-a', 'Category A', 10, { drawn: true })],
            answered([kept, previousOnly], { count: 0, total: 0, byPeriod: [] }));
        expect(rows.map((r) => [r.name, r.previousOnly ?? false])).toEqual([['Category A', false], ['Category G', true]]);
    });

    it('is a row under a cut that kept it, while a group the cut folded is not', () => {
        // The totals hold what the cut folded too, with its money in this window and no cell.
        const folded = groupTotal({ groupId: 'cat-f', groupName: 'Category F', amount: 4, previous: 3, change: 1, changePercent: 33.3 });
        const rows = pivot([cell('2026-01', 'cat-a', 'Category A', 10, { drawn: true })],
            answered([kept, folded, previousOnly], { count: 1, total: 4, byPeriod: [] }));
        expect(rows.map((r) => r.name)).toEqual(['Category A', 'Category G']);
    });

    it('is a row under a cut when its previous figure needed a missing rate', () => {
        const missing = { fromCurrency: 'EUR', toCurrency: 'USD', date: '2025-12-30', reason: 'rate_unavailable' as const };
        const unconverted = groupTotal({
            groupId: 'cat-g', groupName: 'Category G', amount: 0, previous: null, previousRateUnavailable: [missing],
            previousOnly: true,
        });
        const rows = pivot([cell('2026-01', 'cat-a', 'Category A', 10, { drawn: true })],
            answered([kept, unconverted], { count: 1, total: 4, byPeriod: [] }));
        expect(rows.map((r) => r.name)).toEqual(['Category A', 'Category G']);
    });

    it('is told by the server\'s mark: a group of this window whose money nets to nothing, folded by the cut, is no row', () => {
        // Its postings in this window cancel out, so its figure here is zero beside a
        // previous one; the cut folded it, so it has no cell. It has money in this
        // window all the same, so it is not previous-only, and its money is Other's.
        const netsToNothing = groupTotal({
            groupId: 'cat-n', groupName: 'Category N', amount: 0, previous: 30, change: -30, changePercent: -100,
        });
        const rows = pivot([cell('2026-01', 'cat-a', 'Category A', 10, { drawn: true })], answered(
            [kept, netsToNothing, previousOnly],
            { count: 1, total: 0, byPeriod: [], previous: 30, change: -30, changePercent: -100 },
        ));
        expect(rows.map((r) => [r.name, r.previousOnly ?? false])).toEqual([['Category A', false], ['Category G', true]]);
    });

    it('is no row of a cut report with no comparison, whose folded groups can be zero', () => {
        const zero = groupTotal({ groupId: 'cat-z', groupName: 'Category Z', amount: 0 });
        const rows = pivot([cell('2026-01', 'cat-a', 'Category A', 10, { drawn: true })], answered(
            [groupTotal({ groupId: 'cat-a', groupName: 'Category A', amount: 10 }), zero],
            { count: 1, total: 0, byPeriod: [] },
        ));
        expect(rows.map((r) => r.name)).toEqual(['Category A']);
    });

    it('sits under its parent, found by its path', () => {
        const parent = groupTotal({ groupId: 'cat-h', groupName: 'Housing', amount: 40, previous: 60 });
        const child = groupTotal({
            groupId: 'cat-u', groupName: 'Utilities', groupPath: ['Housing', 'Utilities'], amount: 0, previous: 20, previousOnly: true,
        });
        const rows = pivot([cell('2026-01', 'cat-h', 'Housing', 40)], { groupTotals: [parent, child] });
        expect(rows.map((r) => [r.name, r.depth])).toEqual([['Housing', 0], ['Utilities', 1]]);
    });

    it('stays at the top level, under its whole path, when its parent is not a row', () => {
        const child = groupTotal({
            groupId: 'cat-u', groupName: 'Utilities', groupPath: ['Housing', 'Utilities'], amount: 0, previous: 20, previousOnly: true,
        });
        const rows = pivot([cell('2026-01', 'cat-a', 'Category A', 10)], { groupTotals: [kept, child] });
        expect(rows.find((r) => r.name === 'Utilities')!.depth).toBe(0);
    });
});

describe('the group of no payee', () => {
    it('is apart from a payee typed as "(no payee)", each with its own total', () => {
        const rows = pivot([
            cell(null, null, '(no payee)', 30, { noPayee: true }),
            cell(null, null, '(no payee)', 7),
        ], {
            groupTotals: [
                groupTotal({ groupId: null, groupName: '(no payee)', amount: 30, noPayee: true }),
                groupTotal({ groupId: null, groupName: '(no payee)', amount: 7 }),
            ],
        });
        expect(rows).toHaveLength(2);
        expect(rows.map((r) => [r.noPayee ?? false, r.total])).toEqual(expect.arrayContaining([[true, 30], [false, 7]]));
    });
});

describe('a category kind', () => {
    it('carries its kind, from the row or else its group total', () => {
        const [fromRow] = pivot([cell(null, null, 'expense', 5, { kind: 'Expense' })], { groupTotals: [groupTotal({ groupId: null, groupName: 'expense', amount: 5 })] });
        const [fromTotal] = pivot([cell(null, null, 'income', 5)], { groupTotals: [groupTotal({ groupId: null, groupName: 'income', amount: 5, kind: 'Income' })] });
        expect(fromRow!.kind).toBe('Expense');
        expect(fromTotal!.kind).toBe('Income');
    });
});
