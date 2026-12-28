import { useRef, type ReactNode } from 'react';

import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { Panel, PanelBody } from '@/components/ui/Panel';
import { PendingLabel } from '@/components/ui/PendingLabel';
import { cn } from '@/lib/cn';
import { errorMessage } from '@/lib/errorMessage';

import { DesktopOnlyNote } from '../../ledgers/phone/DesktopOnlyNote';
import { SwitchRow } from '../../ledgers/phone/SwitchRow';
import { driveLastSyncText, isDriveStale, useDriveSync } from '../components/useDriveSync';

const NOTE = PHONE_FIELD_TEXT.note;

/** One fact of the connection: the desktop's label column (80px) and its value, which wraps. */
function Fact({ label, mono = false, children }: { label: string; mono?: boolean; children: ReactNode }) {
    return (
        <div className="flex gap-2">
            <dt className="w-fixed-80px shrink-0 text-text-subtle">{label}</dt>
            <dd className={cn('min-w-0 font-medium', mono ? 'break-all font-mono' : 'break-words')}>{children}</dd>
        </div>
    );
}

/**
 * The Google Drive sync card on a phone (ADR-0062), over the desktop card's hook (`useDriveSync`): its
 * heading and paragraph, then the connection: account, folder, install ID and the last sync with the
 * "not synced recently" warning, the sync checkbox row, the folder note, "Sync to Drive now" and
 * Disconnect (a confirm sheet), and the notice of the provider's return (`?drive=`). Not connected,
 * Connect is the desktop layout's (a pasted client id and secret, then the redirect: ADR-0135 D6) and the
 * card says so.
 */
export function DriveCardPhone() {
    const drive = useDriveSync();
    const { statusQuery, status, connected, writing } = drive;
    // What a landed disconnect leaves focus on: the Disconnect button goes with the connection.
    const headingRef = useRef<HTMLParagraphElement | null>(null);

    return (
        <Panel>
            <PanelBody className="space-y-3">
                <div className="space-y-1">
                    <p ref={headingRef} tabIndex={-1} className="text-[0.9375rem] font-semibold outline-none">
                        Google Drive backups
                    </p>
                    <p className={cn('text-text-muted', NOTE)}>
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
                        <dl className={cn('space-y-1', NOTE)}>
                            <Fact label="Account">{status.connectedEmail ?? 'Connected'}</Fact>
                            <Fact label="Folder">{status.folderName ?? 'Coffer Backups'}</Fact>
                            {status.installId ? <Fact label="Install ID" mono>{status.installId}</Fact> : null}
                            <Fact label="Last sync">
                                {driveLastSyncText(status)}
                                {isDriveStale(status) ? (
                                    <span className="ml-2 text-state-warning">not synced recently</span>
                                ) : null}
                            </Fact>
                        </dl>
                        {status.lastSyncStatus === 'error' && status.lastSyncError ? (
                            <p role="alert" className={cn('text-state-danger', NOTE)}>{status.lastSyncError}</p>
                        ) : null}

                        <SwitchRow
                            label="Keep Google Drive in sync after each new backup"
                            checked={status.enabled}
                            pending={writing}
                            onChange={(e) => drive.setEnabled(e.target.checked)}
                        />

                        <p className={cn('text-text-subtle', NOTE)}>
                            The folder mirrors your local backups — it holds exactly what's in
                            the backup list above. How many are kept is set by your backup
                            schedule's retention; there is no separate Drive retention.
                        </p>

                        <div className="flex gap-3">
                            <Button type="button" variant="primary" size="touch" className="min-w-0 flex-1 px-3"
                                onClick={drive.upload} pending={writing}>
                                <PendingLabel pending={drive.uploadPending} label="Sync to Drive now" pendingLabel="Syncing…" />
                            </Button>
                            <Button type="button" variant="ghost" size="touch" className="px-4"
                                onClick={drive.openDisconnect} pending={writing}>
                                Disconnect
                            </Button>
                        </div>
                    </>
                ) : (
                    <DesktopOnlyNote sentence="Connect Google Drive on the desktop layout." />
                )}

                {drive.returnNotice !== null ? (
                    <p
                        role={drive.returnNotice.ok ? 'status' : 'alert'}
                        className={cn(drive.returnNotice.ok ? 'text-state-success' : 'text-state-danger', NOTE)}
                    >
                        {drive.returnNotice.text}
                    </p>
                ) : null}

                {drive.actionError !== null ? (
                    <p role="alert" className={cn('text-state-danger', NOTE)}>{drive.actionError}</p>
                ) : null}
            </PanelBody>

            <ConfirmDialog
                open={drive.disconnectOpen}
                placement="sheet"
                variant="danger"
                title="Disconnect Google Drive?"
                body="Coffer will revoke its access at Google, forget the stored token and stop syncing. Backups already in Drive are left untouched. You can reconnect any time."
                confirmLabel="Disconnect"
                isConfirming={drive.disconnectPending}
                fallbackFocusRef={headingRef}
                onConfirm={drive.disconnect}
                onCancel={drive.closeDisconnect}
            />
        </Panel>
    );
}
