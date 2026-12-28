import { useState } from 'react';

import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';

import { KebabSheet } from '../../ledgers/home/phone/PhoneWidgetPanel';
import { LAST_PASSKEY_REASON, usePasskeys } from '../usePasskeys';
import { AddPasskeySheet } from './AddPasskeySheet';
import { SecuritySection } from './SecuritySection';
import { FAILURE, NOTE } from './securityText';

/**
 * Account security, Passkeys on a phone (ADR-0135, Account security as one page; ADR-0013, ADR-0105): one card per passkey with
 * its nickname and "added … · last used …" or "never used", and a 44px kebab whose sheet offers Remove
 * (there is no rename, as on the desktop: the API has none). When it is the last passkey and no
 * recovery code remains, Remove is off and the desktop's reason prints under it, where the desktop's
 * hover would have shown it. Remove asks a confirm sheet, which refuses the browser's Back while the
 * passkey tap it waits on is in flight. "Add a passkey" opens the nickname sheet.
 */
export function PasskeysPhone() {
    const {
        credentialsQuery, credentials, blockLastDelete,
        nickname, setNickname, ceremonyStarted, addMutation, addError,
        pendingDelete, setPendingDelete, deleteMutation, deleteError,
    } = usePasskeys();
    const [adding, setAdding] = useState(false);

    const closeAdd = () => {
        setAdding(false);
        setNickname('');
        addMutation.reset();
    };

    return (
        <SecuritySection
            title="Passkeys"
            description={(
                <>
                    The authenticators you can sign in with. A passkey is tied to
                    the address it was registered on.
                </>
            )}
        >
            {credentialsQuery.isLoading ? (
                <p className="text-sm text-text-muted">Loading…</p>
            ) : credentials.length === 0 ? (
                <p className="text-sm text-text-muted">No passkeys yet.</p>
            ) : (
                <ul className="space-y-2">
                    {credentials.map((c) => (
                        <li key={c.id} className="flex items-center gap-2 rounded border border-border py-1 pl-3 pr-1">
                            <div className="min-w-0 flex-1 py-1">
                                <div className="break-words text-base font-medium text-text">{c.nickname}</div>
                                <div className={NOTE}>
                                    added {new Date(c.createdAt).toLocaleDateString()}
                                    {c.lastUsedAt
                                        ? ` · last used ${new Date(c.lastUsedAt).toLocaleDateString()}`
                                        : ' · never used'}
                                </div>
                            </div>
                            <KebabSheet
                                label={`Actions for ${c.nickname}`}
                                title={c.nickname}
                                items={[
                                    {
                                        id: 'remove',
                                        label: 'Remove',
                                        disabled: blockLastDelete,
                                        title: blockLastDelete ? LAST_PASSKEY_REASON : undefined,
                                        onSelect: () => setPendingDelete(c),
                                    },
                                ]}
                            />
                        </li>
                    ))}
                </ul>
            )}

            {pendingDelete === null && deleteError ? (
                <p role="alert" className={FAILURE}>{deleteError}</p>
            ) : null}

            <div className="border-t border-border pt-3">
                <Button type="button" size="touch" className="w-full" onClick={() => setAdding(true)}>
                    Add a passkey
                </Button>
            </div>

            {adding ? (
                <AddPasskeySheet
                    nickname={nickname}
                    onNickname={setNickname}
                    pending={addMutation.isPending}
                    ceremonyStarted={ceremonyStarted}
                    error={addError}
                    onAdd={() => addMutation.mutate(undefined, { onSuccess: () => setAdding(false) })}
                    onCancel={closeAdd}
                />
            ) : null}

            <ConfirmDialog
                placement="sheet"
                open={pendingDelete !== null}
                title="Remove this passkey?"
                body={
                    pendingDelete ? (
                        <div className="space-y-2">
                            <p>
                                <span className="font-medium text-text">{pendingDelete.nickname}</span>{' '}
                                will no longer be able to sign in, and every other session on
                                your account is signed out. This can't be undone.
                            </p>
                            {credentials.length <= 1 ? (
                                <p className="text-state-warning">
                                    This is your only passkey — you'll sign in with a recovery
                                    code until you add a new one.
                                </p>
                            ) : null}
                            {deleteError ? <p role="alert" className={FAILURE}>{deleteError}</p> : null}
                        </div>
                    ) : null
                }
                variant="danger"
                confirmLabel="Remove"
                isConfirming={deleteMutation.isPending}
                onConfirm={() => {
                    if (pendingDelete) deleteMutation.mutate(pendingDelete.id);
                }}
                onCancel={() => setPendingDelete(null)}
            />
        </SecuritySection>
    );
}
