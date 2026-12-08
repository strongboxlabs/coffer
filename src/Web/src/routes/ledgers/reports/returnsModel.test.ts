import { describe, expect, it } from 'vitest';

import {
    axisLabelsFor, benchmarkLabel, benchmarkSymbol, nameGroupLines, returnsSpecFromSearch, seriesName, spreadLabels,
    summaryEndDay, summaryStartDay,
} from './returnsModel';

const monthEnds = (count: number, startYear = 2019): string[] =>
    Array.from({ length: count }, (_, i) => {
        const y = startYear + Math.floor(i / 12);
        const m = (i % 12) + 1;
        const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
        return `${y}-${String(m).padStart(2, '0')}-${last}T00:00:00Z`;
    });

describe('axisLabelsFor', () => {
    it('labels a long monthly axis by year, at January, and leaves the last period blank', () => {
        const labels = axisLabelsFor(monthEnds(84), 'month');
        const drawn = labels.flatMap((l, i) => (l === '' ? [] : [i]));
        expect(drawn).toEqual([0, 12, 24, 36, 48, 60, 72]);
        expect(labels[0]).toBe('2019');
        expect(labels[72]).toBe('2025');
        expect(labels.at(-1)).toBe('');
    });

    it('spaces the year labels evenly even when the window starts mid-year', () => {
        const ends = monthEnds(40).slice(5);
        const drawn = axisLabelsFor(ends, 'month').flatMap((l, i) => (l === '' ? [] : [i]));
        const gaps = drawn.slice(1).map((d, i) => d - drawn[i]!);
        expect(drawn.length).toBeGreaterThan(2);
        expect(new Set(gaps)).toEqual(new Set([12]));
    });

    it('labels quarters by year at Q1', () => {
        const ends = ['2020-03-31', '2020-06-30', '2020-09-30', '2020-12-31', '2021-03-31', '2021-06-30'].map((d) => `${d}T00:00:00Z`);
        expect(axisLabelsFor(ends, 'quarter')).toEqual(['2020', '', '', '', '2021', '']);
    });

    it('keeps the period labels where there is less than a year to space by', () => {
        expect(axisLabelsFor(monthEnds(6), 'month')).toEqual(['2019-01', '2019-02', '2019-03', '2019-04', '2019-05', '2019-06']);
    });

    it('keeps year labels for a yearly axis', () => {
        expect(axisLabelsFor(['2020-12-31T00:00:00Z', '2021-12-31T00:00:00Z'], 'year')).toEqual(['2020', '2021']);
    });
});

describe('spreadLabels', () => {
    it('keeps at least the gap between neighbours, whatever order they came in', () => {
        const out = spreadLabels([50, 52, 51, 10], 8);
        const sorted = [...out].sort((a, b) => a - b);
        for (let k = 1; k < sorted.length; k++) expect(sorted[k]! - sorted[k - 1]!).toBeGreaterThanOrEqual(8 - 1e-9);
        expect(out[3]).toBe(10);
    });

    it('moves a stack that would run past the limit back up, still apart', () => {
        const out = spreadLabels([95, 96, 97], 8, 97);
        expect(Math.max(...out)).toBeLessThanOrEqual(97);
        const sorted = [...out].sort((a, b) => a - b);
        expect(sorted[1]! - sorted[0]!).toBeGreaterThanOrEqual(8 - 1e-9);
        expect(sorted[2]! - sorted[1]!).toBeGreaterThanOrEqual(8 - 1e-9);
    });
});

describe('the benchmark in a returns spec (ADR-0114 D1)', () => {
    it('keeps a symbol of the server’s shape and drops any other', () => {
        expect(benchmarkSymbol('VT')).toBe('VT');
        expect(benchmarkSymbol('XCE.TO')).toBe('XCE.TO');
        expect(benchmarkSymbol('^SP500TR')).toBe('^SP500TR');
        expect(benchmarkSymbol('A'.repeat(32))).toBe('A'.repeat(32));
        expect(benchmarkSymbol('A'.repeat(33))).toBeUndefined();
        expect(benchmarkSymbol('vt')).toBeUndefined();
        expect(benchmarkSymbol('V T')).toBeUndefined();
        expect(benchmarkSymbol('')).toBeUndefined();
        expect(benchmarkSymbol(null)).toBeUndefined();
        expect(benchmarkSymbol(7)).toBeUndefined();
    });

    it('carries the pick from the search, a saved null reading as none', () => {
        expect(returnsSpecFromSearch({ kind: 'returns', benchmark: 'VT' }).benchmark).toBe('VT');
        expect(returnsSpecFromSearch({ kind: 'returns', benchmark: null }).benchmark).toBeUndefined();
        expect(returnsSpecFromSearch({ kind: 'returns', returnsShow: 'gain', benchmark: 'VT' }).benchmark).toBe('VT');
    });

    it('labels a fund by name and symbol, and a nameless one by its symbol', () => {
        expect(benchmarkLabel('Total World Fund', 'VT')).toBe('Total World Fund (VT)');
        expect(benchmarkLabel('VT', 'VT')).toBe('VT');
        expect(benchmarkLabel(null, 'VT')).toBe('VT');
    });
});

describe('a group of accounts (ADR-0118 D10)', () => {
    const group = {
        scope: 'accounts' as const, accountIds: ['a', 'b', 'c'], accountId: null, accountName: null,
        currencyCode: 'USD', points: [],
    };
    const accounts = [{ id: 'a', name: 'Brokerage' }, { id: 'b', name: 'Retirement Account' }, { id: 'c', name: 'Old Brokerage' }];

    it('names the combined line by its accounts, in the server’s order, joined as the subtitle joins them', () => {
        expect(seriesName(nameGroupLines([group], accounts)[0]!)).toBe('Brokerage, Retirement Account and Old Brokerage');
        expect(seriesName(nameGroupLines([{ ...group, accountIds: ['b', 'a'] }], accounts)[0]!)).toBe('Retirement Account and Brokerage');
    });

    it('says an account the list no longer holds, and keeps the server’s name before the list arrives', () => {
        expect(seriesName(nameGroupLines([group], accounts.slice(0, 1))[0]!)).toBe('Brokerage and 2 accounts that no longer exist');
        expect(seriesName(nameGroupLines([group], accounts.slice(0, 2))[0]!))
            .toBe('Brokerage, Retirement Account and an account that no longer exists');
        expect(seriesName(nameGroupLines([group], undefined)[0]!)).toBe('Selected accounts');
    });

    it('leaves the ledger’s and each account’s line as they are', () => {
        const ledger = { ...group, scope: 'ledger' as const, accountIds: null };
        const one = { ...group, scope: 'account' as const, accountIds: null, accountId: 'a', accountName: 'Brokerage' };
        expect(nameGroupLines([ledger, one], accounts).map(seriesName)).toEqual(['All accounts (ledger)', 'Brokerage']);
    });

    it('dates the summary’s start value the day before a range of dates, and on the first day since inception', () => {
        expect(summaryStartDay({ startDate: '2023-11-29T00:00:00Z' }, false)).toBe('2023-11-28');
        expect(summaryStartDay({ startDate: '2019-04-02T14:30:00Z' }, true)).toBe('2019-04-02');
    });

    it('dates the summary’s end value on the last day the range counts', () => {
        expect(summaryEndDay({ endDate: '2025-01-01T00:00:00Z' })).toBe('2024-12-31');
        expect(summaryEndDay({ endDate: '2026-11-28T23:59:59.999999Z' })).toBe('2026-11-28');
    });
});
