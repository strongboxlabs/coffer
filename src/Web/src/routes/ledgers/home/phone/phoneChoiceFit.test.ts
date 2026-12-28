import { describe, expect, it } from 'vitest';

import { CATALOG } from '../dashboardCatalog';
import { fitsSegmentedBar, SEGMENTED_BAR_PX } from './phoneChoiceFit';

// Which choice settings the phone draws as the touch bar and which as a picker row and a sheet. The
// bar never wraps, so a list whose labels do not fit one row of the narrowest phone is a sheet.

const option = (label: string) => ({ label });

describe('fitsSegmentedBar', () => {
    it('is a 360px phone less the page\'s and the panel\'s padding', () => {
        expect(SEGMENTED_BAR_PX).toBe(296);
    });

    it('fits short lists: numbers, two words, three short labels', () => {
        expect(fitsSegmentedBar(['6', '12', '24'].map(option))).toBe(true);
        expect(fitsSegmentedBar(['5', '8', '12', '20'].map(option))).toBe(true);
        expect(fitsSegmentedBar(['3 months', '6 months', '12 months'].map(option))).toBe(true);
        expect(fitsSegmentedBar(['Chosen order', 'Most over'].map(option))).toBe(true);
    });

    it('does not fit five options, or three long labels', () => {
        expect(fitsSegmentedBar(['Asset class', 'Region', 'Vehicle', 'Account', 'Off'].map(option))).toBe(false);
        expect(fitsSegmentedBar(['Year to date', '1 year', 'Since inception'].map(option))).toBe(false);
    });

    it('draws exactly Investments\' two settings as sheets, and every other choice in the catalog as the bar', () => {
        const sheets = CATALOG.flatMap((entry) => Object.entries(entry.settings).flatMap(([name, spec]) =>
            spec.kind === 'choice' && !fitsSegmentedBar(spec.options) ? [`${entry.key}.${name}`] : []));
        expect(sheets).toEqual(['investments.allocation', 'investments.returnWindow']);
    });
});
