import { useId, useRef, useState } from 'react';

import { fetchBackupSchedule, saveBackupSchedule } from '@/lib/api';
import { pendingRestoreAttempt } from '@/lib/auth';
import { errorMessage } from '@/lib/errorMessage';
import type { BackupRetention, BackupSummary } from '@/lib/types';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import type { ContextMenuItem } from '@/components/ui/ContextMenu';
import { EmptyState } from '@/components/ui/EmptyState';
import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { Input } from '@/components/ui/Input';
import { Panel, PanelBody } from '@/components/ui/Panel';
import { PendingLabel } from '@/components/ui/PendingLabel';
import { ScheduleControl } from '@/components/ScheduleControl';
import { cn } from '@/lib/cn';

import { ActionsSheet } from '../../ledgers/phone/ActionsSheet';
import { DesktopOnlyNote } from '../../ledgers/phone/DesktopOnlyNote';
import { PhoneFieldScope } from '../../ledgers/phone/PhoneFieldScope';
import { SettingRow } from '../../ledgers/phone/SettingRow';
import { RestoreHeading, RestoringNotice } from '../components/RestoreBackupCard';
import { SCHEDULE_KEY, formatBackupDateTime, useBackups } from '../useBackups';
import { RETENTION_MAX, RETENTION_MIN, useRetentionEditor, useRetentionPolicy } from '../useRetentionEditor';
import { BackupCard } from './BackupCard';
import { DriveCardPhone } from './DriveCardPhone';
import { BackupPassphraseSheet, PassphraseEditorSheet } from './PassphraseSheets';

const NOTE = PHONE_FIELD_TEXT.note;

/**
 * System, Backups on a phone (ADR-0060): the desktop panel's words and writes over the same hooks
 * (`useBackups`, `useRetentionEditor`, `useDriveSync`), drawn as cards and sheets. In the desktop's
 * order: the intro, the passphrase (Show and Set or Change, 44px), Create backup (48px), the backups
 * as cards with a kebab, the daily schedule (`ScheduleControl touch`), Retention as three stacked
 * 48px fields and Save, the Drive card and Restore.
 *
 * What the phone leaves to the desktop layout says so with a note and the link to the layout setting
 * (ADR-0135 D6): Download (under the kebab's items), Connecting Drive and Restoring a backup. A restore
 * started in this browser and still running shows `RestoringNotice` at the top of the page in place of
 * the Restore block: it only reads the server's outcome.
 *
 * The sheets: the passphrase editor, the revealed passphrase (once-shown: Hide only, no Copy, as the
 * desktop's box has none), a backup's actions and its delete confirmation. The page is the section's
 * body: the frame, title bar and back chevron are the System page's.
 */
export function BackupsPhone() {
    const page = useBackups();
    const { backupsQuery, backups, scheduleQuery, passphraseSet, passphraseMissing } = page;

    const [passphraseOpen, setPassphraseOpen] = useState(false);
    const [acting, setActing] = useState<BackupSummary | null>(null);
    const [deleteTarget, setDeleteTarget] = useState<BackupSummary | null>(null);
    // A restore this browser started and that is still running (resumed after a reload too).
    const [restoring, setRestoring] = useState<string | null>(() => pendingRestoreAttempt());

    const itemsFor = (b: BackupSummary): ContextMenuItem[] => [
        {
            id: 'pin',
            label: b.pinned ? 'Unpin' : 'Pin',
            onSelect: () => {
                // A change in flight holds the others, as the desktop's row buttons do.
                if (!page.rowActionPending) page.pin(b.id, !b.pinned);
            },
        },
        { id: 'delete', label: 'Delete', danger: true, onSelect: () => setDeleteTarget(b) },
    ];

    return (
        <PhoneFieldScope>
            <div className="space-y-4">
                {restoring !== null ? (
                    <RestoringNotice attemptId={restoring} touch onBack={() => setRestoring(null)} />
                ) : null}

                <header className="space-y-1">
                    <h2 className="text-base font-semibold">Backups</h2>
                    <p className={cn('text-text-muted', NOTE)}>
                        Encrypted whole-database backups. Set a passphrase, create one
                        on demand or schedule a daily run, download the artifact to keep
                        it off-box, or restore from one below. A brand-new install restores
                        from its setup screen instead, before any admin exists.
                    </p>
                    <p className={cn('text-text-subtle', NOTE)}>
                        <strong className="font-medium text-text-muted">Retention</strong>{' '}
                        is configurable below and governs both these local backups and
                        the Google Drive mirror. Pin a backup or download it to keep it
                        beyond the policy.
                    </p>
                </header>

                <Panel>
                    <PanelBody className="space-y-2">
                        <p className="text-[0.9375rem] font-semibold">Backup passphrase</p>
                        {scheduleQuery.isError ? (
                            <p role="alert" className={cn('text-state-danger', NOTE)}>
                                {errorMessage(scheduleQuery.error, 'Could not read whether a passphrase is set.')}
                            </p>
                        ) : (
                            <p className={cn('text-text-muted', NOTE)}>
                                {scheduleQuery.isPending
                                    ? 'Loading…'
                                    : passphraseSet
                                        ? 'Set. Used to encrypt every backup; required to restore.'
                                        : 'Not set. Required before creating or scheduling a backup.'}
                            </p>
                        )}
                        <div className="flex gap-2 [&>*:first-child]:ml-auto">
                            {passphraseSet ? (
                                <Button
                                    type="button"
                                    variant="ghost"
                                    size="lg"
                                    className="px-4"
                                    onClick={page.reveal}
                                    pending={page.revealPending}
                                    pendingLabel="Confirming…"
                                >
                                    Show
                                </Button>
                            ) : null}
                            <Button
                                type="button"
                                variant={passphraseSet ? 'ghost' : 'primary'}
                                size="lg"
                                className="px-4"
                                onClick={() => setPassphraseOpen(true)}
                                pending={scheduleQuery.isPending}
                            >
                                {passphraseSet ? 'Change' : 'Set passphrase'}
                            </Button>
                        </div>
                        {page.revealError !== null ? (
                            <p role="alert" className={cn('text-state-danger', NOTE)}>{page.revealError}</p>
                        ) : null}
                    </PanelBody>
                </Panel>

                <div className="space-y-1.5">
                    <Button
                        type="button"
                        variant="primary"
                        size="touch"
                        className="w-full"
                        onClick={page.create}
                        // Unavailable with no passphrase, or when the schedule that says whether there
                        // is one could not be read; while it is read, Create waits on it and is pending.
                        disabled={passphraseMissing || scheduleQuery.isError}
                        pending={scheduleQuery.isPending || page.createPending}
                    >
                        <PendingLabel pending={page.createPending} label="+ Create backup" pendingLabel="Creating…" />
                    </Button>
                    {passphraseMissing ? (
                        <p className={cn('text-text-subtle', NOTE)}>Set a backup passphrase first.</p>
                    ) : null}
                </div>

                {backupsQuery.isError ? (
                    <Panel className="border-state-danger/40 bg-state-danger-soft">
                        <PanelBody>
                            <p role="alert" className="text-sm text-state-danger">
                                {errorMessage(backupsQuery.error, 'Could not load backups.')}
                            </p>
                        </PanelBody>
                    </Panel>
                ) : null}

                {page.actionError !== null ? (
                    <p role="alert" className={cn('text-state-danger', NOTE)}>{page.actionError}</p>
                ) : null}

                {page.actionNotice !== null ? (
                    <p role="status" className={cn('text-state-success', NOTE)}>{page.actionNotice}</p>
                ) : null}

                {backupsQuery.isPending ? (
                    <Panel><PanelBody><p className="text-sm text-text-subtle">Loading…</p></PanelBody></Panel>
                ) : backups.length === 0 ? (
                    <EmptyState
                        message="No backups yet."
                        hint={
                            passphraseSet ? (
                                <>Tap <strong>+ Create backup</strong> to take one, or schedule a daily run below.</>
                            ) : (
                                <>Set a backup passphrase to get started.</>
                            )
                        }
                    />
                ) : (
                    <ul className="space-y-2">
                        {backups.map((b) => (
                            <BackupCard key={b.id} backup={b} onOpenActions={() => setActing(b)} />
                        ))}
                    </ul>
                )}

                <Panel>
                    <PanelBody>
                        <ScheduleControl
                            touch
                            queryKey={SCHEDULE_KEY}
                            load={fetchBackupSchedule}
                            save={saveBackupSchedule}
                            label="Create a backup automatically each day"
                            note="pruned to your retention policy below"
                            // While the schedule is read, its switch waits on the read
                            // (ScheduleControl holds it off then) and no hint is due.
                            canEnable={passphraseSet || scheduleQuery.isPending}
                            disabledHint="Set a backup passphrase first."
                        />
                    </PanelBody>
                </Panel>

                <RetentionCardPhone />

                <DriveCardPhone />

                {restoring === null ? (
                    <Panel className="border-state-danger/40">
                        <PanelBody className="space-y-3">
                            <RestoreHeading touch />
                            <DesktopOnlyNote sentence="Restore a backup on the desktop layout." />
                        </PanelBody>
                    </Panel>
                ) : null}
            </div>

            {passphraseOpen ? (
                <PassphraseEditorSheet
                    isRotate={passphraseSet}
                    onClose={() => setPassphraseOpen(false)}
                    onSaved={() => {
                        setPassphraseOpen(false);
                        page.passphraseSaved();
                    }}
                />
            ) : null}

            {page.revealedPassphrase !== null ? (
                <BackupPassphraseSheet passphrase={page.revealedPassphrase} onHide={page.hidePassphrase} />
            ) : null}

            {acting !== null ? (
                <ActionsSheet
                    title={formatBackupDateTime(acting.createdAtUtc)}
                    items={itemsFor(acting)}
                    footerNote={<DesktopOnlyNote sentence="Download backups on the desktop layout." />}
                    onClose={() => setActing(null)}
                />
            ) : null}

            <ConfirmDialog
                open={deleteTarget !== null}
                placement="sheet"
                variant="danger"
                title="Delete backup?"
                body={
                    deleteTarget !== null
                        ? `Delete the backup from ${formatBackupDateTime(deleteTarget.createdAtUtc)}? You can't undo this.`
                        : ''
                }
                confirmLabel="Delete"
                isConfirming={page.deletePending}
                onConfirm={() => {
                    if (deleteTarget === null) return;
                    page.remove(deleteTarget.id, () => setDeleteTarget(null));
                }}
                onCancel={() => setDeleteTarget(null)}
            />
        </PhoneFieldScope>
    );
}

/** Retention (ADR-0074): the one policy for the local backups and the Drive mirror, three stacked fields and Save. */
function RetentionCardPhone() {
    const { query, refresh } = useRetentionPolicy();
    return (
        <Panel>
            <PanelBody className="space-y-3">
                <div className="space-y-1">
                    <p className="text-[0.9375rem] font-semibold">Retention</p>
                    <p className={cn('text-text-muted', NOTE)}>
                        Keep daily backups for N days, then the newest of each week for
                        N weeks, then the newest of each month for N months; older ones
                        are pruned. This one policy governs your local backups and the
                        Google Drive mirror. Pinned backups are never pruned, and the
                        newest backup is always kept.
                    </p>
                </div>
                {query.isPending ? (
                    <p className="text-sm text-text-subtle">Loading…</p>
                ) : query.isError ? (
                    <p role="alert" className="text-sm text-state-danger">
                        {errorMessage(query.error, 'Could not load retention.')}
                    </p>
                ) : query.data ? (
                    <RetentionFieldsPhone initial={query.data} onSaved={refresh} />
                ) : null}
            </PanelBody>
        </Panel>
    );
}

function RetentionFieldsPhone({ initial, onSaved }: { initial: BackupRetention; onSaved: () => void }) {
    const editor = useRetentionEditor(initial, onSaved);
    const ids = { daily: useId(), weekly: useId(), monthly: useId() };
    // A save that lands leaves nothing changed, so Save, holding focus, is disabled: focus goes to the
    // first field (ADR-0023 §L).
    const dailyRef = useRef<HTMLInputElement | null>(null);
    const field = (id: string, value: number, min: number, onChange: (text: string) => void, ref?: typeof dailyRef) => (
        <Input
            ref={ref}
            id={id}
            type="number"
            inputMode="numeric"
            min={min}
            max={RETENTION_MAX}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            pending={editor.saving}
        />
    );
    return (
        <div className="space-y-3">
            <SettingRow label="Daily (days)" htmlFor={ids.daily}>
                {field(ids.daily, editor.daily, RETENTION_MIN.daily, editor.setDaily, dailyRef)}
            </SettingRow>
            <SettingRow label="Weekly (weeks)" htmlFor={ids.weekly}>
                {field(ids.weekly, editor.weekly, RETENTION_MIN.weekly, editor.setWeekly)}
            </SettingRow>
            <SettingRow label="Monthly (months)" htmlFor={ids.monthly}>
                {field(ids.monthly, editor.monthly, RETENTION_MIN.monthly, editor.setMonthly)}
            </SettingRow>
            <Button type="button" variant="secondary" size="touch" className="w-full"
                onClick={editor.save} disabled={!editor.changed} pending={editor.saving}
                pendingLabel="Saving…" fallbackFocusRef={dailyRef}>
                Save
            </Button>
            {editor.error !== null ? (
                <p role="alert" className={cn('text-state-danger', NOTE)}>{editor.error}</p>
            ) : null}
        </div>
    );
}
