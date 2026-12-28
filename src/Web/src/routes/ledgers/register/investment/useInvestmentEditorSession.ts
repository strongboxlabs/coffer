import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { fetchHeaderLegs } from '@/lib/api';
import { versionOfHeader, windowVersionOfHeader } from '@/lib/api/transactionVersion';
import type { RegisterEntry } from '@/lib/types';
import {
    entryPostedAt,
    type UseWindowedRegisterResult,
} from '@/lib/useWindowedRegister';

import { investmentEditContext } from '../../investment-edit/editContext';
import type { InvestmentTxnRowEditMode } from '../../investment-edit/InvestmentTxnRowEdit';
import type { InvestmentTxnDraft } from '../../investment-edit/validation';
import type { ConflictLabels } from '../shell/transactionConflictLines';
import type {
    UseRegisterControllerResult,
} from '../shell/useRegisterController';
import type { UseTransactionConflict } from '../shell/useTransactionConflict';
import type { ReminderFromInvestment } from './useInvestmentRowMenu';

export interface UseInvestmentEditorSessionArgs {
    ledgerId: string;
    accountId: string;
    register: Pick<UseWindowedRegisterResult, 'entries' | 'refresh' | 'replaceHeaderEntries'>;
    /** The shared controller's in-place helpers over the window. */
    refreshLoadedBalances: UseRegisterControllerResult['refreshLoadedBalances'];
    reseatIfMoved: UseRegisterControllerResult['reseatIfMoved'];
    /** What the register does with a saved row's entries (`useInvestmentRegisterActions`). */
    applySavedEntries: (savedHeaderId: string, entries: readonly RegisterEntry[]) => void;
    /** The page's one stale-version dialog, shared with every other single-row write. */
    conflicts: Pick<UseTransactionConflict, 'guard'>;
    conflictLabels: ConflictLabels;
}

/**
 * Which transaction the investment register's editor is open on: none, an existing row
 * being edited, or a new one (blank, or seeded from a row by Duplicate), and the reminder
 * a row's Create reminder hands to the reminder editor. Also what the register does when
 * the editor reports a save (`applyEditorSaved`: the ordinary save, a merge into another
 * transaction, a conflict's "use current" of the merge's survivor) or a create
 * (`applyEditorCreated`), and the `mode` each editor is given, so a surface that mounts the
 * editor hands it the same conflict guard, versions and callbacks as any other.
 *
 * An edit waits for the row's full leg set before it has a context to open on
 * (`editingContext`), as the editor seeds its draft once.
 */
export function useInvestmentEditorSession({
    ledgerId,
    accountId,
    register,
    refreshLoadedBalances,
    reseatIfMoved,
    applySavedEntries,
    conflicts,
    conflictLabels,
}: UseInvestmentEditorSessionArgs) {
    const queryClient = useQueryClient();

    const [editingHeaderId, setEditingHeaderId] = useState<string | null>(null);
    const [editOpenedVersion, setEditOpenedVersion] = useState<number | null>(null);
    const [isCreatingNew, setIsCreatingNew] = useState(false);
    // Duplicate prefill (mirrors the bank register's Duplicate action):
    // when set, the new-transaction editor opens pre-seeded with a copy
    // of the right-clicked row's draft (built via `legsToDraft`, the
    // same inversion the edit path uses). It only pre-fills the form —
    // 'new' mode still POSTs a brand-new header. Cleared on cancel + on
    // a successful create so the next plain "+ New" starts blank.
    const [duplicateDraft, setDuplicateDraft] = useState<InvestmentTxnDraft | null>(null);

    // ADR-0051 slice C: "Create reminder" from a row opens the reminder editor
    // prefilled from the inverted draft (source = this brokerage), with the
    // schedule left blank. Same legsToDraft inversion as Duplicate.
    const [reminder, setReminder] = useState<ReminderFromInvestment | null>(null);

    function startCreate() {
        // Entering new-mode cancels any in-flight edit to keep the
        // surface mutually exclusive — same pattern as bank.
        setEditingHeaderId(null);
        setIsCreatingNew(true);
    }
    function startEdit(headerId: string) {
        // The edited header's version as the window shows it now, which is what the editor is
        // seeded from: the save names it, whatever a later window reload brings in (ADR-0126).
        setEditOpenedVersion(windowVersionOfHeader(register.entries, headerId) ?? null);
        setIsCreatingNew(false);
        setEditingHeaderId(headerId);
    }
    /** Open the new-transaction editor seeded with a copy of a row (Duplicate). */
    function startDuplicate(draft: InvestmentTxnDraft) {
        setDuplicateDraft(draft);
        startCreate();
    }
    function cancelEdit() {
        setEditingHeaderId(null);
        setIsCreatingNew(false);
        // Drop any Duplicate seed so the next plain "+ New" starts
        // blank (cancel + post-create both route through here).
        setDuplicateDraft(null);
    }
    /** Close the row editor, leaving a new-transaction editor and its seed as they are. */
    function cancelRowEdit() {
        setEditingHeaderId(null);
    }

    // When edit mode opens, seed the editor's draft from the full leg set of
    // the row being edited — across ALL accounts, not just this brokerage:
    // the off-account income / transfer / fee legs pre-fill the editor's
    // category / transfer / fee fields. Loaded lazily when editingHeaderId is
    // set. Memoized on the editing header so the draft hook doesn't reset on
    // unrelated re-renders.
    const headerLegsQuery = useQuery({
        queryKey: ['header-legs', ledgerId, editingHeaderId],
        queryFn: () => fetchHeaderLegs(ledgerId, editingHeaderId!),
        enabled: editingHeaderId !== null,
        staleTime: 0,
    });

    // A read again after a failure. The query cannot say so itself: a fetch that starts on a
    // query holding no data puts it back to pending and drops its error, so the failure would
    // turn into "loading" for as long as the retry runs. The header the retry is for is held
    // here until that read settles, so a retry of one row is never taken for another's.
    const [retryingFor, setRetryingFor] = useState<string | null>(null);
    const retryingRead = editingHeaderId !== null && retryingFor === editingHeaderId;
    function retryRead() {
        if (editingHeaderId === null) return;
        const header = editingHeaderId;
        setRetryingFor(header);
        void headerLegsQuery.refetch().finally(() => {
            setRetryingFor((current) => (current === header ? null : current));
        });
    }

    // The edit context comes from investment-edit/editContext.ts. It waits for
    // the full leg set before opening the editor: the editor's draft hook
    // seeds via `useState(initial)`, which only reads `initial` on its first
    // render, so a fuller draft after the legs land would have no effect. The
    // trade is a brief delay (one request) before the editor appears; the row
    // stays visible in the meantime.
    //
    // The legs are the fresh per-header response (staleTime: 0), not the
    // windowed register cache: the window is populated at load and stays put
    // across saves, so backfill side-effects on already-imported rows
    // (provider_security_mappings.UpsertAsync setting ingest_security_id on
    // every header with a matching ticker hint) land in the DB but never reach
    // it. The fresh legs open the editor with the freshest ingest_* state.
    const editingContext = useMemo(
        () => (editingHeaderId === null
            ? null
            : investmentEditContext(editingHeaderId, accountId, headerLegsQuery.data)),
        [editingHeaderId, accountId, headerLegsQuery.data],
    );

    /** A new transaction was created: close the editor and re-seed the window on it. */
    function applyEditorCreated(headerId: string) {
        cancelEdit();
        // Re-seed the register anchored at
        // the new header so it appears at
        // the top of the visible window with
        // its surrounding context below.
        register.refresh(headerId);
        queryClient.invalidateQueries({
            queryKey: ['register-index-buckets', ledgerId, accountId],
        });
    }

    /**
     * The row editor saved `editedHeaderId`: `entries` are what the server returned, and
     * `mergedIntoHeaderId` / `survivorHeaderId` name a merge's survivor when there was one.
     */
    function applyEditorSaved(
        editedHeaderId: string,
        entries: RegisterEntry[],
        mergedIntoHeaderId?: string | null,
        survivorHeaderId?: string,
    ) {
        setEditingHeaderId(null);
        // Use current on a conflict naming the merge's
        // survivor: the merge is dropped, the survivor shows
        // as it is now in its own slot, the edited row stays.
        if (survivorHeaderId !== undefined) {
            register.replaceHeaderEntries(survivorHeaderId, entries);
            return;
        }
        // MERGE. The edited row is the loser and `entries` are the survivor's, so the
        // ordinary path below — which patches the saved entry onto the EDITED header —
        // would paint the survivor's data onto the loser's row and leave two entries
        // under one header id (a duplicate virtuoso key). The server hides the loser, so
        // a refresh heals it, which hides the defect. Mirrors the bank register.
        if (mergedIntoHeaderId) {
            const loserId = editedHeaderId;
            register.replaceHeaderEntries(loserId, []);
            const survivor = entries[0];
            if (survivor !== undefined) {
                // The survivor adopts the loser's posted timestamp, so its sort slot can
                // move even within the same day.
                if (reseatIfMoved(mergedIntoHeaderId, entryPostedAt(survivor))) {
                    queryClient.invalidateQueries({
                        queryKey: ['register-index-buckets', ledgerId, accountId],
                    });
                    return;
                }
            }
            register.replaceHeaderEntries(mergedIntoHeaderId, entries);
            // A merge REMOVES a row, so every running balance after it in time (above it
            // on screen) moves — the same reason the ordinary save path refreshes.
            // Skipping it left the balance column stale until a reload. (The key-moved
            // case above re-seeds the window, which brings fresh balances with it, and
            // returns before reaching here.) The bank register falls through to the same
            // refresh.
            void refreshLoadedBalances();
            queryClient.invalidateQueries({
                queryKey: ['register-index-buckets', ledgerId, accountId],
            });
            return;
        }
        applySavedEntries(editedHeaderId, entries);
    }

    // The `mode` each editor is mounted with. The new-transaction editor is always a POST
    // of a fresh header; the row editor mounts once the row's legs have landed.
    const newMode: InvestmentTxnRowEditMode & { kind: 'new' } = {
        kind: 'new',
        // Duplicate flow: pre-seed the form with the source row's draft. undefined for
        // a plain "+ New" (blank). 'new' mode always POSTs a fresh header regardless.
        initialDraft: duplicateDraft ?? undefined,
        onCreated: applyEditorCreated,
    };
    const editMode: (InvestmentTxnRowEditMode & { kind: 'edit' }) | null = editingContext === null
        ? null
        : {
            kind: 'edit',
            headerId: editingContext.headerId,
            initialDraft: editingContext.initialDraft,
            providerSecurityHint: editingContext.providerSecurityHint,
            needsReview: editingContext.needsReview,
            inherited: editingContext.inherited,
            conflict: {
                guard: conflicts.guard,
                versionOf: (id) => (
                    id === editingHeaderId && editOpenedVersion !== null
                        ? editOpenedVersion
                        : versionOfHeader(register.entries, id)),
                windowVersionOf: (id) => windowVersionOfHeader(register.entries, id),
                labels: conflictLabels,
            },
            onSaved: (entries, mergedIntoHeaderId, survivorHeaderId) =>
                applyEditorSaved(editingContext.headerId, entries, mergedIntoHeaderId, survivorHeaderId),
        };

    return {
        editingHeaderId,
        isCreatingNew,
        /** True while any editor is open. */
        isEditing: editingHeaderId !== null || isCreatingNew,
        duplicateDraft,
        editingContext,
        /** Why the row's editor cannot open, once it is known: its legs could not be read, or
         *  they do not open in this register's editor. A surface with no row left in view
         *  to wait on says so; null while it loads and when it opens. */
        editFailure: editingHeaderId === null
            ? null
            : headerLegsQuery.isError || retryingRead
                ? ('read' as const)
                : headerLegsQuery.data !== undefined && !headerLegsQuery.isFetching && editingContext === null
                    ? ('unavailable' as const)
                    : null,
        /** Reads the row's legs again after a failed read. */
        retryRead,
        /** The row's legs are being read again after a failed read. */
        retryingRead,
        newMode,
        editMode,
        startCreate,
        startEdit,
        startDuplicate,
        cancelEdit,
        cancelRowEdit,
        applyEditorCreated,
        applyEditorSaved,
        reminder,
        setReminder,
        clearReminder: () => setReminder(null),
    };
}

export type InvestmentEditorSession = ReturnType<typeof useInvestmentEditorSession>;
