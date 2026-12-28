import { describe, expect, it } from 'vitest';

import { SHAPE_CURRENCIES, type ShapeCurrency } from '@/lib/boundaryTestFixtures';

import { loanFireBody, loanFireLegs, type LoanPrefill } from './loanFireBody';

// A managed loan payment posts its template's own legs: the server recomputes the split on fire, so
// the body carries the counterparties and the template's amounts as they stand, never re-rounded.

const prefill = (amounts: number[], over: Partial<LoanPrefill['prefill']> = {}): LoanPrefill => ({
    sourceAccountId: 'acct-loan-c',
    prefill: {
        payee: 'Payee 1',
        memo: 'Payment 3',
        tags: [],
        checkNumber: null,
        postings: amounts.map((amount, i) => ({ counterpartyAccountId: `acct-leg-${i + 1}`, amount })),
        ...over,
    },
});

describe('loanFireBody', () => {
    it.each(Object.keys(SHAPE_CURRENCIES) as ShapeCurrency[])('carries the template\'s legs and amounts unchanged in %s', (code) => {
        // Patterned amounts at the currency's own scale, and an inexact binary sum (0.1 + 0.2).
        const places = SHAPE_CURRENCIES[code];
        const unit = 10 ** -places;
        const amounts = [-1234 * unit, 0.1, 0.2, 5 * unit];
        const body = loanFireBody(prefill(amounts), code, '2026-12-24');
        expect(body.postings.map((p) => p.amount)).toEqual(amounts);
        expect(body.postings.map((p) => p.counterpartyAccountId)).toEqual(['acct-leg-1', 'acct-leg-2', 'acct-leg-3', 'acct-leg-4']);
    });

    it('posts on the occurrence\'s own date from the template\'s source, payee and check number', () => {
        const body = loanFireBody(prefill([-100], { checkNumber: '1042' }), 'USD', '2026-12-24');
        expect(body).toMatchObject({
            postedAt: '2026-12-24', sourceAccountId: 'acct-loan-c', payee: 'Payee 1', checkNumber: '1042',
        });
    });

    it('leaves out a leg that names no counterparty, here and in the legs it sends', () => {
        const bank = prefill([-100, -20]);
        bank.prefill.postings = [...bank.prefill.postings!, { counterpartyAccountId: null, amount: 5 }];
        expect(loanFireLegs(bank)).toHaveLength(2);
        expect(loanFireBody(bank, 'USD', '2026-12-24').postings).toHaveLength(2);
    });

    it('sends the template\'s memo as a create of the occurrence would', () => {
        const withMemo = loanFireBody(prefill([-100, -20]), 'USD', '2026-12-24');
        const without = loanFireBody(prefill([-100, -20], { memo: null }), 'USD', '2026-12-24');
        expect(withMemo.notes).not.toEqual(without.notes);
    });
});
