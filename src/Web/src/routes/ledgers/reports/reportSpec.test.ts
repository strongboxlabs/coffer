import { describe, expect, it } from 'vitest';
import { QueryClient } from '@tanstack/react-query';

import { specToQuery } from '@/lib/api';
import { createAppRouter } from '@/router';
import type { ReportSpec } from '@/types/report';

import {
    dayPeriodFits, normalizeSpec, rangeHasStart, rangeMaxDays, sameSpec, specFromSearch, type ReportSearch,
} from './reportSpec';

// The one default set, the URL's reading of a spec, and the canonical form two
// specs are compared in. Every id and name is invented.

/** The report view route's own validateSearch, as the app's router has it. */
function validate(search: Record<string, unknown>): ReportSearch {
    const router = createAppRouter(new QueryClient());
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const route = (router.routesByPath as any)['/ledgers/$ledgerId/reports/view'];
    return route.options.validateSearch(search) as ReportSearch;
}

/** A query string read back as the router hands search to validateSearch: repeated keys as arrays. */
function asSearch(query: string): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    const params = new URLSearchParams(query);
    for (const key of new Set(params.keys())) {
        const all = params.getAll(key);
        out[key] = all.length > 1 || ['accountIds', 'categoryIds', 'payees', 'tagIds', 'kinds'].includes(key) ? all : all[0];
    }
    return out;
}

describe('specFromSearch', () => {
    it('fills a bare URL in with the one default set', () => {
        expect(specFromSearch({})).toEqual({
            measure: 'Spending', groupBy: 'Category', bucket: 'Month',
            dateMode: 'Sliding', windowCount: 12, windowUnit: 'Month', windowAlign: true, windowComplete: false,
            dateBasis: 'Posted', rollup: false, view: 'table', chartStack: 'stacked',
            from: undefined, to: undefined, compare: undefined,
            accountIds: undefined, categoryIds: undefined, payees: undefined, noPayee: undefined,
            tagIds: undefined, untagged: undefined, minAmount: undefined, maxAmount: undefined,
            text: undefined, cleared: undefined, topN: undefined, sortBy: undefined, sortDir: undefined,
            kind: undefined, kinds: undefined,
        });
    });

    it('keeps a list filter in the order it was picked, and reads an empty one as none', () => {
        const spec = specFromSearch({ accountIds: ['acct-b', 'acct-a'], tagIds: [], payees: [] });
        expect(spec.accountIds).toEqual(['acct-b', 'acct-a']);
        expect(spec.tagIds).toBeUndefined();
        expect(spec.payees).toBeUndefined();
    });

    it('marks only the Transactions report, and keeps its kinds', () => {
        expect(specFromSearch({ kind: 'transactions', kinds: ['Income'] })).toMatchObject({ kind: 'transactions', kinds: ['Income'] });
        // An aggregation has no kinds to keep; Returns has its own reader.
        expect(specFromSearch({ kinds: ['Income'] }).kinds).toBeUndefined();
        expect(specFromSearch({ kind: 'returns' }).kind).toBeUndefined();
    });

    it('reads a stored spec\'s legacy one tag as the one-tag list it meant, as the server and the router do', () => {
        // A saved report written by a tab older than the tags list stores `tagId`.
        const legacy = { tagId: 'tag-a' } as ReportSearch;
        expect(specFromSearch(legacy).tagIds).toEqual(['tag-a']);
        // The list wins where both are stored; a blank or non-text tag is no filter.
        expect(specFromSearch({ tagIds: ['tag-b'], tagId: 'tag-a' } as ReportSearch).tagIds).toEqual(['tag-b']);
        expect(specFromSearch({ tagId: '' } as ReportSearch).tagIds).toBeUndefined();
        expect(specFromSearch({ tagId: 7 } as unknown as ReportSearch).tagIds).toBeUndefined();
    });

    it('keeps complete periods only on a sliding, aligned window', () => {
        // A custom date typed after "Last month" left the flag behind: a fixed range has no complete periods.
        expect(specFromSearch({ dateMode: 'Static', from: '2026-01-01T00:00:00Z', windowComplete: true }).windowComplete).toBe(false);
        expect(specFromSearch({ dateMode: 'Sliding', windowAlign: false, windowComplete: true }).windowComplete).toBe(false);
        expect(specFromSearch({ dateMode: 'Sliding', windowCount: 1, windowComplete: true }).windowComplete).toBe(true);
    });
});

describe('the report view route\'s validateSearch', () => {
    it('reads every list filter, from an array or one bare value, dropping repeats and blanks', () => {
        const parsed = validate({
            accountIds: ['acct-a', 'acct-b', 'acct-a'], categoryIds: 'cat-a', payees: ['Payee A', 2024, ''],
            tagIds: [], kinds: ['Expense', 'Sideways', 'Transfer'],
        });
        expect(parsed.accountIds).toEqual(['acct-a', 'acct-b']);
        expect(parsed.categoryIds).toEqual(['cat-a']);
        // A payee whose name is all digits comes back from the router's parser as a number.
        expect(parsed.payees).toEqual(['Payee A', '2024']);
        expect(parsed.tagIds).toBeUndefined();
        expect(parsed.kinds).toEqual(['Expense', 'Transfer']);
    });

    it('reads an old link\'s one tag as the one-tag list it meant', () => {
        expect(validate({ tagId: 'tag-a' }).tagIds).toEqual(['tag-a']);
        // A link that carries both is read by its list.
        expect(validate({ tagId: 'tag-a', tagIds: ['tag-b'] }).tagIds).toEqual(['tag-b']);
        expect('tagId' in validate({ tagId: 'tag-a' })).toBe(false);
    });

    it('keeps the new choices and drops values it does not know', () => {
        expect(validate({
            dateBasis: 'Tax', compare: 'PreviousYear', windowComplete: 'true', cleared: 'NotCleared',
            noPayee: true, untagged: 'true', minAmount: '10', maxAmount: 25.5, text: 2024,
            sortBy: 'Total', sortDir: 'asc', kind: 'transactions',
        })).toMatchObject({
            dateBasis: 'Tax', compare: 'PreviousYear', windowComplete: true, cleared: 'NotCleared',
            noPayee: true, untagged: true, minAmount: 10, maxAmount: 25.5, text: '2024',
            sortBy: 'Total', sortDir: 'asc', kind: 'transactions',
        });
        const dropped = validate({
            dateBasis: 'Fiscal', compare: 'Yesterday', cleared: 'Maybe', minAmount: '-5', text: '  ',
            sortBy: 'Colour', sortDir: 'up', kinds: ['Adjustment'],
        });
        for (const k of ['dateBasis', 'compare', 'cleared', 'minAmount', 'text', 'sortBy', 'sortDir', 'kinds'] as const) {
            expect(dropped[k]).toBeUndefined();
        }
    });

    it('gives back, through the query the server is sent, the spec it was sent from', () => {
        const spec: ReportSpec = specFromSearch({
            measure: 'Income', groupBy: 'Payee', bucket: 'Quarter',
            dateMode: 'Sliding', windowCount: 1, windowUnit: 'Quarter', windowAlign: true, windowComplete: true,
            dateBasis: 'Tax', compare: 'PreviousPeriod', rollup: true, topN: 10,
            accountIds: ['acct-a', 'acct-b'], categoryIds: ['cat-a'], payees: ['Payee A', 'Payee B'], noPayee: true,
            tagIds: ['tag-a'], untagged: true, minAmount: 5, maxAmount: 500, text: 'refund', cleared: 'Cleared',
        });
        const back = specFromSearch(validate(asSearch(specToQuery(spec))));
        expect(normalizeSpec(back)).toEqual(normalizeSpec(spec));
    });

    it('gives back a Transactions report through its own query, its kinds and sort among it', () => {
        const spec = specFromSearch({
            kind: 'transactions', kinds: ['Expense', 'Transfer'], sortBy: 'Amount', sortDir: 'asc',
            dateMode: 'Static', from: '2026-07-01T00:00:00Z', to: '2026-10-01T00:00:00Z', payees: ['Payee A'],
        });
        const back = specFromSearch(validate(asSearch(specToQuery(spec))));
        expect(normalizeSpec(back)).toEqual(normalizeSpec(spec));
    });

    it('reads the report a Transactions report was opened from by the same rules, one level deep', () => {
        const read = validate({
            kind: 'transactions', name: 'Figure A',
            back: { groupBy: 'Payee', bucket: 'Fortnight', saved: 'saved-1', name: 'Report A', accountIds: 'acct-a', back: { name: 'Deeper' } },
        });
        expect(read.back).toMatchObject({ groupBy: 'Payee', saved: 'saved-1', name: 'Report A', accountIds: ['acct-a'] });
        // An unknown value is dropped there as anywhere, and its own `back` is not read.
        expect(read.back?.bucket).toBeUndefined();
        expect((read.back as Record<string, unknown>).back).toBeUndefined();
        // Anything but an object is no report to go back to.
        expect(validate({ kind: 'transactions', back: 'Report A' }).back).toBeUndefined();
        expect(validate({ kind: 'transactions', back: ['x'] }).back).toBeUndefined();
        // A spec never carries it.
        expect(specFromSearch(read)).not.toHaveProperty('back');
    });
});

describe('normalizeSpec and sameSpec', () => {
    const saved: ReportSearch = {
        measure: 'Spending', groupBy: 'Category', bucket: 'Month', dateMode: 'Sliding', windowCount: 12, windowUnit: 'Month', windowAlign: true,
    };

    it('reads a sparse stored spec and the full one on screen as the same report', () => {
        expect(sameSpec({}, specFromSearch({}))).toBe(true);
        expect(sameSpec(saved, specFromSearch(saved))).toBe(true);
        expect(sameSpec({ ...saved, dateBasis: 'Posted', windowComplete: false, rollup: false }, saved)).toBe(true);
    });

    it('reads a stored legacy one tag as the same report the URL opens it as', () => {
        // The router reads `tagId` into `tagIds` on the way in; the stored spec still has `tagId`.
        expect(sameSpec({ ...saved, tagIds: ['tag-a'] }, { ...saved, tagId: 'tag-a' } as ReportSearch)).toBe(true);
        expect(sameSpec(saved, { ...saved, tagId: 'tag-a' } as ReportSearch)).toBe(false);
    });

    it('reads a filter as a set, and a flag that is off as no filter', () => {
        expect(sameSpec({ ...saved, accountIds: ['b', 'a'] }, { ...saved, accountIds: ['a', 'b'] })).toBe(true);
        expect(sameSpec({ ...saved, tagIds: [], untagged: false, noPayee: false }, saved)).toBe(true);
        expect(sameSpec({ ...saved, accountIds: ['a'] }, { ...saved, accountIds: ['a', 'b'] })).toBe(false);
    });

    it('ignores what a spec\'s own settings make inert, and nothing else', () => {
        // A fixed range's leftover window, a sliding range's leftover dates.
        const fixed = { ...saved, dateMode: 'Static' as const, from: '2025-01-01T00:00:00Z', to: '2026-01-01T00:00:00Z' };
        expect(sameSpec(fixed, { ...fixed, windowCount: 3, windowUnit: 'Year' as const })).toBe(true);
        expect(sameSpec(saved, { ...saved, from: '2025-01-01T00:00:00Z' })).toBe(true);
        // A rolling window is never complete.
        expect(sameSpec({ ...saved, windowAlign: false }, { ...saved, windowAlign: false, windowComplete: true })).toBe(true);
        // Everything a save records counts, the view among it (ADR-0104 D3).
        expect(sameSpec(saved, { ...saved, view: 'chart' })).toBe(false);
        expect(sameSpec(saved, { ...saved, sortBy: 'Total', sortDir: 'desc' })).toBe(false);
        expect(sameSpec(saved, { ...saved, compare: 'PreviousYear' })).toBe(false);
        expect(sameSpec(saved, { ...saved, windowComplete: true })).toBe(false);
    });

    it('reads a Transactions report by what it lists, its grouping inert and its sort newest first', () => {
        const list: ReportSearch = { kind: 'transactions', dateMode: 'Sliding', windowCount: 3 };
        expect(sameSpec(list, { ...list, measure: 'Income', groupBy: 'Payee', topN: 10, view: 'chart' })).toBe(true);
        expect(sameSpec(list, { ...list, sortBy: 'Date', sortDir: 'desc' })).toBe(true);
        expect(sameSpec(list, { ...list, sortBy: 'Amount' })).toBe(false);
        expect(sameSpec(list, { ...list, kinds: ['Transfer'] })).toBe(false);
    });

    it('reads a Returns spec by its own defaults', () => {
        expect(sameSpec({ kind: 'returns' }, { kind: 'returns', bucket: 'Month', view: 'chart', showEachAccount: false })).toBe(true);
        expect(sameSpec({ kind: 'returns' }, { kind: 'returns', showEachAccount: true })).toBe(false);
        expect(sameSpec({ kind: 'returns' }, { kind: 'returns', benchmark: 'VT' })).toBe(false);
    });
});

describe('the ranges Day and Compare accept', () => {
    const sliding = (windowCount: number, windowUnit: ReportSpec['windowUnit'], over: Partial<ReportSpec> = {}) =>
        specFromSearch({ dateMode: 'Sliding', windowCount, windowUnit, windowAlign: true, ...over });
    const fixed = (from: string | undefined, to: string | undefined) =>
        specFromSearch({ dateMode: 'Static', from, to });

    it.each([
        ['Last 30 days', sliding(30, 'Day', { windowAlign: false }), true],
        ['Month to date', sliding(1, 'Month'), true],
        ['Last 3 months', sliding(3, 'Month'), true],
        ['Quarter to date', sliding(1, 'Quarter'), true],
        ['Last month', sliding(1, 'Month', { windowComplete: true }), true],
        ['Last quarter', sliding(1, 'Quarter', { windowComplete: true }), true],
        ['92 days fixed', fixed('2026-07-01T00:00:00Z', '2026-10-01T00:00:00Z'), true],
        ['Last 4 months', sliding(4, 'Month'), false],
        ['Last 12 months', sliding(12, 'Month'), false],
        ['Year to date', sliding(1, 'Year'), false],
        ['Last year', sliding(1, 'Year', { windowComplete: true }), false],
        ['93 days fixed', fixed('2026-07-01T00:00:00Z', '2026-10-02T00:00:00Z'), false],
        ['an open end', fixed('2026-07-01T00:00:00Z', undefined), false],
        ['All time', fixed(undefined, undefined), false],
    ] as const)('Day %s: %s', (_, spec, fits) => {
        expect(dayPeriodFits(spec)).toBe(fits);
    });

    it('judges a sliding window by the longest it can be, whatever today is', () => {
        // Three calendar months run to 92 days at most (July to September).
        expect(rangeMaxDays(sliding(3, 'Month'))).toBe(92);
        expect(rangeMaxDays(sliding(1, 'Month'))).toBe(31);
        expect(rangeMaxDays(sliding(2, 'Month'))).toBe(62);
        expect(rangeMaxDays(sliding(1, 'Year'))).toBe(366);
    });

    it('compares only a range with a start', () => {
        expect(rangeHasStart(sliding(12, 'Month'))).toBe(true);
        expect(rangeHasStart(fixed('2026-01-01T00:00:00Z', undefined))).toBe(true);
        expect(rangeHasStart(fixed(undefined, '2026-01-01T00:00:00Z'))).toBe(false);
        expect(rangeHasStart(fixed(undefined, undefined))).toBe(false);
    });
});
