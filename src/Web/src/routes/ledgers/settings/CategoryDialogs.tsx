import { useRef } from 'react';

import type { AccountSummary, CategoryNode } from '@/lib/types';
import { Button } from '@/components/ui/Button';
import { FieldLabel } from '@/components/ui/FieldLabel';
import { Modal } from '@/components/ui/Modal';
import { pendingChoiceProps, pendingTextProps } from '@/components/ui/pending';
import { AccountCategoryPicker } from '@/components/register/AccountCategoryPicker';

import { MergeRefusalText } from './categoryDialogParts';
import type { CategoryMergeSummary } from './mergeSummary';
import {
    KIND_LABEL,
    useCreateCategory,
    useMergeCategory,
    useMoveCategory,
    useRenameCategory,
} from './useCategoryDialogs';

// Manage-categories action dialogs (Slice A): the desktop's drawing of the flows whose state, eligibility
// rules and mutations live in useCategoryDialogs (the phone's sheets read the same hooks). Parent /
// target selection reuses the SAME AccountCategoryPicker the transaction + loan editors use
// (ADR-0043) so the type-ahead behaves identically everywhere — no
// parallel picker. Each dialog calls `onSaved` on success; the host panel owns cache
// invalidation. Form idiom mirrors AccountEditorDialog (ADR-0023): labels above inputs, inline
// error, [Cancel] [confirm] footer.

// A field whose save is in flight is pending (ADR-0023 §L): the save's success
// closes the dialog, so a change made meanwhile would be dropped unseen, and it
// looks as a disabled field does.
const inputClass =
    'mt-1 w-full rounded-md border border-border bg-surface px-2 py-1.5 text-sm text-text ' +
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ' +
    'disabled:cursor-not-allowed disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-50';

const checkboxRowClass ='mt-1 flex items-center gap-2 text-sm text-text';

const checkboxClass = 'disabled:cursor-not-allowed disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-50';

// ---------------------------------------------------------------------------
// Create
// ---------------------------------------------------------------------------

export interface CategoryCreateDialogProps {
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

export function CategoryCreateDialog({
    ledgerId, accounts, presetKind, presetParentId, onClose, onSaved,
}: CategoryCreateDialogProps) {
    const create = useCreateCategory({ ledgerId, accounts, presetKind, presetParentId, onClose, onSaved });

    // Enter in the name field presses Create, so the press holds it as a click
    // does; an error stays until its retry's result replaces it (ADR-0023 §L).
    const createRef = useRef<HTMLButtonElement | null>(null);

    return (
        <Modal open onClose={onClose} titleId="cat-create-title" className="max-w-sm">
            <div className="flex flex-col gap-3 p-5">
                <h2 id="cat-create-title" className="text-base font-semibold text-text">
                    New category
                </h2>

                <div>
                    <FieldLabel htmlFor="cat-create-name">Name</FieldLabel>
                    {/* Modal focuses the first field, this one. */}
                    <input id="cat-create-name" className={inputClass} value={create.name}
                        onChange={(e) => create.setName(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter') createRef.current?.click(); }}
                        {...pendingTextProps<HTMLInputElement>(create.isPending)} />
                </div>

                <div>
                    <FieldLabel htmlFor="cat-create-kind">Kind</FieldLabel>
                    <select id="cat-create-kind" className={inputClass} value={create.kind}
                        disabled={create.parentLocked}
                        title={create.parentLocked ? 'A sub-category inherits its parent’s kind' : undefined}
                        {...pendingChoiceProps<HTMLSelectElement>(create.isPending, {
                            onChange: (e) => create.changeKind(e.target.value),
                        })}>
                        <option value="expense">Expense</option>
                        <option value="income">Income</option>
                        {/* mig 224 / ADR-0017. A valuation adjustment — marking a
                            house up, reconciling a retirement balance — is neither
                            income nor expense, and booking it as an expense made it
                            read as NEGATIVE SPENDING. It falls out of all three
                            reporting measures by construction. */}
                        <option value="adjustment">Adjustment</option>
                    </select>
                </div>

                <div>
                    <FieldLabel>Parent</FieldLabel>
                    {create.parentLocked ? (
                        <p className="mt-1 rounded-md border border-border bg-surface-muted/40 px-2 py-1.5 text-sm text-text-muted">
                            {create.lockedParent !== null
                                ? create.categoryPath(create.lockedParent.id, create.lockedParent.name)
                                : 'Selected category'}
                        </p>
                    ) : (
                        <>
                            <label className={checkboxRowClass}>
                                <input type="checkbox" checked={create.topLevel} className={checkboxClass}
                                    {...pendingChoiceProps<HTMLInputElement>(create.isPending, {
                                        onChange: (e) => create.setTopLevel(e.target.checked),
                                    })} />
                                Top level (no parent)
                            </label>
                            <div className="mt-1">
                                <AccountCategoryPicker
                                    accounts={accounts}
                                    isEligible={create.isEligible}
                                    valueId={create.topLevel ? null : create.parentId}
                                    onChangeId={create.setParentId}
                                    placeholder="Pick a parent category…"
                                    disabled={create.topLevel}
                                    pending={create.isPending}
                                />
                            </div>
                        </>
                    )}
                </div>

                {create.error !== null ? (
                    <p role="alert" className="text-xs text-state-danger">{create.error}</p>
                ) : null}

                <div className="mt-1 flex justify-end gap-2">
                    <Button type="button" variant="secondary" size="sm" onClick={onClose}
                        pending={create.isPending}>
                        Cancel
                    </Button>
                    <Button ref={createRef} type="button" variant="primary" size="sm" onClick={create.submit}
                        pending={create.isPending} pendingLabel="Creating…">
                        Create
                    </Button>
                </div>
            </div>
        </Modal>
    );
}

// ---------------------------------------------------------------------------
// Rename
// ---------------------------------------------------------------------------

export interface CategoryRenameDialogProps {
    ledgerId: string;
    node: CategoryNode;
    onClose: () => void;
    onSaved: () => void;
}

export function CategoryRenameDialog({ ledgerId, node, onClose, onSaved }: CategoryRenameDialogProps) {
    const rename = useRenameCategory({ ledgerId, node, onClose, onSaved });
    // Enter in the name field presses Save, so the press holds it as a click
    // does; an error stays until its retry's result replaces it (ADR-0023 §L).
    const saveRef = useRef<HTMLButtonElement | null>(null);

    return (
        <>
        <Modal open onClose={onClose} titleId="cat-rename-title" className="max-w-sm">
            <div className="flex flex-col gap-3 p-5">
                <h2 id="cat-rename-title" className="text-base font-semibold text-text">
                    Rename category
                </h2>
                <div>
                    <FieldLabel htmlFor="cat-rename-name">Name</FieldLabel>
                    {/* Modal focuses the first field, this one. */}
                    <input id="cat-rename-name" className={inputClass} value={rename.name}
                        onChange={(e) => rename.setName(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter') saveRef.current?.click(); }}
                        {...pendingTextProps<HTMLInputElement>(rename.isPending)} />
                </div>
                {rename.error !== null ? (
                    <p role="alert" className="text-xs text-state-danger">{rename.error}</p>
                ) : null}
                <div className="mt-1 flex justify-end gap-2">
                    <Button type="button" variant="secondary" size="sm" onClick={onClose}
                        pending={rename.isPending}>
                        Cancel
                    </Button>
                    <Button ref={saveRef} type="button" variant="primary" size="sm" onClick={rename.submit}
                        pending={rename.isPending} pendingLabel="Saving…">
                        Save
                    </Button>
                </div>
            </div>
        </Modal>
        {rename.conflictDialog}
        </>
    );
}

// ---------------------------------------------------------------------------
// Move (reparent)
// ---------------------------------------------------------------------------

export interface CategoryMoveDialogProps {
    ledgerId: string;
    node: CategoryNode;
    accounts: readonly AccountSummary[];
    onClose: () => void;
    onSaved: () => void;
}

export function CategoryMoveDialog({ ledgerId, node: opened, accounts, onClose, onSaved }: CategoryMoveDialogProps) {
    const move = useMoveCategory({ ledgerId, node: opened, accounts, onClose, onSaved });
    const { node } = move;

    return (
        <>
        <Modal open onClose={onClose} titleId="cat-move-title" className="max-w-sm">
            <div className="flex flex-col gap-3 p-5">
                <h2 id="cat-move-title" className="text-base font-semibold text-text">
                    Move “{move.categoryPath(node.id, node.name)}”
                </h2>
                <p className="text-xs text-text-muted">
                    Choose a new parent, or move it to the top level.
                </p>
                <div>
                    <FieldLabel>New parent</FieldLabel>
                    <label className={checkboxRowClass}>
                        <input type="checkbox" checked={move.topLevel} className={checkboxClass}
                            {...pendingChoiceProps<HTMLInputElement>(move.isPending, {
                                onChange: (e) => move.setTopLevel(e.target.checked),
                            })} />
                        Top level (no parent)
                    </label>
                    <div className="mt-1">
                        <AccountCategoryPicker
                            accounts={accounts}
                            isEligible={move.isEligible}
                            valueId={move.topLevel ? null : move.parentId}
                            onChangeId={move.setParentId}
                            placeholder="Pick a parent category…"
                            disabled={move.topLevel}
                            pending={move.isPending}
                        />
                    </div>
                </div>
                {move.error !== null ? (
                    <p role="alert" className="text-xs text-state-danger">{move.error}</p>
                ) : null}
                <div className="mt-1 flex justify-end gap-2">
                    <Button type="button" variant="secondary" size="sm" onClick={onClose}
                        pending={move.isPending}>
                        Cancel
                    </Button>
                    <Button type="button" variant="primary" size="sm" onClick={move.submit}
                        disabled={move.unchanged} pending={move.isPending} pendingLabel="Moving…">
                        Move
                    </Button>
                </div>
            </div>
        </Modal>
        {move.conflictDialog}
        </>
    );
}

// ---------------------------------------------------------------------------
// Merge
// ---------------------------------------------------------------------------

export interface CategoryMergeDialogProps {
    ledgerId: string;
    node: CategoryNode;
    accounts: readonly AccountSummary[];
    onClose: () => void;
    onSaved: () => void;
    /** What the merge did, for the panel's confirmation line. */
    onMerged?: (summary: CategoryMergeSummary) => void;
}

export function CategoryMergeDialog({ ledgerId, node: opened, accounts, onClose, onSaved, onMerged }: CategoryMergeDialogProps) {
    const merge = useMergeCategory({ ledgerId, node: opened, accounts, onClose, onSaved, onMerged });
    const { node, target, targetName, txns, kids } = merge;

    return (
        <>
        <Modal open onClose={onClose} titleId="cat-merge-title" className="max-w-sm">
            <div className="flex flex-col gap-3 p-5">
                <h2 id="cat-merge-title" className="text-base font-semibold text-text">
                    Merge “{merge.categoryPath(node.id, node.name)}”
                </h2>

                {!merge.hasTarget ? (
                    <p className="text-sm text-text-muted">
                        There’s no other category to merge into. Create one first, or
                        move this category instead.
                    </p>
                ) : (
                    <>
                        <div>
                            <FieldLabel>Merge into</FieldLabel>
                            <div className="mt-1">
                                <AccountCategoryPicker
                                    accounts={accounts}
                                    isEligible={merge.isEligible}
                                    valueId={merge.targetId}
                                    onChangeId={merge.setTargetId}
                                    placeholder="Pick a category…"
                                    pending={merge.isPending}
                                />
                            </div>
                        </div>
                        {targetName !== null ? (
                            <p className="rounded border border-border bg-surface-muted/40 p-2 text-xs leading-relaxed text-text-muted">
                                Moves{' '}
                                <span className="font-medium text-text">{txns} transaction{txns === 1 ? '' : 's'}</span>
                                {kids > 0 ? (
                                    <> and <span className="font-medium text-text">{kids} sub-categor{kids === 1 ? 'y' : 'ies'}</span></>
                                ) : null}{' '}
                                into <span className="font-medium text-text">{targetName}</span>, then
                                deactivates “{merge.categoryPath(node.id, node.name)}”. Reactivating it later
                                makes it selectable again, but it comes back empty: nothing moves back.
                            </p>
                        ) : null}
                        {targetName !== null ? (
                            // The merge moves a number somebody typed (ADR-0099), so it says so before it
                            // does: summed where both have a target for a month, and a target dropped
                            // where it would sit under another for that month, because a category and
                            // what is beneath it cannot both carry one.
                            <p className="rounded border border-border bg-surface-muted/40 p-2 text-xs leading-relaxed text-text-muted">
                                Budget targets move too. Where both categories have one for the same
                                month they are added together. A category and what is beneath it cannot
                                both have a target for a month, so where the merge would cause that, the
                                target on the lower category is dropped.
                            </p>
                        ) : null}
                        {merge.kindChanges && target !== null ? (
                            <p className="rounded border border-state-warning/40 bg-state-warning-soft p-2 text-xs leading-relaxed text-text">
                                These are different kinds. Those{' '}
                                <span className="font-medium">{txns} transaction{txns === 1 ? '' : 's'}</span>{' '}
                                move from{' '}
                                <span className="font-medium">{KIND_LABEL[node.categoryKind] ?? node.categoryKind}</span>{' '}
                                to{' '}
                                <span className="font-medium">{KIND_LABEL[target.categoryKind ?? ''] ?? target.categoryKind}</span>,
                                which changes the totals they count towards — for their whole history,
                                not just this month. This is the intended way to reclassify a category;
                                it is only worth being sure it is what you meant.
                            </p>
                        ) : null}
                    </>
                )}

                {merge.error !== null ? (
                    <p role="alert" className="text-xs text-state-danger">
                        <MergeRefusalText refusal={merge.error} ledgerId={ledgerId} />
                    </p>
                ) : null}

                <div className="mt-1 flex justify-end gap-2">
                    <Button type="button" variant="secondary" size="sm" onClick={onClose}
                        pending={merge.isPending}>
                        Cancel
                    </Button>
                    <Button type="button" variant="primary" size="sm" onClick={merge.submit}
                        disabled={merge.targetId === null} pending={merge.isPending} pendingLabel="Merging…">
                        Merge
                    </Button>
                </div>
            </div>
        </Modal>
        {merge.conflictDialog}
        </>
    );
}
