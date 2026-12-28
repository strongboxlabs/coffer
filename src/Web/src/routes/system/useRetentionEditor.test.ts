import { describe, expect, it } from 'vitest';

import { RETENTION_MAX, RETENTION_MIN, retentionFromInput } from './useRetentionEditor';

// What a typed retention value becomes (ADR-0074): whole, never under the tier's minimum, and the
// upper bound is the server's to refuse in its own words, so a value past it is kept as typed.

describe('retentionFromInput', () => {
    it.each([
        ['0', RETENTION_MIN.daily, 1],
        ['0', RETENTION_MIN.weekly, 0],
        ['0', RETENTION_MIN.monthly, 0],
        ['1', RETENTION_MIN.daily, 1],
        ['7', RETENTION_MIN.daily, 7],
        [String(RETENTION_MAX), RETENTION_MIN.daily, 3650],
        [String(RETENTION_MAX + 1), RETENTION_MIN.daily, 3651],
        ['-5', RETENTION_MIN.daily, 1],
        ['-5', RETENTION_MIN.weekly, 0],
        ['2.9', RETENTION_MIN.daily, 2],
        ['', RETENTION_MIN.daily, 1],
        ['', RETENTION_MIN.weekly, 0],
        ['abc', RETENTION_MIN.daily, 1],
        ['abc', RETENTION_MIN.monthly, 0],
    ])('%j with a minimum of %i is %i', (text, min, expected) => {
        expect(retentionFromInput(text, min)).toBe(expected);
    });

    it('keeps the bounds the server enforces', () => {
        expect(RETENTION_MAX).toBe(3650);
        expect(RETENTION_MIN).toEqual({ daily: 1, weekly: 0, monthly: 0 });
    });
});
