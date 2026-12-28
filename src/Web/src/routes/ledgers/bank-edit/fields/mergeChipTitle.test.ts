import { describe, expect, it } from 'vitest';

import { mergeChipTitle } from './mergeChipTitle';

// The merge chip's tooltip names how to cancel by the input in use: a click on a desktop, a
// tap on a phone (ADR-0134 divergence 16). Everything else in it is the same sentence. Every
// date is synthetic.

describe('mergeChipTitle', () => {
    it('reads "Click again to cancel." unless told the input is a tap', () => {
        expect(mergeChipTitle('2026-01-05', 'manual'))
            .toBe('Folds this feed row into your manual row of 2026-01-05, which is kept as you entered it. Click again to cancel.');
        expect(mergeChipTitle('2026-01-05', 'online_import'))
            .toBe('Folds this feed row into the imported row of 2026-01-05, which is kept as it is. Click again to cancel.');
        expect(mergeChipTitle('2026-01-05', 'manual', 'click')).toBe(mergeChipTitle('2026-01-05', 'manual'));
    });

    it('reads "Tap again to cancel." for a tap, in the same sentence otherwise', () => {
        expect(mergeChipTitle('2026-01-05', 'manual', 'tap'))
            .toBe('Folds this feed row into your manual row of 2026-01-05, which is kept as you entered it. Tap again to cancel.');
        expect(mergeChipTitle('2026-01-05', 'file_import', 'tap'))
            .toBe('Folds this feed row into the imported row of 2026-01-05, which is kept as it is. Tap again to cancel.');
    });
});
