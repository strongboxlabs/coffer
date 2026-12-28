import { describe, expect, it } from 'vitest';

import { LARGE_FRACTIONAL, TYPICAL, type BoundaryPosition, type ShapeCurrency } from '@/lib/boundaryTestFixtures';
import { sumAmounts } from '@/lib/money';

import { bankMergeCandidateParts } from './bankMergeCandidateParts';
import { bankSummary, signedFigureText, type BankSummaryContext } from './bankSummary';

/**
 * The phone footer's summary for a bank transaction: the payee over the counterparty's full
 * path, and a signed figure. Every name and figure is synthetic.
 */

const PATHS: Record<string, string> = {
    'cat-1': 'Food/Groceries',
    'acc-2': 'Savings A',
};

const ctx = (over: Partial<BankSummaryContext> = {}): BankSummaryContext => ({
    payee: 'Payee 1',
    postings: [{ counterpartyId: 'cat-1', amount: '-123.45' }],
    total: { amount: -123.45, currency: 'USD' },
    counterpartyKind: 'category',
    pathOf: (id) => PATHS[id] ?? null,
    fold: null,
    ...over,
});

describe('signedFigureText', () => {
    it('prints the register\'s digits and minus without the currency symbol', () => {
        expect(signedFigureText(-123.45, 'USD')).toBe('-123.45');
        expect(signedFigureText(123.45, 'USD')).toBe('123.45');
        expect(signedFigureText(-1800, 'JPY')).toBe('-1,800');
        expect(signedFigureText(-1800, 'KWD')).toBe('-1,800.000');
        expect(signedFigureText(1234.5, 'KWD')).toBe('1,234.500');
    });

    it('prints no minus on a zero', () => {
        expect(signedFigureText(-0, 'USD')).toBe('0.00');
    });
});

describe('bankSummary', () => {
    it('is the payee over the full category path, with a red signed figure for money out', () => {
        expect(bankSummary(ctx())).toEqual({
            headline: 'Payee 1',
            detail: 'Food/Groceries',
            figureLabel: 'Amount',
            figure: '-123.45',
            mixed: false,
            figureTone: 'danger',
        });
    });

    it('prints a credit unsigned and plain', () => {
        const s = bankSummary(ctx({ postings: [{ counterpartyId: 'cat-1', amount: '123.45' }], total: { amount: 123.45, currency: 'USD' } }));
        expect(s.figure).toBe('123.45');
        expect(s.figureTone).toBe('default');
    });

    it('names a transfer by its account\'s path', () => {
        expect(bankSummary(ctx({ postings: [{ counterpartyId: 'acc-2', amount: '-50' }] })).detail).toBe('Savings A');
    });

    it('says "N splits" on a split, with the total as its figure', () => {
        const s = bankSummary(ctx({
            postings: [
                { counterpartyId: 'cat-1', amount: '-100' },
                { counterpartyId: 'acc-2', amount: '-23.45' },
                { counterpartyId: null, amount: '' },
            ],
            total: { amount: -123.45, currency: 'USD' },
        }));
        expect(s.detail).toBe('3 splits');
        expect(s.figure).toBe('-123.45');
    });

    it('uses the empty phrases while nothing is picked', () => {
        const blank = bankSummary(ctx({ payee: '   ', postings: [{ counterpartyId: null, amount: '' }], total: { amount: 0, currency: 'USD' } }));
        expect(blank).toMatchObject({ headline: 'No payee', detail: 'No category', figure: null, mixed: false });
        expect(bankSummary(ctx({ counterpartyKind: 'account', postings: [{ counterpartyId: null, amount: '' }], total: { amount: 0, currency: 'USD' } })).detail)
            .toBe('No account');
    });

    it('says "No category" only when none is picked, not when the picked one cannot be resolved yet', () => {
        expect(bankSummary(ctx({ postings: [{ counterpartyId: null, amount: '-1' }] })).detail).toBe('No category');
        // An id is set but the list has not loaded, or the account is hidden or deleted: a neutral
        // placeholder, never "No category" (which reads as nothing picked) and never the id.
        expect(bankSummary(ctx({ postings: [{ counterpartyId: 'gone', amount: '-1' }] })).detail).toBe('Unknown category');
        expect(bankSummary(ctx({ counterpartyKind: 'account', postings: [{ counterpartyId: 'gone', amount: '-1' }] })).detail)
            .toBe('Unknown account');
        expect(bankSummary(ctx({ pathOf: () => null })).detail).toBe('Unknown category');
    });

    it('shows the mixed marker, not a figure, across currencies (a category\'s register)', () => {
        const s = bankSummary(ctx({
            counterpartyKind: 'account',
            postings: [{ counterpartyId: 'acc-2', amount: '-10' }, { counterpartyId: 'acc-3', amount: '-20' }],
            total: { amount: null, currency: 'USD' },
        }));
        expect(s).toMatchObject({ figure: null, mixed: true, detail: '2 splits' });
    });

    it('mutes the figure for an unposted amount, whatever its sign', () => {
        expect(bankSummary(ctx({ muted: true })).figureTone).toBe('muted');
        expect(bankSummary(ctx({ muted: true, postings: [{ counterpartyId: 'cat-1', amount: '' }], total: { amount: 0, currency: 'USD' } })).figureTone).toBe('muted');
    });

    describe('with a merge armed', () => {
        const candidate = {
            headerId: 'h-1', version: 2, payee: 'Payee 2', postedAt: '2026-12-03T00:00:00Z', origin: 'manual',
            postings: [{ counterpartyAccountId: 'cat-1', counterpartyAccountName: 'Groceries' }],
        };

        it('is the fold: its date, the candidate\'s payee and path, and the figure the fold keeps', () => {
            const parts = bankMergeCandidateParts(candidate, new Map(Object.entries(PATHS)), -123.45, 'USD');
            expect(bankSummary(ctx({ fold: parts }))).toEqual({
                headline: 'Fold into 2026-12-03',
                detail: 'Payee 2 · Food/Groceries',
                figureLabel: 'Amount',
                figure: '-123.45',
                mixed: false,
                figureTone: 'danger',
            });
        });

        it('has no figure where the candidate carries none (a category\'s register)', () => {
            const parts = bankMergeCandidateParts(candidate, new Map(Object.entries(PATHS)), null, 'USD');
            expect(bankSummary(ctx({ fold: parts }))).toMatchObject({ figure: null, figureTone: 'default' });
        });
    });

    // The boundary matrix's money dimension, each case's figure at its currency's places.
    const CASES: ReadonlyArray<[BoundaryPosition, ShapeCurrency, number, string]> = [
        [TYPICAL, 'JPY', -1800, '-1,800'],
        [TYPICAL, 'USD', -1800, '-1,800.00'],
        [TYPICAL, 'KWD', -1800, '-1,800.000'],
        [LARGE_FRACTIONAL, 'JPY', -1000000, '-1,000,000'],
        [LARGE_FRACTIONAL, 'USD', -999999.99, '-999,999.99'],
        [LARGE_FRACTIONAL, 'KWD', -999999.991, '-999,999.991'],
    ];
    it.each(CASES.map(([p, c, amount, text]) => [p.name, c, amount, text] as const))(
        'prints %s in %s at the currency\'s places, red',
        (_name, currency, amount, text) => {
            const s = bankSummary(ctx({
                postings: [{ counterpartyId: 'cat-1', amount: String(amount) }],
                total: { amount, currency },
            }));
            expect(s.figure).toBe(text);
            expect(s.figureTone).toBe('danger');
        },
    );

    it('prints a figure finer than its currency at the currency\'s places (12.345 USD, 1234.5 JPY, 1.2345 KWD)', () => {
        const at = (amount: number, currency: string) =>
            bankSummary(ctx({ postings: [{ counterpartyId: 'cat-1', amount: String(amount) }], total: { amount, currency } })).figure;
        expect(at(12.345, 'USD')).toBe('12.35');
        expect(at(1234.5, 'JPY')).toBe('1,235');
        expect(at(1.2345, 'KWD')).toBe('1.235');
    });

    it('prints the exact decimal total of a 25-line split, not the doubles\' drift', () => {
        // 25 equal debit lines and three small credits: the doubles' sum is off by a hair, the decimal sum is exact.
        const lines = [...Array.from({ length: 25 }, () => -0.1), 0.07, 0.07, 0.07];
        const naive = lines.reduce((s, v) => s + v, 0);
        expect(naive).not.toBe(-2.29);
        const s = bankSummary(ctx({
            postings: lines.map((v) => ({ counterpartyId: 'cat-1', amount: String(v) })),
            total: { amount: sumAmounts(lines), currency: 'USD' },
        }));
        expect(s.detail).toBe('28 splits');
        expect(s.figure).toBe('-2.29');
    });
});
