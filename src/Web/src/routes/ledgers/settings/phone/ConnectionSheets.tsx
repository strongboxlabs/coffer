import { useState } from 'react';

import { ActionFooter } from '@/components/ui/ActionFooter';
import { Input } from '@/components/ui/Input';

import { PhoneFieldScope } from '../../phone/PhoneFieldScope';
import { SettingRow } from '../../phone/SettingRow';
import { PhoneSheet } from '../../register/investment/phone/PhoneSheet';

/** The most a connection's name may be, as the desktop's name field allows. */
const NAME_MAX = 80;

/**
 * Rename a bank connection on a phone: a sheet with the name field, the desktop's inline name field
 * (`InlineNameInput`) in the phone's shape. A blank name keeps Save off, as the desktop's blank name
 * cancels; a name the connection already has is closed on with nothing sent, as the desktop's does.
 *
 * The write is the parent's (`useConnectionRename`, which puts the new name in the list at once and
 * says a refusal on the connection's card), so Save closes the sheet and the sheet holds nothing in
 * flight.
 */
export function RenameConnectionSheet({
    currentName, onSave, onCancel,
}: {
    currentName: string;
    onSave: (name: string) => void;
    onCancel: () => void;
}) {
    const [draft, setDraft] = useState(currentName);
    const trimmed = draft.trim();
    const blank = trimmed.length === 0;
    const save = () => {
        if (blank) return;
        if (trimmed !== currentName) onSave(trimmed);
        onCancel();
    };
    return (
        <PhoneSheet
            title="Rename connection"
            onClose={onCancel}
            aboveKeypad
            footer={(
                <ActionFooter
                    layout="stacked"
                    cancel={{ label: 'Cancel', onClick: onCancel }}
                    confirm={{ label: 'Save', onClick: save, disabled: blank }}
                />
            )}
        >
            <PhoneFieldScope>
                <form
                    className="p-4"
                    onSubmit={(e) => { e.preventDefault(); save(); }}
                >
                    <SettingRow label="Connection name" htmlFor="feed-connection-name">
                        <Input
                            id="feed-connection-name"
                            value={draft}
                            maxLength={NAME_MAX}
                            autoComplete="off"
                            autoFocus
                            onChange={(e) => setDraft(e.target.value)}
                        />
                    </SettingRow>
                </form>
            </PhoneFieldScope>
        </PhoneSheet>
    );
}
