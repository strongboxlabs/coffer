import { describe, expect, it } from 'vitest';

import type { ReportGroupTotal } from '@/types/report';

import type { PivotRow } from './reportPivot';
import {
    averageHeader, averageNote, formatChangePercent, formatShare, nextSort, parentKeys, sortRows, sortShown,
    tableColumns, tableSortOf, visibleRows,
} from './reportTableModel';
import { groupTotal } from './reportTestFixtures';

// The table's columns, its sort and its folds, read off the server's figures. Every
// name and figure is invented.

/** A row in pivot's (default) order; its figures are its group total's. */
function row(name: string, depth: number, figures: Partial<ReportGroupTotal> & { amount: number | null }, currencyCode = 'USD'): PivotRow {
    const group = groupTotal({ groupId: name, groupName: name, currencyCode, ...figures });
    return {
        key: name, name, path: [name], groupId: name, parentId: null, depth, currencyCode,
        byPeriod: new Map(), total: group.amount, rateUnavailable: [], group,
    };
}

const names = (rows: readonly PivotRow[]) => rows.map((r) => r.name);

describe('the columns beside Total', () => {
    const NO_COMPARE = { previous: null, periodCount: 4 };
    const COMPARED = { previous: { fromUtc: '2026-04-01T00:00:00Z', toUtc: '2026-07-01T00:00:00Z', total: 1, change: 0, changePercent: 0 }, periodCount: 4 };

    it('shows Average with periods over a bounded range, and % of total for Expenses and Income', () => {
        expect(tableColumns({ measure: 'Spending' }, NO_COMPARE)).toEqual({ average: true, percent: true, compare: false });
        expect(tableColumns({ measure: 'Income' }, NO_COMPARE)).toEqual({ average: true, percent: true, compare: false });
    });

    it('offers no % of total for Both, whose total can be near zero or below it', () => {
        expect(tableColumns({ measure: 'Net' }, NO_COMPARE).percent).toBe(false);
        expect(tableColumns({ measure: 'Net' }, NO_COMPARE).average).toBe(true);
    });

    it('offers no Average without a period count: no periods, or a range open at an end', () => {
        expect(tableColumns({ measure: 'Spending' }, { previous: null, periodCount: null }).average).toBe(false);
        expect(tableColumns({ measure: 'Spending' }, { previous: null, periodCount: null }).percent).toBe(true);
    });

    it('hides Average and % of total while comparing, so the comparison stays readable', () => {
        expect(tableColumns({ measure: 'Spending' }, COMPARED)).toEqual({ average: false, percent: false, compare: true });
    });

    it('heads Average by its period', () => {
        expect(averageHeader('Quarter')).toBe('Avg / quarter');
        expect(averageHeader('Day')).toBe('Avg / day');
    });
});

describe('the note under an Average', () => {
    const ytd = { bucket: 'Quarter' as const, dateMode: 'Sliding' as const, windowComplete: false };

    it('says what it divides by, and that the current period is to date', () => {
        expect(averageNote(ytd, { periodCount: 4, fromUtc: '2026-01-01T00:00:00Z', toUtc: '2026-11-26T00:00:00Z' }))
            .toBe('Average divides by the 4 quarters in the range; 2026-Q4 is to date.');
    });

    it('says a fixed range\'s short ends are partial', () => {
        expect(averageNote({ bucket: 'Month', dateMode: 'Static' }, { periodCount: 3, fromUtc: '2026-01-15T00:00:00Z', toUtc: '2026-03-20T00:00:00Z' }))
            .toBe('Average divides by the 3 months in the range; 2026-01 and 2026-03 are partial.');
        expect(averageNote({ bucket: 'Month', dateMode: 'Static' }, { periodCount: 1, fromUtc: '2026-03-05T00:00:00Z', toUtc: '2026-03-20T00:00:00Z' }))
            .toBe('Average divides by the 1 month in the range; 2026-03 is partial.');
    });

    it('says a rolling window\'s start is partial and its end to date', () => {
        expect(averageNote({ bucket: 'Month', dateMode: 'Sliding', windowComplete: false }, { periodCount: 2, fromUtc: '2026-10-27T00:00:00Z', toUtc: '2026-11-26T00:00:00Z' }))
            .toBe('Average divides by the 2 months in the range; 2026-10 is partial and 2026-11 is to date.');
    });

    it('says only what it divides by over whole periods', () => {
        expect(averageNote({ bucket: 'Month', dateMode: 'Sliding', windowComplete: true }, { periodCount: 1, fromUtc: '2026-10-01T00:00:00Z', toUtc: '2026-11-01T00:00:00Z' }))
            .toBe('Average divides by the 1 month in the range.');
    });
});

describe('the sort', () => {
    it('cycles a column largest first, smallest first, then back to the default', () => {
        const first = nextSort(null, 'Total');
        expect(first).toEqual({ by: 'Total', dir: 'desc' });
        const second = nextSort(first, 'Total');
        expect(second).toEqual({ by: 'Total', dir: 'asc' });
        expect(nextSort(second, 'Total')).toBeNull();
        // Another column starts its own cycle.
        expect(nextSort(second, 'Change')).toEqual({ by: 'Change', dir: 'desc' });
    });

    it('reads the spec\'s sort, largest first when no direction is stored, and none of the Transactions report\'s columns', () => {
        expect(tableSortOf({ sortBy: 'Percent' })).toEqual({ by: 'Percent', dir: 'desc' });
        expect(tableSortOf({ sortBy: 'Total', sortDir: 'asc' })).toEqual({ by: 'Total', dir: 'asc' });
        expect(tableSortOf({ sortBy: 'Payee', sortDir: 'asc' })).toBeNull();
    });

    it('applies only a sort by a column the table shows', () => {
        const columns = { average: false, percent: true, compare: false };
        expect(sortShown({ by: 'Percent', dir: 'desc' }, columns)).toBe(true);
        expect(sortShown({ by: 'Average', dir: 'desc' }, columns)).toBe(false);
        expect(sortShown({ by: 'Change', dir: 'desc' }, columns)).toBe(false);
    });

    // Three top-level categories, two of them with two children each, in pivot's order.
    const TREE = [
        row('Groceries', 0, { amount: 500, percent: 25, change: 10 }),
        row('Housing', 0, { amount: 1200, percent: 60, change: -5 }),
        row('Rent', 1, { amount: 1000, percent: 50, change: 0 }),
        row('Utilities', 1, { amount: 200, percent: 10, change: -5 }),
        row('Transport', 0, { amount: 300, percent: 15, change: null }),
        row('Fuel', 1, { amount: 100, percent: 5, change: 2 }),
        row('Transit', 1, { amount: 200, percent: 10, change: 1 }),
    ];

    it('keeps every child under its parent, sorted among its siblings', () => {
        expect(names(sortRows(TREE, { by: 'Total', dir: 'desc' }, 'USD')))
            .toEqual(['Housing', 'Rent', 'Utilities', 'Groceries', 'Transport', 'Transit', 'Fuel']);
        expect(names(sortRows(TREE, { by: 'Total', dir: 'asc' }, 'USD')))
            .toEqual(['Transport', 'Fuel', 'Transit', 'Groceries', 'Housing', 'Utilities', 'Rent']);
    });

    it('puts a row with no figure in the column last, either way', () => {
        expect(names(sortRows(TREE, { by: 'Change', dir: 'desc' }, 'USD')).at(-3)).toBe('Transport');
        expect(names(sortRows(TREE, { by: 'Change', dir: 'asc' }, 'USD')).at(-3)).toBe('Transport');
    });

    it('sorts by name the other way round, and by the default order the same way round', () => {
        expect(names(sortRows(TREE, { by: 'Group', dir: 'desc' }, 'USD')))
            .toEqual(['Transport', 'Transit', 'Fuel', 'Housing', 'Utilities', 'Rent', 'Groceries']);
        expect(names(sortRows(TREE, { by: 'Group', dir: 'asc' }, 'USD'))).toEqual(names(TREE));
        expect(names(sortRows(TREE, null, 'USD'))).toEqual(names(TREE));
    });

    it('sorts money within each currency, the reporting currency\'s first, and a share across them', () => {
        const accounts = [
            row('Account A', 0, { amount: 300, percent: 30 }),
            row('Account B', 0, { amount: 900, percent: 60 }, 'EUR'),
            row('Account C', 0, { amount: 100, percent: 10 }),
        ];
        expect(names(sortRows(accounts, { by: 'Total', dir: 'desc' }, 'USD'))).toEqual(['Account A', 'Account C', 'Account B']);
        expect(names(sortRows(accounts, { by: 'Percent', dir: 'desc' }, 'USD'))).toEqual(['Account B', 'Account A', 'Account C']);
    });
});

describe('folding a roll-up', () => {
    const TREE = [row('Housing', 0, { amount: 3 }), row('Rent', 1, { amount: 2 }), row('Deposit', 2, { amount: 1 }), row('Groceries', 0, { amount: 1 })];

    it('finds the rows with rows under them', () => {
        expect([...parentKeys(TREE)]).toEqual(['Housing', 'Rent']);
    });

    it('hides everything under a folded row, and only that', () => {
        expect(names(visibleRows(TREE, new Set(['Housing'])))).toEqual(['Housing', 'Groceries']);
        expect(names(visibleRows(TREE, new Set(['Rent'])))).toEqual(['Housing', 'Rent', 'Groceries']);
        expect(names(visibleRows(TREE, new Set()))).toEqual(names(TREE));
    });
});

describe('percentages', () => {
    it('prints a share at the server\'s one decimal', () => {
        expect(formatShare(54.4)).toBe('54.4%');
        expect(formatShare(100)).toBe('100.0%');
    });

    it('signs a change both ways and leaves none unsigned', () => {
        expect(formatChangePercent(0.8)).toBe('+0.8%');
        expect(formatChangePercent(-100)).toBe('-100.0%');
        expect(formatChangePercent(0)).toBe('0.0%');
        expect(formatChangePercent(-0)).toBe('0.0%');
    });
});
