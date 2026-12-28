import { useId } from 'react';

import { ActionFooter } from '@/components/ui/ActionFooter';
import { FieldLabel } from '@/components/ui/FieldLabel';
import { Input } from '@/components/ui/Input';
import { PendingLabel } from '@/components/ui/PendingLabel';

import { PhoneFieldScope } from '../../ledgers/phone/PhoneFieldScope';
import { PhoneSheet } from '../../ledgers/register/investment/phone/PhoneSheet';
import { FAILURE } from './securityText';

/**
 * Add a passkey on a phone: a partial sheet with the nickname field, the desktop's inline row in the
 * phone's shape. Add asks for the tap of a passkey the reader already has, then runs the browser's
 * registration ceremony; the button reads the desktop's two stages, "Starting…" and then "Tap your
 * authenticator…", laid out from the first render so it never changes size between them. While the
 * add is in flight the field is read-only, Cancel refuses, and Escape and the browser's Back leave the
 * sheet open (ADR-0132 D4): nothing typed meanwhile is dropped by the add's success. The parent owns
 * the add and passes its state in, so a refusal stays on screen with what was typed.
 */
export function AddPasskeySheet({
    nickname,
    onNickname,
    pending,
    ceremonyStarted,
    error,
    onAdd,
    onCancel,
}: {
    nickname: string;
    onNickname: (next: string) => void;
    pending: boolean;
    ceremonyStarted: boolean;
    error: string | null;
    onAdd: () => void;
    onCancel: () => void;
}) {
    const nicknameId = useId();
    const empty = nickname.trim().length === 0;
    const add = () => {
        if (!pending && !empty) onAdd();
    };
    return (
        <PhoneSheet
            title="Add a passkey"
            onClose={onCancel}
            dismissible={!pending}
            backRefused={pending}
            aboveKeypad
            footer={(
                <ActionFooter
                    layout="stacked"
                    fitLabels
                    cancel={{ label: 'Cancel', onClick: onCancel, pending }}
                    confirm={{
                        label: 'Add',
                        onClick: add,
                        disabled: empty,
                        pending,
                        // Two stages, both laid out from the first render so Add
                        // never changes size between them (PendingLabel).
                        pendingLabel: (
                            <PendingLabel pending={ceremonyStarted} label="Starting…" pendingLabel="Tap your authenticator…" />
                        ),
                    }}
                />
            )}
        >
            <PhoneFieldScope>
                <form
                    className="space-y-1.5 p-4"
                    onSubmit={(e) => {
                        e.preventDefault();
                        add();
                    }}
                >
                    <FieldLabel htmlFor={nicknameId}>Nickname</FieldLabel>
                    <Input
                        id={nicknameId}
                        type="text"
                        placeholder="e.g. YubiKey 5, MacBook Touch ID"
                        autoComplete="off"
                        value={nickname}
                        pending={pending}
                        onChange={(event) => onNickname(event.target.value)}
                    />
                    {error ? <p role="alert" className={FAILURE}>{error}</p> : null}
                </form>
            </PhoneFieldScope>
        </PhoneSheet>
    );
}
