import { forwardRef, useMemo, useRef, useState } from 'react';

import {
    fetchBackupSchedule,
    saveBackupSchedule,
} from '@/lib/api';
import { errorMessage } from '@/lib/errorMessage';
import { formatBytes } from '@/lib/format';
import type { BackupRetention, BackupSummary } from '@/lib/types';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { EmptyState } from '@/components/ui/EmptyState';
import { Panel, PanelBody } from '@/components/ui/Panel';
import { pendingTextProps } from '@/components/ui/pending';
import { PendingLabel } from '@/components/ui/PendingLabel';
import { useFocusHandOff, useRowRemovalFocus } from '@/components/ui/rowRemovalFocus';
import { ScheduleControl } from '@/components/ScheduleControl';

import { GoogleDriveSyncCard } from './components/GoogleDriveSyncCard';
import { RestoreBackupCard } from './components/RestoreBackupCard';
import { SetBackupPassphraseDialog } from './components/SetBackupPassphraseDialog';
import { SCHEDULE_KEY, formatBackupDateTime, useBackups } from './useBackups';
import { RETENTION_MAX, RETENTION_MIN, useRetentionEditor, useRetentionPolicy } from './useRetentionEditor';

/**
 * Admin Backups panel (ADR-0060). Whole-DB encrypted backups: set the
 * passphrase, create / download / delete artifacts, and schedule a daily run.
 * Restore is here too (ADR-0071 D3) and in the pre-auth setup screen (ADR-0061);
 * those are the only two paths since ADR-0094 removed the `coffer-api restore` CLI.
 *
 * Every read, write and bit of state is `useBackups`' (and the retention editor's), shared with the
 * phone's page.
 */
export function BackupsPanel() {
    const backupsState = useBackups();
    const {
        backupsQuery, backups, scheduleQuery, passphraseSet, passphraseMissing,
        revealedPassphrase, actionError, actionNotice,
    } = backupsState;

    const [passphraseOpen, setPassphraseOpen] = useState(false);
    const [deleteTarget, setDeleteTarget] = useState<BackupSummary | null>(null);
    // Hide takes away the block that holds it, with focus on it: focus goes to
    // Show, which stays, else to Change (ADR-0023 §L).
    const showRef = useRef<HTMLButtonElement | null>(null);
    const changeRef = useRef<HTMLButtonElement | null>(null);
    const hideHandOff = useFocusHandOff(() => showRef.current ?? changeRef.current);

    // A deleted backup takes its row's Delete with it: focus goes to the next
    // row's Delete, the previous row's, or '+ Create backup' (ADR-0023 §L).
    const createRef = useRef<HTMLButtonElement | null>(null);
    const deleteControl = useRowRemovalFocus(
        useMemo(() => (backupsQuery.data ?? []).map((b) => b.id), [backupsQuery.data]),
        createRef,
    );

    return (
        <section className="space-y-3">
            <header className="space-y-1">
                <h2 className="text-base font-semibold">Backups</h2>
                <p className="text-sm text-text-muted">
                    Encrypted whole-database backups. Set a passphrase, create one
                    on demand or schedule a daily run, download the artifact to keep
                    it off-box, or restore from one below. A brand-new install restores
                    from its setup screen instead, before any admin exists.
                </p>
                <p className="text-xs text-text-subtle">
                    <strong className="font-medium text-text-muted">Retention</strong>{' '}
                    is configurable below and governs both these local backups and
                    the Google Drive mirror. Pin a backup or download it to keep it
                    beyond the policy.
                </p>
            </header>

            {/* Passphrase status + set/change */}
            <Panel>
                <PanelBody>
                    <div className="flex items-center justify-between gap-3">
                        <div className="space-y-0.5">
                            <p className="text-sm font-medium">Backup passphrase</p>
                            {scheduleQuery.isError ? (
                                <p role="alert" className="text-xs text-state-danger">
                                    {errorMessage(scheduleQuery.error, 'Could not read whether a passphrase is set.')}
                                </p>
                            ) : (
                                <p className="text-xs text-text-muted">
                                    {scheduleQuery.isPending
                                        ? 'Loading…'
                                        : passphraseSet
                                            ? 'Set. Used to encrypt every backup; required to restore.'
                                            : 'Not set. Required before creating or scheduling a backup.'}
                                </p>
                            )}
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                            {/* ADR-0092 D7. Without this an operator who forgot the
                                passphrase kept taking backups that all succeeded and
                                were all unrestorable, with nothing saying so — even
                                though the server unseals it on every scheduled run. */}
                            {passphraseSet ? (
                                <Button
                                    ref={showRef}
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    onClick={backupsState.reveal}
                                    pending={backupsState.revealPending}
                                    pendingLabel="Confirming…"
                                >
                                    Show
                                </Button>
                            ) : null}
                            <Button
                                ref={changeRef}
                                type="button"
                                variant={passphraseSet ? 'ghost' : 'primary'}
                                size="sm"
                                onClick={() => setPassphraseOpen(true)}
                                pending={scheduleQuery.isPending}
                            >
                                {passphraseSet ? 'Change' : 'Set passphrase'}
                            </Button>
                        </div>
                    </div>

                    {revealedPassphrase !== null ? (
                        <div className="mt-3 space-y-2 rounded border border-accent bg-accent-soft p-3">
                            <p className="text-xs font-semibold text-accent-soft-text">
                                Backup passphrase
                            </p>
                            <code className="block select-all break-all font-mono text-sm text-text">
                                {revealedPassphrase}
                            </code>
                            <Button
                                ref={hideHandOff}
                                type="button"
                                variant="secondary"
                                size="sm"
                                onClick={backupsState.hidePassphrase}
                            >
                                Hide
                            </Button>
                        </div>
                    ) : null}

                    {backupsState.revealError !== null ? (
                        <p role="alert" className="mt-2 text-xs text-state-danger">
                            {backupsState.revealError}
                        </p>
                    ) : null}
                </PanelBody>
            </Panel>

            <div className="flex justify-end">
                <Button
                    ref={createRef}
                    type="button"
                    variant="primary"
                    size="sm"
                    onClick={backupsState.create}
                    // Unavailable with no passphrase, or when the schedule that says
                    // whether there is one could not be read; while it is read,
                    // Create waits on it and is pending.
                    disabled={passphraseMissing || scheduleQuery.isError}
                    pending={scheduleQuery.isPending || backupsState.createPending}
                    title={passphraseMissing ? 'Set a backup passphrase first.' : undefined}
                >
                    <PendingLabel pending={backupsState.createPending} label="+ Create backup" pendingLabel="Creating…" />
                </Button>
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

            {actionError !== null ? (
                <p role="alert" className="text-xs text-state-danger">{actionError}</p>
            ) : null}

            {actionNotice !== null ? (
                <p role="status" className="text-xs text-state-success">{actionNotice}</p>
            ) : null}

            {backupsQuery.isPending ? (
                <Panel><PanelBody><p className="text-sm text-text-subtle">Loading…</p></PanelBody></Panel>
            ) : backups.length === 0 ? (
                <EmptyState
                    message="No backups yet."
                    hint={
                        passphraseSet ? (
                            <>Click <strong>+ Create backup</strong> to take one, or schedule a daily run below.</>
                        ) : (
                            <>Set a backup passphrase to get started.</>
                        )
                    }
                />
            ) : (
                <ul className="space-y-2">
                    {backups.map((b) => (
                        <BackupRow
                            key={b.id}
                            backup={b}
                            deleteRef={deleteControl(b.id)}
                            pending={backupsState.rowActionPending}
                            onDownload={() => backupsState.download(b.id)}
                            onDelete={() => setDeleteTarget(b)}
                            onTogglePin={() => backupsState.pin(b.id, !b.pinned)}
                        />
                    ))}
                </ul>
            )}

            <Panel>
                <PanelBody>
                    <ScheduleControl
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

            <RetentionCard />

            <GoogleDriveSyncCard />

            <RestoreBackupCard />

            {passphraseOpen ? (
                <SetBackupPassphraseDialog
                    isRotate={passphraseSet}
                    onClose={() => setPassphraseOpen(false)}
                    onSaved={() => {
                        setPassphraseOpen(false);
                        backupsState.passphraseSaved();
                    }}
                />
            ) : null}

            <ConfirmDialog
                open={deleteTarget !== null}
                variant="danger"
                title="Delete backup?"
                body={
                    deleteTarget !== null
                        ? `Delete the backup from ${formatBackupDateTime(deleteTarget.createdAtUtc)}? You can't undo this.`
                        : ''
                }
                confirmLabel="Delete"
                isConfirming={backupsState.deletePending}
                onConfirm={() => {
                    if (deleteTarget === null) return;
                    backupsState.remove(deleteTarget.id, () => setDeleteTarget(null));
                }}
                onCancel={() => setDeleteTarget(null)}
            />
        </section>
    );
}

function BackupRow({
    backup, deleteRef, pending, onDownload, onDelete, onTogglePin,
}: {
    backup: BackupSummary;
    /** Given the row's Delete, which takes the row away (useRowRemovalFocus). */
    deleteRef: (el: HTMLElement | null) => void;
    /** A download, pin or delete is in flight: the row's buttons keep focus and
     *  refuse to act (pending.ts). */
    pending: boolean;
    onDownload: () => void;
    onDelete: () => void;
    onTogglePin: () => void;
}) {
    return (
        <li className="rounded border border-border bg-surface px-3 py-2.5">
            <div className="flex items-center justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-0.5">
                    <p className="text-sm font-medium">
                        {formatBackupDateTime(backup.createdAtUtc)}
                        {backup.pinned ? (
                            <span className="ml-2 text-xs font-normal text-accent" title="Never deleted by retention">
                                📌 Pinned
                            </span>
                        ) : null}
                        {/* A backup held for an upgrade started from the app (ADR-0110). Named by what
                            it is for, not as a pin: the admin pin is a separate thing and stays below. */}
                        {backup.upgradeLabel ? (
                            <span className="ml-2 text-xs font-normal text-accent" title="Kept until newer upgrade backups replace it">
                                {backup.upgradeLabel}
                            </span>
                        ) : null}
                    </p>
                    <p className="text-xs text-text-subtle">{formatBytes(backup.sizeBytes)}</p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                    <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={onTogglePin}
                        pending={pending}
                        title={backup.pinned
                            ? 'Allow retention to prune this backup'
                            : 'Never delete this backup (exclude from local + Drive retention)'}
                    >
                        {backup.pinned ? 'Unpin' : 'Pin'}
                    </Button>
                    <Button type="button" variant="ghost" size="sm" onClick={onDownload} pending={pending}>
                        Download
                    </Button>
                    <Button
                        ref={deleteRef}
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={onDelete}
                        pending={pending}
                        className="text-state-danger hover:bg-state-danger-soft"
                    >
                        Delete
                    </Button>
                </div>
            </div>
        </li>
    );
}

/** Editable GFS retention (ADR-0074) — the single policy for local backups + the
 *  Drive mirror. Replaces the old fixed prose + the Drive card's tiers. */
function RetentionCard() {
    const { query, refresh } = useRetentionPolicy();
    return (
        <Panel>
            <PanelBody className="space-y-2">
                <div className="space-y-0.5">
                    <p className="text-sm font-medium">Retention</p>
                    <p className="text-xs text-text-muted">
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
                    <RetentionEditor initial={query.data} onSaved={refresh} />
                ) : null}
            </PanelBody>
        </Panel>
    );
}

function RetentionEditor({ initial, onSaved }: { initial: BackupRetention; onSaved: () => void }) {
    const editor = useRetentionEditor(initial, onSaved);
    // A save that lands leaves nothing changed, so Save, holding focus, is
    // disabled: focus goes to the first field (ADR-0023 §L).
    const dailyRef = useRef<HTMLInputElement | null>(null);

    return (
        <div className="space-y-1">
            <div className="flex flex-wrap items-end gap-3 text-xs">
                <RetentionInput ref={dailyRef} label="Daily (days)" min={RETENTION_MIN.daily} value={editor.daily}
                    onChange={editor.setDaily} pending={editor.saving} />
                <RetentionInput label="Weekly (weeks)" min={RETENTION_MIN.weekly} value={editor.weekly}
                    onChange={editor.setWeekly} pending={editor.saving} />
                <RetentionInput label="Monthly (months)" min={RETENTION_MIN.monthly} value={editor.monthly}
                    onChange={editor.setMonthly} pending={editor.saving} />
                <Button type="button" variant="secondary" size="sm"
                    onClick={editor.save} disabled={!editor.changed} pending={editor.saving}
                    pendingLabel="Saving…" fallbackFocusRef={dailyRef}>
                    Save
                </Button>
            </div>
            {editor.error !== null ? <p role="alert" className="text-xs text-state-danger">{editor.error}</p> : null}
        </div>
    );
}

const RetentionInput = forwardRef<HTMLInputElement, {
    label: string; min: number; value: number; onChange: (text: string) => void;
    /** The save is in flight: the field keeps focus and is read-only (pending.ts). */
    pending: boolean;
}>(function RetentionInput({ label, min, value, onChange, pending }, ref) {
    return (
        <label className="flex flex-col gap-1">
            <span className="text-text-subtle">{label}</span>
            <input
                ref={ref}
                type="number" min={min} max={RETENTION_MAX} value={value}
                onChange={(e) => onChange(e.target.value)}
                className="w-fixed-96px rounded border border-border bg-surface px-2 py-1 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50 aria-disabled:cursor-default aria-disabled:opacity-50"
                {...pendingTextProps<HTMLInputElement>(pending)}
            />
        </label>
    );
});
