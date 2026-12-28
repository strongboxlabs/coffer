import { describe, expect, it } from 'vitest';

import { LARGE_FRACTIONAL, TYPICAL, type BoundaryPosition, type ShapeCurrency } from '@/lib/boundaryTestFixtures';
import type { InvestmentMergeCandidate } from '@/lib/types';
import { mergeCandidateParts } from './mergeCandidateParts';

const PATHS = new Map([['acct-savings', 'Assets/Savings']]);

const candidate = (over: Partial<InvestmentMergeCandidate>): InvestmentMergeCandidate => ({
    headerId: 'h', version: 3, postedAt: '2026-12-18T00:00:00Z', dayDelta: 0, action: 'buy', derivedAction: null,
    securityTicker: 'AAA', shares: null, unitPrice: null, amount: 0, payee: 'Stock A', counterpartyAccountId: null,
    counterpartyAccountName: null, origin: 'online_import', ...over,
});

const plain = (s: string) => s.replace(/\u00a0/g, ' ');

describe('a merge candidate\'s chip, over the boundary matrix', () => {
    const CASES: ReadonlyArray<[BoundaryPosition, ShapeCurrency, number, string, string]> = [
        [TYPICAL, 'JPY', -1800, '10 sh', '-¥1,800'],
        [TYPICAL, 'USD', -1800, '10 sh', '-$1,800.00'],
        [TYPICAL, 'KWD', -1800, '10 sh', '-KWD 1,800.000'],
        [LARGE_FRACTIONAL, 'JPY', -1000000, '123,456.789012 sh', '-¥1,000,000'],
        [LARGE_FRACTIONAL, 'USD', -999999.99, '123,456.789012 sh', '-$999,999.99'],
        [LARGE_FRACTIONAL, 'KWD', -999999.991, '123,456.789012 sh', '-KWD 999,999.991'],
    ];

    it.each(CASES)('%o in %s prints shares unsigned and the amount signed', (p, currency, amount, shares, text) => {
        const parts = mergeCandidateParts(
            candidate({ shares: -Number(p.quantity), unitPrice: Number(p.buyPrice), amount, action: 'sell' }),
            PATHS, currency);
        expect(parts.sharesLabel).toBe(shares);
        expect(plain(parts.amountLabel)).toBe(text);
        expect(parts.actionLabel).toBe('Sell');
    });
});

describe('the rest of the chip', () => {
    it('reads like the register row: the day, the action, the payee, the ticker', () => {
        expect(mergeCandidateParts(candidate({ shares: 2.5, amount: 120 }), PATHS, 'USD')).toEqual({
            dateLabel: '2026-12-18', actionLabel: 'Buy', payeeLabel: 'Stock A', counterparty: null,
            ticker: 'AAA', sharesLabel: '2.5 sh', amountLabel: '$120.00',
            title: 'Folds this feed row into the imported row of 2026-12-18, which is kept as it is. Click again to cancel.',
        });
    });

    it('names the row a merge keeps: a manual candidate as entered', () => {
        expect(mergeCandidateParts(candidate({ origin: 'manual' }), PATHS, 'USD').title).toBe(
            'Folds this feed row into your manual row of 2026-12-18, which is kept as you entered it. Click again to cancel.');
    });

    it('words the tooltip for a tap on request, and for a click otherwise (ADR-0134 divergence 16)', () => {
        expect(mergeCandidateParts(candidate({}), PATHS, 'USD', 'tap').title).toBe(
            'Folds this feed row into the imported row of 2026-12-18, which is kept as it is. Tap again to cancel.');
        expect(mergeCandidateParts(candidate({}), PATHS, 'USD', 'click').title).toBe(
            mergeCandidateParts(candidate({}), PATHS, 'USD').title);
    });

    it('prefers a derived action (a cash transfer reads Xfr)', () => {
        const parts = mergeCandidateParts(candidate({ action: null, derivedAction: 'transfer' }), PATHS, 'USD');
        expect(parts.actionLabel).toBe('Xfr');
    });

    it('has no action word for a candidate with neither', () => {
        expect(mergeCandidateParts(candidate({ action: null }), PATHS, 'USD').actionLabel).toBeNull();
    });

    it('names a cash transfer\'s other account by its path, and a missing payee as "(no payee)"', () => {
        const parts = mergeCandidateParts(
            candidate({ payee: null, counterpartyAccountId: 'acct-savings', counterpartyAccountName: 'Savings' }),
            PATHS, 'USD');
        expect(parts.counterparty).toBe('Assets/Savings');
        expect(parts.payeeLabel).toBe('(no payee)');
    });

    it('falls back to the account\'s name when its path is unknown', () => {
        const parts = mergeCandidateParts(
            candidate({ counterpartyAccountId: 'unknown', counterpartyAccountName: 'Savings' }), PATHS, 'USD');
        expect(parts.counterparty).toBe('Savings');
    });

    it('has no payee and no counterparty part when the candidate has neither', () => {
        const parts = mergeCandidateParts(candidate({ payee: null }), PATHS, 'USD');
        expect(parts.payeeLabel).toBeNull();
        expect(parts.counterparty).toBeNull();
    });

    it('has no ticker or shares part when the candidate has none', () => {
        const parts = mergeCandidateParts(candidate({ securityTicker: null, shares: null }), PATHS, 'USD');
        expect(parts.ticker).toBeNull();
        expect(parts.sharesLabel).toBeNull();
    });

    it('cuts the day from the posted instant without a zone shift', () => {
        expect(mergeCandidateParts(candidate({ postedAt: '2026-12-31T23:59:59Z' }), PATHS, 'USD').dateLabel)
            .toBe('2026-12-31');
    });
});
