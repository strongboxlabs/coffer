import { describe, expect, it } from 'vitest';

import { ACTION_LAYOUTS } from './actionLayout';
import { feeHint, sharesSignHint } from './fieldHints';
import type { LedgerInvestmentAction } from '@/lib/types';

describe('sharesSignHint', () => {
    it.each<[LedgerInvestmentAction, string]>([
        ['buy', 'positive (shares acquired)'],
        ['buyx', 'positive (shares acquired)'],
        ['dividend_reinvest', 'positive (shares acquired)'],
        ['sell', 'negative (shares disposed)'],
        ['sellx', 'negative (shares disposed)'],
        ['transfer_shares', 'positive (shares moved)'],
    ])('says %s is %s', (action, hint) => {
        expect(sharesSignHint(action)).toBe(hint);
    });

    it('says nothing for an action whose Shares field is hidden', () => {
        const hidden = (Object.keys(ACTION_LAYOUTS) as LedgerInvestmentAction[])
            .filter((a) => !ACTION_LAYOUTS[a].includes('shares'));
        expect(hidden.length).toBeGreaterThan(0);
        for (const action of hidden) expect(sharesSignHint(action)).toBeNull();
    });
});

describe('feeHint', () => {
    it('says a trade commission is added to the lot\'s cost basis', () => {
        expect(feeHint(true)).toBe('Will be added to the lot’s cost basis.');
    });

    it('says any other fee is an expense that leaves the basis at the share price', () => {
        expect(feeHint(false)).toBe('Booked as an expense; cost basis uses share price only.');
    });
});
