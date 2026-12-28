import { describe, expect, it } from 'vitest';

import { securityCreatePrefill } from './securityCreatePrefill';

describe('what "Add security" opens with', () => {
    it.each([['a', 'A'], ['fnd', 'FND'], ['Brk.B', 'BRK.B'], ['ABCDE', 'ABCDE']])(
        'takes %s, one to five letters or dots, as the ticker, upper-cased', (query, ticker) => {
            expect(securityCreatePrefill(query)).toEqual({ initialTicker: ticker, initialName: undefined });
        },
    );

    it.each(['Broad Market Index Fund', 'ABCDEF', 'fund a', 'FND1', '529', 'a-b'])(
        'takes %s as the name', (query) => {
            expect(securityCreatePrefill(query)).toEqual({ initialTicker: undefined, initialName: query });
        },
    );

    it('leaves the name empty, and no ticker, for no text', () => {
        expect(securityCreatePrefill('')).toEqual({ initialTicker: undefined, initialName: '' });
    });
});
