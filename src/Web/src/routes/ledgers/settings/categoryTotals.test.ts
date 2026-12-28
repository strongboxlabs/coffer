import { describe, expect, it } from 'vitest';

import type { CategoryNode } from '@/lib/types';
import { displayTotal, kindTotal, SECTION_KINDS } from './categoryTotals';
import * as dialogHooks from './useCategoryDialogs';

// The kind sections of the Categories list and their totals, which the desktop's panel and the phone's list
// both draw. Every figure is patterned.

function category(over: Partial<CategoryNode> & { id: string; name: string }): CategoryNode {
    return {
        parentId: null, isSystem: false, isActive: true, categoryKind: 'expense', version: 1,
        transactionCount: 0, childCount: 0, total: 0, ...over,
    } as CategoryNode;
}

const MISSING = { fromCurrency: 'EUR', toCurrency: 'USD', date: '2026-01-05', reason: 'rate_unavailable' } as const;

describe('SECTION_KINDS and displayTotal', () => {
    it('draws income, expense and adjustment sections in that order', () => {
        expect([...SECTION_KINDS]).toEqual(['income', 'expense', 'adjustment']);
    });

    it('negates income so earnings read positive, and leaves expense and adjustment as signed', () => {
        expect(displayTotal(-12.34, 'income')).toBe(12.34);
        expect(displayTotal(12.34, 'expense')).toBe(12.34);
        expect(displayTotal(-12.34, 'adjustment')).toBe(-12.34);
        expect(displayTotal(12.34, 'adjustment')).toBe(12.34);
        expect(displayTotal(5, 'some-new-kind')).toBe(5);
    });

    it('is reachable from the dialogs hook too, as the phone builder imports it', () => {
        expect(dialogHooks.displayTotal).toBe(displayTotal);
        expect(dialogHooks.SECTION_KINDS).toBe(SECTION_KINDS);
    });
});

describe('kindTotal', () => {
    const rows = [
        category({ id: 'c1', name: 'Expense A', total: 10.1 }),
        category({ id: 'c2', name: 'Expense B', total: 20.2 }),
        category({ id: 'c3', name: 'Income A', categoryKind: 'income', total: -30.3 }),
    ];

    it('sums the kind\'s totals and normalises the sum to the kind\'s reading', () => {
        expect(kindTotal(rows, true, 'expense')!.amount).toBeCloseTo(30.3, 10);
        expect(kindTotal(rows, true, 'income')).toEqual({ amount: 30.3, missing: [] });
    });

    it('sums to the minor unit without float drift (0.1 + 0.2 reads as 0.3)', () => {
        const drift = [
            category({ id: 'c1', name: 'Expense A', total: 0.1 }),
            category({ id: 'c2', name: 'Expense B', total: 0.2 }),
        ];
        expect(kindTotal(drift, true, 'expense')!.amount).toBe(0.3);
    });

    it('is "no rate" for the whole kind when any one category needs a missing rate, never a partial sum', () => {
        const withMissing = [
            ...rows,
            category({ id: 'c4', name: 'Expense C', total: null, rateUnavailable: [MISSING] } as never),
        ];
        expect(kindTotal(withMissing, true, 'expense')).toEqual({ amount: 0, missing: [MISSING] });
        // The other kind is not touched by it.
        expect(kindTotal(withMissing, true, 'income')).toEqual({ amount: 30.3, missing: [] });
    });

    it('is left off while a search shows part of the tree, and until the currency is known', () => {
        expect(kindTotal(null, true, 'expense')).toBeNull();
        expect(kindTotal(rows, false, 'expense')).toBeNull();
    });

    it('is zero for a kind with no category', () => {
        expect(kindTotal(rows, true, 'adjustment')).toEqual({ amount: 0, missing: [] });
    });
});
