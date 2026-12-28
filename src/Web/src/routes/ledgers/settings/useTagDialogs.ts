import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useMutation } from '@/lib/mutation';

import { ApiError, cleanupUnusedTags, createTag, deleteTag, mergeTag, patchTag } from '@/lib/api';
import type { CreateTagRequest, MergeTagResponse, PatchTagRequest, TagDto } from '@/lib/types';
import { useEntityConflict } from '@/components/conflict/useEntityConflict';
import { useSeeded } from '@/components/conflict/useSeeded';
import { pushDiff, text, type ConflictLine } from '@/components/conflict/conflictLines';
import type { ModalPlacement } from '@/components/ui/Modal';
import { errorMessage } from '@/lib/errorMessage';
import { invalidateHomeReads } from '@/lib/registerInvalidation';

import type { MergeSummary } from './mergeSummary';

// The state, the rules and the mutations of the tag flows: create, edit (rename + recolour), merge,
// delete and remove-unused. The desktop's dialogs and the phone's sheets both read them, so a tag is
// written one way whichever layout draws the form. The form hooks own one flow's draft and its
// mutation and call `onSaved` on success; `useTagDialogs` is the host's: which flow is open, the
// cache invalidation, the delete and the cleanup (Tags v1, ADR-0111).

/** What a tag's version conflict carries as `current`, as far as the flows read it: the tag
 *  as the list loads it (the guessed member names live HERE). */
interface TagConflictCurrent {
    name?: string;
    color?: string | null;
    version?: number;
}

/** The longest a tag's name may be, which the name field holds. */
export const TAG_NAME_MAX_LENGTH = 64;

// ---------------------------------------------------------------------------
// Create
// ---------------------------------------------------------------------------

export interface UseCreateTagOptions {
    ledgerId: string;
    onClose: () => void;
    /** Called with the tag that was made, before the dialog closes. */
    onSaved: (tag: TagDto) => void;
}

/** Make a tag: a name, and a colour if one is wanted. The same rules as a rename. */
export function useCreateTag({ ledgerId, onClose, onSaved }: UseCreateTagOptions) {
    const [name, setName] = useState('');
    const [color, setColor] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const trimmed = name.trim();

    const createMut = useMutation({
        mutationFn: () => {
            const body: CreateTagRequest = { name: trimmed };
            if (color !== null) body.color = color;
            return createTag(ledgerId, body);
        },
        onSuccess: (tag) => { onSaved(tag); onClose(); },
        onError: (e) => {
            if (e instanceof ApiError && e.code === 'tag-name-exists') {
                setError(`A tag named “${trimmed}” already exists.`);
                return;
            }
            setError(errorMessage(e, 'Could not create the tag.'));
        },
    });

    return {
        name, setName,
        color, setColor,
        error,
        isPending: createMut.isPending,
        // An error stays until a new one replaces it, or the dialog closes on success.
        submit: () => {
            if (trimmed.length === 0) { setError('Name is required.'); return; }
            createMut.mutate();
        },
    };
}

// ---------------------------------------------------------------------------
// Edit (rename + recolour)
// ---------------------------------------------------------------------------

export interface UseEditTagOptions {
    ledgerId: string;
    tag: TagDto;
    /** Full ledger tag list — used to resolve a rename collision to the
     *  existing tag so the form can offer a merge. */
    allTags: readonly TagDto[];
    onClose: () => void;
    onSaved: () => void;
    /** Where the version-conflict dialog sits: the desktop's centred one by default. */
    placement?: ModalPlacement;
}

/** A refusal, with the tag it collided with on a name collision, surfaced so the user can merge into
 *  it (ADR-0077 D3). */
export interface TagRefusal {
    message: string;
    collision: TagDto | null;
}

export function useEditTag({ ledgerId, tag, allTags, onClose, onSaved, placement }: UseEditTagOptions) {
    // The tag as the form was seeded from it, with its version: a list refetch while the
    // dialog is open (window focus, another tab's write) is not adopted, so the save names the
    // version of the name and colour shown and a change made meanwhile conflicts (ADR-0126).
    const { seed: base, reseat } = useSeeded(tag);
    const [name, setName] = useState(base.name);
    const [color, setColor] = useState<string | null>(base.color);
    // One state, so a new refusal replaces both the message and the collision at once.
    const [refusal, setRefusal] = useState<TagRefusal | null>(null);

    const trimmed = name.trim();
    const nameChanged = trimmed.length > 0 && trimmed !== base.name;
    // The colour is set-only (the PATCH has no clear-to-none): picking a colour that is not the
    // stored one is a change, and nothing else about the colour is.
    const colorChanged = color !== null && color !== base.color;

    const conflict = useEntityConflict(placement);
    const saveMut = useMutation({
        mutationFn: () => conflict.guard<unknown, TagConflictCurrent>({
            noun: 'tag',
            action: 'save',
            version: base.version,
            send: (version) => {
                const body: PatchTagRequest = { version };
                if (nameChanged) body.name = trimmed;
                if (colorChanged) body.color = color!;
                return patchTag(ledgerId, base.id, body);
            },
            lines: (current) => {
                const out: ConflictLine[] = [];
                if (nameChanged) pushDiff(out, 'Name', trimmed, text(current.name));
                if (colorChanged) pushDiff(out, 'Colour', color!, (current.color ?? '').toLowerCase());
                return out;
            },
        }),
        onSuccess: (result) => {
            if (!result.discarded) { onSaved(); onClose(); return; }
            // Use current: the fields take what is saved now, and the list is read again.
            onSaved();
            if (result.current === null) { onClose(); return; }
            const now = result.current;
            reseat({
                ...base,
                name: now.name ?? base.name,
                color: now.color ?? null,
                version: now.version ?? base.version,
            });
            setName(now.name ?? base.name);
            setColor(now.color ?? null);
            setRefusal(null);
        },
        onError: (e) => {
            if (e instanceof ApiError && e.code === 'tag-name-exists') {
                const existing = allTags.find(
                    (t) => t.id !== base.id && t.name.toLowerCase() === trimmed.toLowerCase(),
                );
                setRefusal({ message: `A tag named “${trimmed}” already exists.`, collision: existing ?? null });
                return;
            }
            setRefusal({ message: errorMessage(e, 'Could not save the tag.'), collision: null });
        },
    });

    return {
        /** The tag as the form was seeded from it. */
        base,
        name, setName,
        color, setColor,
        nameChanged, colorChanged,
        refusal,
        isPending: saveMut.isPending,
        conflictDialog: conflict.dialog,
        // An error stays shown while a retry is in flight, until its result replaces it or the
        // dialog closes: cleared at the press, the alert above Save would go and move Save from
        // under the pointer (ADR-0023 §L).
        submit: () => {
            if (trimmed.length === 0) { setRefusal({ message: 'Name is required.', collision: null }); return; }
            if (!nameChanged && !colorChanged) { onClose(); return; }
            saveMut.mutate();
        },
    };
}

// ---------------------------------------------------------------------------
// Merge
// ---------------------------------------------------------------------------

export interface UseMergeTagOptions {
    ledgerId: string;
    tag: TagDto;
    allTags: readonly TagDto[];
    /** Preselect a target (e.g. from a rename-collision flow). */
    presetTargetId?: string | null;
    onClose: () => void;
    onSaved: () => void;
    /** What the merge did, for the host's confirmation line. */
    onMerged?: (summary: MergeSummary) => void;
    placement?: ModalPlacement;
}

export function useMergeTag({
    ledgerId, tag, allTags, presetTargetId, onClose, onSaved, onMerged, placement,
}: UseMergeTagOptions) {
    // The source tag as the dialog opened on it; its version is the one sent (ADR-0126).
    const { seed: source } = useSeeded(tag);
    const targets = useMemo(
        () => allTags.filter((t) => t.id !== source.id).sort((a, b) => a.name.localeCompare(b.name)),
        [allTags, source.id],
    );
    const [targetId, setTargetId] = useState<string | null>(presetTargetId ?? null);
    const [error, setError] = useState<string | null>(null);

    const target = targets.find((t) => t.id === targetId) ?? null;

    const conflict = useEntityConflict(placement);
    const mergeMut = useMutation({
        // The version is the tag being folded away (the source), as the dialog opened on it.
        mutationFn: () => conflict.guard<MergeTagResponse, TagConflictCurrent>({
            noun: 'tag',
            action: 'merge',
            version: source.version,
            send: (version) => mergeTag(ledgerId, source.id, { intoTagId: targetId!, version }),
        }),
        onSuccess: (result) => {
            // Use current abandons the merge: the list is read again and the dialog closes.
            if (result.discarded) { onSaved(); onClose(); return; }
            const response = result.value;
            onMerged?.({
                from: source.name,
                into: target?.name ?? '',
                assignmentsMoved: response.transactionsRepointed,
                // Counts only the reports this user can see; a member's private
                // report is repointed too, and never named or counted.
                savedReportsRepointed: response.savedReportsRepointed,
            });
            onSaved();
            onClose();
        },
        onError: (e) => setError(errorMessage(e, 'Could not merge the tag.')),
    });

    return {
        source,
        /** The other tags, A to Z: what this one can be merged into. */
        targets,
        targetId, setTargetId,
        target,
        error,
        isPending: mergeMut.isPending,
        conflictDialog: conflict.dialog,
        submit: () => mergeMut.mutate(),
    };
}

// ---------------------------------------------------------------------------
// The host: which flow is open, what a save refreshes, delete and remove-unused
// ---------------------------------------------------------------------------

/** The flow open over the list, if any. Delete is a confirm of its own. */
export type TagDialogState =
    | { kind: 'create' }
    | { kind: 'edit'; tag: TagDto }
    | { kind: 'merge'; tag: TagDto; presetTargetId?: string | null };

export interface UseTagDialogsOptions {
    ledgerId: string;
    /** Where the version-conflict dialog of the delete sits: the desktop's centred one by default. */
    placement?: ModalPlacement;
}

/**
 * The host of the tag flows (the Tags tab and, on the phone, its sheets): the open flow, the last
 * merge's confirmation, the delete confirm with its mutation, Remove N unused, and what a save refreshes.
 * The flows' own drafts are the form hooks above.
 */
export function useTagDialogs({ ledgerId, placement }: UseTagDialogsOptions) {
    const queryClient = useQueryClient();
    const [dialog, setDialog] = useState<TagDialogState | null>(null);
    // The confirmation of the last merge, until the next action replaces it.
    const [mergeNotice, setMergeNotice] = useState<string | null>(null);
    const [deleteTarget, setDeleteTarget] = useState<TagDto | null>(null);

    // A tag mutation ripples into the register (row chips read tag names +
    // colours) and the editor/filter autocomplete. ['register', …] is the
    // ADR-0079 canonical key that reloads a mounted register (not a dead key).
    const onSaved = () => {
        void queryClient.invalidateQueries({ queryKey: ['tags', ledgerId] });
        void queryClient.invalidateQueries({ queryKey: ['register', ledgerId] });
        // What a tag's transactions list shows is the same ledger data.
        void queryClient.invalidateQueries({ queryKey: ['tag-transactions', ledgerId] });
        // The home screen's recent and to-review rows draw each row's tags by name and colour.
        invalidateHomeReads(queryClient, ledgerId);
    };
    // A merge also repoints every saved report filtered on the merged-away tag (ADR-0104
    // D3, as amended by ADR-0108 D12), so the saved reports and the rail's pins, which
    // carry each report's spec, are read again. A pin left holding the old tag would open
    // its report as filtered on a tag that no longer exists, and a Save from there would
    // write that tag back over the repoint.
    const onMergeSaved = () => {
        onSaved();
        void queryClient.invalidateQueries({ queryKey: ['saved-reports', ledgerId] });
        void queryClient.invalidateQueries({ queryKey: ['report-pins', ledgerId] });
    };

    // A dialog or a confirm keeps the row it was opened on, version and all, so a write made
    // meanwhile conflicts rather than being overwritten (ADR-0126).
    const conflict = useEntityConflict(placement);

    const deleteMut = useMutation({
        mutationFn: (tag: TagDto) => conflict.guard<void, unknown>({
            noun: 'tag',
            action: 'delete',
            version: tag.version,
            send: (version) => deleteTag(ledgerId, tag.id, version),
        }),
        // Use current abandons the delete: the list is read again and the confirm closes.
        onSuccess: () => { onSaved(); setDeleteTarget(null); },
    });
    const cleanupMut = useMutation({
        mutationFn: () => cleanupUnusedTags(ledgerId),
        onSuccess: onSaved,
    });

    return {
        dialog, setDialog,
        mergeNotice, setMergeNotice,
        onSaved, onMergeSaved,
        deleteTarget, setDeleteTarget, deleteMut,
        cleanupMut,
        /** Delete asks first: the last attempt's failure is cleared and the confirm opens on the row. */
        askDelete: (tag: TagDto) => { deleteMut.reset(); setDeleteTarget(tag); },
        /** The version-conflict dialog of the delete, for the host to render. */
        conflictDialog: conflict.dialog,
    };
}
