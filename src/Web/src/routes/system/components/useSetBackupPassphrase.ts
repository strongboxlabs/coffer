import { useState, type FormEvent } from 'react';
import { useMutation } from '@/lib/mutation';

import { ApiError, setBackupPassphrase } from '@/lib/api';
import { errorMessage } from '@/lib/errorMessage';

/** Mirror of the server minimum (AdminBackupsEndpoints.MinPassphraseLength). */
export const MIN_BACKUP_PASSPHRASE_LENGTH = 8;

/**
 * Set or change the backup passphrase (ADR-0060): the two typed values, what is wrong with them, and
 * the save, for the desktop's dialog and the phone's sheet. The server seals it under the master KEK;
 * the cleartext is never stored, and nothing here keeps it past the form: the values are state of the
 * form that is mounted, and the save sends what was typed at the press.
 *
 * `submit` takes the form's submit event when it has one (the desktop's `<form>`), and nothing from a
 * docked button. It refuses while the values are not valid and while a save is in flight.
 */
export function useSetBackupPassphrase({ onSaved }: { onSaved: () => void }) {
    const [passphrase, setPassphrase] = useState('');
    const [confirm, setConfirm] = useState('');

    const mutation = useMutation({
        mutationFn: () => setBackupPassphrase(passphrase),
        onSuccess: () => onSaved(),
    });

    const tooShort = passphrase.length > 0 && passphrase.length < MIN_BACKUP_PASSPHRASE_LENGTH;
    const mismatch = confirm.length > 0 && confirm !== passphrase;
    const canSubmit = passphrase.length >= MIN_BACKUP_PASSPHRASE_LENGTH && confirm === passphrase;

    function submit(e?: FormEvent) {
        e?.preventDefault();
        if (!canSubmit || mutation.isPending) return;
        mutation.mutate();
    }

    const serverInvalid = mutation.error instanceof ApiError
        && mutation.error.code === 'backup-passphrase-invalid';

    return {
        passphrase,
        setPassphrase,
        confirm,
        setConfirm,
        tooShort,
        mismatch,
        canSubmit,
        submit,
        saving: mutation.isPending,
        /** The refusal to print under the fields, or null. */
        errorText: mutation.isError
            ? (serverInvalid
                ? `Passphrase must be at least ${MIN_BACKUP_PASSPHRASE_LENGTH} characters.`
                : errorMessage(mutation.error, 'Could not set the passphrase.'))
            : null,
    };
}
