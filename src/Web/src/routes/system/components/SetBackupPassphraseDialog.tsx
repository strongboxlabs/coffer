import { Button } from '@/components/ui/Button';
import { FieldLabel } from '@/components/ui/FieldLabel';
import { Modal } from '@/components/ui/Modal';
import { pendingTextProps } from '@/components/ui/pending';

import { MIN_BACKUP_PASSPHRASE_LENGTH as MIN_LENGTH, useSetBackupPassphrase } from './useSetBackupPassphrase';

/**
 * A passphrase field. Pending while the save is in flight (ADR-0023 §L): the save
 * sends what was typed at the press and its success closes the dialog, so a change
 * made meanwhile would be dropped unseen. It looks as a disabled field does.
 */
const FIELD = 'rounded border border-border bg-surface px-3 py-1.5 text-sm focus-visible:outline-none '
    + 'focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50 '
    + 'aria-disabled:cursor-not-allowed aria-disabled:opacity-50';

/**
 * Set / rotate the backup passphrase (ADR-0060). Two fields (passphrase + confirm)
 * with a prominent warning. The server seals it under the master KEK; the cleartext
 * is never stored. Rotating affects FUTURE backups only — existing artifacts still
 * need the previous passphrase, which the dialog calls out.
 *
 * The warning does not say the passphrase "cannot be recovered": the server unseals
 * it on every scheduled backup, and under ADR-0092 D7 an admin can look it up behind
 * a passkey prompt. The copy draws the line where it actually falls, which is losing the *server*, because a
 * warning an operator can catch out is one they stop believing.
 *
 * The values and the save are `useSetBackupPassphrase`'s, shared with the phone's sheet.
 */
export function SetBackupPassphraseDialog({
    isRotate,
    onClose,
    onSaved,
}: {
    isRotate: boolean;
    onClose: () => void;
    onSaved: () => void;
}) {
    const form = useSetBackupPassphrase({ onSaved });

    return (
        <Modal open onClose={onClose} titleId="set-passphrase-title" className="max-w-md">
            <form onSubmit={form.submit}>
                <header className="border-b border-border px-4 py-3">
                    <h2 id="set-passphrase-title" className="text-base font-semibold">
                        {isRotate ? 'Change backup passphrase' : 'Set backup passphrase'}
                    </h2>
                </header>
                <div className="space-y-3 p-4">
                    <div
                        role="note"
                        className="rounded border border-state-warning/40 bg-state-warning-soft px-3 py-2 text-xs text-text"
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

                    <div className="flex flex-col gap-1 text-xs">
                        <FieldLabel htmlFor="backup-passphrase">Passphrase</FieldLabel>
                        <input
                            id="backup-passphrase"
                            type="password"
                            value={form.passphrase}
                            onChange={(e) => form.setPassphrase(e.target.value)}
                            autoFocus
                            autoComplete="new-password"
                            aria-invalid={form.tooShort}
                            className={FIELD}
                            {...pendingTextProps<HTMLInputElement>(form.saving)}
                        />
                        <span className="text-[0.6875rem] text-text-subtle">
                            At least {MIN_LENGTH} characters.
                        </span>
                    </div>

                    <div className="flex flex-col gap-1 text-xs">
                        <FieldLabel htmlFor="backup-passphrase-confirm">Confirm passphrase</FieldLabel>
                        <input
                            id="backup-passphrase-confirm"
                            type="password"
                            value={form.confirm}
                            onChange={(e) => form.setConfirm(e.target.value)}
                            autoComplete="new-password"
                            aria-invalid={form.mismatch}
                            className={FIELD}
                            {...pendingTextProps<HTMLInputElement>(form.saving)}
                        />
                        {form.mismatch ? (
                            <span role="alert" className="text-[0.6875rem] text-state-danger">
                                Passphrases don't match.
                            </span>
                        ) : null}
                    </div>

                    {form.errorText !== null ? (
                        <p role="alert" className="text-xs text-state-danger">{form.errorText}</p>
                    ) : null}
                </div>
                <footer className="flex justify-end gap-2 border-t border-border bg-surface-muted/30 px-4 py-2">
                    <Button type="button" variant="secondary" size="sm" onClick={onClose}
                        pending={form.saving}>
                        Cancel
                    </Button>
                    <Button type="submit" variant="primary" size="sm"
                        disabled={!form.canSubmit} pending={form.saving} pendingLabel="Saving…">
                        {isRotate ? 'Change' : 'Set passphrase'}
                    </Button>
                </footer>
            </form>
        </Modal>
    );
}
