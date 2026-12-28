import { useEffect, useRef } from 'react';

import type { SnapshotSummary } from '@/lib/types';
import { ActionFooter } from '@/components/ui/ActionFooter';
import { Checkbox } from '@/components/ui/Checkbox';
import { FieldLabel } from '@/components/ui/FieldLabel';
import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { Input } from '@/components/ui/Input';
import { cn } from '@/lib/cn';

import { EditorSheetFrame } from '../../register/investment/phone/editor/EditorSheetFrame';
import { DESCRIPTION_MAX_LENGTH, formatSnapshotDateTime } from '../snapshotModel';
import { useCreateSnapshot } from '../useCreateSnapshot';
import { useRestoreSnapshot } from '../useRestoreSnapshot';

const NOTE = PHONE_FIELD_TEXT.note;

/**
 * Create snapshot on a phone: the desktop dialog's words and write over the same hook
 * (`useCreateSnapshot`), as a full-height editor sheet. One field, an optional description (200
 * characters at most, 48px), a note on what a snapshot captures, and Cancel and Create in equal halves.
 *
 * It holds a draft, so a tap on the backdrop does nothing; Close, Escape and Back close it, and refuse
 * while the create is in flight. The create stays pending until what `onCreated` returns has settled,
 * so the page reads its list again before the sheet goes. A refusal at the cap is told under the field
 * in the desktop's words.
 */
export function CreateSnapshotSheet({
    ledgerId,
    onClose,
    onCreated,
}: {
    ledgerId: string;
    onClose: () => void;
    /** The snapshot was made. The create stays pending until what this returns has settled. */
    onCreated: (snapshot: SnapshotSummary) => Promise<void> | void;
}) {
    const { description, setDescription, create, pending, error } = useCreateSnapshot(ledgerId, onCreated);
    return (
        <EditorSheetFrame
            title="Create snapshot"
            pending={pending}
            onClose={onClose}
            bodySections={(
                <div className="flex flex-col gap-1.5 pt-3">
                    <FieldLabel htmlFor="phone-snapshot-description">Description (optional)</FieldLabel>
                    <Input
                        id="phone-snapshot-description"
                        type="text"
                        value={description}
                        onChange={(e) => setDescription(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                                e.preventDefault();
                                create();
                            }
                        }}
                        maxLength={DESCRIPTION_MAX_LENGTH}
                        placeholder="e.g. before MD-import"
                        pending={pending}
                    />
                    <span className={cn('text-text-subtle', NOTE)}>
                        Captures the current state of all transactions,
                        accounts, securities, and tags. Up to{' '}
                        {DESCRIPTION_MAX_LENGTH} chars.
                    </span>
                    {error !== null ? (
                        <p role="alert" className={cn('text-state-danger', NOTE)}>{error}</p>
                    ) : null}
                </div>
            )}
            footer={(
                <ActionFooter
                    layout="stacked"
                    cancel={{ label: 'Cancel', onClick: onClose, pending }}
                    confirm={{ label: 'Create', onClick: create, pending, pendingLabel: 'Creating…' }}
                />
            )}
        />
    );
}

/**
 * Restore from a snapshot on a phone (ADR-0037 slice 2): the desktop dialog's words and its three
 * phases over the same hook (`useRestoreSnapshot`), as a full-height sheet.
 *
 *   idle     the amber warning that it replaces the ledger's state, Taken, Note and Schema as a label
 *            list, the "I understand…" box (a 44px row) and Cancel and the danger Restore in equal halves;
 *            Restore stays off until the box is ticked
 *   failure  "Restore did not complete." with the server's reason, then Close and Try again, Try again
 *            left out for the two refusals that will not fix themselves
 *   success  "Ledger restored from snapshot." with the same label list, and Done
 *
 * Nothing closes by itself: a destructive action this big deserves an explicit acknowledgment of what
 * just happened. While a restore is in flight (the first or a retry) Close, Escape and Back refuse and
 * so does the backdrop: the server runs the transaction whatever the reader does, so a dismissal must
 * not look like an abort. Done, and the close of the success phase, hand over to `onRestored`; every
 * other leave is `onClose`.
 */
export function RestoreSnapshotSheet({
    ledgerId,
    snapshot,
    onClose,
    onRestored,
}: {
    ledgerId: string;
    snapshot: SnapshotSummary;
    onClose: () => void;
    onRestored: () => void;
}) {
    const { phase, confirmed, setConfirmed, restore, pending, failureMessage, canRetry } =
        useRestoreSnapshot(ledgerId, snapshot);
    const doneRef = useRef<HTMLButtonElement | null>(null);
    // The success phase has one button, which takes focus as the desktop's Done does.
    useEffect(() => {
        if (phase === 'success') doneRef.current?.focus();
    }, [phase]);

    // On success the parent invalidates its queries and closes; before or after a failure it just closes.
    const leave = () => (phase === 'success' ? onRestored() : onClose());

    return (
        <EditorSheetFrame
            title={phase === 'success' ? 'Restore complete' : phase === 'failure' ? 'Restore failed' : 'Restore from snapshot?'}
            pending={pending}
            onClose={leave}
            bodySections={(
                <div className="flex flex-col gap-3 pt-3">
                    {phase === 'idle' ? (
                        <>
                            <div className={cn('rounded border border-state-warning/40 bg-state-warning-soft px-3 py-2 text-text', NOTE)}>
                                <strong>⚠ This replaces your current ledger state</strong>{' '}
                                with the state at the time the snapshot was taken.
                                Transactions, accounts, securities, and tags added since
                                this snapshot will be lost.
                            </div>
                            <SnapshotLabels snapshot={snapshot} />
                            <Checkbox
                                boxSize="lg"
                                label="I understand this will replace the current ledger data."
                                checked={confirmed}
                                pending={pending}
                                onChange={(e) => setConfirmed(e.target.checked)}
                                wrapperClassName="min-h-control-44px gap-3 text-base text-text"
                            />
                        </>
                    ) : phase === 'success' ? (
                        <>
                            <div className="flex items-start gap-3 rounded border border-state-success/40 bg-state-success-soft px-3 py-2">
                                <span aria-hidden className="text-lg text-state-success">✓</span>
                                <div className="space-y-1">
                                    <p className="text-[0.9375rem] font-medium">Ledger restored from snapshot.</p>
                                    <p className={cn('text-text-muted', NOTE)}>
                                        All transactions, accounts, securities, tags, and
                                        provider mappings now match the snapshot. Balances
                                        were re-derived from the restored legs.
                                    </p>
                                </div>
                            </div>
                            <SnapshotLabels snapshot={snapshot} />
                            <p className={cn('text-text-subtle', NOTE)}>
                                Navigate to a register to see the restored state.
                            </p>
                        </>
                    ) : (
                        <div className="flex items-start gap-3 rounded border border-state-danger/40 bg-state-danger-soft px-3 py-2">
                            <span aria-hidden className="text-lg text-state-danger">✗</span>
                            <div className="space-y-1">
                                <p className="text-[0.9375rem] font-medium">Restore did not complete.</p>
                                <p role="alert" className={cn('text-text-muted', NOTE)}>{failureMessage}</p>
                                <p className={cn('text-text-subtle', NOTE)}>
                                    Your ledger data was not changed — the server rolls
                                    the restore back in one transaction if any step
                                    fails.
                                </p>
                            </div>
                        </div>
                    )}
                </div>
            )}
            footer={phase === 'idle' ? (
                <ActionFooter
                    layout="stacked"
                    cancel={{ label: 'Cancel', onClick: onClose, pending }}
                    confirm={{
                        label: 'Restore',
                        variant: 'danger',
                        onClick: restore,
                        disabled: !confirmed,
                        pending,
                        pendingLabel: 'Restoring…',
                    }}
                />
            ) : phase === 'failure' ? (
                <ActionFooter
                    layout="stacked"
                    cancel={{ label: 'Close', onClick: onClose, pending }}
                    confirm={canRetry
                        ? { label: 'Try again', onClick: restore, pending, pendingLabel: 'Restoring…' }
                        : undefined}
                />
            ) : (
                <ActionFooter
                    layout="stacked"
                    confirm={{ label: 'Done', onClick: onRestored }}
                    confirmRef={doneRef}
                />
            )}
        />
    );
}

/** What a snapshot is, as a label list: when it was taken and its kind, its note, its schema. */
function SnapshotLabels({ snapshot }: { snapshot: SnapshotSummary }) {
    return (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[0.9375rem]">
            <dt className="font-semibold text-text-muted">Taken</dt>
            <dd>
                {formatSnapshotDateTime(snapshot.createdAt)}{' · '}
                <span className="uppercase tracking-wider text-text-muted">{snapshot.kind}</span>
            </dd>
            {snapshot.description !== null ? (
                <>
                    <dt className="font-semibold text-text-muted">Note</dt>
                    <dd>"{snapshot.description}"</dd>
                </>
            ) : null}
            <dt className="font-semibold text-text-muted">Schema</dt>
            <dd className="break-all font-mono text-[0.8125rem]">{snapshot.schemaVersion}</dd>
        </dl>
    );
}
