import { describe, expect, it } from 'vitest';
import type { SecuritySummary } from '@/lib/types';
import {
    createSecurityRowLabel,
    holdingsFirst,
    rankSecurities,
    securityLabel,
} from './securityRanking';

/** How the investment editor lists securities. Every name is synthetic. */

const security = (id: string, ticker: string | null, name: string): SecuritySummary => ({
    id, ticker, name, cusip: null, assetClass: null, exchange: null, isActive: true,
    totalQuantity: 0, latestPrice: null, latestPriceAsOf: null, priceCurrencyCode: 'USD',
    shareDecimals: 12,
} as SecuritySummary);

const SECURITIES = [
    security('s1', 'AAA', 'Alpha Fund'),
    security('s2', 'BBB', 'Beta Fund'),
    security('s3', null, 'Cash Sweep'),
    security('s4', 'DDD', 'Delta Index'),
];

const ids = (list: readonly SecuritySummary[]) => list.map((s) => s.id);

describe('securityLabel', () => {
    it('reads TICKER · Name with a ticker, and just the name without one', () => {
        expect(securityLabel(SECURITIES[0]!)).toBe('AAA · Alpha Fund');
        expect(securityLabel(SECURITIES[2]!)).toBe('Cash Sweep');
        expect(securityLabel({ ticker: '', name: 'Blank Ticker' })).toBe('Blank Ticker');
    });
});

describe('holdingsFirst', () => {
    it('is absent without a holding, so there is no partition and no divider', () => {
        expect(holdingsFirst(undefined)).toBeUndefined();
        expect(holdingsFirst(new Set())).toBeUndefined();
    });

    it('picks out the securities the account holds', () => {
        const held = holdingsFirst(new Set(['s2']))!;
        expect(held(SECURITIES[1]!)).toBe(true);
        expect(held(SECURITIES[0]!)).toBe(false);
    });
});

describe('createSecurityRowLabel', () => {
    it('names the typed text', () => {
        expect(createSecurityRowLabel('ZZZ')).toBe('+ Create new security "ZZZ"');
    });
});

describe('rankSecurities', () => {
    it('lists the whole catalog for an empty query, in catalog order, with no create row', () => {
        const ranked = rankSecurities({ securities: SECURITIES, query: '' });

        expect(ids(ranked.items)).toEqual(['s1', 's2', 's3', 's4']);
        expect(ranked.dividerIndex).toBe(-1);
        expect(ranked.createQuery).toBeNull();
    });

    it('puts what the account holds first, then a divider, then the rest', () => {
        const ranked = rankSecurities({
            securities: SECURITIES, query: '', holdingsSecurityIds: new Set(['s4', 's2']),
        });

        expect(ids(ranked.items)).toEqual(['s2', 's4', 's1', 's3']);
        expect(ranked.dividerIndex).toBe(2);
    });

    it('matches on the label, so a ticker or a name finds it, case-blind', () => {
        expect(ids(rankSecurities({ securities: SECURITIES, query: 'bbb' }).items)).toEqual(['s2']);
        expect(ids(rankSecurities({ securities: SECURITIES, query: 'FUND' }).items)).toEqual(['s1', 's2']);
        expect(ids(rankSecurities({ securities: SECURITIES, query: 'aaa · alpha' }).items)).toEqual(['s1']);
    });

    it('does not cap the rows: every match shows, held ones first', () => {
        const many = Array.from({ length: 40 }, (_, i) => security(`m${i}`, `T${i}`, `Fund ${i}`));
        const ranked = rankSecurities({
            securities: many, query: 'fund', holdingsSecurityIds: new Set(['m39']),
        });

        expect(ranked.items).toHaveLength(40);
        expect(ranked.items[0]!.id).toBe('m39');
        expect(ranked.dividerIndex).toBe(1);
    });

    it('offers to create with the trimmed typed text, matches or not', () => {
        expect(rankSecurities({ securities: SECURITIES, query: '  ZZZ ' }).createQuery).toBe('ZZZ');
        expect(rankSecurities({ securities: SECURITIES, query: 'fund' }).createQuery).toBe('fund');
        expect(rankSecurities({ securities: SECURITIES, query: '   ' }).createQuery).toBeNull();
    });

    it('lists nothing but the create row for text that matches nothing', () => {
        const ranked = rankSecurities({ securities: SECURITIES, query: 'qqq' });

        expect(ranked.items).toEqual([]);
        expect(ranked.createQuery).toBe('qqq');
    });
});
