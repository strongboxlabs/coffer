import { describe, expect, it } from 'vitest';

import {
    REGISTER_SORT_COLUMNS,
    defaultDirFor,
    nextSort,
    type RegisterSortColumn,
    type RegisterSortState,
} from './registerSort';

describe('nextSort', () => {
    it('starts a different column in its natural default direction', () => {
        const from: RegisterSortState = { column: 'date', dir: 'asc' };

        expect(nextSort(from, 'amount')).toEqual({ column: 'amount', dir: 'desc' });
        expect(nextSort(from, 'payee')).toEqual({ column: 'payee', dir: 'asc' });
    });

    it('flips the direction of the column already active', () => {
        expect(nextSort({ column: 'payee', dir: 'asc' }, 'payee')).toEqual({ column: 'payee', dir: 'desc' });
        expect(nextSort({ column: 'payee', dir: 'desc' }, 'payee')).toEqual({ column: 'payee', dir: 'asc' });
        expect(nextSort({ column: 'date', dir: 'desc' }, 'date')).toEqual({ column: 'date', dir: 'asc' });
    });

    it.each(REGISTER_SORT_COLUMNS.map((c) => [c.value] as [RegisterSortColumn]))(
        'takes %s from every other column to its default direction, and flips it from itself',
        (column) => {
            for (const other of REGISTER_SORT_COLUMNS) {
                if (other.value === column) continue;
                expect(nextSort({ column: other.value, dir: 'desc' }, column)).toEqual({
                    column, dir: defaultDirFor(column),
                });
            }
            const dir = defaultDirFor(column);
            expect(nextSort({ column, dir }, column).dir).toBe(dir === 'asc' ? 'desc' : 'asc');
        },
    );

    it('does not change the sort it was handed', () => {
        const from: RegisterSortState = { column: 'date', dir: 'desc' };

        nextSort(from, 'date');

        expect(from).toEqual({ column: 'date', dir: 'desc' });
    });
});
