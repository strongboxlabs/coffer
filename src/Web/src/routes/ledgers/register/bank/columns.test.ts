import { describe, expect, it } from 'vitest';

import { formatLedgerDate } from '@/lib/dates';
import { taxDateSubLabel } from './columns';

// The register's tax-date sub-label shows the tax date AS ENTERED. The row
// carries the stored value only: null is "not entered" and draws nothing, and
// any entered value draws, one on the posted day included.
describe('taxDateSubLabel', () => {
    it('draws nothing when no tax date was entered', () => {
        expect(taxDateSubLabel({ transactedAt: null })).toBeNull();
        expect(taxDateSubLabel({})).toBeNull();
    });

    it('draws an entered tax date on the posted day', () => {
        expect(taxDateSubLabel({ transactedAt: '2026-01-02T00:00:00.000Z' }))
            .toBe(formatLedgerDate('2026-01-02T00:00:00.000Z'));
    });

    it('draws an entered tax date on another day', () => {
        expect(taxDateSubLabel({ transactedAt: '2025-12-29T00:00:00.000Z' }))
            .toBe(formatLedgerDate('2025-12-29T00:00:00.000Z'));
    });
});
