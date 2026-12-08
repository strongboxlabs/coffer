import { describe, expect, it } from 'vitest';

import { asOfLabel, asOfPhrase, isAsOfDay, isFixedAsOf, readAsOf, resolveAsOf } from './asOf';

// The as-of day, as the server resolves it (ReportAsOf.Resolve): calendar only.
// Today is 2026-11-28.

const TODAY = '2026-11-28';

describe('resolveAsOf', () => {
    it('resolves each preset on the calendar, as the picker lists them', () => {
        expect(resolveAsOf('Today', TODAY)).toBe('2026-11-28');
        expect(resolveAsOf('EndOfLastMonth', TODAY)).toBe('2026-10-31');
        expect(resolveAsOf('EndOfLastQuarter', TODAY)).toBe('2026-09-30');
        expect(resolveAsOf('EndOfLastYear', TODAY)).toBe('2025-12-31');
    });

    it('reads no as-of as today, and a day as itself', () => {
        expect(resolveAsOf(undefined, TODAY)).toBe(TODAY);
        expect(resolveAsOf('2026-03-15', TODAY)).toBe('2026-03-15');
    });

    it('crosses a year and a short month at their edges', () => {
        // January: last month and last quarter are in the year before.
        expect(resolveAsOf('EndOfLastMonth', '2026-01-01')).toBe('2025-12-31');
        expect(resolveAsOf('EndOfLastQuarter', '2026-01-15')).toBe('2025-12-31');
        // March: February's end, in a leap year and not.
        expect(resolveAsOf('EndOfLastMonth', '2028-03-01')).toBe('2028-02-29');
        expect(resolveAsOf('EndOfLastMonth', '2026-03-31')).toBe('2026-02-28');
        // The first day of a quarter is in it, so its last quarter ended the day before.
        expect(resolveAsOf('EndOfLastQuarter', '2026-07-01')).toBe('2026-06-30');
        expect(resolveAsOf('EndOfLastQuarter', '2026-06-30')).toBe('2026-03-31');
    });
});

describe('reading an as-of', () => {
    it('keeps a preset by its name and a day on the calendar, and drops anything else', () => {
        expect(readAsOf('EndOfLastQuarter')).toBe('EndOfLastQuarter');
        expect(readAsOf('2026-10-31')).toBe('2026-10-31');
        for (const bad of ['endoflastmonth', 'Yesterday', '2026-02-30', '2026-13-01', '2026-1-5', '20261031', 3, true, null, undefined]) {
            expect(readAsOf(bad)).toBeUndefined();
        }
        expect(isAsOfDay('2028-02-29')).toBe(true);
        expect(isAsOfDay('2026-02-29')).toBe(false);
    });

    it('tells a fixed day from a preset, none being Today', () => {
        expect(isFixedAsOf('2026-10-31')).toBe(true);
        expect(isFixedAsOf('EndOfLastMonth')).toBe(false);
        expect(isFixedAsOf(undefined)).toBe(false);
    });
});

describe('the words for an as-of', () => {
    it('labels the control with the preset or the day', () => {
        expect(asOfLabel(undefined)).toBe('Today');
        expect(asOfLabel('EndOfLastMonth')).toBe('End of last month');
        expect(asOfLabel('EndOfLastYear')).toBe('End of last year');
        expect(asOfLabel('2026-10-31')).toBe('2026-10-31');
    });

    it('phrases it as the describer says it', () => {
        expect(asOfPhrase(undefined, TODAY)).toBe('as of today');
        expect(asOfPhrase('Today', TODAY)).toBe('as of today');
        expect(asOfPhrase('EndOfLastMonth', TODAY)).toBe('as of end of last month (2026-10-31)');
        expect(asOfPhrase('EndOfLastQuarter', TODAY)).toBe('as of end of last quarter (2026-09-30)');
        expect(asOfPhrase('EndOfLastYear', TODAY)).toBe('as of end of last year (2025-12-31)');
        expect(asOfPhrase('2026-10-31', TODAY)).toBe('as of 2026-10-31');
    });
});
