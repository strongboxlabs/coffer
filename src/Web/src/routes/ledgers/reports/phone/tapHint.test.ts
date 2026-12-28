import { describe, expect, it } from 'vitest';

import { HOLDINGS_HINT } from '../allocation/AllocationChart';
import { BALANCES_HINT } from '../netWorth/NetWorthTable';
import { LOTS_HINT } from '../portfolio/PortfolioTable';
import { DRILL_HINT } from '../reportDrill';
import { tapHint } from './tapHint';

/** The desktop's "Click for ..." hints as a touch screen says them: only the verb changes. */

describe('tapHint', () => {
    it.each([
        [DRILL_HINT, 'Tap for transactions'],
        [HOLDINGS_HINT, 'Tap for holdings'],
        [BALANCES_HINT, 'Tap for balances'],
        [LOTS_HINT, 'Tap for lots'],
        // The gains table's own constant is not exported; its words are the desktop's.
        ['Click for sales', 'Tap for sales'],
    ])('%s is %s', (hint, said) => {
        expect(tapHint(hint)).toBe(said);
    });

    it('leaves a hint that does not begin with Click as it is, and changes only the first word', () => {
        expect(tapHint('Open the lots')).toBe('Open the lots');
        expect(tapHint('Click for lots, then Click again')).toBe('Tap for lots, then Click again');
        expect(tapHint('Clicked')).toBe('Clicked');
    });
});
