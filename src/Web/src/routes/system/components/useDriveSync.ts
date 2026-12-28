import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMutation } from '@/lib/mutation';

import {
    disconnectDrive,
    fetchDriveSyncStatus,
    setDriveEnabled,
    uploadAllToDrive,
} from '@/lib/api';
import { errorMessage } from '@/lib/errorMessage';
import type { DriveSyncStatus } from '@/lib/types';

const DRIVE_KEY = ['admin-drive-sync'] as const;

/** Auto-sync is "behind" when it's on but there's no recent successful push. */
const STALE_AFTER_MS = 25 * 60 * 60 * 1000;

/** What the provider's redirect back to the page said (`?drive=`), in the card's words. */
export interface DriveReturnNotice {
    ok: boolean;
    text: string;
}

/**
 * The Drive sync card's reads, writes and state (ADR-0062), for both layouts' drawings of it: the
 * status read, the return notice from the provider's redirect, upload now, the sync switch and
 * disconnect. The desktop card and the phone's card draw the same status and send the same requests.
 *
 * The OAuth callback returns the browser to the page with `?drive=<result>`. The hook says what it
 * said, refetches the status on success, and takes the parameter off the address so a refresh is
 * clean. It does that without touching the history entry's state: the router's own keys, a sheet's
 * entry and the marker a section page opened from an index carries live there (ADR-0135, the section
 * routes), and an entry written with no state loses them.
 *
 * The connect step stays on the desktop layout (a pasted client id and secret, then the redirect), so
 * the hook has no part in it.
 */
export function useDriveSync() {
    const queryClient = useQueryClient();
    const statusQuery = useQuery({ queryKey: DRIVE_KEY, queryFn: fetchDriveSyncStatus });
    const status = statusQuery.data;

    const [actionError, setActionError] = useState<string | null>(null);
    const [returnNotice, setReturnNotice] = useState<DriveReturnNotice | null>(null);
    const [disconnectOpen, setDisconnectOpen] = useState(false);

    function refresh() {
        queryClient.invalidateQueries({ queryKey: DRIVE_KEY });
    }

    // The OAuth callback returns the browser here with ?drive=<result>. Surface
    // it, refetch status on success, and strip the param so a refresh is clean.
    useEffect(() => {
        const params = new URLSearchParams(window.location.search);
        const result = params.get('drive');
        if (!result) return;
        if (result === 'connected') {
            setReturnNotice({ ok: true, text: 'Google Drive connected.' });
            queryClient.invalidateQueries({ queryKey: DRIVE_KEY });
        } else if (result === 'denied') {
            setReturnNotice({ ok: false, text: 'Authorization was cancelled.' });
        } else {
            setReturnNotice({ ok: false, text: 'Connecting Google Drive failed. Please try again.' });
        }
        params.delete('drive');
        const qs = params.toString();
        window.history.replaceState(window.history.state, '', window.location.pathname + (qs ? `?${qs}` : ''));
    }, [queryClient]);

    const uploadMutation = useMutation({
        mutationFn: uploadAllToDrive,
        onSuccess: () => { setActionError(null); refresh(); },
        onError: (err) => setActionError(errorMessage(err, 'Upload failed.')),
    });

    const enableMutation = useMutation({
        mutationFn: setDriveEnabled,
        onSuccess: () => { setActionError(null); refresh(); },
        onError: (err) => setActionError(errorMessage(err, 'Could not change the setting.')),
    });

    const disconnectMutation = useMutation({
        mutationFn: disconnectDrive,
        onSuccess: (result) => {
            setDisconnectOpen(false);
            refresh();
            // Disconnected here regardless; say so when Google could not be told (FU-080).
            setActionError(result.revokedAtGoogle
                ? null
                : 'Disconnected here, but Google could not be told. Remove Coffer from your '
                  + 'Google account’s third-party access (myaccount.google.com/permissions) to '
                  + 'revoke it there.');
        },
        onError: (err) => { setActionError(errorMessage(err, 'Disconnect failed.')); setDisconnectOpen(false); },
    });

    return {
        statusQuery,
        status,
        connected: status?.connected ?? false,
        /** A write is in flight: every control of the card holds (pending.ts). */
        writing: uploadMutation.isPending || enableMutation.isPending || disconnectMutation.isPending,
        uploadPending: uploadMutation.isPending,
        disconnectPending: disconnectMutation.isPending,
        actionError,
        returnNotice,
        disconnectOpen,
        openDisconnect: () => setDisconnectOpen(true),
        closeDisconnect: () => setDisconnectOpen(false),
        upload: () => uploadMutation.mutate(),
        setEnabled: (on: boolean) => enableMutation.mutate(on),
        disconnect: () => disconnectMutation.mutate(),
    };
}

/** Whether auto-sync is on and has not pushed successfully within the last day. */
export function isDriveStale(status: DriveSyncStatus): boolean {
    if (!status.enabled) return false;
    if (status.lastSyncStatus !== 'ok' || !status.lastSyncAt) return true;
    return Date.now() - new Date(status.lastSyncAt).getTime() > STALE_AFTER_MS;
}

/** The last sync, as the card words it: "Never synced", "Synced · <when>" or "Failed · <when>". */
export function driveLastSyncText(status: { lastSyncAt: string | null; lastSyncStatus: string | null }): string {
    if (!status.lastSyncAt) return 'Never synced';
    const when = new Intl.DateTimeFormat(undefined, {
        month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
    }).format(new Date(status.lastSyncAt));
    return status.lastSyncStatus === 'error' ? `Failed · ${when}` : `Synced · ${when}`;
}
