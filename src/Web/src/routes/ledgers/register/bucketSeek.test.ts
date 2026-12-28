import { describe, expect, it } from 'vitest';

import type { IndexBucketDto } from '@/lib/types/register';

import {
    JUMP_NO_TRANSACTIONS_NEAR,
    JUMP_PICK_A_DATE,
    bucketIndexAtOffset,
    findNearestBucket,
    formatYearMonthLong,
    resolveJumpTarget,
    yearMonthToAbsoluteMonths,
} from './bucketSeek';

const bucket = (yearMonth: string): IndexBucketDto => ({ yearMonth, count: 1, sampleHeaderId: `h-${yearMonth}` });

// Months with activity, newest first as the register's rail holds them.
const BUCKETS = ['2026-05', '2026-03', '2025-12', '2024-01'].map(bucket);

describe('resolveJumpTarget', () => {
    it('refuses with Pick a date when no date is given', () => {
        expect(resolveJumpTarget('', BUCKETS)).toEqual({ ok: false, message: JUMP_PICK_A_DATE });
        expect(JUMP_PICK_A_DATE).toBe('Pick a date.');
    });

    it('refuses with No transactions near that date when the register has no months', () => {
        expect(resolveJumpTarget('2026-03-15', [])).toEqual({ ok: false, message: JUMP_NO_TRANSACTIONS_NEAR });
        expect(JUMP_NO_TRANSACTIONS_NEAR).toBe('No transactions near that date.');
    });

    it('lands on the month of the date, whatever the day', () => {
        for (const day of ['2026-03-01', '2026-03-15', '2026-03-31']) {
            expect(resolveJumpTarget(day, BUCKETS)).toEqual({ ok: true, bucket: bucket('2026-03') });
        }
    });

    it('lands on the nearest month with activity when the month has none', () => {
        expect(resolveJumpTarget('2026-02-10', BUCKETS)).toMatchObject({ ok: true, bucket: { yearMonth: '2026-03' } });
        expect(resolveJumpTarget('2030-01-01', BUCKETS)).toMatchObject({ ok: true, bucket: { yearMonth: '2026-05' } });
        expect(resolveJumpTarget('2000-01-01', BUCKETS)).toMatchObject({ ok: true, bucket: { yearMonth: '2024-01' } });
    });

    it('answers the bucket to seek to by its sample header', () => {
        const jump = resolveJumpTarget('2025-12-20', BUCKETS);

        expect(jump.ok && jump.bucket.sampleHeaderId).toBe('h-2025-12');
    });
});

describe('findNearestBucket', () => {
    it('is null only for an empty list', () => {
        expect(findNearestBucket([], '2026-03')).toBeNull();
        expect(findNearestBucket([bucket('2026-03')], '1999-01')).toEqual(bucket('2026-03'));
    });

    it('prefers an exact month over a nearer-looking one', () => {
        expect(findNearestBucket(BUCKETS, '2025-12')).toEqual(bucket('2025-12'));
    });

    it('measures the distance in months across a year boundary', () => {
        // 2026-01 is one month from 2025-12 and two from 2026-03.
        expect(findNearestBucket(BUCKETS, '2026-01')).toEqual(bucket('2025-12'));
    });

    it('takes the first of two equally near months', () => {
        // 2026-04 is one month from both 2026-05 and 2026-03; the list's first wins.
        expect(findNearestBucket(BUCKETS, '2026-04')).toEqual(bucket('2026-05'));
    });

    it('falls back to the first bucket for a target that is not a year-month', () => {
        expect(findNearestBucket(BUCKETS, 'nonsense')).toEqual(bucket('2026-05'));
    });
});

describe('yearMonthToAbsoluteMonths', () => {
    it('counts months since year zero, January being the first', () => {
        expect(yearMonthToAbsoluteMonths('2026-01')).toBe(2026 * 12);
        expect(yearMonthToAbsoluteMonths('2025-12')! + 1).toBe(yearMonthToAbsoluteMonths('2026-01'));
    });

    it('is null for text that is not a year-month', () => {
        expect(yearMonthToAbsoluteMonths('nonsense')).toBeNull();
        expect(yearMonthToAbsoluteMonths('2026')).toBeNull();
    });
});

describe('bucketIndexAtOffset', () => {
    // A 400px track of four months: each owns 100px.
    it('maps a pointer offset to the month whose share of the track holds it', () => {
        expect(bucketIndexAtOffset(0, 400, 4)).toBe(0);
        expect(bucketIndexAtOffset(99, 400, 4)).toBe(0);
        expect(bucketIndexAtOffset(100, 400, 4)).toBe(1);
        expect(bucketIndexAtOffset(399, 400, 4)).toBe(3);
    });

    it('holds an offset past either end to the first or last month', () => {
        expect(bucketIndexAtOffset(-50, 400, 4)).toBe(0);
        expect(bucketIndexAtOffset(10_000, 400, 4)).toBe(3);
    });

    it('answers the first month when the track has no height or there are no months', () => {
        expect(bucketIndexAtOffset(50, 0, 4)).toBe(0);
        expect(bucketIndexAtOffset(50, 400, 0)).toBe(0);
    });
});

describe('formatYearMonthLong', () => {
    it('prints a year-month as the short month and the year', () => {
        const printed = formatYearMonthLong('2024-03');

        expect(printed).toContain('2024');
        expect(printed).toBe(new Date(2024, 2, 1).toLocaleString(undefined, { month: 'short', year: 'numeric' }));
    });

    it('returns a value that is not a year-month as it came', () => {
        expect(formatYearMonthLong('nonsense')).toBe('nonsense');
    });
});
