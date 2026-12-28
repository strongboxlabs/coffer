import { describe, expect, it } from 'vitest';

import { AS_OF_HINT, asOfButtonText, asOfDayUsable, asOfPatch, asOfPresetRows, initialAsOfDay } from './asOfModel';

// The As of control as data (ADR-0118 D2). Today is a fixed invented day.
const TODAY = '2026-11-28';

describe('the as-of presets', () => {
    it('lists the four presets in order, each with the day it means today', () => {
        expect(asOfPresetRows({}, TODAY).map((r) => [r.label, r.day])).toEqual([
            ['Today', '2026-11-28'],
            ['End of last month', '2026-10-31'],
            ['End of last quarter', '2026-09-30'],
            ['End of last year', '2025-12-31'],
        ]);
    });

    it('marks Today when the spec holds no as-of, and the preset it holds otherwise', () => {
        const active = (asOf: string | undefined) => asOfPresetRows({ asOf }, TODAY).filter((r) => r.active).map((r) => r.preset);
        expect(active(undefined)).toEqual(['Today']);
        expect(active('EndOfLastQuarter')).toEqual(['EndOfLastQuarter']);
    });

    it('marks no preset for a fixed day', () => {
        expect(asOfPresetRows({ asOf: '2026-10-31' }, TODAY).some((r) => r.active)).toBe(false);
    });

    it('moves a preset with the calendar and keeps a day', () => {
        expect(asOfPresetRows({}, '2027-02-03').map((r) => r.day)).toEqual(['2027-02-03', '2027-01-31', '2026-12-31', '2026-12-31']);
        expect(asOfPresetRows({ asOf: '2026-10-31' }, '2027-02-03').map((r) => r.day)).not.toContain('2026-10-31');
    });
});

describe('a day of the reader\'s own', () => {
    it('opens the field on the fixed day the report holds, else empty', () => {
        expect(initialAsOfDay({ asOf: '2026-10-31' })).toBe('2026-10-31');
        expect(initialAsOfDay({ asOf: 'EndOfLastMonth' })).toBe('');
        expect(initialAsOfDay({})).toBe('');
    });

    it('is usable when it is a whole day on the calendar no later than today', () => {
        expect(asOfDayUsable('2026-11-28', TODAY)).toBe(true);
        expect(asOfDayUsable('2026-11-27', TODAY)).toBe(true);
        expect(asOfDayUsable('2026-11-29', TODAY)).toBe(false);
        expect(asOfDayUsable('2026-02-30', TODAY)).toBe(false);
        expect(asOfDayUsable('', TODAY)).toBe(false);
        expect(asOfDayUsable('2026-1-5', TODAY)).toBe(false);
    });

    it('says the preset in words or the day, and writes the choice as the spec keeps it', () => {
        expect(asOfButtonText({})).toBe('Today');
        expect(asOfButtonText({ asOf: 'EndOfLastYear' })).toBe('End of last year');
        expect(asOfButtonText({ asOf: '2026-10-31' })).toBe('2026-10-31');
        expect(asOfPatch('EndOfLastMonth')).toEqual({ asOf: 'EndOfLastMonth' });
        expect(asOfPatch('2026-10-31')).toEqual({ asOf: '2026-10-31' });
        expect(AS_OF_HINT).toBe('A preset moves with the calendar when the report is saved. A date stays fixed.');
    });
});
