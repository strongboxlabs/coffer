import { useId } from 'react';

import { ActionFooter } from '@/components/ui/ActionFooter';
import { Checkbox } from '@/components/ui/Checkbox';
import { FieldLabel } from '@/components/ui/FieldLabel';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { pendingTextProps } from '@/components/ui/pending';
import type { SavedReport } from '@/types/report';

import { DESCRIPTION_MAX, useEditDetails } from './useEditDetails';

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
    const details = useEditDetails({ ledgerId, report, onClose, onSaved });
    const { busy, nameTaken } = details;
    const ids = useId();

    return (
        <Modal open onClose={onClose} titleId={`${ids}-title`}>
            <form
                className="flex flex-col gap-4 p-5"
                onSubmit={(e) => {
                    e.preventDefault();
                    details.submit();
                }}
            >
                <h2 id={`${ids}-title`} className="text-base font-semibold text-text">Edit details</h2>
                <div className="flex flex-col gap-1">
                    <FieldLabel htmlFor={`${ids}-name`}>Name</FieldLabel>
                    <Input
                        id={`${ids}-name`}
                        value={details.name}
                        autoFocus
                        onChange={(e) => details.setName(e.target.value)}
                        aria-invalid={nameTaken || undefined}
                        aria-describedby={nameTaken ? `${ids}-name-error` : undefined}
                        pending={busy}
                    />
                    {details.nameError !== null ? (
                        <p id={`${ids}-name-error`} role="alert" className="text-[0.6875rem] text-state-danger">
                            {details.nameError}
                        </p>
                    ) : null}
                </div>
                <div className="flex flex-col gap-1">
                    <FieldLabel htmlFor={`${ids}-description`}>Description</FieldLabel>
                    <textarea
                        id={`${ids}-description`}
                        value={details.description}
                        maxLength={DESCRIPTION_MAX}
                        rows={3}
                        onChange={(e) => details.setDescription(e.target.value)}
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
                        checked={details.shared}
                        pending={busy}
                        onChange={(e) => details.setShared(e.target.checked)}
                        aria-describedby={`${ids}-share-hint`}
                    />
                    <p id={`${ids}-share-hint`} className="mt-0.5 ml-6 text-xs text-text-muted">
                        Everyone in {details.ledgerName ?? 'this ledger'} can open it; only you can change it.
                    </p>
                </div>
                {details.otherError !== null ? (
                    <p role="alert" className="text-xs text-state-danger">
                        {details.otherError}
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
                        disabled: details.trimmed === '',
                        pending: busy,
                    }}
                />
            </form>
        </Modal>
    );
}
