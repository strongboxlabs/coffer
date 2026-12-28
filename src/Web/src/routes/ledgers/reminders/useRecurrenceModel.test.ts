import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import {
    AUTO_COMMIT_MAX_DAYS, defaultSchedule, ESTIMATE_SAMPLE_MAX, oneYearAfter, schedulePreview,
    showsShortMonthHint, useRecurrenceModel, type ScheduleValue,
} from './useRecurrenceModel';

// The schedule's value, defaults and edits, shared by the desktop builder and the phone's series
// sheet. RecurrenceBuilder.test.tsx pins what the builder draws; these pin the rules.

function model(value: ScheduleValue) {
    const onChange = vi.fn<(v: ScheduleValue) => void>();
    const { result } = renderHook(() => useRecurrenceModel(value, onChange));
    const last = () => onChange.mock.calls.at(-1)![0];
    return { m: result.current, last, onChange };
}

describe('defaultSchedule', () => {
    it('is monthly on the start date\'s day, with no end, manual posting and no estimate', () => {
        expect(defaultSchedule('2026-12-24')).toEqual({
            recurrence: { freq: 'monthly', interval: 1, weekdays: [], monthDay: 24 },
            startDate: '2026-12-24', endDate: null, autoCommitDaysBefore: null, estimateSampleCount: null,
        });
    });

    it('falls back to day 1 for a start date it cannot read', () => {
        expect(defaultSchedule('').recurrence.monthDay).toBe(1);
    });
});

describe('oneYearAfter', () => {
    it('keeps the month and day, and moves Feb 29 to Feb 28 in a year that is not a leap year', () => {
        expect(oneYearAfter('2026-12-24')).toBe('2027-12-24');
        expect(oneYearAfter('2028-02-29')).toBe('2029-02-28');
        expect(oneYearAfter('2023-02-28')).toBe('2024-02-28');
        expect(oneYearAfter('not a date')).toBe('not a date');
    });
});

describe('frequency', () => {
    it('seeds the weekday of the start date when switching to weekly with none chosen', () => {
        // 2026-12-24 is a Thursday.
        const { m, last } = model(defaultSchedule('2026-12-24'));
        m.setFreq('weekly');
        expect(last().recurrence).toMatchObject({ freq: 'weekly', weekdays: ['TH'] });
    });

    it('keeps weekdays already chosen when switching to weekly', () => {
        const value = { ...defaultSchedule('2026-12-24'), recurrence: { freq: 'daily' as const, interval: 1, weekdays: ['MO'], monthDay: 1 } };
        const { m, last } = model(value);
        m.setFreq('weekly');
        expect(last().recurrence).toMatchObject({ freq: 'weekly', weekdays: ['MO'] });
    });

    it('seeds the start date\'s day when switching to monthly, and keeps Last day', () => {
        const daily = { ...defaultSchedule('2026-12-24'), recurrence: { freq: 'daily' as const, interval: 1, weekdays: [], monthDay: 3 } };
        const a = model(daily);
        a.m.setFreq('monthly');
        expect(a.last().recurrence).toMatchObject({ freq: 'monthly', monthDay: 24 });

        const lastDay = { ...defaultSchedule('2026-12-24'), recurrence: { freq: 'yearly' as const, interval: 1, weekdays: [], monthDay: 'last' as const } };
        const b = model(lastDay);
        b.m.setFreq('monthly');
        expect(b.last().recurrence).toMatchObject({ freq: 'monthly', monthDay: 'last' });
    });
});

describe('weekday toggles', () => {
    const weekly = (weekdays: string[]): ScheduleValue =>
        ({ ...defaultSchedule('2026-12-24'), recurrence: { freq: 'weekly', interval: 1, weekdays, monthDay: 1 } });

    it('keeps the days in Sunday-first order', () => {
        const { m, last } = model(weekly(['FR']));
        m.toggleWeekday('MO');
        expect(last().recurrence.weekdays).toEqual(['MO', 'FR']);
    });

    it('never clears the last day: an empty rule would silently mean the start weekday', () => {
        const { m, onChange } = model(weekly(['FR']));
        m.toggleWeekday('FR');
        expect(onChange).not.toHaveBeenCalled();
    });
});

describe('typed numbers', () => {
    it.each([['3', 3], ['0', 1], ['-4', 1], ['', 1], ['abc', 1], ['2.9', 2]])('reads the interval %j as %i', (text, expected) => {
        const { m, last } = model(defaultSchedule('2026-12-24'));
        m.setIntervalText(text);
        expect(last().recurrence.interval).toBe(expected);
    });

    it.each([['15', 15], ['0', 1], ['99', 31], ['31', 31]])('clamps the day of month %j to %i', (text, expected) => {
        const { m, last } = model(defaultSchedule('2026-12-24'));
        m.setMonthDayText(text);
        expect(last().recurrence.monthDay).toBe(expected);
    });

    it('changes nothing for a day of month that is no number', () => {
        const { m, onChange } = model(defaultSchedule('2026-12-24'));
        m.setMonthDayText('');
        expect(onChange).not.toHaveBeenCalled();
    });

    it.each([['5', 5], ['0', 1], ['99', ESTIMATE_SAMPLE_MAX], ['', 1]])('clamps the occurrences to average %j to %i', (text, expected) => {
        const { m, last } = model({ ...defaultSchedule('2026-12-24'), estimateSampleCount: 3 });
        m.setEstimateCountText(text);
        expect(last().estimateSampleCount).toBe(expected);
    });

    it('reads days before due as a whole number from 0, and offers up to the server\'s cap', () => {
        const value = { ...defaultSchedule('2026-12-24'), autoCommitDaysBefore: 0 };
        const a = model(value);
        a.m.setAutoCommitDaysText('12');
        expect(a.last().autoCommitDaysBefore).toBe(12);
        const b = model(value);
        b.m.setAutoCommitDaysText('-3');
        expect(b.last().autoCommitDaysBefore).toBe(0);
        expect(AUTO_COMMIT_MAX_DAYS).toBe(90);
    });
});

describe('choices', () => {
    it('seeds a concrete end date when "On" is chosen and clears it for "Never"', () => {
        const a = model({ ...defaultSchedule('2026-12-24'), endDate: null });
        a.m.setEndsOn();
        expect(a.last().endDate).toBe('2027-12-24');
        const b = model({ ...defaultSchedule('2026-12-24'), endDate: '2027-06-01' });
        b.m.setEndsOn();
        expect(b.last().endDate).toBe('2027-06-01');
        b.m.setNeverEnds();
        expect(b.last().endDate).toBeNull();
    });

    it('starts an estimate at three occurrences, and keeps the count already chosen', () => {
        const a = model(defaultSchedule('2026-12-24'));
        a.m.setAmountEstimated();
        expect(a.last().estimateSampleCount).toBe(3);
        const b = model({ ...defaultSchedule('2026-12-24'), estimateSampleCount: 7 });
        b.m.setAmountEstimated();
        expect(b.last().estimateSampleCount).toBe(7);
        b.m.setAmountAsEntered();
        expect(b.last().estimateSampleCount).toBeNull();
    });

    it('starts Auto-post at 0 days before and Manual approval clears it', () => {
        const a = model(defaultSchedule('2026-12-24'));
        a.m.setAutoPost();
        expect(a.last().autoCommitDaysBefore).toBe(0);
        const b = model({ ...defaultSchedule('2026-12-24'), autoCommitDaysBefore: 5 });
        b.m.setAutoPost();
        expect(b.last().autoCommitDaysBefore).toBe(5);
        b.m.setManualApproval();
        expect(b.last().autoCommitDaysBefore).toBeNull();
    });

    it('turns Last day on and off, back to the start date\'s day', () => {
        const { m, last } = model(defaultSchedule('2026-12-24'));
        m.setLastDay(true);
        expect(last().recurrence.monthDay).toBe('last');
        m.setLastDay(false);
        expect(last().recurrence.monthDay).toBe(24);
    });

    it('reads an empty end date as none', () => {
        const { m, last } = model({ ...defaultSchedule('2026-12-24'), endDate: '2027-01-01' });
        m.setEndDate('');
        expect(last().endDate).toBeNull();
    });
});

describe('words', () => {
    it('shows the days 29-31 hint only for a numbered day from the 29th', () => {
        const rule = (monthDay: number | 'last') => ({ freq: 'monthly' as const, interval: 1, weekdays: [], monthDay });
        expect(showsShortMonthHint(rule(28))).toBe(false);
        expect(showsShortMonthHint(rule(29))).toBe(true);
        expect(showsShortMonthHint(rule(31))).toBe(true);
        expect(showsShortMonthHint(rule('last'))).toBe(false);
    });

    it('says day, days, week, weeks beside the interval', () => {
        const one = model(defaultSchedule('2026-12-24')).m;
        expect(one.intervalUnit).toBe('month');
        const two = model({ ...defaultSchedule('2026-12-24'), recurrence: { freq: 'weekly', interval: 2, weekdays: ['TH'], monthDay: 1 } }).m;
        expect(two.intervalUnit).toBe('weeks');
    });

    it('ends the preview with the start and end dates', () => {
        const value = { ...defaultSchedule('2026-12-24'), endDate: '2027-12-24' };
        expect(schedulePreview(value)).toMatch(/· from 2026-12-24, until 2027-12-24$/);
        expect(schedulePreview({ ...value, endDate: null })).toMatch(/· from 2026-12-24$/);
    });
});
