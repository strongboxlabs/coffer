import { describe, expect, it } from 'vitest';

import type { BudgetTransactionLine } from '@/lib/types';

import { budgetTransactionsModel, TRANSACTIONS_WORDS } from './budgetTransactionsModel';

// A category's transactions as the Budget draws them, over invented lines.

const line = (over: Partial<BudgetTransactionLine> = {}): BudgetTransactionLine => ({
    headerId: 'h1', postedAt: '2026-03-08T00:00:00Z', payee: 'Payee 1', accountId: 'acct-a', accountName: 'Checking A',
    counterpartyAccountId: 'cat-b', counterpartyAccountName: 'Category B', amount: -12.34, memo: null, status: null,
    legId: 'leg-1', currencyCode: 'USD', ...over,
});
const gap = (fromCurrency: string, date: string) => ({
    fromCurrency, toCurrency: 'USD', date, reason: 'rate_unavailable' as const,
});

describe('budgetTransactionsModel', () => {
    it('has nothing to draw for a page with no lines', () => {
        expect(budgetTransactionsModel({ lines: [], hasMore: false }, 'USD', [], false)).toBeNull();
    });

    it('prints each line in the row\'s sign: a spend positive as the row reads, a refund negative', () => {
        const model = budgetTransactionsModel(
            { lines: [line({ amount: -12.34 }), line({ legId: 'leg-2', amount: 5 })], hasMore: false }, 'USD', [], false,
        )!;

        expect(model.lines.map((l) => l.amount)).toEqual([12.34, -5]);
    });

    it('says "(no payee)" for a line with none, and keeps the memo apart', () => {
        const model = budgetTransactionsModel({ lines: [line({ payee: null, memo: 'Note 1' })], hasMore: false }, 'USD', [], false)!;
        expect(model.lines[0]).toMatchObject({ payee: '(no payee)', memo: 'Note 1' });
    });

    it('names the sub-category only where the category has children', () => {
        const page = { lines: [line(), line({ legId: 'leg-2', counterpartyAccountName: null })], hasMore: false };

        expect(budgetTransactionsModel(page, 'USD', [], true)!.lines.map((l) => l.subcategory)).toEqual(['Category B', null]);
        expect(budgetTransactionsModel(page, 'USD', [], false)!.lines.map((l) => l.subcategory)).toEqual([null, null]);
    });

    it('counts the lines, singular and plural, and says how many are shown past the ceiling', () => {
        expect(budgetTransactionsModel({ lines: [line()], hasMore: false }, 'USD', [], false)!.countSentence)
            .toBe('1 transaction this month. ');
        expect(budgetTransactionsModel({ lines: [line(), line({ legId: 'leg-2' })], hasMore: false }, 'USD', [], false)!.countSentence)
            .toBe('2 transactions this month. ');
        expect(budgetTransactionsModel({ lines: [line(), line({ legId: 'leg-2' })], hasMore: true }, 'USD', [], false)!.countSentence)
            .toBe('Showing the 2 most recent. ');
    });

    it('says which currencies were converted, only where a line is in another', () => {
        const none = budgetTransactionsModel({ lines: [line()], hasMore: false }, 'USD', [], false)!;
        expect(none.convertedSentence).toBeNull();

        const one = budgetTransactionsModel({ lines: [line(), line({ legId: 'leg-2', currencyCode: 'EUR' })], hasMore: false }, 'USD', [], false)!;
        expect(one.convertedSentence).toBe("The € lines are converted to USD at each one's date in the row's figure. ");

        const two = budgetTransactionsModel({
            lines: [line({ currencyCode: 'EUR' }), line({ legId: 'leg-2', currencyCode: 'JPY' }), line({ legId: 'leg-3', currencyCode: 'EUR' })],
            hasMore: false,
        }, 'USD', [], false)!;
        expect(two.convertedSentence).toBe("The € and ¥ lines are converted to USD at each one's date in the row's figure. ");
    });

    it('marks only the line whose own day and pair have no rate (ADR-0114 D9)', () => {
        const model = budgetTransactionsModel({
            lines: [
                line({ legId: 'on-the-day', currencyCode: 'CAD', postedAt: '2026-03-08T10:00:00Z' }),
                line({ legId: 'another-day', currencyCode: 'CAD', postedAt: '2026-03-09T10:00:00Z' }),
                line({ legId: 'another-pair', currencyCode: 'EUR', postedAt: '2026-03-08T10:00:00Z' }),
            ],
            hasMore: false,
        }, 'USD', [gap('CAD', '2026-03-08')], false)!;

        expect(model.lines.map((l) => l.noRate)).toEqual(['no CAD to USD rate for this day', null, null]);
    });

    it('keeps the three empty-ish states in the desktop\'s words', () => {
        expect(TRANSACTIONS_WORDS).toEqual({
            loading: 'Loading transactions…',
            error: 'Could not load transactions for this category.',
            empty: 'No transactions this month.',
        });
    });
});
