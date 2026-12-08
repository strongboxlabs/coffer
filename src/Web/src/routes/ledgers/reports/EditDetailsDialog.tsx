import { useId, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';

import { patchSavedReport, ReportNameTakenError } from '@/lib/api';
import { errorMessage } from '@/lib/errorMessage';
import { useMutation } from '@/lib/mutation';
import { useLedgerRole } from '@/lib/useLedgerRole';
import { ActionFooter } from '@/components/ui/ActionFooter';
import { Checkbox } from '@/components/ui/Checkbox';
import { FieldLabel } from '@/components/ui/FieldLabel';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { pendingTextProps } from '@/components/ui/pending';
import type { SavedReport } from '@/types/report';

import { invalidateSavedReports } from './useSavedReport';

/** The longest description the server keeps (ADR-0104 D3). */
const DESCRIPTION_MAX = 500;

/**
 * Edit details (ADR-0104 D3): a saved report's name, its description and whether
 * the ledger shares it, from the report header's ⋯ and from its card's. Owner only:
 * the caller offers it to the report's owner alone, as the server allows no one
 * else to change it.
 *
 * WHAT IT DOES NOT TOUCH is the question: the spec is Save's, so renaming a report
 * whose controls have been moved leaves it Edited, with its changes still unsaved.
 *
 * A NAME THE OWNER ALREADY USES is said under Name, in the server's words, with the
 * field marked (422 `saved-report-name-taken`); Save
 * stays pressable, since changing a word is the fix, and the message goes once the
 * field no longer holds that name. An empty description is none: the server is told
 * null, which clears one that was there. The field holds no more than the server
 * keeps, so a description too long to save cannot be typed.
 *
 * A dialog and no ✕: Cancel and Escape back out, Save commits, the one shape every
 * small dialog here has (ADR-0021 Rule 9). The rename reaches the rail and the cards
 * once both are read again (ADR-0104 D3), and the dialog stays until they have been,
 * so nothing shows the old name after it closes.
 */
export function EditDetailsDialog({ ledgerId, report, onClose, onSaved }: {
    ledgerId: string;
    report: SavedReport;
    onClose: () => void;
    /** The report as the server now has it, once the saved reports and pins are read again. */
    onSaved?: (report: SavedReport) => void;
}) {
    const queryClient = useQueryClient();
    const [name, setName] = useState(report.name);
    const [description, setDescription] = useState(report.description ?? '');
    const [shared, setShared] = useState(report.visibility === 'ledger');
    const trimmed = name.trim();
    const ledgerName = useLedgerRole(ledgerId).ledger?.name;
    const ids = useId();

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
    const busy = save.isPending;
    const nameTaken = save.error instanceof ReportNameTakenError && save.error.takenName === trimmed;
    // Any other refusal is said above the buttons; the name's own is under its field.
    const otherError = save.error !== null && !(save.error instanceof ReportNameTakenError) ? save.error : null;

    return (
        <Modal open onClose={onClose} titleId={`${ids}-title`}>
            <form
                className="flex flex-col gap-4 p-5"
                onSubmit={(e) => {
                    e.preventDefault();
                    if (trimmed !== '') save.mutate();
                }}
            >
                <h2 id={`${ids}-title`} className="text-base font-semibold text-text">Edit details</h2>
                <div className="flex flex-col gap-1">
                    <FieldLabel htmlFor={`${ids}-name`}>Name</FieldLabel>
                    <Input
                        id={`${ids}-name`}
                        value={name}
                        autoFocus
                        onChange={(e) => setName(e.target.value)}
                        aria-invalid={nameTaken || undefined}
                        aria-describedby={nameTaken ? `${ids}-name-error` : undefined}
                        pending={busy}
                    />
                    {nameTaken ? (
                        <p id={`${ids}-name-error`} role="alert" className="text-[0.6875rem] text-state-danger">
                            {save.error!.message}
                        </p>
                    ) : null}
                </div>
                <div className="flex flex-col gap-1">
                    <FieldLabel htmlFor={`${ids}-description`}>Description</FieldLabel>
                    <textarea
                        id={`${ids}-description`}
                        value={description}
                        maxLength={DESCRIPTION_MAX}
                        rows={3}
                        onChange={(e) => setDescription(e.target.value)}
                        aria-describedby={`${ids}-description-hint`}
                        className="w-full resize-y rounded-md border border-border bg-surface px-3 py-2 text-sm text-text placeholder:text-text-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-accent aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                        {...pendingTextProps<HTMLTextAreaElement>(busy)}
                    />
                    <p id={`${ids}-description-hint`} className="text-[0.6875rem] text-text-subtle">
                        Optional, up to {DESCRIPTION_MAX} characters.
                    </p>
                </div>
                <div>
                    <Checkbox
                        label="Share with this ledger"
                        checked={shared}
                        pending={busy}
                        onChange={(e) => setShared(e.target.checked)}
                        aria-describedby={`${ids}-share-hint`}
                    />
                    <p id={`${ids}-share-hint`} className="mt-0.5 ml-6 text-xs text-text-muted">
                        Everyone in {ledgerName ?? 'this ledger'} can open it; only you can change it.
                    </p>
                </div>
                {otherError !== null ? (
                    <p role="alert" className="text-xs text-state-danger">
                        {errorMessage(otherError, 'Could not save the details.')}
                    </p>
                ) : null}
                <ActionFooter
                    className="mt-1"
                    cancel={{ label: 'Cancel', onClick: onClose, pending: busy }}
                    confirm={{
                        label: 'Save',
                        pendingLabel: 'Saving…',
                        type: 'submit',
                        // A report needs a name; a taken one stays pressable (above).
                        disabled: trimmed === '',
                        pending: busy,
                    }}
                />
            </form>
        </Modal>
    );
}
