import { useRef, useState } from 'react';

import { errorMessage } from '@/lib/errorMessage';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Panel, PanelBody } from '@/components/ui/Panel';
import { usePendingChoiceProps } from '@/components/ui/pending';
import { PendingLabel } from '@/components/ui/PendingLabel';
import { useFocusHandOff } from '@/components/ui/rowRemovalFocus';

import { ConnectDriveDialog } from './ConnectDriveDialog';
import { driveLastSyncText, isDriveStale, useDriveSync } from './useDriveSync';

/**
 * Google Drive backup sync card (ADR-0062), shown under System → Backups.
 * Connect a Google account (OAuth redirect flow); turn on auto-push-with-each-
 * backup; sync (mirror) on demand; disconnect. The Drive folder mirrors the
 * local backup set — there is no separate Drive retention (ADR-0074). The
 * connected token is sealed under the master KEK server-side and never crosses
 * this boundary.
 *
 * The reads, the writes and the `?drive=` return are `useDriveSync`'s, shared with the phone's card.
 */
export function GoogleDriveSyncCard() {
    // The sync switch writes: it holds from the change (pending.ts).
    const pendingChoiceProps = usePendingChoiceProps();
    const drive = useDriveSync();
    const { statusQuery, status, connected, writing: busy } = drive;

    const [connectOpen, setConnectOpen] = useState(false);
    // A landed disconnect swaps the connected controls for Connect Google Drive:
    // Disconnect, which the confirm gave focus back to, hands it on to Connect
    // (ADR-0023 §L). The confirm names Connect too, for a status read that takes
    // Disconnect away while the confirm is still open.
    const connectRef = useRef<HTMLButtonElement | null>(null);
    const disconnectHandOff = useFocusHandOff(() => connectRef.current);

    return (
        <Panel>
            <PanelBody className="space-y-3">
                <div className="space-y-0.5">
                    <p className="text-sm font-medium">Google Drive backups</p>
                    <p className="text-xs text-text-muted">
                        Copy each backup off-box to a folder in your own Google Drive.
                        You connect with your own Google Cloud OAuth client; Coffer only
                        ever sees the files it creates. Each install uses its own
                        folder (named with the install ID below), so installs sharing
                        an account don't commingle.
                    </p>
                </div>

                {statusQuery.isPending ? (
                    <p className="text-sm text-text-subtle">Loading…</p>
                ) : statusQuery.isError ? (
                    <p role="alert" className="text-sm text-state-danger">
                        {errorMessage(statusQuery.error, 'Could not load Drive status.')}
                    </p>
                ) : connected && status ? (
                    <>
                        <dl className="space-y-1 text-xs">
                            <div className="flex gap-2">
                                <dt className="w-fixed-80px shrink-0 text-text-subtle">Account</dt>
                                <dd className="font-medium">{status.connectedEmail ?? 'Connected'}</dd>
                            </div>
                            <div className="flex gap-2">
                                <dt className="w-fixed-80px shrink-0 text-text-subtle">Folder</dt>
                                <dd className="font-medium">{status.folderName ?? 'Coffer Backups'}</dd>
                            </div>
                            {status.installId ? (
                                <div className="flex gap-2">
                                    <dt className="w-fixed-80px shrink-0 text-text-subtle">Install ID</dt>
                                    <dd className="font-mono font-medium">{status.installId}</dd>
                                </div>
                            ) : null}
                            <div className="flex gap-2">
                                <dt className="w-fixed-80px shrink-0 text-text-subtle">Last sync</dt>
                                <dd className="font-medium">
                                    {driveLastSyncText(status)}
                                    {isDriveStale(status) ? (
                                        <span className="ml-2 text-state-warning">not synced recently</span>
                                    ) : null}
                                </dd>
                            </div>
                        </dl>
                        {status.lastSyncStatus === 'error' && status.lastSyncError ? (
                            <p role="alert" className="text-xs text-state-danger">{status.lastSyncError}</p>
                        ) : null}

                        <label className="flex items-center gap-2 text-sm font-medium">
                            <input
                                type="checkbox"
                                checked={status.enabled}
                                className="size-icon-md rounded border-border text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                                {...pendingChoiceProps<HTMLInputElement>(busy, {
                                    onChange: (e) => drive.setEnabled(e.target.checked),
                                })}
                            />
                            <span>Keep Google Drive in sync after each new backup</span>
                        </label>

                        <p className="text-xs text-text-subtle">
                            The folder mirrors your local backups — it holds exactly what's in
                            the backup list above. How many are kept is set by your backup
                            schedule's retention; there is no separate Drive retention.
                        </p>

                        <div className="flex flex-wrap items-center gap-1.5">
                            <Button type="button" variant="primary" size="sm"
                                onClick={drive.upload} pending={busy}
                                title="Make the Drive folder match your local backups now — upload missing, remove extras">
                                <PendingLabel pending={drive.uploadPending} label="Sync to Drive now" pendingLabel="Syncing…" />
                            </Button>
                            <Button ref={disconnectHandOff} type="button" variant="ghost" size="sm"
                                onClick={drive.openDisconnect} pending={busy}
                                className="text-state-danger hover:bg-state-danger-soft">
                                Disconnect
                            </Button>
                        </div>
                    </>
                ) : (
                    <div>
                        <Button ref={connectRef} type="button" variant="primary" size="sm" onClick={() => setConnectOpen(true)}>
                            Connect Google Drive
                        </Button>
                    </div>
                )}

                {drive.returnNotice !== null ? (
                    <p
                        role={drive.returnNotice.ok ? 'status' : 'alert'}
                        className={drive.returnNotice.ok ? 'text-xs text-state-success' : 'text-xs text-state-danger'}
                    >
                        {drive.returnNotice.text}
                    </p>
                ) : null}

                {drive.actionError !== null ? (
                    <p role="alert" className="text-xs text-state-danger">{drive.actionError}</p>
                ) : null}
            </PanelBody>

            {connectOpen ? (
                <ConnectDriveDialog onClose={() => setConnectOpen(false)} />
            ) : null}

            <ConfirmDialog
                open={drive.disconnectOpen}
                variant="danger"
                title="Disconnect Google Drive?"
                body="Coffer will revoke its access at Google, forget the stored token and stop syncing. Backups already in Drive are left untouched. You can reconnect any time."
                confirmLabel="Disconnect"
                isConfirming={drive.disconnectPending}
                fallbackFocusRef={connectRef}
                onConfirm={drive.disconnect}
                onCancel={drive.closeDisconnect}
            />
        </Panel>
    );
}
