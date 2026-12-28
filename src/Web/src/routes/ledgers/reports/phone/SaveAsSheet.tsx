import { useId, useRef } from 'react';

import { ActionFooter } from '@/components/ui/ActionFooter';
import { Checkbox } from '@/components/ui/Checkbox';
import { FIELD_ERROR_CLASS, PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { FieldLabel } from '@/components/ui/FieldLabel';
import { Input } from '@/components/ui/Input';
import { ReportNameTakenError } from '@/lib/api';
import { cn } from '@/lib/cn';

import { PhoneFieldScope } from '../../phone/PhoneFieldScope';
import { PhoneSheet } from '../../register/investment/phone/PhoneSheet';
import type { SaveReport } from '../useSaveReport';

/**
 * Save as… on a phone: the name of a new saved report and whether the ledger shares it, in a
 * sheet where the desktop draws a form under its button. It presses the desktop's own hook
 * (`useSaveReport`), so the name it opens on, the refusal of a name the owner already uses (said
 * under Name in the server's words, with the field marked, Save staying pressable) and the
 * description a copy keeps are the desktop's, and the request is the same one.
 *
 * Any other refusal is said above the buttons. While a save is in flight the sheet refuses
 * Close, the backdrop, Escape and Back, and its fields and buttons hold (pending.ts): the save
 * sends what they held at the press.
 */
export function SaveAsSheet({ save }: { save: SaveReport }) {
    const { busy, nameTaken, error } = save;
    const ids = useId();
    // Return in the name field presses Save, so the press holds it as a tap does (pending.ts).
    const saveRef = useRef<HTMLButtonElement | null>(null);

    return (
        <PhoneSheet
            title="Save as…"
            onClose={save.closeSaveAs}
            dismissible={!busy}
            backRefused={busy}
            aboveKeypad
            footer={(
                <ActionFooter
                    layout="stacked"
                    confirmRef={saveRef}
                    cancel={{ label: 'Cancel', onClick: save.closeSaveAs, pending: busy }}
                    confirm={{
                        label: 'Save',
                        pendingLabel: 'Saving…',
                        onClick: save.saveAs,
                        // A report needs a name; a taken one stays pressable.
                        disabled: !save.canSubmit,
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
                            value={save.name}
                            autoComplete="off"
                            placeholder="Groceries, 12 months"
                            onChange={(e) => save.setName(e.target.value)}
                            onKeyDown={(e) => { if (e.key === 'Enter') saveRef.current?.click(); }}
                            aria-invalid={nameTaken || undefined}
                            aria-describedby={nameTaken ? `${ids}-name-error` : undefined}
                            pending={busy}
                        />
                        {nameTaken && error !== undefined ? (
                            <p id={`${ids}-name-error`} role="alert" className={cn(FIELD_ERROR_CLASS, PHONE_FIELD_TEXT.note)}>
                                {error.message}
                            </p>
                        ) : null}
                    </div>
                    {/* Private by default. Sharing is a decision someone makes, not one they
                        discover they made. */}
                    <Checkbox
                        boxSize="lg"
                        label="Share with this ledger"
                        wrapperClassName="min-h-control-44px"
                        labelClassName="text-base"
                        checked={save.shared}
                        pending={busy}
                        onChange={(e) => save.setShared(e.target.checked)}
                    />
                    {error !== undefined && !(error instanceof ReportNameTakenError) ? (
                        <p role="alert" className={cn(FIELD_ERROR_CLASS, PHONE_FIELD_TEXT.note)}>{error.message}</p>
                    ) : null}
                </div>
            </PhoneFieldScope>
        </PhoneSheet>
    );
}
