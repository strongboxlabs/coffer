import { describe, expect, it } from 'vitest';

import { nextSort, sortRows, type SortState, type SortValue } from './tableSort';

interface Row { id: string; v: SortValue }
const valueOf = (r: Row) => r.v;
const ids = (rows: readonly Row[]) => rows.map((r) => r.id);
const row = (id: string, v: SortValue): Row => ({ id, v });

describe('nextSort', () => {
    it('starts a column in the direction its kind reads first', () => {
        expect(nextSort<'a' | 'b'>(null, 'a', 'desc')).toEqual({ key: 'a', dir: 'desc' });
        expect(nextSort<'a' | 'b'>({ key: 'a', dir: 'desc' }, 'b', 'asc')).toEqual({ key: 'b', dir: 'asc' });
    });

    it('reverses the column already in force, whichever way it points', () => {
        expect(nextSort({ key: 'a', dir: 'asc' }, 'a', 'asc')).toEqual({ key: 'a', dir: 'desc' });
        expect(nextSort({ key: 'a', dir: 'desc' }, 'a', 'desc')).toEqual({ key: 'a', dir: 'asc' });
    });
});

describe('sortRows', () => {
    const sort = (dir: 'asc' | 'desc'): SortState<'k'> => ({ key: 'k', dir });

    it('is the same array when there is no sort', () => {
        const rows = [row('a', 2), row('b', 1)];
        expect(sortRows(rows, null, valueOf)).toBe(rows);
    });

    it('orders figures by value, not by their digits as text', () => {
        const rows = [row('a', 10), row('b', 9), row('c', 100), row('d', -5)];
        expect(ids(sortRows(rows, sort('asc'), valueOf))).toEqual(['d', 'b', 'a', 'c']);
        expect(ids(sortRows(rows, sort('desc'), valueOf))).toEqual(['c', 'a', 'b', 'd']);
    });

    it('orders finer digits than a currency holds, which a rounded compare would tie', () => {
        const rows = [row('a', 10.0000002), row('b', 10.0000001), row('c', 10.0000003)];
        expect(ids(sortRows(rows, sort('asc'), valueOf))).toEqual(['b', 'a', 'c']);
    });

    it('orders text the way a reader does: case-blind, numbers by value', () => {
        const rows = [row('a', 'Fund 10'), row('b', 'fund 9'), row('c', 'Alpha')];
        expect(ids(sortRows(rows, sort('asc'), valueOf))).toEqual(['c', 'b', 'a']);
    });

    it('orders ISO dates, which read as text, oldest to newest', () => {
        const rows = [row('a', '2026-10-01'), row('b', '2025-12-31'), row('c', '2026-01-02T00:00:00Z')];
        expect(ids(sortRows(rows, sort('asc'), valueOf))).toEqual(['b', 'c', 'a']);
    });

    it('stands a row with no value last, either way it sorts', () => {
        const rows = [row('a', null), row('b', 1), row('c', null), row('d', 2)];
        expect(ids(sortRows(rows, sort('asc'), valueOf))).toEqual(['b', 'd', 'a', 'c']);
        expect(ids(sortRows(rows, sort('desc'), valueOf))).toEqual(['d', 'b', 'a', 'c']);
    });

    it('keeps equal rows in the order they came, in both directions', () => {
        const rows = [row('a', 1), row('b', 1), row('c', 1)];
        expect(ids(sortRows(rows, sort('asc'), valueOf))).toEqual(['a', 'b', 'c']);
        expect(ids(sortRows(rows, sort('desc'), valueOf))).toEqual(['a', 'b', 'c']);
    });

    it('sorts a zero as a figure, not as no value', () => {
        const rows = [row('a', null), row('b', 0), row('c', -1)];
        expect(ids(sortRows(rows, sort('asc'), valueOf))).toEqual(['c', 'b', 'a']);
    });

    it('leaves the rows it was given as they were', () => {
        const rows = [row('a', 2), row('b', 1)];
        sortRows(rows, sort('asc'), valueOf);
        expect(ids(rows)).toEqual(['a', 'b']);
    });
});
