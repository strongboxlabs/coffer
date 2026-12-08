import { describe, expect, it } from 'vitest';

import { partialPeriods, periodBounds, periodWithin, windowLabel } from './reportPeriods';

// A resolved window named as the report names its periods, and which of its
// periods it cuts short. `to` is exclusive, as the server's is.

describe('windowLabel', () => {
    it.each([
        ['a quarter', '2026-07-01T00:00:00Z', '2026-10-01T00:00:00Z', '2026-Q3'],
        ['a year', '2025-01-01T00:00:00Z', '2026-01-01T00:00:00Z', '2025'],
        ['a month', '2026-05-01T00:00:00Z', '2026-06-01T00:00:00Z', '2026-05'],
        ['a day', '2026-05-14T00:00:00Z', '2026-05-15T00:00:00Z', '2026-05-14'],
        ['a run of months', '2026-05-01T00:00:00Z', '2026-08-01T00:00:00Z', '2026-05 → 2026-07'],
        ['a run of quarters', '2026-01-01T00:00:00Z', '2026-07-01T00:00:00Z', '2026-Q1 → 2026-Q2'],
        ['a run of years', '2023-01-01T00:00:00Z', '2026-01-01T00:00:00Z', '2023 → 2025'],
        // The previous span of a quarter to date: by its first and last day.
        ['a span of days', '2026-07-01T00:00:00Z', '2026-08-26T00:00:00Z', '2026-07-01 → 2026-08-25'],
    ])('names %s', (_shape, from, to, expected) => {
        expect(windowLabel(from, to)).toBe(expected);
    });

    it('names the coarsest unit both ends sit on, so twelve months from January read as the year', () => {
        expect(windowLabel('2026-01-01T00:00:00Z', '2027-01-01T00:00:00Z')).toBe('2026');
        // From April, twelve months are four quarters, not a year.
        expect(windowLabel('2026-04-01T00:00:00Z', '2027-04-01T00:00:00Z')).toBe('2026-Q2 → 2027-Q1');
    });
});

describe('partialPeriods', () => {
    it('marks the last period of a window that runs to today', () => {
        // Year to date on 25 November: the fourth quarter is to date.
        expect(partialPeriods('2026-01-01T00:00:00Z', '2026-11-26T00:00:00Z', 'Quarter'))
            .toEqual({ first: null, last: '2026-Q4' });
    });

    it('marks the first period of a window that starts inside it', () => {
        expect(partialPeriods('2026-10-27T00:00:00Z', '2026-11-26T00:00:00Z', 'Month'))
            .toEqual({ first: '2026-10', last: '2026-11' });
    });

    it('marks nothing in a window of whole periods', () => {
        expect(partialPeriods('2026-01-01T00:00:00Z', '2027-01-01T00:00:00Z', 'Month'))
            .toEqual({ first: null, last: null });
        // A day is always whole.
        expect(partialPeriods('2026-05-01T00:00:00Z', '2026-05-09T00:00:00Z', 'Day'))
            .toEqual({ first: null, last: null });
    });

    it('marks nothing where there are no periods, or no end to cut', () => {
        expect(partialPeriods('2026-01-15T00:00:00Z', '2026-02-15T00:00:00Z', 'None')).toEqual({ first: null, last: null });
        expect(partialPeriods(null, '2026-02-15T00:00:00Z', 'Month')).toEqual({ first: null, last: null });
    });
});

describe('periodBounds', () => {
    it.each([
        ['a day', '2026-05-14', '2026-05-14T00:00:00Z', '2026-05-15T00:00:00Z'],
        ['the last day of a year', '2026-12-31', '2026-12-31T00:00:00Z', '2027-01-01T00:00:00Z'],
        ['a month', '2026-02', '2026-02-01T00:00:00Z', '2026-03-01T00:00:00Z'],
        ['December', '2026-12', '2026-12-01T00:00:00Z', '2027-01-01T00:00:00Z'],
        ['a quarter', '2026-Q3', '2026-07-01T00:00:00Z', '2026-10-01T00:00:00Z'],
        ['the fourth quarter', '2026-Q4', '2026-10-01T00:00:00Z', '2027-01-01T00:00:00Z'],
        ['a year', '2025', '2025-01-01T00:00:00Z', '2026-01-01T00:00:00Z'],
    ])('reads %s half-open, as the server keys it', (_name, label, from, to) => {
        expect(periodBounds(label)).toEqual({ fromUtc: from, toUtc: to });
    });

    it('reads no period from a label that is not one', () => {
        for (const label of ['2026-13', '2026-02-30', '2026-Q5', 'Total', '', '26-05']) {
            expect(periodBounds(label)).toBeNull();
        }
    });
});

describe('periodWithin', () => {
    it('cuts a period to the part of it the window covers', () => {
        // Year to date on 25 November, quarterly: the fourth quarter is to date.
        expect(periodWithin('2026-Q4', '2026-01-01T00:00:00Z', '2026-11-26T00:00:00Z'))
            .toEqual({ fromUtc: '2026-10-01T00:00:00Z', toUtc: '2026-11-26T00:00:00Z' });
        // Last 30 days: the first month starts where the window does.
        expect(periodWithin('2026-10', '2026-10-27T00:00:00Z', '2026-11-26T00:00:00Z'))
            .toEqual({ fromUtc: '2026-10-27T00:00:00Z', toUtc: '2026-11-01T00:00:00Z' });
    });

    it('keeps a whole period whole, and the period\'s own bound where the window is open', () => {
        expect(periodWithin('2026-Q3', '2026-01-01T00:00:00Z', '2026-11-26T00:00:00Z'))
            .toEqual({ fromUtc: '2026-07-01T00:00:00Z', toUtc: '2026-10-01T00:00:00Z' });
        expect(periodWithin('2024', null, null))
            .toEqual({ fromUtc: '2024-01-01T00:00:00Z', toUtc: '2025-01-01T00:00:00Z' });
    });

    it('reads nothing from a label that is not a period', () => {
        expect(periodWithin('Total', null, null)).toBeNull();
    });
});
