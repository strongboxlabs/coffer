import { useId, useMemo, useRef, useState } from 'react';

import { ActionFooter } from '@/components/ui/ActionFooter';
import { FIELD_ERROR_CLASS, PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { FieldLabel } from '@/components/ui/FieldLabel';
import { Input } from '@/components/ui/Input';
import { cn } from '@/lib/cn';

import { PhoneFieldScope } from '../../phone/PhoneFieldScope';
import { SearchableChoiceSheet } from '../../phone/SearchableChoiceSheet';
import { EditorFooter } from '../../register/investment/phone/editor/EditorFooter';
import { EditorSheetFrame } from '../../register/investment/phone/editor/EditorSheetFrame';
import { PickerRow } from '../../register/investment/phone/editor/PickerRow';
import { PhoneSheet } from '../../register/investment/phone/PhoneSheet';
import type { MergeTagDialogProps, TagCreateDialogProps, TagEditDialogProps } from '../TagDialogs';
import { TAG_NAME_MAX_LENGTH, useCreateTag, useEditTag, useMergeTag } from '../useTagDialogs';
import { TagColourSwatches } from './TagColourSwatches';

// The tag flows as sheets (ADR-0135, the phone Tags tab): the desktop dialogs' other drawing over the
// same form hooks (`useCreateTag`, `useEditTag`, `useMergeTag`), so a tag is written one way whichever
// layout draws the form: the same fields, the same refusals in the same words, the same request bodies.
// Each calls `onSaved` on success, and the host owns the cache invalidation, as on the desktop.
//
// New tag and Edit tag are partial sheets (one field and the swatches); Merge is a full-height sheet
// (a picker row, the paragraph of what moves). A version conflict on Edit or Merge asks in a sheet too
// (`placement: 'sheet'`). While a save is in flight the sheet refuses Close, Escape and Back.

/** A refusal's line: the desktop's error colour at the phone's 13px. */
const REFUSAL_CLASS = cn(FIELD_ERROR_CLASS, PHONE_FIELD_TEXT.note);

// ---------------------------------------------------------------------------
// Create
// ---------------------------------------------------------------------------

/** Make a tag: a name, and a colour if one is wanted ("No colour" is chosen to start). */
export function TagCreateSheet({ ledgerId, onClose, onSaved }: TagCreateDialogProps) {
    const create = useCreateTag({ ledgerId, onClose, onSaved });
    const nameId = useId();
    const colourId = useId();
    // Return in the name field presses Create, so the press holds it as a tap does (pending.ts).
    const createRef = useRef<HTMLButtonElement | null>(null);

    return (
        <PhoneSheet
            title="New tag"
            onClose={onClose}
            dismissible={!create.isPending}
            backRefused={create.isPending}
            aboveKeypad
            footer={(
                <ActionFooter
                    layout="stacked"
                    confirmRef={createRef}
                    cancel={{ label: 'Cancel', onClick: onClose, pending: create.isPending }}
                    confirm={{
                        label: 'Create',
                        pendingLabel: 'Creating…',
                        onClick: create.submit,
                        pending: create.isPending,
                    }}
                />
            )}
        >
            <PhoneFieldScope>
                <div className="flex flex-col gap-4 p-4">
                    <div className="flex flex-col gap-1.5">
                        <FieldLabel htmlFor={nameId}>Name</FieldLabel>
                        <Input
                            id={nameId}
                            value={create.name}
                            maxLength={TAG_NAME_MAX_LENGTH}
                            autoComplete="off"
                            pending={create.isPending}
                            onChange={(e) => create.setName(e.target.value)}
                            onKeyDown={(e) => { if (e.key === 'Enter') createRef.current?.click(); }}
                        />
                    </div>
                    <div role="group" aria-labelledby={colourId} className="flex flex-col gap-1.5">
                        <FieldLabel id={colourId}>Colour</FieldLabel>
                        <TagColourSwatches
                            value={create.color}
                            onChange={create.setColor}
                            allowNone
                            pending={create.isPending}
                        />
                    </div>
                    {create.error !== null ? (
                        <p role="alert" className={REFUSAL_CLASS}>{create.error}</p>
                    ) : null}
                </div>
            </PhoneFieldScope>
        </PhoneSheet>
    );
}

// ---------------------------------------------------------------------------
// Edit (rename + recolour)
// ---------------------------------------------------------------------------

/**
 * Rename or recolour a tag. A name that is taken says so, and offers to merge this tag into the one
 * that has it (a 44px row under the refusal). Edit has no "No colour": the edit endpoint sets a colour
 * and cannot clear one, as on the desktop.
 */
export function TagEditSheet({ ledgerId, tag, allTags, onClose, onSaved, onRequestMerge }: TagEditDialogProps) {
    const edit = useEditTag({ ledgerId, tag, allTags, onClose, onSaved, placement: 'sheet' });
    const { base, refusal } = edit;
    const nameId = useId();
    const colourId = useId();
    const saveRef = useRef<HTMLButtonElement | null>(null);

    return (
        <>
            <PhoneSheet
                title="Edit tag"
                onClose={onClose}
                dismissible={!edit.isPending}
                backRefused={edit.isPending}
                aboveKeypad
                footer={(
                    <ActionFooter
                        layout="stacked"
                        confirmRef={saveRef}
                        cancel={{ label: 'Cancel', onClick: onClose, pending: edit.isPending }}
                        confirm={{
                            label: 'Save',
                            pendingLabel: 'Saving…',
                            onClick: edit.submit,
                            pending: edit.isPending,
                        }}
                    />
                )}
            >
                <PhoneFieldScope>
                    <div className="flex flex-col gap-4 p-4">
                        <div className="flex flex-col gap-1.5">
                            <FieldLabel htmlFor={nameId}>Name</FieldLabel>
                            <Input
                                id={nameId}
                                value={edit.name}
                                maxLength={TAG_NAME_MAX_LENGTH}
                                autoComplete="off"
                                pending={edit.isPending}
                                onChange={(e) => edit.setName(e.target.value)}
                                onKeyDown={(e) => { if (e.key === 'Enter') saveRef.current?.click(); }}
                            />
                        </div>
                        <div role="group" aria-labelledby={colourId} className="flex flex-col gap-1.5">
                            <FieldLabel id={colourId}>Colour</FieldLabel>
                            <TagColourSwatches value={edit.color} onChange={edit.setColor} pending={edit.isPending} />
                        </div>
                        {refusal !== null ? (
                            <div role="alert" className={REFUSAL_CLASS}>
                                {refusal.message}
                                {refusal.collision !== null ? (
                                    <button
                                        type="button"
                                        className={cn(
                                            'mt-1 flex min-h-control-44px w-full items-center rounded text-left text-accent underline',
                                            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                                        )}
                                        onClick={() => onRequestMerge(refusal.collision!, base)}
                                    >
                                        Merge “{base.name}” into “{refusal.collision.name}” instead…
                                    </button>
                                ) : null}
                            </div>
                        ) : null}
                    </div>
                </PhoneFieldScope>
            </PhoneSheet>
            {edit.conflictDialog}
        </>
    );
}

// ---------------------------------------------------------------------------
// Merge
// ---------------------------------------------------------------------------

/**
 * Fold one tag into another. The target is a picker row opening a searchable list of the other tags,
 * A to Z (the tag being folded away is not among them); the desktop's native select is the same
 * choice. What moves is said at 13px once a target is chosen, and Merge stays off until one is.
 */
export function TagMergeSheet({
    ledgerId, tag, allTags, presetTargetId, onClose, onSaved, onMerged,
}: MergeTagDialogProps) {
    const merge = useMergeTag({
        ledgerId, tag, allTags, presetTargetId, onClose, onSaved, onMerged, placement: 'sheet',
    });
    const { source, targets, target } = merge;
    const [picking, setPicking] = useState(false);
    const saveRef = useRef<HTMLButtonElement | null>(null);
    const choices = useMemo(() => targets.map((t) => ({ value: t.id, label: t.name })), [targets]);

    return (
        <>
            <EditorSheetFrame
                title={`Merge “${source.name}”`}
                pending={merge.isPending}
                onClose={onClose}
                bodySections={targets.length === 0 ? (
                    <p className={cn('text-text-muted', PHONE_FIELD_TEXT.note)}>
                        There’s no other tag to merge into. Create another tag first.
                    </p>
                ) : (
                    <>
                        <PickerRow
                            label="Merge into"
                            value={target?.name ?? null}
                            placeholder="Pick a tag…"
                            pending={merge.isPending}
                            onOpen={() => setPicking(true)}
                        />
                        {target !== null ? (
                            <p
                                // The desktop's relaxed leading, after the note's own so it is the one that stays.
                                className={cn(
                                    'rounded border border-border bg-surface-muted/40 p-3 text-text-muted',
                                    PHONE_FIELD_TEXT.note,
                                    'leading-relaxed',
                                )}
                            >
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
                footer={(
                    <EditorFooter
                        reasons={[]}
                        summary={null}
                        saveError={merge.error}
                        onCancel={onClose}
                        onSave={merge.submit}
                        saveRef={saveRef}
                        saveLabel="Merge"
                        savingLabel="Merging…"
                        saveBlocked={merge.targetId === null}
                        pending={merge.isPending}
                        submittingNow={merge.isPending}
                    />
                )}
                besideSheets={picking ? (
                    <SearchableChoiceSheet
                        title="Merge into"
                        options={choices}
                        value={merge.targetId}
                        searchLabel="Search tags"
                        placeholder="Search tags"
                        onPick={(id) => { merge.setTargetId(id); setPicking(false); }}
                        onClose={() => setPicking(false)}
                    />
                ) : null}
            />
            {merge.conflictDialog}
        </>
    );
}
