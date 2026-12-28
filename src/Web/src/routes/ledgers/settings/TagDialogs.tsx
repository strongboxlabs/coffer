import { useRef } from 'react';

import type { TagDto } from '@/lib/types';
import { ActionFooter } from '@/components/ui/ActionFooter';
import { Button } from '@/components/ui/Button';
import { FieldLabel } from '@/components/ui/FieldLabel';
import { Modal } from '@/components/ui/Modal';
import { cn } from '@/lib/cn';
import { TAG_PALETTE } from '@/lib/tagPalette';

import type { MergeSummary } from './mergeSummary';
import {
    TAG_NAME_MAX_LENGTH,
    useCreateTag,
    useEditTag,
    useMergeTag,
} from './useTagDialogs';

// Tag-management action dialogs (Tags v1): the desktop's drawing of the flows whose state and
// mutations live in useTagDialogs (the phone's sheets read the same hooks). Each dialog calls `onSaved`
// on success; the host TagsPanel owns cache invalidation. Form idiom mirrors CategoryDialogs /
// AccountEditorDialog (ADR-0023): labels above inputs, inline error, [Cancel] [confirm]
// footer.

const inputClass =
    'mt-1 w-full rounded-md border border-border bg-surface px-2 py-1.5 text-sm text-text ' +
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent';

/** Palette picker — the fixed swatch set (a tag with no colour reads gray;
 *  picking a swatch sets a hex). Editing has no "clear to gray" on purpose:
 *  the PATCH colour is set-only in v1, so once coloured a tag changes
 *  among swatches. A NEW tag can start with none, so `allowNone` adds that choice, drawn
 *  as the gray a tag with no colour is drawn in. `value` is the current lower-cased hex or null. */
function ColorSwatchPicker({
    value,
    onChange,
    allowNone = false,
}: {
    value: string | null;
    onChange: (color: string | null) => void;
    allowNone?: boolean;
}) {
    return (
        <div className="mt-1 flex flex-wrap items-center gap-1.5">
            {allowNone ? (
                <button
                    type="button"
                    onClick={() => onChange(null)}
                    aria-label="No colour"
                    aria-pressed={value === null}
                    className={cn(
                        'size-swatch-sm rounded-full border border-border bg-surface-hover',
                        value === null
                            ? 'ring-2 ring-accent ring-offset-1 ring-offset-surface'
                            : '',
                    )}
                />
            ) : null}
            {TAG_PALETTE.map((hex) => (
                <button
                    key={hex}
                    type="button"
                    onClick={() => onChange(hex)}
                    aria-label={`Colour ${hex}`}
                    aria-pressed={value === hex}
                    style={{ backgroundColor: hex }}
                    className={cn(
                        'size-swatch-sm rounded-full border border-black/10',
                        value === hex
                            ? 'ring-2 ring-accent ring-offset-1 ring-offset-surface'
                            : '',
                    )}
                />
            ))}
        </div>
    );
}

// ---------------------------------------------------------------------------
// Create
// ---------------------------------------------------------------------------

export interface TagCreateDialogProps {
    ledgerId: string;
    onClose: () => void;
    /** Called with the tag that was made, before the dialog closes. */
    onSaved: (tag: TagDto) => void;
}

/** Make a tag: a name, and a colour if one is wanted. The same rules as a rename. */
export function TagCreateDialog({ ledgerId, onClose, onSaved }: TagCreateDialogProps) {
    const create = useCreateTag({ ledgerId, onClose, onSaved });

    // Enter in the name field presses Create, so the press holds it as a click
    // does (ADR-0023 §L). An error stays until a new one replaces it, or the
    // dialog closes on success.
    const createRef = useRef<HTMLButtonElement | null>(null);

    return (
        <Modal open onClose={onClose} titleId="tag-create-title" className="max-w-sm">
            <div className="flex flex-col gap-3 p-5">
                <h2 id="tag-create-title" className="text-base font-semibold text-text">
                    New tag
                </h2>
                <div>
                    <FieldLabel htmlFor="tag-create-name">Name</FieldLabel>
                    <input
                        id="tag-create-name"
                        className={inputClass}
                        value={create.name}
                        maxLength={TAG_NAME_MAX_LENGTH}
                        onChange={(e) => create.setName(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter') createRef.current?.click(); }}
                    />
                </div>
                <div>
                    <FieldLabel>Colour</FieldLabel>
                    <ColorSwatchPicker value={create.color} onChange={create.setColor} allowNone />
                </div>

                {create.error !== null ? (
                    <p role="alert" className="text-xs text-state-danger">{create.error}</p>
                ) : null}

                <ActionFooter
                    className="mt-1"
                    confirmRef={createRef}
                    cancel={{ label: 'Cancel', onClick: onClose, pending: create.isPending }}
                    confirm={{
                        label: 'Create',
                        pendingLabel: 'Creating…',
                        onClick: create.submit,
                        pending: create.isPending,
                    }}
                />
            </div>
        </Modal>
    );
}

// ---------------------------------------------------------------------------
// Edit (rename + recolor)
// ---------------------------------------------------------------------------

export interface TagEditDialogProps {
    ledgerId: string;
    tag: TagDto;
    /** Full ledger tag list — used to resolve a rename collision to the
     *  existing tag so the dialog can offer a merge. */
    allTags: readonly TagDto[];
    onClose: () => void;
    onSaved: () => void;
    /** The user hit a name collision and chose to merge into the existing
     *  tag instead — the panel opens the merge dialog targeting it. */
    onRequestMerge: (target: TagDto, source: TagDto) => void;
}

export function TagEditDialog({
    ledgerId, tag, allTags, onClose, onSaved, onRequestMerge,
}: TagEditDialogProps) {
    const edit = useEditTag({ ledgerId, tag, allTags, onClose, onSaved });
    const { base, refusal } = edit;

    // Enter in the name field presses Save, so the press holds it as a click
    // does (ADR-0023 §L).
    const saveRef = useRef<HTMLButtonElement | null>(null);

    return (
        <>
        <Modal open onClose={onClose} titleId="tag-edit-title" className="max-w-sm">
            <div className="flex flex-col gap-3 p-5">
                <h2 id="tag-edit-title" className="text-base font-semibold text-text">
                    Edit tag
                </h2>
                <div>
                    <FieldLabel htmlFor="tag-edit-name">Name</FieldLabel>
                    <input
                        id="tag-edit-name"
                        className={inputClass}
                        value={edit.name}
                        maxLength={TAG_NAME_MAX_LENGTH}
                        onChange={(e) => edit.setName(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter') saveRef.current?.click(); }}
                    />
                </div>
                <div>
                    <FieldLabel>Colour</FieldLabel>
                    <ColorSwatchPicker value={edit.color} onChange={edit.setColor} />
                </div>

                {refusal !== null ? (
                    <div role="alert" className="text-xs text-state-danger">
                        {refusal.message}
                        {refusal.collision !== null ? (
                            <div className="mt-1">
                                <button
                                    type="button"
                                    className="text-accent underline"
                                    onClick={() => onRequestMerge(refusal.collision!, base)}
                                >
                                    Merge “{base.name}” into “{refusal.collision.name}” instead…
                                </button>
                            </div>
                        ) : null}
                    </div>
                ) : null}

                <div className="mt-1 flex justify-end gap-2">
                    <Button type="button" variant="secondary" size="sm" onClick={onClose}
                        pending={edit.isPending}>
                        Cancel
                    </Button>
                    <Button ref={saveRef} type="button" variant="primary" size="sm" onClick={edit.submit}
                        pending={edit.isPending} pendingLabel="Saving…">
                        Save
                    </Button>
                </div>
            </div>
        </Modal>
        {edit.conflictDialog}
        </>
    );
}

// ---------------------------------------------------------------------------
// Merge
// ---------------------------------------------------------------------------

export interface MergeTagDialogProps {
    ledgerId: string;
    tag: TagDto;
    allTags: readonly TagDto[];
    /** Preselect a target (e.g. from a rename-collision flow). */
    presetTargetId?: string | null;
    onClose: () => void;
    onSaved: () => void;
    /** What the merge did, for the panel's confirmation line. */
    onMerged?: (summary: MergeSummary) => void;
}

export function MergeTagDialog({
    ledgerId, tag, allTags, presetTargetId, onClose, onSaved, onMerged,
}: MergeTagDialogProps) {
    const merge = useMergeTag({ ledgerId, tag, allTags, presetTargetId, onClose, onSaved, onMerged });
    const { source, targets, target } = merge;

    return (
        <>
        <Modal open onClose={onClose} titleId="tag-merge-title" className="max-w-sm">
            <div className="flex flex-col gap-3 p-5">
                <h2 id="tag-merge-title" className="text-base font-semibold text-text">
                    Merge “{source.name}”
                </h2>

                {targets.length === 0 ? (
                    <p className="text-sm text-text-muted">
                        There’s no other tag to merge into. Create another tag first.
                    </p>
                ) : (
                    <>
                        <div>
                            <FieldLabel htmlFor="tag-merge-target">Merge into</FieldLabel>
                            <select
                                id="tag-merge-target"
                                className={inputClass}
                                value={merge.targetId ?? ''}
                                onChange={(e) => merge.setTargetId(e.target.value || null)}
                            >
                                <option value="">Pick a tag…</option>
                                {targets.map((t) => (
                                    <option key={t.id} value={t.id}>
                                        {t.name}
                                    </option>
                                ))}
                            </select>
                        </div>
                        {target !== null ? (
                            <p className="rounded border border-border bg-surface-muted/40 p-2 text-xs leading-relaxed text-text-muted">
                                {/* The stored pairings, not the transactions a register shows the tag on: the
                                    merge repoints every one, including those behind a line's own tags, and the
                                    confirmation afterwards counts the same. */}
                                Moves{' '}
                                <span className="font-medium text-text">
                                    {tag.usageCount} tag assignment{tag.usageCount === 1 ? '' : 's'}
                                </span>{' '}
                                onto <span className="font-medium text-text">{target.name}</span>,
                                then permanently deletes “{tag.name}”. Transactions already carrying
                                “{target.name}” keep a single tag, and saved reports filtered on
                                “{tag.name}” filter on “{target.name}” instead.
                            </p>
                        ) : null}
                    </>
                )}

                {merge.error !== null ? (
                    <p role="alert" className="text-xs text-state-danger">{merge.error}</p>
                ) : null}

                <div className="mt-1 flex justify-end gap-2">
                    <Button type="button" variant="secondary" size="sm" onClick={onClose}
                        pending={merge.isPending}>
                        Cancel
                    </Button>
                    <Button type="button" variant="primary" size="sm"
                        onClick={merge.submit}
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
