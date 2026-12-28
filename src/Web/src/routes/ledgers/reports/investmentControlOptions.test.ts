import { describe, expect, it } from 'vitest';

import * as options from './investmentControlOptions';

// The option lists the investment reports' controls share (ADR-0118 D10).

describe('investmentControlOptions', () => {
    it('lists the periods Returns and Holdings performance offer: Month, Quarter, Year, in that order', () => {
        expect([...options.PERFORMANCE_INTERVALS]).toEqual(['Month', 'Quarter', 'Year']);
    });

    it('lists the Returns report\'s views, Chart then Table, and its measures, Index then Gain', () => {
        expect(options.RETURNS_VIEW_OPTIONS).toEqual([
            { value: 'chart', label: 'Chart' },
            { value: 'table', label: 'Table' },
        ]);
        expect(options.RETURNS_SHOW_OPTIONS).toEqual([
            { value: 'index', label: 'Index' },
            { value: 'gain', label: 'Gain' },
        ]);
    });

    it('exports nothing else: the Allocation and Income views read the report-wide VIEW_OPTIONS', () => {
        expect(Object.keys(options).sort()).toEqual(['PERFORMANCE_INTERVALS', 'RETURNS_SHOW_OPTIONS', 'RETURNS_VIEW_OPTIONS']);
    });
});
