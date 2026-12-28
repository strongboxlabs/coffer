import type { ContextMenuItem } from '@/components/ui/ContextMenu';
import type { TagDto } from '@/lib/types';

/** What each item of a tag row's menu does. The host owns the state and the mutations these reach. */
export interface TagRowMenuActions {
    onOpenTransactions: (tag: TagDto) => void;
    onEdit: (tag: TagDto) => void;
    onMerge: (tag: TagDto) => void;
    onDelete: (tag: TagDto) => void;
}

/**
 * The items of a tag row's actions menu, in the order both layouts draw them: Open transactions, Edit,
 * Merge, Delete. Merge needs another tag to merge into, so it is unavailable while the ledger holds
 * fewer than two (`tagCount`).
 *
 * Pure: no hooks and no JSX, so the desktop's context menu and the phone's actions sheet build the
 * same list.
 */
export function tagRowMenu(tag: TagDto, tagCount: number, actions: TagRowMenuActions): ContextMenuItem[] {
    return [
        { id: 'open', label: 'Open transactions', onSelect: () => actions.onOpenTransactions(tag) },
        { id: 'edit', label: 'Edit…', onSelect: () => actions.onEdit(tag) },
        { id: 'merge', label: 'Merge…', disabled: tagCount < 2, onSelect: () => actions.onMerge(tag) },
        { id: 'delete', label: 'Delete', danger: true, onSelect: () => actions.onDelete(tag) },
    ];
}
