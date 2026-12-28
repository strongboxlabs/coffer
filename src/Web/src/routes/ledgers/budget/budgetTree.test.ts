import { describe, expect, it } from 'vitest';

import type { BudgetCategoryRow } from '@/lib/types';

import { budgetTree, targetConflict } from './budgetTree';

// The tree the Budget table draws, over invented categories.

const row = (id: string, over: Partial<BudgetCategoryRow> = {}): BudgetCategoryRow => ({
    categoryId: id, name: `Category ${id}`, parentId: null, actual: 10, typical: 10,
    target: null, targetCurrencyCode: null, mark: 10, targetVersion: 0, ...over,
});

describe('budgetTree', () => {
    it('keeps the roots in the API\'s order and sorts each row\'s children by spend, largest first', () => {
        const tree = budgetTree([
            row('b', { actual: 5 }),
            row('a', { actual: 50 }),
            row('a1', { parentId: 'a', actual: 3 }),
            row('a2', { parentId: 'a', actual: 30 }),
            row('a3', { parentId: 'a', actual: 12 }),
        ]);

        expect(tree.roots.map((r) => r.categoryId)).toEqual(['b', 'a']);
        expect(tree.childrenOf.get('a')!.map((r) => r.categoryId)).toEqual(['a2', 'a3', 'a1']);
        expect(tree.childrenOf.has('b')).toBe(false);
    });

    it('puts a child whose spend needs a missing rate last, and keeps two such in the API\'s order', () => {
        const tree = budgetTree([
            row('a'),
            row('x', { parentId: 'a', actual: null }),
            row('y', { parentId: 'a', actual: 1 }),
            row('z', { parentId: 'a', actual: null }),
            row('w', { parentId: 'a', actual: 7 }),
        ]);

        expect(tree.childrenOf.get('a')!.map((r) => r.categoryId)).toEqual(['w', 'y', 'x', 'z']);
    });

    it('scales every bar to the largest spend or mark among the roots, with 5% headroom', () => {
        const tree = budgetTree([
            row('a', { actual: 40, mark: 100 }),
            row('b', { actual: 200, mark: 20 }),
            // A child is far larger than any root: it is inside its parent's number, so it does not set the scale.
            row('b1', { parentId: 'b', actual: 900, mark: 900 }),
        ]);

        expect(tree.scaleMax).toBeCloseTo(200 * 1.05, 10);
    });

    it('reads a mark past every spend, and a missing figure as nothing', () => {
        expect(budgetTree([row('a', { actual: 40, mark: 100 })]).scaleMax).toBeCloseTo(105, 10);
        expect(budgetTree([row('a', { actual: null, mark: null })]).scaleMax).toBeCloseTo(1.05, 10);
    });

    it('has a scale of 1.05 for a month with no rows', () => {
        const tree = budgetTree([]);
        expect(tree.roots).toEqual([]);
        expect(tree.scaleMax).toBeCloseTo(1.05, 10);
    });

    it('treats a row whose parent is absent from the result as a root, not as a dropped child', () => {
        const tree = budgetTree([row('a'), row('orphan', { parentId: 'no-spending-parent' })]);

        expect(tree.roots.map((r) => r.categoryId)).toEqual(['a', 'orphan']);
        // The orphan is also listed under its absent parent, which no row names: nothing draws it there.
        expect(tree.childrenOf.get('no-spending-parent')!.map((r) => r.categoryId)).toEqual(['orphan']);
    });
});

describe('targetConflict through the tree module', () => {
    const chain = (length: number, withTarget: string | null) => Array.from({ length }, (_, i) => row(`n${i}`, {
        parentId: i === 0 ? null : `n${i - 1}`,
        ...(withTarget === `n${i}` ? { target: 5, targetCurrencyCode: 'USD' } : {}),
    }));

    it('names the blocker above or below a row, never the row itself', () => {
        const rows = chain(4, 'n1');
        expect(targetConflict(rows, 'n3')).toBe('Category n1');
        expect(targetConflict(rows, 'n0')).toBe('Category n1');
        expect(targetConflict(rows, 'n1')).toBeNull();
    });

    it('stops looking upwards after 64 hops', () => {
        // A blocker 63 hops above is found; one 65 hops above is past the guard.
        const near = chain(70, 'n6');
        expect(targetConflict(near, 'n69')).toBe('Category n6');
        const far = chain(70, 'n0');
        expect(targetConflict(far, 'n65')).toBeNull();
    });

    it('ends on a parent cycle', () => {
        const rows = [row('a', { parentId: 'b' }), row('b', { parentId: 'a' })];
        expect(targetConflict(rows, 'a')).toBeNull();
    });
});
