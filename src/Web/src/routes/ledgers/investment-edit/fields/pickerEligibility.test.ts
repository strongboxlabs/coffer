import { describe, expect, it } from 'vitest';

import type { AccountSummary } from '@/lib/types';

import { isCategoryEligible, isTransferEligible } from './pickerEligibility';

/**
 * Which accounts each of the investment editor's pickers offers, the one rule the desktop's
 * list and the phone's sheet both ask. Every name is synthetic.
 */

const account = (id: string, accountType: string, over: Partial<AccountSummary> = {}): AccountSummary => ({
    id, name: id, ledgerId: 'ledger', parentId: null, accountType, categoryKind: null, currencyCode: 'USD',
    isActive: true, isSystem: false, feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null,
    version: 1, isTradeCommission: false, ...over,
}) as AccountSummary;

describe('isCategoryEligible', () => {
    it('takes an active category of any kind, and nothing else', () => {
        expect(isCategoryEligible(account('a', 'category', { categoryKind: 'income' }))).toBe(true);
        expect(isCategoryEligible(account('b', 'category', { categoryKind: 'expense' }))).toBe(true);
        expect(isCategoryEligible(account('c', 'category', { categoryKind: 'adjustment' }))).toBe(true);
        expect(isCategoryEligible(account('d', 'bank'))).toBe(false);
        expect(isCategoryEligible(account('e', 'category', { isActive: false }))).toBe(false);
    });
});

describe('isTransferEligible', () => {
    const open = { brokerageAccountId: 'brokerage', restrictToInvestment: false };

    it.each(['bank', 'credit_card', 'cash', 'asset', 'liability', 'investment', 'loan', 'category'])(
        'takes an active %s, a category among them',
        (type) => {
            expect(isTransferEligible(account('x', type), open)).toBe(true);
        },
    );

    it('leaves out the brokerage itself, an inactive account and a type that cannot take a transfer', () => {
        expect(isTransferEligible(account('brokerage', 'investment'), open)).toBe(false);
        expect(isTransferEligible(account('x', 'bank', { isActive: false }), open)).toBe(false);
        expect(isTransferEligible(account('x', 'holdings'), open)).toBe(false);
    });

    it('offers only other investment accounts for a transfer of shares', () => {
        const shares = { brokerageAccountId: 'brokerage', restrictToInvestment: true };

        expect(isTransferEligible(account('other', 'investment'), shares)).toBe(true);
        expect(isTransferEligible(account('brokerage', 'investment'), shares)).toBe(false);
        expect(isTransferEligible(account('x', 'bank'), shares)).toBe(false);
        expect(isTransferEligible(account('x', 'category'), shares)).toBe(false);
    });

    it('does not leave out any account while the brokerage is not known', () => {
        expect(isTransferEligible(account('x', 'investment'), { brokerageAccountId: null, restrictToInvestment: false })).toBe(true);
    });
});
