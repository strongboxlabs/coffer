import { describe, expect, it } from 'vitest';

import { SHAPE_CURRENCIES } from '@/lib/boundaryTestFixtures';

import { MONEY_CASES, roundedAt } from './accountEditorContractFixtures';
import {
    LOAN_TERMS_INCOMPLETE, NAME_REQUIRED, atPlaces, buildTerms, cadenceLabel, createBody, isDefaultCategoryEligible,
    loanPreviewRequest, loanTermsValid, saveRefusals, toInt, toNum, updateBody,
    type AccountDraft, type SeededMoney,
} from './accountEditorModel';

// The account editor's pure half, over standards 5.2.1's boundary matrix (the count, unit cost and
// basis of both positions in a 0-, a 2- and a 3-place currency) and the production shapes (ties on a
// minor unit, a float sum's tail). The expected figures come from an oracle worked out on BigInt in
// accountEditorContractFixtures.ts, not from lib/money.

const draft = (over: Partial<AccountDraft> = {}): AccountDraft => ({
    name: 'Checking A', accountType: 'bank', categoryKind: 'expense', institution: '', currency: 'USD',
    accountNumber: '', routingNumber: '', website: '', notes: '', openingBalance: '0', openedOn: '',
    taxStatus: '', countsInNetWorth: true, dividendCategory: '', feeCategory: '',
    ltPrincipal: '', ltRate: '', ltCount: '', ltPpy: '12', ltEscrow: '0', ltFirstPayment: '',
    ltInterest: '', ltEscrowAcct: '', ltComputed: true, ltFixed: '',
    ...over,
});

const loan = (over: Partial<AccountDraft> = {}): AccountDraft => draft({
    accountType: 'loan', name: 'Loan C', ltPrincipal: '1000', ltRate: '4', ltCount: '360', ...over,
});

describe('the oracle', () => {
    it('rounds half away from zero at 0, 2 and 3 places', () => {
        expect(roundedAt('12.345', 2)).toBe(12.35);
        expect(roundedAt('1.005', 2)).toBe(1.01);
        expect(roundedAt('1234.5', 0)).toBe(1235);
        expect(roundedAt('1.2345', 3)).toBe(1.235);
        expect(roundedAt('-12.345', 2)).toBe(-12.35);
        expect(roundedAt('-0.004', 2)).toBe(0);
        expect(roundedAt('999999.99099720', 2)).toBe(999999.99);
    });

    it('covers both positions in all three currencies, and the production shapes', () => {
        expect(new Set(MONEY_CASES.map((c) => c.currency))).toEqual(new Set(Object.keys(SHAPE_CURRENCIES)));
        expect(MONEY_CASES.length).toBeGreaterThanOrEqual(2 * 3 * 3 + 8);
    });
});

describe('a typed money figure is sent at the Currency field\'s places', () => {
    it.each(MONEY_CASES)('opening balance, create: $name ($typed -> $sent)', ({ currency, typed, sent }) => {
        const body = createBody(draft({ currency, openingBalance: typed }), {});
        expect(body.openingBalance).toBe(sent);
    });

    it.each(MONEY_CASES)('opening balance, update: $name ($typed -> $sent)', ({ currency, typed, sent }) => {
        const body = updateBody(draft({ currency, openingBalance: typed }), {});
        expect(body.openingBalance).toBe(sent);
    });

    it.each(MONEY_CASES)('principal, escrow and fixed payment: $name ($typed -> $sent)', ({ currency, typed, sent }) => {
        const terms = buildTerms(loan({
            currency, ltPrincipal: typed, ltEscrow: typed, ltComputed: false, ltFixed: typed,
        }), currency, {});
        expect(terms.originalPrincipal).toBe(sent);
        expect(terms.escrowAmount).toBe(sent);
        expect(terms.fixedPayment).toBe(sent);
    });

    it('a Computed payment sends no fixed payment, whatever the field still holds', () => {
        const terms = buildTerms(loan({ ltComputed: true, ltFixed: '12.34' }), 'USD', {});
        expect(terms.fixedPayment).toBeNull();
        expect(terms.paymentIsComputed).toBe(true);
    });

    it('a figure left as it was seeded is sent as stored, digits beyond the places kept', () => {
        const seeded: SeededMoney = { openingBalance: '1.2345678', principal: '1000.123', escrow: '0.005', fixed: '12.3456' };
        const d = loan({
            openingBalance: '1.2345678', ltPrincipal: '1000.123', ltEscrow: '0.005', ltComputed: false, ltFixed: '12.3456',
        });
        expect(updateBody(d, seeded).openingBalance).toBe(1.2345678);
        const terms = updateBody(d, seeded).loanTerms!;
        expect(terms.originalPrincipal).toBe(1000.123);
        expect(terms.escrowAmount).toBe(0.005);
        expect(terms.fixedPayment).toBe(12.3456);
    });

    it('a seeded figure the person changed is rounded at the places of the currency now in the field', () => {
        const seeded: SeededMoney = { openingBalance: '1.2345678' };
        expect(updateBody(draft({ openingBalance: '1.2345679' }), seeded).openingBalance).toBe(1.23);
        // The currency changed after the seed: a typed figure follows the new places.
        expect(updateBody(draft({ currency: 'JPY', openingBalance: '1234.5' }), {}).openingBalance).toBe(1235);
        expect(atPlaces('1.2345', undefined, 'KWD')).toBe(1.235);
        expect(atPlaces('1.2345', '1.2345', 'KWD')).toBe(1.2345);
    });

    it('reads a blank or unreadable text as 0, as the fields always did', () => {
        expect(toNum('')).toBe(0);
        expect(toNum('abc')).toBe(0);
        expect(toNum('-3.5')).toBe(-3.5);
        expect(toInt('')).toBe(0);
        expect(toInt('12.9')).toBe(12);
    });
});

describe('createBody', () => {
    it('trims the text, defaults the currency, and sends null for what is blank', () => {
        const body = createBody(draft({ name: '  Checking A ', currency: ' ', institution: '  ', notes: ' n ' }), {});
        expect(body).toMatchObject({
            name: 'Checking A', accountType: 'bank', categoryKind: null, currencyCode: 'USD',
            institutionName: null, accountNumber: null, routingNumber: null, accountUrl: null,
            notes: 'n', openingBalance: 0, openedOn: null, loanTerms: undefined, defaults: undefined,
        });
    });

    it('sends routing only for a bank, and a category\'s kind with no opening balance', () => {
        expect(createBody(draft({ routingNumber: '000111' }), {}).routingNumber).toBe('000111');
        expect(createBody(draft({ accountType: 'asset', routingNumber: '000111' }), {}).routingNumber).toBeNull();
        const category = createBody(draft({ accountType: 'category', categoryKind: 'income', openingBalance: '99' }), {});
        expect(category.categoryKind).toBe('income');
        expect(category.openingBalance).toBe(0);
    });

    it('sends the loan terms for a loan only', () => {
        expect(createBody(loan(), {}).loanTerms).toMatchObject({
            originalPrincipal: 1000, annualInterestRate: 4, paymentCount: 360, paymentsPerYear: 12,
            points: 0, firstPaymentDate: null, interestAccountId: null, escrowAccountId: null,
        });
        expect(createBody(draft({ ltPrincipal: '1000' }), {}).loanTerms).toBeUndefined();
    });

    it('sends the default categories for an investment with one set, and nothing otherwise', () => {
        expect(createBody(draft({ accountType: 'investment' }), {}).defaults).toBeUndefined();
        expect(createBody(draft({ accountType: 'investment', dividendCategory: 'c1' }), {}).defaults)
            .toEqual({ dividendCategoryId: 'c1', feeCategoryId: null });
        expect(createBody(draft({ dividendCategory: 'c1' }), {}).defaults).toBeUndefined();
    });
});

describe('updateBody', () => {
    it('sends every text field in full, so an empty one clears it, and a blank date clears the date', () => {
        const body = updateBody(draft({ name: ' Checking A ', institution: '', notes: '' }), {});
        expect(body).toMatchObject({
            name: 'Checking A', institutionName: '', accountNumber: '', accountUrl: '', notes: '',
            openedOn: undefined, clearOpenedOn: true, taxStatus: '', countsInNetWorth: true,
        });
        const dated = updateBody(draft({ openedOn: '2026-01-02' }), {});
        expect(dated.openedOn).toBe('2026-01-02');
        expect(dated.clearOpenedOn).toBeUndefined();
    });

    it('a category sends no tax treatment, no net-worth flag and a zero opening balance', () => {
        const body = updateBody(draft({ accountType: 'category', categoryKind: 'expense', openingBalance: '5', taxStatus: 'taxable' }), {});
        expect(body.taxStatus).toBeUndefined();
        expect(body.countsInNetWorth).toBeUndefined();
        expect(body.openingBalance).toBe(0);
        expect(body.categoryKind).toBe('expense');
    });

    it('an investment sends both default categories, so a blank one clears it', () => {
        expect(updateBody(draft({ accountType: 'investment', feeCategory: 'c2' }), {}).defaults)
            .toEqual({ dividendCategoryId: null, feeCategoryId: 'c2' });
        expect(updateBody(draft(), {}).defaults).toBeUndefined();
    });
});

describe('saveRefusals', () => {
    it('is empty when a save may go', () => {
        expect(saveRefusals(draft())).toEqual([]);
        expect(saveRefusals(loan())).toEqual([]);
    });

    it('names a blank name, including one of spaces', () => {
        expect(saveRefusals(draft({ name: '' }))).toEqual([NAME_REQUIRED]);
        expect(saveRefusals(draft({ name: '   ' }))).toEqual([NAME_REQUIRED]);
        expect(NAME_REQUIRED).toBe('Name is required.');
    });

    it('names incomplete loan terms only on a loan', () => {
        expect(saveRefusals(loan({ ltPrincipal: '' }))).toEqual([LOAN_TERMS_INCOMPLETE]);
        expect(saveRefusals(draft({ ltPrincipal: '' }))).toEqual([]);
        expect(LOAN_TERMS_INCOMPLETE)
            .toBe('Loan terms are incomplete: principal, rate, term, and payments per year are required.');
    });

    it('lists the name first, as the desktop checks it', () => {
        expect(saveRefusals(loan({ name: '', ltCount: '0' }))).toEqual([NAME_REQUIRED, LOAN_TERMS_INCOMPLETE]);
    });
});

describe('loanTermsValid', () => {
    it.each([
        ['complete and computed', {}, true],
        ['principal 0', { ltPrincipal: '0' }, false],
        ['a negative rate', { ltRate: '-1' }, false],
        ['a rate of 0', { ltRate: '0' }, true],
        ['no term', { ltCount: '' }, false],
        ['no payments per year', { ltPpy: '0' }, false],
        ['fixed with no amount', { ltComputed: false, ltFixed: '' }, false],
        ['fixed with an amount', { ltComputed: false, ltFixed: '1.5' }, true],
    ] as const)('%s', (_label, over, valid) => {
        expect(loanTermsValid(loan(over))).toBe(valid);
    });
});

describe('loanPreviewRequest', () => {
    it('is null off a loan and while the terms cannot be previewed', () => {
        expect(loanPreviewRequest(false, 'USD', loan())).toBeNull();
        expect(loanPreviewRequest(true, 'USD', loan({ ltPrincipal: '' }))).toBeNull();
        expect(loanPreviewRequest(true, 'USD', loan({ ltComputed: false, ltFixed: '' }))).toBeNull();
    });

    it('carries the unrounded figures and the currency the server rounds at', () => {
        expect(loanPreviewRequest(true, 'KWD', loan({ ltPrincipal: '1000.1234', ltEscrow: '12.3456' }))).toEqual({
            currencyCode: 'KWD', originalPrincipal: 1000.1234, annualInterestRate: 4, paymentCount: 360,
            paymentsPerYear: 12, escrowAmount: 12.3456, paymentIsComputed: true, fixedPayment: null,
        });
        expect(loanPreviewRequest(true, 'USD', loan({ ltComputed: false, ltFixed: '9.5' }))?.fixedPayment).toBe(9.5);
    });
});

describe('small helpers', () => {
    it('cadenceLabel reads a reminder\'s rule', () => {
        expect(cadenceLabel(null)).toBe('Scheduled');
        expect(cadenceLabel('FREQ=WEEKLY;INTERVAL=2')).toBe('Every 2 weeks');
        expect(cadenceLabel('FREQ=WEEKLY')).toBe('Weekly');
        expect(cadenceLabel('FREQ=MONTHLY;INTERVAL=3')).toBe('Quarterly');
        expect(cadenceLabel('FREQ=MONTHLY;BYMONTHDAY=13')).toBe('Monthly (day 13)');
        expect(cadenceLabel('FREQ=MONTHLY')).toBe('Monthly');
    });

    it('a default category is live and user-made', () => {
        const category = {
            id: 'c1', ledgerId: 'l', parentId: null, name: 'Category 1', accountType: 'category', categoryKind: 'expense',
            currencyCode: 'USD', isActive: true, isSystem: false, feedConnectionId: null, needsReviewCount: 0,
            holdingsAccountId: null, isTradeCommission: false, institutionName: null, version: 1,
        };
        expect(isDefaultCategoryEligible(category)).toBe(true);
        expect(isDefaultCategoryEligible({ ...category, isSystem: true })).toBe(false);
        expect(isDefaultCategoryEligible({ ...category, isActive: false })).toBe(false);
        expect(isDefaultCategoryEligible({ ...category, accountType: 'bank' })).toBe(false);
    });
});
