import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';

import { createSavedReport, patchSavedReport, ReportNameTakenError } from '@/lib/api';
import { useLayoutHold } from '@/lib/layoutMode';
import { useMutation } from '@/lib/mutation';
import type { ReportSpec, SavedReport } from '@/types/report';

import { invalidateSavedReports, useSavedReport } from './useSavedReport';

export interface SaveReport {
    /** Whether Save (overwrite) is offered: a saved report the reader owns is loaded. */
    canOverwrite: boolean;
    /** Whether the view was opened from a memorized report. */
    loaded: boolean;
    /** Whether the Save as form is open. */
    naming: boolean;
    /** Open the Save as form when it is closed, close it when it is open, seeding its name as it opens. */
    toggleSaveAs: () => void;
    /** Open the Save as form, seeding its name. */
    openSaveAs: () => void;
    closeSaveAs: () => void;
    name: string;
    setName: (name: string) => void;
    shared: boolean;
    setShared: (shared: boolean) => void;
    /** Whether Save as has a name to save under. */
    canSubmit: boolean;
    /** Overwrite the loaded report's spec with the one on screen. */
    save: () => void;
    /** Create a new report from the spec on screen, when the name is not blank. */
    saveAs: () => void;
    /** Either save is in flight: one group, so a press of either holds both. */
    busy: boolean;
    /** Save as's own save is in flight (its label reads "Saving…"). */
    creating: boolean;
    /** Save's own save is in flight. */
    updating: boolean;
    error: Error | undefined;
    /** The refused name is marked while the field still holds it. */
    nameTaken: boolean;
}

/**
 * Save and Save as, the thing that makes a memorized report (ADR-0104 D3), for the layout that
 * draws them: the desktop's control and the phone's Save as sheet both press these.
 *
 * SAVE vs SAVE AS. "Save" is offered only when a saved report the reader owns is loaded
 * (`canOverwrite`), and overwrites that row. "Save as" is always offered and always creates. Both
 * are explicit: nothing is written because a control moved. Only a report's owner may overwrite
 * it; the server answers anyone else 404 (SavedReportsRepository). Save waits until both the
 * report and the reader are known and match, rather than offering a press that may fail.
 *
 * A NAME THE OWNER ALREADY USES is refused (422 `saved-report-name-taken`): the form keeps the
 * name, `nameTaken` marks the field and `error` says the server's sentence, and Save stays
 * pressable, since changing one word is the fix. A copy made from a saved report keeps that
 * report's description, as it keeps its question; Edit details changes either.
 */
export function useSaveReport({ ledgerId, spec, savedId, savedName, onSaved }: {
    ledgerId: string;
    spec: ReportSpec;
    /** Set when the view was opened from a memorized report. */
    savedId?: string;
    savedName?: string;
    onSaved: (report: SavedReport) => void;
}): SaveReport {
    const [naming, setNaming] = useState(false);
    const [name, setName] = useState('');
    const [shared, setShared] = useState(false);
    // An open Save as form holds the layout in either layout, so a name typed into it is not lost
    // when the window crosses the phone breakpoint (ADR-0132 D1).
    useLayoutHold(naming);
    const queryClient = useQueryClient();

    // The same reads the Reports landing makes, so a report opened from its card is known at once.
    const loaded = savedId !== undefined;
    const { report: loadedReport, mine: canOverwrite } = useSavedReport(ledgerId, savedId);

    // The rail's pins carry each saved report's name and spec, so a Save that changed the spec
    // would otherwise leave its rail entry opening the old question until something else refetched it.
    const invalidate = () => invalidateSavedReports(queryClient, ledgerId);

    const create = useMutation({
        mutationFn: () => createSavedReport(
            ledgerId, name.trim(), spec, shared ? 'ledger' : 'private', loadedReport?.description ?? null,
        ),
        onSuccess: (report) => {
            void invalidate();
            setNaming(false);
            setName('');
            setShared(false);
            onSaved(report);
        },
    });

    const update = useMutation({
        mutationFn: () => patchSavedReport(ledgerId, savedId!, { spec }),
        onSuccess: (report) => {
            // The saved spec is now the one on screen: said at once, so the header does not call
            // the report Edited until the list is read again. The name is unchanged, so the
            // list's order is too.
            queryClient.setQueryData<SavedReport[]>(
                ['saved-reports', ledgerId],
                (list) => list?.map((r) => (r.id === report.id ? report : r)),
            );
            void invalidate();
            onSaved(report);
        },
    });

    // Seed from the loaded report's name so "save a copy" starts from something, rather than an
    // empty field the user has to re-type to differ by one word. A report that is not saved yet
    // but has a name (one a drill-down opened, "Category A · 2026-Q3") starts from that name.
    const seed = () => setName(savedName ? (loaded ? `${savedName} (copy)` : savedName) : '');

    return {
        canOverwrite,
        loaded,
        naming,
        toggleSaveAs: () => {
            seed();
            setNaming((v) => !v);
        },
        openSaveAs: () => {
            seed();
            setNaming(true);
        },
        closeSaveAs: () => setNaming(false),
        name,
        setName,
        shared,
        setShared,
        canSubmit: name.trim().length > 0,
        save: () => update.mutate(),
        saveAs: () => {
            if (name.trim().length > 0) create.mutate();
        },
        busy: create.isPending || update.isPending,
        creating: create.isPending,
        updating: update.isPending,
        error: (create.error ?? update.error ?? undefined) as Error | undefined,
        nameTaken: create.error instanceof ReportNameTakenError && create.error.takenName === name.trim(),
    };
}
