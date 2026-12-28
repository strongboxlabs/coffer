import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useMutation } from '@/lib/mutation';

import {
    ApiError,
    createAccount,
    deleteCategory,
    mergeCategory,
    reparentCategory,
    updateAccount,
} from '@/lib/api';
import type {
    AccountSummary,
    CategoryNode,
    MergeCategoryResponse,
} from '@/lib/types';
import type { UpdateAccountResponse } from '@/lib/types/account';
import { useEntityConflict } from '@/components/conflict/useEntityConflict';
import { useSeeded } from '@/components/conflict/useSeeded';
import { pushDiff, text, type ConflictLine } from '@/components/conflict/conflictLines';
import type { ModalPlacement } from '@/components/ui/Modal';
import { errorMessage } from '@/lib/errorMessage';
import { buildAccountPathMap } from '@/lib/accountPath';
import { invalidateHomeReads } from '@/lib/registerInvalidation';

import { useSetActive } from '../structure/useSetActive';
import { canMergeAway, collectDescendantIds, eligibleMergeTarget } from './categoryTree';
import type { MergeRefusal } from './categoryDialogParts';
import type { CategoryMergeSummary } from './mergeSummary';
import { invalidateSavedReports } from '../reports/useSavedReport';

export { displayTotal, SECTION_KINDS } from './categoryTotals';

// The state, the eligibility rules, the mutations, the version seeds and the error mapping of the
// category flows: create, rename, move, merge, delete, deactivate and reactivate. The desktop's dialogs
// and the phone's sheets both read them, so a category is written one way whichever layout
// draws the form. The form hooks below own one flow's draft and its mutation and call `onSaved` on
// success; `useCategoryDialogs` is the host's: which flow is open, the cache invalidation, the
// delete and the active flag.
//
// Categories ARE accounts, so create/rename go through the accounts endpoints (createAccount /
// updateAccount) while the hierarchy ops (move = reparent, merge) use the dedicated /categories
// endpoints (ADR-0017, ADR-0068).

/** Kind values as a person reads them. Falls through to the raw string so a
 *  value from an older or newer build never renders blank. */
export const KIND_LABEL: Record<string, string> = {
    income: 'Income',
    expense: 'Expense',
    adjustment: 'Adjustment',
};

/** What a category's version conflict carries as `current`, as far as the flows read it:
 *  the category as the tree loads it (the guessed member names live HERE). */
interface CategoryConflictCurrent {
    name?: string;
    version?: number;
}

/** Eligibility for a parent / merge target: an active category of the
 *  given kind, excluding the supplied ids (the node + its own subtree, so
 *  a move / merge can't form a cycle — the server enforces this too). */
export function eligibleCategory(
    kind: string,
    excludeIds: ReadonlySet<string>,
): (a: AccountSummary) => boolean {
    return (a) =>
        a.accountType === 'category'
        && a.categoryKind === kind
        && a.isActive
        && !excludeIds.has(a.id);
}

/**
 * Full `Parent/Child` path for a category, for use in flat prose.
 *
 * A modal has no tree around it. The user may have opened this from a row deep
 * in the hierarchy, and a ledger can have same-named leaves under
 * different parents — so a bare name in a confirmation sentence can name the
 * wrong category convincingly. The manage-categories TREE behind the dialog is
 * the exception and keeps its leaf names: indentation answers it there.
 */
export function useCategoryPath(accounts: readonly AccountSummary[]) {
    const paths = useMemo(() => buildAccountPathMap(accounts), [accounts]);
    return (id: string, fallback: string) => paths.get(id) ?? fallback;
}

// ---------------------------------------------------------------------------
// Create
// ---------------------------------------------------------------------------

export interface UseCreateCategoryOptions {
    ledgerId: string;
    /** Full ledger account list — feeds the parent picker (ADR-0043). */
    accounts: readonly AccountSummary[];
    /** Seed the kind (e.g. the section the user clicked "New" in). */
    presetKind?: string;
    /** Seed + lock the parent (e.g. "Add sub-category" on a row). */
    presetParentId?: string | null;
    onClose: () => void;
    onSaved: () => void;
}

export function useCreateCategory({
    ledgerId, accounts, presetKind, presetParentId, onClose, onSaved,
}: UseCreateCategoryOptions) {
    const categoryPath = useCategoryPath(accounts);
    const parentLocked = presetParentId != null && presetParentId !== '';
    const lockedParent = parentLocked
        ? accounts.find((a) => a.id === presetParentId) ?? null
        : null;

    const [name, setName] = useState('');
    const [kind, setKind] = useState(lockedParent?.categoryKind ?? presetKind ?? 'expense');
    const [topLevel, setTopLevel] = useState(!parentLocked);
    const [parentId, setParentId] = useState<string | null>(presetParentId ?? null);
    const [error, setError] = useState<string | null>(null);

    const isEligible = eligibleCategory(kind, new Set());

    const createMut = useMutation({
        mutationFn: () =>
            createAccount(ledgerId, {
                name: name.trim(),
                accountType: 'category',
                categoryKind: kind,
                parentId: parentLocked ? presetParentId : (topLevel ? null : parentId),
                openingBalance: 0,
            }),
        onSuccess: () => { onSaved(); onClose(); },
        onError: (e) => setError(errorMessage(e, 'Could not create the category.')),
    });

    // What is still missing before Create can send, as the sentence it would refuse with; null when
    // nothing is. A form that wants to print it from the start reads this; `submit` refuses with it.
    const unmet = name.trim() === ''
        ? 'Name is required.'
        : !parentLocked && !topLevel && parentId === null
            ? 'Pick a parent category, or choose Top level.'
            : null;

    return {
        name, setName,
        kind,
        /** Choosing another kind drops a parent picked under the old one. */
        changeKind: (next: string) => { setKind(next); setParentId(null); },
        topLevel, setTopLevel,
        parentId, setParentId,
        parentLocked, lockedParent,
        categoryPath,
        isEligible,
        error,
        unmet,
        isPending: createMut.isPending,
        /** Enter in the name field presses Create, so the press holds it as a click
         *  does; an error stays until its retry's result replaces it (ADR-0023 §L). */
        submit: () => {
            if (unmet !== null) { setError(unmet); return; }
            createMut.mutate();
        },
    };
}

// ---------------------------------------------------------------------------
// Rename
// ---------------------------------------------------------------------------

export interface UseRenameCategoryOptions {
    ledgerId: string;
    node: CategoryNode;
    onClose: () => void;
    onSaved: () => void;
    /** Where the version-conflict dialog sits: the desktop's centred one by default. */
    placement?: ModalPlacement;
}

export function useRenameCategory({ ledgerId, node: opened, onClose, onSaved, placement }: UseRenameCategoryOptions) {
    // The category as the dialog opened on it, with its version: a list refetch while the
    // dialog is open is not adopted, so the version sent is that of what the person saw and a
    // change made meanwhile conflicts (ADR-0126).
    const { seed: node, reseat } = useSeeded(opened);
    const [name, setName] = useState(node.name);
    const [error, setError] = useState<string | null>(null);
    const conflict = useEntityConflict(placement);

    const renameMut = useMutation({
        mutationFn: () => conflict.guard<UpdateAccountResponse, CategoryConflictCurrent>({
            noun: 'category',
            action: 'save',
            version: node.version,
            send: (version) => updateAccount(ledgerId, node.id, { name: name.trim(), version }),
            lines: (current) => {
                const out: ConflictLine[] = [];
                pushDiff(out, 'Name', name.trim(), text(current.name));
                return out;
            },
        }),
        onSuccess: (result) => {
            if (!result.discarded) { onSaved(); onClose(); return; }
            // Use current: the name field takes what is saved now, and the list is read again.
            onSaved();
            if (result.current === null) { onClose(); return; }
            reseat({
                ...node,
                name: result.current.name ?? node.name,
                version: result.current.version ?? node.version,
            });
            setName(result.current.name ?? node.name);
            setError(null);
        },
        onError: (e) => setError(errorMessage(e, 'Could not rename the category.')),
    });

    const trimmed = name.trim();
    return {
        node,
        name, setName,
        error,
        isPending: renameMut.isPending,
        /** The version-conflict dialog, for the host to render. */
        conflictDialog: conflict.dialog,
        submit: () => {
            if (trimmed === '') { setError('Name is required.'); return; }
            if (trimmed === node.name) { onClose(); return; }
            renameMut.mutate();
        },
    };
}

// ---------------------------------------------------------------------------
// Move (reparent)
// ---------------------------------------------------------------------------

export interface UseMoveCategoryOptions {
    ledgerId: string;
    node: CategoryNode;
    accounts: readonly AccountSummary[];
    onClose: () => void;
    onSaved: () => void;
    placement?: ModalPlacement;
}

export function useMoveCategory({ ledgerId, node: opened, accounts, onClose, onSaved, placement }: UseMoveCategoryOptions) {
    // The category as the dialog opened on it, with its version: a list refetch while the
    // dialog is open is not adopted, so the version sent is that of what the person saw and a
    // change made meanwhile conflicts (ADR-0126).
    const { seed: node } = useSeeded(opened);
    const categoryPath = useCategoryPath(accounts);
    // Default to picking a parent (picker active) — the dialog's whole job is
    // to choose a destination, so the target picker is always visible; "Top
    // level" is the explicit opt-out.
    const [topLevel, setTopLevel] = useState(false);
    const [parentId, setParentId] = useState<string | null>(node.parentId);
    const [error, setError] = useState<string | null>(null);

    // Exclude self + subtree (a move under a descendant would form a cycle).
    const excluded = useMemo(() => {
        const set = collectDescendantIds(node.id, accounts);
        set.add(node.id);
        return set;
    }, [node.id, accounts]);
    const isEligible = useMemo(
        () => eligibleCategory(node.categoryKind, excluded),
        [node.categoryKind, excluded],
    );

    const conflict = useEntityConflict(placement);
    const moveMut = useMutation({
        mutationFn: () => conflict.guard<unknown, CategoryConflictCurrent>({
            noun: 'category',
            action: 'move',
            version: node.version,
            send: (version) =>
                reparentCategory(ledgerId, node.id, { parentId: topLevel ? null : parentId, version }),
        }),
        // Use current abandons the move: the list is read again and the dialog closes.
        onSuccess: () => { onSaved(); onClose(); },
        onError: (e) => setError(errorMessage(e, 'Could not move the category.')),
    });

    const needsPick = !topLevel && parentId === null;
    return {
        node,
        categoryPath,
        topLevel, setTopLevel,
        parentId, setParentId,
        isEligible,
        needsPick,
        /** Move stays off until the parent differs from the one the category has. */
        unchanged: (topLevel ? null : parentId) === node.parentId,
        error,
        isPending: moveMut.isPending,
        conflictDialog: conflict.dialog,
        // An error stays until its retry's result replaces it (ADR-0023 §L).
        submit: () => {
            if (needsPick) { setError('Pick a parent category, or choose Top level.'); return; }
            moveMut.mutate();
        },
    };
}

// ---------------------------------------------------------------------------
// Merge
// ---------------------------------------------------------------------------

export interface UseMergeCategoryOptions {
    ledgerId: string;
    node: CategoryNode;
    accounts: readonly AccountSummary[];
    onClose: () => void;
    onSaved: () => void;
    /** What the merge did, for the host's confirmation line. */
    onMerged?: (summary: CategoryMergeSummary) => void;
    placement?: ModalPlacement;
}

export function useMergeCategory({
    ledgerId, node: opened, accounts, onClose, onSaved, onMerged, placement,
}: UseMergeCategoryOptions) {
    // The source as the dialog opened on it; its version is the one sent (ADR-0126).
    const { seed: node } = useSeeded(opened);
    const categoryPath = useCategoryPath(accounts);
    const [targetId, setTargetId] = useState<string | null>(null);
    const [error, setError] = useState<MergeRefusal | null>(null);

    const excluded = useMemo(() => {
        const set = collectDescendantIds(node.id, accounts);
        set.add(node.id);
        return set;
    }, [node.id, accounts]);
    const isEligible = useMemo(() => eligibleMergeTarget(excluded), [excluded]);
    // Asked of the same function the row menu asks, so the two cannot disagree about whether
    // there is anywhere to merge to.
    const hasTarget = useMemo(() => canMergeAway(node.id, accounts), [node.id, accounts]);
    const target = targetId !== null ? accounts.find((a) => a.id === targetId) ?? null : null;
    const kindChanges = target !== null && target.categoryKind !== node.categoryKind;

    const conflict = useEntityConflict(placement);
    const mergeMut = useMutation({
        // The version is the category being folded away (the source), as the list holds it now.
        mutationFn: () => conflict.guard<MergeCategoryResponse, CategoryConflictCurrent>({
            noun: 'category',
            action: 'merge',
            version: node.version,
            send: (version) => mergeCategory(ledgerId, node.id, { targetId: targetId ?? '', version }),
        }),
        onSuccess: (result) => {
            // Use current abandons the merge: the list is read again and the dialog closes.
            if (result.discarded) { onSaved(); onClose(); return; }
            const response = result.value;
            onMerged?.({
                from: categoryPath(node.id, node.name),
                into: target !== null ? categoryPath(target.id, target.name) : '',
                transactionsMoved: response.transactionsMoved,
                childrenReparented: response.childrenReparented,
                // Counts only the reports this user can see; a member's private
                // report is repointed too, and never named or counted.
                savedReportsRepointed: response.savedReportsRepointed,
            });
            onSaved();
            onClose();
        },
        onError: (e) => setError(e instanceof ApiError && e.code === 'rate-unavailable' && e.rateUnavailable !== undefined
            ? { kind: 'rate', missing: e.rateUnavailable }
            : { kind: 'text', message: errorMessage(e, 'Could not merge the category.') }),
    });

    const targetName = targetId !== null
        ? (() => {
            const a = accounts.find((x) => x.id === targetId);
            return a !== undefined ? categoryPath(a.id, a.name) : null;
        })()
        : null;
    return {
        node,
        categoryPath,
        targetId, setTargetId,
        isEligible,
        hasTarget,
        target,
        targetName,
        kindChanges,
        /** What the merge moves: the transactions and sub-categories of the category folded away. */
        txns: node.transactionCount,
        kids: node.childCount,
        error,
        isPending: mergeMut.isPending,
        conflictDialog: conflict.dialog,
        submit: () => mergeMut.mutate(),
    };
}

// ---------------------------------------------------------------------------
// The host: which flow is open, what a save refreshes, delete and the active flag
// ---------------------------------------------------------------------------

/** The flow open over the list, if any. Deactivate and delete are confirms of their own. */
export type CategoryDialogState =
    | { kind: 'create'; presetKind?: string; presetParentId?: string | null }
    | { kind: 'rename'; node: CategoryNode }
    | { kind: 'move'; node: CategoryNode }
    | { kind: 'merge'; node: CategoryNode };

export interface UseCategoryDialogsOptions {
    ledgerId: string;
    /** The categories as the list holds them now. */
    categories: readonly CategoryNode[];
    /** Where the version-conflict dialogs sit: the desktop's centred ones by default, a sheet on the phone. */
    placement?: ModalPlacement;
}

/**
 * The host of the category flows (the Categories tab and, on the phone, its sheets): the open flow,
 * the last merge's confirmation, the delete and deactivate confirms with their mutations, and what a
 * save refreshes. The flows' own drafts are the form hooks above.
 */
export function useCategoryDialogs({ ledgerId, categories, placement }: UseCategoryDialogsOptions) {
    const queryClient = useQueryClient();
    const [dialog, setDialog] = useState<CategoryDialogState | null>(null);
    // The confirmation of the last merge, until the next merge replaces it.
    const [mergeNotice, setMergeNotice] = useState<string | null>(null);
    const [deleteTarget, setDeleteTarget] = useState<CategoryNode | null>(null);
    const [deactivating, setDeactivating] = useState<CategoryNode | null>(null);
    const setActive = useSetActive(ledgerId, placement);

    // A category mutation ripples beyond the tree: names/active state feed
    // the register chips + pickers (accounts), the register itself
    // (['register', …] is the ADR-0079 canonical key that reloads it) and the
    // home screen and the budget, whose spending and review rows name categories.
    const onSaved = () => {
        void queryClient.invalidateQueries({ queryKey: ['categories', ledgerId] });
        void queryClient.invalidateQueries({ queryKey: ['accounts', ledgerId] });
        invalidateHomeReads(queryClient, ledgerId);
        void queryClient.invalidateQueries({ queryKey: ['register', ledgerId] });
    };
    // A merge also repoints every saved report filtered on the merged-away category
    // (ADR-0104 D3), so the saved reports and the rail's pins, which carry each report's
    // spec, are read again, as after a tag merge. A pin left holding the old category
    // would open its report filtered on one that takes no postings, and a Save from
    // there would write it back over the repoint.
    const onMergeSaved = () => {
        onSaved();
        void invalidateSavedReports(queryClient, ledgerId);
    };

    // A menu action acts on the row as the list holds it NOW, the list being what the person is
    // looking at. A dialog or a confirm does not: it keeps the row it was opened on (its
    // version with it), so a write made meanwhile conflicts rather than being overwritten.
    const live = (node: CategoryNode): CategoryNode => categories.find((c) => c.id === node.id) ?? node;
    const conflict = useEntityConflict(placement);

    const deleteMut = useMutation({
        mutationFn: (node: CategoryNode) => conflict.guard<void, unknown>({
            noun: 'category',
            action: 'delete',
            version: node.version,
            send: (version) => deleteCategory(ledgerId, node.id, version),
        }),
        // Use current abandons the delete: the list is read again and the confirm closes.
        onSuccess: () => { onSaved(); setDeleteTarget(null); },
    });

    return {
        dialog, setDialog,
        mergeNotice, setMergeNotice,
        onSaved, onMergeSaved,
        deleteTarget, setDeleteTarget, deleteMut,
        deactivating, setDeactivating,
        setActive,
        /** The row as the list holds it now. */
        live,
        /** Delete asks first: the last attempt's failure is cleared and the confirm opens on the row. */
        askDelete: (node: CategoryNode) => { deleteMut.reset(); setDeleteTarget(node); },
        /** Deactivate asks first, as the confirm opens on the row it was chosen on. */
        askDeactivate: (node: CategoryNode) => { setActive.reset(); setDeactivating(node); },
        /** Reactivate asks nothing: it writes at the version the list holds now. */
        reactivate: (node: CategoryNode) => setActive.mutate(
            { accountId: node.id, active: true, version: live(node).version, noun: 'category' }),
        /** The deactivate confirm's button: writes at the version the confirm opened on. */
        confirmDeactivate: (node: CategoryNode) => setActive.mutate(
            { accountId: node.id, active: false, version: node.version, noun: 'category' },
            { onSuccess: () => setDeactivating(null) }),
        cancelDeactivate: () => { setActive.reset(); setDeactivating(null); },
        /** Delete's "Merge instead…": the confirm gives way to the merge flow on the same row. */
        mergeInstead: (node: CategoryNode) => { setDeleteTarget(null); setDialog({ kind: 'merge', node }); },
        /** The version-conflict dialog of the delete, for the host to render. */
        conflictDialog: conflict.dialog,
    };
}
