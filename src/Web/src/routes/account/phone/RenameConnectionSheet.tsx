import { useId, useState } from 'react';

import { ActionFooter } from '@/components/ui/ActionFooter';
import { Input } from '@/components/ui/Input';

import { PhoneFieldScope } from '../../ledgers/phone/PhoneFieldScope';
import { SettingRow } from '../../ledgers/phone/SettingRow';
import { PhoneSheet } from '../../ledgers/register/investment/phone/PhoneSheet';
import { FAILURE } from './securityText';

/**
 * Name one of the reader's own connections on a phone: a pasted token or an app signed in through
 * OAuth. A sheet with the name field, the desktop's inline form (`RenameConnectionForm`) in the
 * phone's shape. A blank name is a real answer for a sign-in (it clears the name and the app's own
 * shows); a token has no such fallback, so a blank name keeps Save off. The parent owns the rename and
 * passes its state in, so a refusal stays on screen with what was typed; while it is in flight the
 * field is read-only, Cancel refuses, and Escape and the browser's Back leave the sheet open
 * (ADR-0023 §L, ADR-0132 D4).
 */
export function RenameConnectionSheet({
    initial,
    label,
    placeholder,
    allowBlank,
    pending,
    error,
    onSave,
    onCancel,
}: {
    /** What the field starts with: the name the owner set, or empty when none is set. */
    initial: string;
    /** The field's caption: "Name for <what it is called now>". */
    label: string;
    /** What shows when the field is empty: the name this falls back to. */
    placeholder: string;
    /** Whether a blank name is allowed (it clears the name); false for a token. */
    allowBlank: boolean;
    pending: boolean;
    error: string | null;
    onSave: (name: string) => void;
    onCancel: () => void;
}) {
    const fieldId = useId();
    const [draft, setDraft] = useState(initial);
    const blank = draft.trim().length === 0;
    const save = () => {
        if (!pending && (allowBlank || !blank)) onSave(draft.trim());
    };
    return (
        <PhoneSheet
            title="Rename"
            onClose={onCancel}
            dismissible={!pending}
            backRefused={pending}
            aboveKeypad
            footer={(
                <ActionFooter
                    layout="stacked"
                    cancel={{ label: 'Cancel', onClick: onCancel, pending }}
                    confirm={{ label: 'Save', onClick: save, disabled: !allowBlank && blank, pending, pendingLabel: 'Saving…' }}
                />
            )}
        >
            <PhoneFieldScope>
                <form
                    className="space-y-1.5 p-4"
                    onSubmit={(e) => {
                        e.preventDefault();
                        save();
                    }}
                >
                    <SettingRow label={label} htmlFor={fieldId}>
                        <Input
                            id={fieldId}
                            value={draft}
                            placeholder={placeholder}
                            autoComplete="off"
                            pending={pending}
                            onChange={(e) => setDraft(e.target.value)}
                        />
                    </SettingRow>
                    {error ? <p role="alert" className={FAILURE}>{error}</p> : null}
                </form>
            </PhoneFieldScope>
        </PhoneSheet>
    );
}
