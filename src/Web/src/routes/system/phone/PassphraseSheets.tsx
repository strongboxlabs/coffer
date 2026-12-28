import { ActionFooter } from '@/components/ui/ActionFooter';
import { FieldLabel } from '@/components/ui/FieldLabel';
import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { Input } from '@/components/ui/Input';
import { cn } from '@/lib/cn';

import { OnceShownSecretSheet } from '../../ledgers/phone/OnceShownSecretSheet';
import { EditorSheetFrame } from '../../ledgers/register/investment/phone/editor/EditorSheetFrame';
import { MIN_BACKUP_PASSPHRASE_LENGTH, useSetBackupPassphrase } from '../components/useSetBackupPassphrase';

/**
 * Set or change the backup passphrase, as the phone's editor sheet. The desktop dialog's words and rules over the same hook
 * (`useSetBackupPassphrase`): the amber warning with its paragraph (and, on Change, the paragraph about
 * future backups), Passphrase and Confirm passphrase as 48px password fields that ask the browser for
 * a new password, the hint, the mismatch under the second field, and Cancel with "Set passphrase" or
 * "Change", which stays off until the two match and are long enough. The save sends what was typed at
 * the press, and its success closes the sheet.
 *
 * It holds a draft, so a tap on the backdrop does nothing; Close, Escape and Back close it, and refuse
 * while the save is in flight. Nothing typed is kept anywhere but the form.
 */
export function PassphraseEditorSheet({
    isRotate,
    onClose,
    onSaved,
}: {
    isRotate: boolean;
    onClose: () => void;
    onSaved: () => void;
}) {
    const form = useSetBackupPassphrase({ onSaved });
    const note = PHONE_FIELD_TEXT.note;
    return (
        <EditorSheetFrame
            title={isRotate ? 'Change backup passphrase' : 'Set backup passphrase'}
            pending={form.saving}
            onClose={onClose}
            bodySections={(
                <div className="flex flex-col gap-4">
                    <div
                        role="note"
                        className={cn('rounded border border-state-warning/40 bg-state-warning-soft px-3 py-2 text-text', note)}
                    >
                        This passphrase encrypts every backup — without it, your backups
                        are unreadable. While this install is running you can look it up
                        again under System → Backups, but a server you've <strong>lost</strong>{' '}
                        can't tell you anything. Store it somewhere separate.
                        {isRotate ? (
                            <span className="mt-1 block">
                                Changing it affects <strong>future</strong> backups only;
                                existing backups still require the previous passphrase.
                            </span>
                        ) : null}
                    </div>

                    <div className="flex flex-col gap-1.5">
                        <FieldLabel htmlFor="phone-backup-passphrase">Passphrase</FieldLabel>
                        <Input
                            id="phone-backup-passphrase"
                            type="password"
                            value={form.passphrase}
                            onChange={(e) => form.setPassphrase(e.target.value)}
                            autoComplete="new-password"
                            aria-invalid={form.tooShort}
                            pending={form.saving}
                        />
                        <span className={cn('text-text-subtle', note)}>
                            At least {MIN_BACKUP_PASSPHRASE_LENGTH} characters.
                        </span>
                    </div>

                    <div className="flex flex-col gap-1.5">
                        <FieldLabel htmlFor="phone-backup-passphrase-confirm">Confirm passphrase</FieldLabel>
                        <Input
                            id="phone-backup-passphrase-confirm"
                            type="password"
                            value={form.confirm}
                            onChange={(e) => form.setConfirm(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                    e.preventDefault();
                                    form.submit();
                                }
                            }}
                            autoComplete="new-password"
                            aria-invalid={form.mismatch}
                            pending={form.saving}
                        />
                        {form.mismatch ? (
                            <span role="alert" className={cn('text-state-danger', note)}>
                                Passphrases don't match.
                            </span>
                        ) : null}
                    </div>

                    {form.errorText !== null ? (
                        <p role="alert" className={cn('text-state-danger', note)}>{form.errorText}</p>
                    ) : null}
                </div>
            )}
            footer={(
                <ActionFooter
                    layout="stacked"
                    cancel={{ label: 'Cancel', onClick: onClose, pending: form.saving }}
                    confirm={{
                        label: isRotate ? 'Change' : 'Set passphrase',
                        onClick: () => form.submit(),
                        disabled: !form.canSubmit,
                        pending: form.saving,
                        pendingLabel: 'Saving…',
                    }}
                />
            )}
        />
    );
}

/**
 * The revealed backup passphrase, in the once-shown sheet (ADR-0135, once-shown sheets): the desktop's
 * accent-soft box with the passphrase in wrapping mono, and Hide docked full width. There is no Copy,
 * as the desktop's box has none. Closing it (Hide) forgets the value: the page keeps it only while
 * the sheet is up, and showing it again is a fresh step-up.
 */
export function BackupPassphraseSheet({ passphrase, onHide }: { passphrase: string; onHide: () => void }) {
    return (
        <OnceShownSecretSheet title="Backup passphrase" doneLabel="Hide" onDone={onHide}>
            <div className="space-y-2 rounded border border-accent bg-accent-soft p-3">
                <p className={cn('font-semibold text-accent-soft-text', PHONE_FIELD_TEXT.note)}>Backup passphrase</p>
                <code className="block select-all break-all font-mono text-base text-text">{passphrase}</code>
            </div>
        </OnceShownSecretSheet>
    );
}
