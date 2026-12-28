import { useState } from 'react';

import { Input } from '@/components/ui/Input';
import { ActionFooter } from '@/components/ui/ActionFooter';
import type { McpConnection } from '@/lib/api';

import { PhoneFieldScope } from '../../ledgers/phone/PhoneFieldScope';
import { SettingRow } from '../../ledgers/phone/SettingRow';
import { PhoneSheet } from '../../ledgers/register/investment/phone/PhoneSheet';

/**
 * Rename a sign-in or a personal token on a phone: a sheet with the name field, the desktop's inline
 * form (`RenameConnectionForm`) in the phone's shape. A blank name is a real answer for a sign-in (it
 * clears the name and the app's own shows); a token has no such fallback, so a blank name keeps Save
 * off. The parent owns the mutation and passes its state in, so a refusal stays on screen with what
 * was typed; while the rename is in flight the field is read-only, Cancel refuses, and the browser's
 * Back and Escape leave the sheet open (ADR-0023 §L, ADR-0132 D4).
 */
export function McpRenameSheet({
    connection, pending, error, onSave, onCancel,
}: {
    connection: McpConnection;
    pending: boolean;
    error: string | null;
    onSave: (name: string) => void;
    onCancel: () => void;
}) {
    const allowBlank = connection.kind === 'oauth';
    const [draft, setDraft] = useState(connection.label ?? (connection.kind === 'token' ? connection.name : ''));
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
                    className="p-4"
                    onSubmit={(e) => { e.preventDefault(); save(); }}
                >
                    <SettingRow label={`Name for ${connection.name}`} htmlFor="mcp-rename-name" error={error}>
                        <Input
                            id="mcp-rename-name"
                            value={draft}
                            placeholder={connection.appName ?? connection.name}
                            autoComplete="off"
                            pending={pending}
                            onChange={(e) => setDraft(e.target.value)}
                        />
                    </SettingRow>
                </form>
            </PhoneFieldScope>
        </PhoneSheet>
    );
}
