import { useId, useRef } from 'react';

import { ActionFooter } from '@/components/ui/ActionFooter';
import { Checkbox } from '@/components/ui/Checkbox';
import { FIELD_ERROR_CLASS, PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { FieldLabel } from '@/components/ui/FieldLabel';
import { Input } from '@/components/ui/Input';
import { pendingTextProps } from '@/components/ui/pending';
import { cn } from '@/lib/cn';
import type { SavedReport } from '@/types/report';

import { PhoneFieldScope } from '../../phone/PhoneFieldScope';
import { PhoneSheet } from '../../register/investment/phone/PhoneSheet';
import { DESCRIPTION_MAX, useEditDetails } from '../useEditDetails';

/** A hint or a refusal at the phone's 13px. */
const NOTE = cn('text-text-muted', PHONE_FIELD_TEXT.note);

/**
 * Edit details on a phone (ADR-0135): a saved report's name, its description and whether the ledger
 * shares it, in a sheet where the desktop has a dialog (`EditDetailsDialog`). The two are separate
 * drawings over one hook (`useEditDetails`), so a report is renamed one way whichever layout draws the
 * form: the same fields, the same refusals in the same words, the same request.
 *
 * The caller offers it to the report's owner alone, as the server allows no one else to change it. A
 * name the owner already uses is said under Name in the server's words with the field marked, Save
 * stays pressable, and the sentence goes once the field no longer holds that name. The description
 * field holds no more than the server keeps. While the save is in flight the sheet refuses Close, the
 * backdrop, Escape and Back; `onClose` runs once the saved reports and pins are read again, so nothing
 * shows the old name after it closes.
 */
export function EditDetailsSheet({ ledgerId, report, onClose, onSaved }: {
    ledgerId: string;
    report: SavedReport;
    onClose: () => void;
    /** The report as the server now has it, once the saved reports and pins are read again. */
    onSaved?: (report: SavedReport) => void;
}) {
    const details = useEditDetails({ ledgerId, report, onClose, onSaved });
    const { busy, nameTaken } = details;
    const ids = useId();
    // Return in the name field presses Save, so the press holds it as a tap does (pending.ts).
    const saveRef = useRef<HTMLButtonElement | null>(null);

    return (
        <PhoneSheet
            title="Edit details"
            onClose={onClose}
            dismissible={!busy}
            backRefused={busy}
            aboveKeypad
            footer={(
                <ActionFooter
                    layout="stacked"
                    confirmRef={saveRef}
                    cancel={{ label: 'Cancel', onClick: onClose, pending: busy }}
                    confirm={{
                        label: 'Save',
                        pendingLabel: 'Saving…',
                        onClick: details.submit,
                        // A report needs a name; a taken one stays pressable.
                        disabled: details.trimmed === '',
                        pending: busy,
                    }}
                />
            )}
        >
            <PhoneFieldScope>
                <div className="flex flex-col gap-4 p-4">
                    <div className="flex flex-col gap-1.5">
                        <FieldLabel htmlFor={`${ids}-name`}>Name</FieldLabel>
                        <Input
                            id={`${ids}-name`}
                            value={details.name}
                            autoComplete="off"
                            onChange={(e) => details.setName(e.target.value)}
                            onKeyDown={(e) => { if (e.key === 'Enter') saveRef.current?.click(); }}
                            aria-invalid={nameTaken || undefined}
                            aria-describedby={nameTaken ? `${ids}-name-error` : undefined}
                            pending={busy}
                        />
                        {details.nameError !== null ? (
                            <p id={`${ids}-name-error`} role="alert" className={cn(FIELD_ERROR_CLASS, PHONE_FIELD_TEXT.note)}>
                                {details.nameError}
                            </p>
                        ) : null}
                    </div>
                    <div className="flex flex-col gap-1.5">
                        <FieldLabel htmlFor={`${ids}-description`}>Description</FieldLabel>
                        <textarea
                            id={`${ids}-description`}
                            value={details.description}
                            maxLength={DESCRIPTION_MAX}
                            rows={3}
                            onChange={(e) => details.setDescription(e.target.value)}
                            aria-describedby={`${ids}-description-hint`}
                            className={cn(
                                'flex min-h-control-48px w-full resize-none rounded-md border border-border bg-surface px-3 py-2 text-base text-text',
                                'placeholder:text-text-subtle',
                                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-accent',
                                'aria-disabled:cursor-not-allowed aria-disabled:opacity-50',
                            )}
                            {...pendingTextProps<HTMLTextAreaElement>(busy)}
                        />
                        <p id={`${ids}-description-hint`} className={NOTE}>
                            Optional, up to {DESCRIPTION_MAX} characters.
                        </p>
                    </div>
                    <div>
                        <Checkbox
                            boxSize="lg"
                            label="Share with this ledger"
                            wrapperClassName="min-h-control-44px"
                            labelClassName="text-base"
                            checked={details.shared}
                            pending={busy}
                            onChange={(e) => details.setShared(e.target.checked)}
                            aria-describedby={`${ids}-share-hint`}
                        />
                        <p id={`${ids}-share-hint`} className={cn('ml-8', NOTE)}>
                            Everyone in {details.ledgerName ?? 'this ledger'} can open it; only you can change it.
                        </p>
                    </div>
                    {details.otherError !== null ? (
                        <p role="alert" className={cn(FIELD_ERROR_CLASS, PHONE_FIELD_TEXT.note)}>
                            {details.otherError}
                        </p>
                    ) : null}
                </div>
            </PhoneFieldScope>
        </PhoneSheet>
    );
}
