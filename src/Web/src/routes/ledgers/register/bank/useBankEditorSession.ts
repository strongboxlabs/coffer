import { useState } from 'react';

import type { ApiError } from '@/lib/api';
import type { DisplayRow } from '@/lib/splitCollapse';
import type {
    BankRow,
    CreateTransactionRequest,
    PatchTransactionRequest,
    RegisterEntry,
} from '@/lib/types';

import { saveRefusal } from '../../saveErrorWords';
import type { TxnRowNewPrefill } from '../../TxnRowEdit';
import type { FocusedRow } from '../shell/useFocusedRow';
import { openedVersionOf, savedRowFocusId } from './bankRegisterModel';
import { rowsToDuplicatePrefill } from './duplicatePrefill';

export interface UseBankEditorSessionArgs {
    accountId: string;
    /** The rows the list shows: an edit opens on the version the window shows now. */
    displayRows: readonly DisplayRow<BankRow>[];
    /** Save an edit (`useBankRegisterActions.patch`); resolves to the saved header's entries. */
    patch: (
        headerId: string, body: PatchTransactionRequest, openedVersion: number | null,
    ) => Promise<RegisterEntry[]>;
    /** Create a transaction (`useBankRegisterActions.create`); resolves once confirmed. */
    create: (body: CreateTransactionRequest) => Promise<unknown>;
    /** The focus cursor a save moves onto the saved row's new identity. */
    focus: Pick<FocusedRow, 'setFocusedRowId'>;
}

/** A reminder prefilled from a row: the account it is the register of, and the row's postings. */
export interface ReminderFromBank {
    sourceAccountId: string;
    prefill: TxnRowNewPrefill;
}

/**
 * Which transaction the bank register's editor is open on: none, an existing header being
 * edited, or a new one (blank, or seeded from a row or a whole split by Duplicate), the
 * reminder a row's Create reminder hands to the reminder editor, and the save error the
 * open editor shows. Also what the register does when the editor reports a save or a create:
 * a saved row's cursor is retargeted at the row's new identity (a single that became a split
 * is `g:<group>` now), and a created one closes the form and drops the copy's seed.
 *
 * The editor itself is host-owned: it is handed `saveEdit` / `saveCreate` as its
 * `onSavePatch` / `onSaveCreate`, the session's `saveError` and the register's `isSaving`.
 * Keyboard navigation and the arrival focus stay the host's; the session only moves the
 * cursor onto a saved row.
 */
export function useBankEditorSession({
    accountId,
    displayRows,
    patch,
    create,
    focus,
}: UseBankEditorSessionArgs) {
    const { setFocusedRowId } = focus;

    // Which header (if any) is in row-level edit mode. The edit row shows ALL editable
    // fields at once with Save / Cancel, not per-cell commit-on-blur.
    const [editingHeaderId, setEditingHeaderId] = useState<string | null>(null);
    // The version of the row being edited as the editor opened on it (FU-100, ADR-0126).
    const [editOpenedVersion, setEditOpenedVersion] = useState<number | null>(null);
    // Whether a new-transaction row is being composed. Mutually exclusive with
    // editingHeaderId: entering one cancels the other.
    const [isCreatingNew, setIsCreatingNew] = useState(false);
    const [saveError, setSaveError] = useState<string | ApiError | null>(null);

    // Duplicate prefill — when set, the new-transaction form opens prefilled with the
    // source's header fields + postings (posted_at still defaults to today). One unified
    // shape: a single-row duplicate carries one posting, a split duplicate carries all its
    // legs (see `rowsToDuplicatePrefill`). Cleared on cancel, on a successful create and when a
    // row editor opens, so the next "+ New" starts blank.
    const [duplicateSource, setDuplicateSource] = useState<TxnRowNewPrefill | null>(null);

    // ADR-0051 slice C: "Create reminder" from a row opens the reminder editor prefilled
    // (source = this account, postings from the row[s]); the schedule is left blank. Reuses
    // the Duplicate row->prefill mapping.
    const [reminderFrom, setReminderFrom] = useState<ReminderFromBank | null>(null);

    function startEdit(headerId: string) {
        // The edited header's version as the window shows it now, which is what the editor
        // is seeded from: the save names it, whatever a later window reload brings in.
        setEditOpenedVersion(openedVersionOf(displayRows, headerId));
        setEditingHeaderId(headerId);
        setIsCreatingNew(false);
        // A Duplicate's seed belongs to the new-transaction form it opened; an edit that
        // replaces that form must not leave it behind for a later "+ New".
        setDuplicateSource(null);
        setSaveError(null);
    }

    function startCreate() {
        setIsCreatingNew(true);
        setEditingHeaderId(null);
        setSaveError(null);
    }

    /** Open the new-transaction editor seeded with a copy of the rows (Duplicate): a whole
     *  split's lines, or the one row. */
    function startDuplicate(rows: readonly BankRow[]) {
        setDuplicateSource(rowsToDuplicatePrefill(rows));
        startCreate();
    }

    /** Open the reminder editor seeded from the rows (Create reminder). */
    function startReminder(rows: readonly BankRow[]) {
        setReminderFrom({ sourceAccountId: accountId, prefill: rowsToDuplicatePrefill(rows) });
    }

    function cancelEdit() {
        setEditingHeaderId(null);
        setIsCreatingNew(false);
        setDuplicateSource(null);
        setSaveError(null);
    }

    // A save error stays shown until this save's result replaces or clears it, never at
    // the press: cleared then, the alert would go and move the editor's Save from under
    // the pointer (ADR-0023 §L).
    async function saveEdit(headerId: string, body: PatchTransactionRequest) {
        try {
            const savedEntries = await patch(headerId, body, editOpenedVersion);
            setSaveError(null);
            setEditingHeaderId(null);
            // Move the keyboard cursor onto the saved row's NEW id. Important when the patch
            // reshaped the entry: single → split changes the row id from the source leg id to
            // `g:<headerId>`, and the previous focused id would silently become a no-op. The
            // patch has already swapped the entries into the window (same logical index, no
            // scroll change); we just need to retarget focus, onto the header's first row.
            const savedEntry = savedEntries[0];
            if (savedEntry !== undefined) setFocusedRowId(savedRowFocusId(savedEntry));
        } catch (error) {
            setSaveError(saveRefusal(error));
        }
    }

    async function saveCreate(body: CreateTransactionRequest) {
        try {
            await create(body);
            setSaveError(null);
            setIsCreatingNew(false);
            // The seed belonged to the copy that was just saved: the next "+ New" is blank.
            setDuplicateSource(null);
        } catch (error) {
            setSaveError(saveRefusal(error));
        }
    }

    return {
        editingHeaderId,
        isCreatingNew,
        /** True while any editor is open. */
        isEditing: editingHeaderId !== null || isCreatingNew,
        saveError,
        duplicateSource,
        reminderFrom,
        clearReminder: () => setReminderFrom(null),
        startEdit,
        startCreate,
        startDuplicate,
        startReminder,
        cancelEdit,
        saveEdit,
        saveCreate,
    };
}

export type BankEditorSession = ReturnType<typeof useBankEditorSession>;
