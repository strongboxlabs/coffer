import { describe, expect, it } from 'vitest';

import type { SimilarPayeeDto } from '@/lib/types';
import { similarChipParts } from './similarChipParts';

const suggestion = (over: Partial<SimilarPayeeDto> = {}): SimilarPayeeDto => ({
    payee: 'Stock A dividend', counterpartyAccountId: 'cat-1', counterpartyAccountName: 'Dividends',
    useCount: 1, ...over,
} as SimilarPayeeDto);

const PATHS = new Map([['cat-1', 'Income/Dividends']]);

describe('a Similar chip', () => {
    it('names the payee and the account it applies with it, by path', () => {
        expect(similarChipParts(suggestion(), PATHS, true)).toEqual({
            payee: 'Stock A dividend',
            counterparty: 'Income/Dividends',
            countLabel: null,
            title: 'Apply payee "Stock A dividend" → "Income/Dividends" (used 1×)',
        });
    });

    it('falls back to the account\'s name when its path is unknown', () => {
        expect(similarChipParts(suggestion(), new Map(), true).counterparty).toBe('Dividends');
    });

    it('leaves the account off when the caller cannot apply it, and the tooltip says so', () => {
        expect(similarChipParts(suggestion({ useCount: 4 }), PATHS, false)).toEqual({
            payee: 'Stock A dividend',
            counterparty: null,
            countLabel: '×4',
            title: 'Apply payee "Stock A dividend" (used 4×)',
        });
    });

    it('prints the count only when the pair was used more than once', () => {
        expect(similarChipParts(suggestion({ useCount: 1 }), PATHS, true).countLabel).toBeNull();
        expect(similarChipParts(suggestion({ useCount: 2 }), PATHS, true).countLabel).toBe('×2');
    });
});
