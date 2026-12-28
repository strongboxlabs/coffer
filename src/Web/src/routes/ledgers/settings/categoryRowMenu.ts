import type { ContextMenuItem } from '@/components/ui/ContextMenu';
import type { AccountSummary, CategoryNode } from '@/lib/types';

import { canMergeAway } from './categoryTree';

/** What each item of a category row's menu does. The host owns the state and the mutations these reach. */
export interface CategoryRowMenuActions {
    onOpenRegister: (node: CategoryNode) => void;
    onAddSubCategory: (node: CategoryNode) => void;
    onRename: (node: CategoryNode) => void;
    onMove: (node: CategoryNode) => void;
    onMerge: (node: CategoryNode) => void;
    onDeactivate: (node: CategoryNode) => void;
    onReactivate: (node: CategoryNode) => void;
    onDelete: (node: CategoryNode) => void;
}

/**
 * The items of a category row's actions menu, in the order both layouts draw them: Open register,
 * Add sub-category (an active category only), Rename, Move, Merge, Deactivate or Reactivate, Delete.
 *
 * Pure: no hooks and no JSX, so the desktop's context menu and the phone's actions sheet build the same
 * list and cannot disagree about which action is offered or when. `accounts` is the ledger's account
 * list, which Merge asks (through `canMergeAway`, the rule the merge dialog's own targets follow) so the
 * menu never offers a merge that the dialog then says it has nothing to merge into.
 */
export function categoryRowMenu(
    node: CategoryNode,
    accounts: readonly AccountSummary[],
    actions: CategoryRowMenuActions,
): ContextMenuItem[] {
    return [
        { id: 'open', label: 'Open register', onSelect: () => actions.onOpenRegister(node) },
        // A sub-category of a category that cannot be chosen is not worth making.
        ...(node.isActive
            ? [{ id: 'add', label: 'Add sub-category', onSelect: () => actions.onAddSubCategory(node) }]
            : []),
        { id: 'rename', label: 'Rename…', onSelect: () => actions.onRename(node) },
        { id: 'move', label: 'Move…', onSelect: () => actions.onMove(node) },
        { id: 'merge', label: 'Merge…', disabled: !canMergeAway(node.id, accounts),
            onSelect: () => actions.onMerge(node) },
        node.isActive
            ? { id: 'deactivate', label: 'Deactivate', onSelect: () => actions.onDeactivate(node) }
            : { id: 'reactivate', label: 'Reactivate', onSelect: () => actions.onReactivate(node) },
        { id: 'delete', label: 'Delete', danger: true, onSelect: () => actions.onDelete(node) },
    ];
}
