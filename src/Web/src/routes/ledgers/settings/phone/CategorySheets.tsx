import { useMemo, useRef, useState } from 'react';

import { ActionFooter } from '@/components/ui/ActionFooter';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { buildAccountPathMap } from '@/lib/accountPath';
import type { AccountSummary, CategoryNode } from '@/lib/types';

import { NoteLine, TextField } from '../../accounts/phone/AccountEditorParts';
import { PhoneFieldScope } from '../../phone/PhoneFieldScope';
import { AccountCategorySheet } from '../../register/investment/phone/editor/AccountCategorySheet';
import { pickedAccountText } from '../../register/investment/phone/editor/pickedAccountText';
import { PhoneSheet } from '../../register/investment/phone/PhoneSheet';
import { categoryDeleteFacts } from '../categoryDeleteFacts';
import { CategoryDeleteBody } from '../categoryDialogParts';
import { useMoveCategory, useRenameCategory } from '../useCategoryDialogs';
import { CategoryParentField } from './CategoryParentField';

// The category flows as phone sheets (ADR-0135 D5). New category and Merge are full-height editor
// sheets of their own files; Rename, Move, and the Delete confirm are drawn here. Each is the desktop
// dialog's other drawing over the same hook, so what it sends is what the dialog sends.

export { CategoryCreateSheet } from './CategoryCreateSheet';
export { CategoryMergeSheet } from './CategoryMergeSheet';

/**
 * Rename category: a partial sheet with the Name field and Cancel and Save in equal halves. Versioned
 * as the dialog is: the version sent is that of the category as the sheet opened on it, and a stale one
 * opens the conflict question as a sheet, whose Use current reseats the field. While the save is in
 * flight the sheet has no Close, ignores the backdrop and Escape, and refuses the browser's Back.
 */
export function CategoryRenameSheet({ ledgerId, node, onClose, onSaved }: {
    ledgerId: string;
    node: CategoryNode;
    onClose: () => void;
    onSaved: () => void;
}) {
    const rename = useRenameCategory({ ledgerId, node, onClose, onSaved, placement: 'sheet' });
    // Return in the field presses Save, so the press holds it as a tap does (pending.ts).
    const saveRef = useRef<HTMLButtonElement | null>(null);
    return (
        <>
            <PhoneSheet
                title="Rename category"
                onClose={onClose}
                aboveKeypad
                dismissible={!rename.isPending}
                backRefused={rename.isPending}
                footer={(
                    <ActionFooter
                        layout="stacked"
                        cancel={{ label: 'Cancel', onClick: onClose, pending: rename.isPending }}
                        confirm={{
                            label: 'Save',
                            pendingLabel: 'Saving…',
                            onClick: rename.submit,
                            pending: rename.isPending,
                        }}
                        confirmRef={saveRef}
                    />
                )}
            >
                <PhoneFieldScope>
                    <div className="flex flex-col gap-2 px-4 py-3">
                        <TextField
                            label="Name"
                            value={rename.name}
                            onChange={rename.setName}
                            pending={rename.isPending}
                            onKeyDown={(e) => { if (e.key === 'Enter') saveRef.current?.click(); }}
                        />
                        {rename.error !== null ? <NoteLine tone="danger">{rename.error}</NoteLine> : null}
                    </div>
                </PhoneFieldScope>
            </PhoneSheet>
            {rename.conflictDialog}
        </>
    );
}

/**
 * Move category: a partial sheet carrying the desktop's dialog whole. The line "Choose a new parent,
 * or move it to the top level.", the "New parent" caption, the 44px "Top level (no parent)" row and a
 * picker row showing the current parent, which opens `AccountCategorySheet` titled "New parent":
 * categories of the category's own kind, active, with the category and its subtree left out, the
 * current parent checked. Move stays off until the choice differs from the parent it has (the hook's
 * `unchanged`). The picker is a second step because Top level needs a place to live; it does not open
 * on its own.
 */
export function CategoryMoveSheet({ ledgerId, node: opened, accounts, onClose, onSaved }: {
    ledgerId: string;
    node: CategoryNode;
    accounts: readonly AccountSummary[];
    onClose: () => void;
    onSaved: () => void;
}) {
    const move = useMoveCategory({ ledgerId, node: opened, accounts, onClose, onSaved, placement: 'sheet' });
    const { node } = move;
    const [picking, setPicking] = useState(false);
    const paths = useMemo(() => buildAccountPathMap(accounts), [accounts]);
    return (
        <>
            <PhoneSheet
                title={`Move “${move.categoryPath(node.id, node.name)}”`}
                onClose={onClose}
                dismissible={!move.isPending}
                backRefused={move.isPending}
                footer={(
                    <ActionFooter
                        layout="stacked"
                        cancel={{ label: 'Cancel', onClick: onClose, pending: move.isPending }}
                        confirm={{
                            label: 'Move',
                            pendingLabel: 'Moving…',
                            onClick: move.submit,
                            disabled: move.unchanged,
                            pending: move.isPending,
                        }}
                    />
                )}
            >
                <PhoneFieldScope>
                    <div className="flex flex-col gap-3 px-4 py-3">
                        <NoteLine>Choose a new parent, or move it to the top level.</NoteLine>
                        <CategoryParentField
                            label="New parent"
                            topLevel={move.topLevel}
                            onTopLevel={move.setTopLevel}
                            value={pickedAccountText(accounts, paths, move.parentId)}
                            placeholder="Pick a parent category…"
                            pending={move.isPending}
                            onOpen={() => setPicking(true)}
                        />
                        {move.error !== null ? <NoteLine tone="danger">{move.error}</NoteLine> : null}
                    </div>
                </PhoneFieldScope>
            </PhoneSheet>
            {picking ? (
                <AccountCategorySheet
                    title="New parent"
                    searchPlaceholder="Pick a parent category…"
                    accounts={accounts}
                    isEligible={move.isEligible}
                    frequent={null}
                    valueId={move.parentId}
                    onPick={(id) => { move.setParentId(id); setPicking(false); }}
                    onClose={() => setPicking(false)}
                />
            ) : null}
            {move.conflictDialog}
        </>
    );
}

/**
 * The adaptive delete confirm as a sheet: the danger delete when the category is empty, otherwise the
 * neutral "Can’t delete" whose button is "Merge instead…" (`categoryDeleteFacts`, which the desktop's
 * confirm reads too). `path` is the full Parent/Child path, since two same-named leaves under
 * different parents are told apart by it, and a confirm has no tree around it.
 */
export function CategoryDeleteSheet({
    node, path, isDeleting, error, onConfirmDelete, onMergeInstead, onCancel,
}: {
    node: CategoryNode;
    path: string;
    isDeleting: boolean;
    error: string | null;
    onConfirmDelete: () => void;
    onMergeInstead: () => void;
    onCancel: () => void;
}) {
    const facts = categoryDeleteFacts(node, path);
    return (
        <ConfirmDialog
            open
            placement="sheet"
            variant={facts.variant}
            title={facts.title}
            confirmLabel={facts.confirmLabel}
            isConfirming={isDeleting}
            body={<CategoryDeleteBody node={node} error={error} />}
            onConfirm={facts.inUse ? onMergeInstead : onConfirmDelete}
            onCancel={onCancel}
        />
    );
}
