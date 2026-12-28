import { describe, expect, it } from 'vitest';

import { LARGE_FRACTIONAL, TYPICAL, type BoundaryPosition, type ShapeCurrency } from '@/lib/boundaryTestFixtures';
import { formatSignedAmount } from '@/lib/money';

import { occ, series } from './remindersPhoneTestKit';
import {
    canSkipNext, cellGlyphs, cellLabel, dayAfterMonthChange, dayHeading, glyphOf, MAX_CELL_GLYPHS,
    occurrenceFigure, seriesFigure, seriesRuleLine, stepMonth,
} from './reminderPhoneFacts';

// What the phone's cards and rows say, as data. Synthetic names and figures only.

// The figure over the boundary matrix: each position at each currency's places (0, 2, 3), the
// amount as the series carries it. The oracle is the formatter's own text at that currency's
// places, never a figure re-derived here.
const AMOUNTS: ReadonlyArray<[BoundaryPosition, ShapeCurrency, number, string]> = [
    [TYPICAL, 'JPY', -1800, '-¥1,800'],
    [TYPICAL, 'USD', -1800, '-$1,800.00'],
    [TYPICAL, 'KWD', -1800, '-KWD 1,800.000'],
    [LARGE_FRACTIONAL, 'JPY', -1000000, '-¥1,000,000'],
    [LARGE_FRACTIONAL, 'USD', -999999.99, '-$999,999.99'],
    [LARGE_FRACTIONAL, 'KWD', -999999.991, '-KWD 999,999.991'],
];

describe('the amount of a series and of an occurrence', () => {
    it.each(AMOUNTS.map(([p, c, a, t]) => [p.name, c, a, t] as const))(
        'a %s figure in %s is printed at the currency\'s places, signed, in the series\' own currency',
        (_name, currency, amount, text) => {
            const s = seriesFigure(series('series-1', { amount, currencyCode: currency }));
            const o = occurrenceFigure(occ('series-1', '2026-12-01', { amount, currencyCode: currency }));

            expect(s?.text).toBe(formatSignedAmount(amount, currency));
            expect(o?.text).toBe(formatSignedAmount(amount, currency));
            expect(s?.text.replace(/\u00a0/g, ' ')).toBe(text);
        },
    );

    it('prints a credit with no sign', () => {
        expect(seriesFigure(series('series-1', { amount: 2345.67 }))?.text).toBe('$2,345.67');
    });

    it('has no figure for a series with no single source account: its amount is in no currency', () => {
        expect(seriesFigure(series('series-1', { currencyCode: null }))).toBeNull();
        expect(occurrenceFigure(occ('series-1', '2026-12-01', { currencyCode: null }))).toBeNull();
    });

    it('says what an estimate rests on, for a series that estimates and for one still waiting for history', () => {
        const made = { requestedSampleCount: 3, availableSampleCount: 2, amount: -50, unavailableReason: null };
        const waiting = { requestedSampleCount: 3, availableSampleCount: 0, amount: null, unavailableReason: 'no-history' };

        expect(seriesFigure(series('series-1', { estimate: made }))?.estimate).toBe('Estimated from the last 2 occurrences');
        expect(occurrenceFigure(occ('series-1', '2026-12-01', { estimate: waiting }))?.estimate)
            .toBe('Estimated: the amount entered is used until an estimate can be made');
        expect(seriesFigure(series('series-1'))?.estimate).toBeNull();
    });
});

describe('the series line', () => {
    it('is the rule, the next due date and the origin, in the desktop row\'s words', () => {
        expect(seriesRuleLine(series('series-1', { nextDueDate: '2026-10-01' })))
            .toBe('Monthly on the 1st · next Oct 1, 2026 · Manual');
        expect(seriesRuleLine(series('series-2', { rrule: 'FREQ=WEEKLY;INTERVAL=2;BYDAY=FR', nextDueDate: '2026-12-11', origin: 'import' })))
            .toBe('Every 2 weeks on Fri · next Dec 11, 2026 · Imported');
    });

    it('leaves out "next" for a series with no next due date', () => {
        expect(seriesRuleLine(series('series-1', { nextDueDate: null }))).toBe('Monthly on the 1st · Manual');
    });

    it('offers Skip next to an active series with a next due date only', () => {
        expect(canSkipNext(series('series-1'))).toBe(true);
        expect(canSkipNext(series('series-1', { isActive: false }))).toBe(false);
        expect(canSkipNext(series('series-1', { nextDueDate: null }))).toBe(false);
    });
});

describe('the month grid\'s facts', () => {
    it('draws a glyph per kind: due, posted, skipped', () => {
        expect(glyphOf(occ('series-1', '2026-12-01'))).toBe('●');
        expect(glyphOf(occ('series-1', '2026-12-01', { kind: 'scheduled' }))).toBe('✓');
        expect(glyphOf(occ('series-1', '2026-12-01', { kind: 'skipped' }))).toBe('⊘');
    });

    it('keeps the API\'s order in a cell and stands for the rest with a count past three', () => {
        const items = [
            occ('series-1', '2026-12-01', { kind: 'scheduled' }),
            occ('series-2', '2026-12-01'),
            occ('series-3', '2026-12-01', { kind: 'skipped' }),
            occ('series-4', '2026-12-01'),
            occ('series-5', '2026-12-01'),
        ];

        expect(MAX_CELL_GLYPHS).toBe(3);
        expect(cellGlyphs(items)).toEqual({ shown: ['✓', '●', '⊘'], more: 2 });
        expect(cellGlyphs(items.slice(0, 3))).toEqual({ shown: ['✓', '●', '⊘'], more: 0 });
        expect(cellGlyphs([])).toEqual({ shown: [], more: 0 });
    });

    it('names a cell by its date and what is on it in words, counting every occurrence', () => {
        const items = [
            occ('series-1', '2026-12-24'),
            occ('series-2', '2026-12-24', { kind: 'scheduled' }),
            occ('series-3', '2026-12-24'),
            occ('series-4', '2026-12-24'),
            occ('series-5', '2026-12-24', { kind: 'skipped' }),
        ];

        expect(cellLabel('2026-12-24', items)).toBe('Dec 24, 2026, 3 due, 1 posted, 1 skipped');
        expect(cellLabel('2026-12-02', [])).toBe('Dec 2, 2026');
    });

    it('heads the day list "Today · <date>" for today and "<weekday> · <date>" for another day', () => {
        expect(dayHeading('2026-12-24', '2026-12-24')).toEqual({ lead: 'Today', today: true, date: 'Dec 24, 2026' });
        expect(dayHeading('2026-12-25', '2026-12-24')).toEqual({ lead: 'Fri', today: false, date: 'Dec 25, 2026' });
    });

    it('selects today after a month change when today is in that month, else the 1st', () => {
        expect(dayAfterMonthChange({ year: 2026, month: 12 }, '2026-12-24')).toBe('2026-12-24');
        expect(dayAfterMonthChange({ year: 2027, month: 1 }, '2026-12-24')).toBe('2027-01-01');
        expect(dayAfterMonthChange({ year: 2026, month: 11 }, '2026-12-24')).toBe('2026-11-01');
    });

    it('steps a month across the year', () => {
        expect(stepMonth({ year: 2026, month: 12 }, 1)).toEqual({ year: 2027, month: 1 });
        expect(stepMonth({ year: 2027, month: 1 }, -1)).toEqual({ year: 2026, month: 12 });
    });
});
