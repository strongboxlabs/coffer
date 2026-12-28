import type { CategoryNode } from '@/lib/types';

/**
 * What the delete confirm says, as facts: a category with transactions or sub-categories cannot be
 * deleted (the server blocks it and the UI offers the way forward: a merge), so the confirm is then a
 * neutral "Can’t delete" whose button is "Merge instead…"; an empty one is a danger confirm. `path` is
 * the full Parent/Child path. A modal has no tree around it, and two same-named leaves under different
 * parents are indistinguishable by leaf alone, which on a destructive confirm is the worst place for it.
 *
 * Shared by the desktop's confirm dialog and the phone's confirm sheet.
 */
export function categoryDeleteFacts(node: CategoryNode, path: string) {
    const inUse = node.transactionCount > 0 || node.childCount > 0;
    return {
        inUse,
        variant: inUse ? ('neutral' as const) : ('danger' as const),
        title: inUse ? `Can’t delete “${path}”` : `Delete “${path}”?`,
        confirmLabel: inUse ? 'Merge instead…' : 'Delete',
        txns: node.transactionCount,
        kids: node.childCount,
    };
}
