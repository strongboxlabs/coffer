import { describe, expect, it, vi, type Mock } from 'vitest';

import type { AccountSummary, CategoryNode, TagDto } from '@/lib/types';
import { categoryRowMenu, type CategoryRowMenuActions } from './categoryRowMenu';
import { tagRowMenu, type TagRowMenuActions } from './tagRowMenu';

// The pure item lists of the category and tag row menus, which the desktop's context menu and the phone's
// actions sheet both build. Every name is invented.

const LEDGER = '00000000-0000-0000-0000-000000000010';

function category(over: Partial<CategoryNode> & { id: string; name: string }): CategoryNode {
    return {
        parentId: null, isSystem: false, isActive: true, categoryKind: 'expense', version: 1,
        transactionCount: 0, childCount: 0, total: 0, ...over,
    } as CategoryNode;
}

const accountsOf = (nodes: CategoryNode[]): AccountSummary[] => nodes.filter((c) => c.isActive).map((c) => ({
    id: c.id, ledgerId: LEDGER, parentId: c.parentId, name: c.name, accountType: 'category',
    categoryKind: c.categoryKind, currencyCode: 'USD', isActive: true, isSystem: c.isSystem,
    feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null, isTradeCommission: false,
    institutionName: null, version: c.version,
} as AccountSummary));

function categoryActions(): Record<keyof CategoryRowMenuActions, Mock> {
    return {
        onOpenRegister: vi.fn(), onAddSubCategory: vi.fn(), onRename: vi.fn(), onMove: vi.fn(),
        onMerge: vi.fn(), onDeactivate: vi.fn(), onReactivate: vi.fn(), onDelete: vi.fn(),
    };
}

describe('categoryRowMenu', () => {
    const A = category({ id: 'c1', name: 'Category A' });
    const B = category({ id: 'c2', name: 'Category B' });

    it('lists the actions of an active category in the order both layouts draw them', () => {
        const items = categoryRowMenu(A, accountsOf([A, B]), categoryActions());
        expect(items.map((i) => i.label)).toEqual([
            'Open register', 'Add sub-category', 'Rename…', 'Move…', 'Merge…', 'Deactivate', 'Delete',
        ]);
        expect(items.map((i) => i.id)).toEqual(['open', 'add', 'rename', 'move', 'merge', 'deactivate', 'delete']);
        expect(items.find((i) => i.id === 'delete')!.danger).toBe(true);
        expect(items.filter((i) => i.danger)).toHaveLength(1);
    });

    it('offers an inactive category Reactivate and no Add sub-category', () => {
        const inactive = category({ id: 'c3', name: 'Category C', isActive: false });
        const items = categoryRowMenu(inactive, accountsOf([A, B]), categoryActions());
        expect(items.map((i) => i.label)).toEqual([
            'Open register', 'Rename…', 'Move…', 'Merge…', 'Reactivate', 'Delete',
        ]);
    });

    it('disables Merge exactly when the merge dialog would have no target', () => {
        const alone = categoryRowMenu(A, accountsOf([A]), categoryActions());
        expect(alone.find((i) => i.id === 'merge')!.disabled).toBe(true);
        const withOther = categoryRowMenu(A, accountsOf([A, B]), categoryActions());
        expect(withOther.find((i) => i.id === 'merge')!.disabled).toBe(false);
        // A category of another kind is a target (the dialog warns about the change of kind); what is
        // beneath the category itself is not, so a lone child leaves nowhere to merge into.
        const income = category({ id: 'c4', name: 'Income A', categoryKind: 'income' });
        const child = category({ id: 'c5', name: 'Category A1', parentId: 'c1' });
        expect(categoryRowMenu(A, accountsOf([A, income]), categoryActions())
            .find((i) => i.id === 'merge')!.disabled).toBe(false);
        expect(categoryRowMenu(A, accountsOf([A, child]), categoryActions())
            .find((i) => i.id === 'merge')!.disabled).toBe(true);
    });

    it('sends each item to its own action with the row it was built for, and no other', () => {
        const actions = categoryActions();
        const items = categoryRowMenu(A, accountsOf([A, B]), actions);
        const expected: Record<string, keyof CategoryRowMenuActions> = {
            open: 'onOpenRegister', add: 'onAddSubCategory', rename: 'onRename', move: 'onMove',
            merge: 'onMerge', deactivate: 'onDeactivate', delete: 'onDelete',
        };
        for (const [id, action] of Object.entries(expected)) {
            items.find((i) => i.id === id)!.onSelect();
            expect(actions[action], id).toHaveBeenCalledTimes(1);
            expect(actions[action], id).toHaveBeenCalledWith(A);
        }
        expect(actions.onReactivate).not.toHaveBeenCalled();

        const inactive = category({ id: 'c3', name: 'Category C', isActive: false });
        categoryRowMenu(inactive, accountsOf([A, B]), actions).find((i) => i.id === 'reactivate')!.onSelect();
        expect(actions.onReactivate).toHaveBeenCalledWith(inactive);
    });
});

describe('tagRowMenu', () => {
    const tag: TagDto = { id: 't1', name: 'Tag A', color: null, version: 1, usageCount: 0, transactionCount: 0 };
    const actions = (): Record<keyof TagRowMenuActions, Mock> => ({
        onOpenTransactions: vi.fn(), onEdit: vi.fn(), onMerge: vi.fn(), onDelete: vi.fn(),
    });

    it('lists Open transactions, Edit, Merge and Delete, the last as the one danger item', () => {
        const items = tagRowMenu(tag, 3, actions());
        expect(items.map((i) => i.label)).toEqual(['Open transactions', 'Edit…', 'Merge…', 'Delete']);
        expect(items.filter((i) => i.danger).map((i) => i.id)).toEqual(['delete']);
    });

    it('disables Merge under two tags and enables it from two', () => {
        expect(tagRowMenu(tag, 1, actions()).find((i) => i.id === 'merge')!.disabled).toBe(true);
        expect(tagRowMenu(tag, 2, actions()).find((i) => i.id === 'merge')!.disabled).toBe(false);
    });

    it('sends each item to its own action with the row it was built for', () => {
        const a = actions();
        const items = tagRowMenu(tag, 2, a);
        const expected: Record<string, keyof TagRowMenuActions> = {
            open: 'onOpenTransactions', edit: 'onEdit', merge: 'onMerge', delete: 'onDelete',
        };
        for (const [id, action] of Object.entries(expected)) {
            items.find((i) => i.id === id)!.onSelect();
            expect(a[action], id).toHaveBeenCalledTimes(1);
            expect(a[action], id).toHaveBeenCalledWith(tag);
        }
    });
});
