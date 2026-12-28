import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';

import { patchSavedReport, ReportNameTakenError } from '@/lib/api';
import { errorMessage } from '@/lib/errorMessage';
import { useMutation } from '@/lib/mutation';
import { useLedgerRole } from '@/lib/useLedgerRole';
import type { SavedReport } from '@/types/report';

import { invalidateSavedReports } from './useSavedReport';

/** The longest description the server keeps (ADR-0104 D3). */
export const DESCRIPTION_MAX = 500;

export interface EditDetails {
    name: string;
    setName: (name: string) => void;
    /** The name as it will be saved. */
    trimmed: string;
    description: string;
    setDescription: (description: string) => void;
    shared: boolean;
    setShared: (shared: boolean) => void;
    /** The ledger the report is shared with, once read. */
    ledgerName: string | undefined;
    /** Commit, when the report has a name. */
    submit: () => void;
    busy: boolean;
    /** The refused name is marked while the field still holds it. */
    nameTaken: boolean;
    /** The server's sentence for a name already taken, to say under the Name field. */
    nameError: string | null;
    /** Any other refusal, said above the buttons. */
    otherError: string | null;
}

/**
 * Edit details (ADR-0104 D3), for the layout that draws it (the desktop's dialog, the phone's
 * sheet): a saved report's name, its description and whether the ledger shares it. Owner only:
 * the caller offers it to the report's owner alone, as the server allows no one else to change it.
 *
 * WHAT IT DOES NOT TOUCH is the question: the spec is Save's, so renaming a report whose controls
 * have been moved leaves it Edited, with its changes still unsaved.
 *
 * A NAME THE OWNER ALREADY USES is said under Name, in the server's words, with the field marked
 * (422 `saved-report-name-taken`); Save stays pressable, since changing a word is the fix, and the
 * message goes once the field no longer holds that name. An empty description is none: the server
 * is told null, which clears one that was there. The caller holds the field to DESCRIPTION_MAX,
 * which is no more than the server keeps.
 *
 * The rename reaches the rail and the cards once both are read again (ADR-0104 D3), and `onClose`
 * runs after they have been, so nothing shows the old name after it closes.
 */
export function useEditDetails({ ledgerId, report, onClose, onSaved }: {
    ledgerId: string;
    report: SavedReport;
    onClose: () => void;
    /** The report as the server now has it, once the saved reports and pins are read again. */
    onSaved?: (report: SavedReport) => void;
}): EditDetails {
    const queryClient = useQueryClient();
    const [name, setName] = useState(report.name);
    const [description, setDescription] = useState(report.description ?? '');
    const [shared, setShared] = useState(report.visibility === 'ledger');
    const trimmed = name.trim();
    const ledgerName = useLedgerRole(ledgerId).ledger?.name;

    const save = useMutation({
        mutationFn: () => patchSavedReport(ledgerId, report.id, {
            name: trimmed,
            description: description.trim() === '' ? null : description.trim(),
            visibility: shared ? 'ledger' : 'private',
        }),
        onSuccess: async (saved) => {
            await invalidateSavedReports(queryClient, ledgerId);
            onSaved?.(saved);
            onClose();
        },
    });
    const nameTaken = save.error instanceof ReportNameTakenError && save.error.takenName === trimmed;
    // Any other refusal is said above the buttons; the name's own is under its field.
    const other = save.error !== null && !(save.error instanceof ReportNameTakenError) ? save.error : null;

    return {
        name,
        setName,
        trimmed,
        description,
        setDescription,
        shared,
        setShared,
        ledgerName,
        submit: () => {
            if (trimmed !== '') save.mutate();
        },
        busy: save.isPending,
        nameTaken,
        nameError: nameTaken ? save.error!.message : null,
        otherError: other !== null ? errorMessage(other, 'Could not save the details.') : null,
    };
}
