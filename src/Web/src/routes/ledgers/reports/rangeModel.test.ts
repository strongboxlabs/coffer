import { describe, expect, it } from 'vitest';

import type { ReportSpec } from '@/types/report';

import {
    COMPLETE_PRESETS, SLIDING_PRESETS, calendarYearPatch, customFromPatch, customFromValue, customToPatch, customToValue,
    describeRange, fixedYears, rangeSections, sinceInceptionPatch,
} from './rangeModel';

// The date range as data (ADR-0104 D5). Every spec and date here is invented. The words
// `describeRange` says are pinned by ReportView.test.tsx through the RangePicker re-export.

const BASE: ReportSpec = { measure: 'Spending', groupBy: 'Category', bucket: 'Month', dateMode: 'Sliding' };
const LAST_12: ReportSpec = { ...BASE, windowCount: 12, windowUnit: 'Month', windowAlign: true };
const keysOf = (patch: unknown) => Object.keys(patch as object);

describe('the range list', () => {
    it('lists the sliding presets, the complete periods and the three years before this one, in that order', () => {
        const sections = rangeSections(LAST_12, { thisYear: 2026 });
        expect(sections.map((s) => s.key)).toEqual(['sliding', 'complete', 'fixed']);
        expect(sections[0]!.items.map((i) => i.label)).toEqual(SLIDING_PRESETS.map((p) => p.label));
        expect(sections[1]!.items.map((i) => i.label)).toEqual(COMPLETE_PRESETS.map((p) => p.label));
        expect(sections[2]!.items.map((i) => i.label)).toEqual(['2025', '2024', '2023']);
        expect(fixedYears(2026)).toEqual([2025, 2024, 2023]);
    });

    it('marks only the preset the spec holds', () => {
        const active = rangeSections(LAST_12, { thisYear: 2026 }).flatMap((s) => s.items).filter((i) => i.active);
        expect(active.map((i) => i.label)).toEqual(['Last 12 months']);
    });

    it('does not mark a sliding preset on a fixed range, nor a calendar year', () => {
        const fixed: ReportSpec = { ...BASE, dateMode: 'Static', ...calendarYearPatch(2025) };
        expect(rangeSections(fixed, { thisYear: 2026 }).flatMap((s) => s.items).filter((i) => i.active)).toEqual([]);
    });

    it('tells a complete month from the aligned month to date', () => {
        const lastMonth: ReportSpec = { ...BASE, windowCount: 1, windowUnit: 'Month', windowAlign: true, windowComplete: true };
        const active = rangeSections(lastMonth, { thisYear: 2026 }).flatMap((s) => s.items).filter((i) => i.active);
        expect(active.map((i) => i.label)).toEqual(['Last month']);
    });

    it('puts Since inception first, and only where the report offers it', () => {
        const returns: ReportSpec = { ...BASE, kind: 'returns', dateMode: 'Static' };
        const offered = rangeSections(returns, { inception: true, thisYear: 2026 })[0]!.items;
        expect(offered[0]!.label).toBe('Since inception');
        expect(offered[0]!.active).toBe(true);
        expect(rangeSections(LAST_12, { thisYear: 2026 })[0]!.items.map((i) => i.label)).not.toContain('Since inception');
    });

    it.each(['returns', 'holdings-performance'] as const)('offers %s no complete periods', (kind) => {
        const sections = rangeSections({ ...BASE, kind, dateMode: 'Static' }, { inception: true, thisYear: 2026 });
        expect(sections.map((s) => s.key)).toEqual(['sliding', 'fixed']);
    });

    it('writes each item as the patch the spec takes', () => {
        const items = rangeSections(LAST_12, { thisYear: 2026 }).flatMap((s) => s.items);
        const lastQuarter = items.find((i) => i.label === 'Last quarter')!;
        expect(lastQuarter.patch).toEqual({
            dateMode: 'Sliding', windowCount: 1, windowUnit: 'Quarter', windowAlign: true, windowComplete: true,
            from: undefined, to: undefined,
        });
        expect(items.find((i) => i.label === '2025')!.patch).toEqual({
            dateMode: 'Static',
            from: '2025-01-01T00:00:00Z',
            to: '2026-01-01T00:00:00Z',
            windowCount: undefined,
            windowComplete: undefined,
        });
        // A to-date window leaves the complete flag absent rather than false, so its link stays short.
        const toDate = items.find((i) => i.label === 'Month to date')!.patch;
        expect(keysOf(toDate)).toContain('windowComplete');
        expect(toDate.windowComplete).toBeUndefined();
    });

    it('writes Since inception as an open fixed window', () => {
        expect(sinceInceptionPatch()).toEqual({
            dateMode: 'Static', from: undefined, to: undefined,
            windowCount: undefined, windowUnit: undefined, windowAlign: undefined,
        });
    });
});

describe('typed dates', () => {
    it('make the range fixed and take the complete-period flag away', () => {
        const from = customFromPatch('2026-01-01');
        expect(from).toMatchObject({ dateMode: 'Static', from: '2026-01-01T00:00:00Z' });
        expect(keysOf(from)).toContain('windowComplete');
        expect(from.windowComplete).toBeUndefined();
    });

    it('write the last day included as the day after it, the exclusive bound the API reads', () => {
        expect(customToPatch('2026-03-31')).toMatchObject({ dateMode: 'Static', to: '2026-04-01T00:00:00Z' });
        // A leap day and a year end both roll to the next day.
        expect(customToPatch('2028-02-29')).toMatchObject({ to: '2028-03-01T00:00:00Z' });
        expect(customToPatch('2026-12-31')).toMatchObject({ to: '2027-01-01T00:00:00Z' });
    });

    it('clear a bound when the field is emptied, and still take the flag away', () => {
        const to = customToPatch('')!;
        expect(to).toMatchObject({ dateMode: 'Static', to: undefined });
        expect(keysOf(to)).toContain('windowComplete');
        expect(customFromPatch('')).toMatchObject({ dateMode: 'Static', from: undefined });
    });

    it('write nothing for a day with no day after it the API can read', () => {
        expect(customToPatch('9999-12-31')).toBeNull();
    });

    it('show the fields the spec holds: the first day, and the last day included', () => {
        const spec: ReportSpec = { ...BASE, dateMode: 'Static', from: '2026-01-01T00:00:00Z', to: '2026-04-01T00:00:00Z' };
        expect(customFromValue(spec)).toBe('2026-01-01');
        expect(customToValue(spec)).toBe('2026-03-31');
        expect(customFromValue(BASE)).toBe('');
        expect(customToValue(BASE)).toBe('');
    });
});

describe('the words that say a range', () => {
    it('names the open window of a kind that opens at inception, and all time for the rest', () => {
        const open: ReportSpec = { ...BASE, dateMode: 'Static' };
        expect(describeRange({ ...open, kind: 'returns' })).toBe('Since inception');
        expect(describeRange(open)).toBe('All time');
    });

    it('reads every item the list offers as the item itself', () => {
        for (const item of rangeSections(LAST_12, { thisYear: 2026 }).flatMap((s) => s.items)) {
            expect(describeRange({ ...BASE, ...item.patch } as ReportSpec), item.label).toBe(item.label);
        }
    });
});
