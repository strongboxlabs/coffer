import { describe, expect, it } from 'vitest';

import { exclusiveEnd, lastDayIncluded } from './rangeEnd';

// The stored `to` is the day after the last day a range includes. Both directions
// are calendar arithmetic in UTC, so month ends, year ends and 29 February hold.

describe('lastDayIncluded', () => {
    it.each([
        ['2025-04-01T00:00:00Z', '2025-03-31'],
        ['2026-01-01T00:00:00Z', '2025-12-31'],
        ['2024-03-01T00:00:00Z', '2024-02-29'],
        ['2025-03-01T00:00:00Z', '2025-02-28'],
        ['2025-05-01T00:00:00Z', '2025-04-30'],
    ])('reads %s as through %s', (to, day) => {
        expect(lastDayIncluded(to)).toBe(day);
    });

    it('shows a bound with no readable day as written, rather than inventing one', () => {
        // Date takes 2025-02-30 as 2 March; a hand-edited link is not stepped from it.
        expect(lastDayIncluded('2025-02-30T00:00:00Z')).toBe('2025-02-30');
        expect(lastDayIncluded('not a date')).toBe('not a date');
    });
});

describe('exclusiveEnd', () => {
    it.each([
        ['2025-03-31', '2025-04-01T00:00:00Z'],
        ['2025-12-31', '2026-01-01T00:00:00Z'],
        ['2024-02-28', '2024-02-29T00:00:00Z'],
        ['2024-02-29', '2024-03-01T00:00:00Z'],
        ['2025-02-28', '2025-03-01T00:00:00Z'],
        // Date.UTC would read a two-digit year as 19xx; the day stays in year 50.
        ['0050-06-30', '0050-07-01T00:00:00Z'],
    ])('stores %s as the bound %s', (day, to) => {
        expect(exclusiveEnd(day)).toBe(to);
        expect(lastDayIncluded(to)).toBe(day);
    });

    it('has no bound for 9999-12-31, whose next day the API cannot read, or for a day that is not real', () => {
        expect(exclusiveEnd('9999-12-30')).toBe('9999-12-31T00:00:00Z');
        expect(exclusiveEnd('9999-12-31')).toBeNull();
        expect(exclusiveEnd('2025-02-30')).toBeNull();
    });
});
