import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { ShapeCurrency } from '@/lib/boundaryTestFixtures';
import type { MergeCandidateDto } from '@/lib/types';

import { mergeCandidateSpans } from '../investment-edit/mergeCandidateSpans';
import { bankMergeCandidateParts, mergeCandidateAmount } from './bankMergeCandidateParts';

/**
 * The phone's bank merge card, as text. A candidate has no figure of its own, so the amount
 * is the edited row's stored posting sum on an account's register and none on a category's.
 * Every name and figure is synthetic.
 */

const PATHS = new Map([['cat-1', 'Food/Groceries'], ['acc-2', 'Savings A']]);

const candidate = (over: Partial<MergeCandidateDto> = {}): MergeCandidateDto => ({
    headerId: 'h-1',
    version: 3,
    payee: 'Payee 1',
    postedAt: '2026-12-03T00:00:00Z',
    origin: 'manual',
    postings: [{ counterpartyAccountId: 'cat-1', counterpartyAccountName: 'Groceries' }],
    ...over,
});

describe('mergeCandidateAmount', () => {
    it('is the stored postings\' exact sum on an account register', () => {
        expect(mergeCandidateAmount([{ amount: -100 }], false)).toBe(-100);
        // These two do not add exactly as doubles: the card prints the decimal sum.
        expect(mergeCandidateAmount([{ amount: 0.1 }, { amount: 0.2 }], false)).toBe(0.3);
    });

    it('sums a 25-line split exactly', () => {
        const lines = Array.from({ length: 25 }, () => ({ amount: -0.1 }));
        expect(mergeCandidateAmount(lines, false)).toBe(-2.5);
    });

    it('is none on a category register, for a new transaction and for no postings', () => {
        expect(mergeCandidateAmount([{ amount: -100 }], true)).toBeNull();
        expect(mergeCandidateAmount(null, false)).toBeNull();
        expect(mergeCandidateAmount([], false)).toBeNull();
    });
});

describe('bankMergeCandidateParts', () => {
    it('reads like the candidate\'s register row: date, payee, the counterparty\'s full path', () => {
        const parts = bankMergeCandidateParts(candidate(), PATHS, -1800, 'USD');
        expect(parts).toMatchObject({
            dateLabel: '2026-12-03',
            payeeLabel: 'Payee 1',
            counterparty: 'Food/Groceries',
            actionLabel: null,
            ticker: null,
            sharesLabel: null,
            amount: -1800,
        });
    });

    it('falls back to the candidate\'s own name for a path the map lacks', () => {
        const parts = bankMergeCandidateParts(
            candidate({ postings: [{ counterpartyAccountId: 'gone', counterpartyAccountName: 'Groceries' }] }),
            PATHS, -1800, 'USD');
        expect(parts.counterparty).toBe('Groceries');
    });

    it('says "(no payee)" as the desktop chip does, and counts the lines of a split', () => {
        const parts = bankMergeCandidateParts(candidate({
            payee: null,
            postings: [
                { counterpartyAccountId: 'cat-1', counterpartyAccountName: 'Groceries' },
                { counterpartyAccountId: 'acc-2', counterpartyAccountName: 'Savings A' },
                { counterpartyAccountId: 'cat-1', counterpartyAccountName: 'Groceries' },
            ],
        }), PATHS, -1800, 'USD');
        expect(parts.payeeLabel).toBe('(no payee)');
        expect(parts.counterparty).toBe('3 splits');
    });

    it('carries the survivor sentence, with the verb of how the card is pressed (ADR-0134 divergence 16)', () => {
        const manual = bankMergeCandidateParts(candidate(), PATHS, null, 'USD', 'tap');
        expect(manual.title).toBe(
            'Folds this feed row into your manual row of 2026-12-03, which is kept as you entered it. Tap again to cancel.');
        const imported = bankMergeCandidateParts(candidate({ origin: 'online_import' }), PATHS, null, 'USD', 'tap');
        expect(imported.title).toBe(
            'Folds this feed row into the imported row of 2026-12-03, which is kept as it is. Tap again to cancel.');
        expect(bankMergeCandidateParts(candidate(), PATHS, null, 'USD').title).toMatch(/Click again to cancel\.$/);
    });

    it('draws no amount where there is none (a category register)', () => {
        const parts = bankMergeCandidateParts(candidate(), PATHS, null, 'USD');
        expect(parts.amountLabel).toBeNull();
        expect(mergeCandidateSpans(parts).map((s) => s.key)).toEqual(['date', 'payee', 'arrow', 'counterparty']);
    });

    // The boundary matrix's money dimension: the figure at the currency's places (0, 2, 3).
    const AMOUNTS: ReadonlyArray<[string, ShapeCurrency, number, RegExp]> = [
        ['typical', 'JPY', -1800, /^-.*1,800$/],
        ['typical', 'USD', -1800, /^-.*1,800\.00$/],
        ['typical', 'KWD', -1800, /^-.*1,800\.000$/],
        ['large-fractional', 'JPY', -1000000, /^-.*1,000,000$/],
        ['large-fractional', 'USD', -999999.99, /^-.*999,999\.99$/],
        ['large-fractional', 'KWD', -999999.991, /^-.*999,999\.991$/],
    ];
    it.each(AMOUNTS)('prints %s %s as a signed figure at the currency\'s places, and draws its span', (_n, currency, amount, shown) => {
        const parts = bankMergeCandidateParts(candidate(), PATHS, amount, currency);
        expect(parts.amountLabel).toMatch(shown);
        const spans = mergeCandidateSpans(parts);
        expect(spans.map((s) => s.key)).toEqual(['date', 'payee', 'arrow', 'counterparty', 'amount']);
        const html = renderToStaticMarkup(<>{spans.map((s) => s.node)}</>);
        expect(html).toContain('font-mono');
        expect(html).toContain('Food/Groceries');
    });

    it('rounds a figure finer than the currency for display only (12.345 USD, 1234.5 JPY, 1.2345 KWD)', () => {
        expect(bankMergeCandidateParts(candidate(), PATHS, 12.345, 'USD').amountLabel).toMatch(/12\.35$/);
        expect(bankMergeCandidateParts(candidate(), PATHS, 1234.5, 'JPY').amountLabel).toMatch(/1,235$/);
        expect(bankMergeCandidateParts(candidate(), PATHS, 1.2345, 'KWD').amountLabel).toMatch(/1\.235$/);
    });
});
