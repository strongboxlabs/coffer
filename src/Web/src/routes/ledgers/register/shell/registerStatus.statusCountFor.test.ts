import { describe, expect, it } from 'vitest';

import type { RegisterStatusCounts } from '@/lib/api/register';

import { REGISTER_STATUS_VIEWS, statusCountFor, type StatusFilter } from './registerStatus';

// Distinct counts, so a view read off the wrong field cannot pass.
const COUNTS: RegisterStatusCounts = {
    all: 100, cleared: 11, uncleared: 22, reconciling: 33, scheduled: 44, needsReview: 55, hidden: 66,
};

const EXPECTED: Record<StatusFilter, number> = {
    all: 100, cleared: 11, uncleared: 22, reconciling: 33, scheduled: 44, needs_review: 55, hidden: 66,
};

describe('statusCountFor', () => {
    it.each(REGISTER_STATUS_VIEWS.map((v) => [v.value] as [StatusFilter]))('reads %s off its own count', (view) => {
        expect(statusCountFor(COUNTS, view)).toBe(EXPECTED[view]);
    });

    it('is null for every view while the counts are loading, so the badge hides', () => {
        for (const v of REGISTER_STATUS_VIEWS) expect(statusCountFor(null, v.value)).toBeNull();
    });

    it('keeps a zero count, which is a count', () => {
        expect(statusCountFor({ ...COUNTS, hidden: 0 }, 'hidden')).toBe(0);
    });

    it('is null for a view it does not know', () => {
        expect(statusCountFor(COUNTS, 'archived' as StatusFilter)).toBeNull();
    });
});
