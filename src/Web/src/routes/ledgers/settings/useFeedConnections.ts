import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import {
    createFeedConnection,
    deleteFeedConnection,
    renameFeedConnection,
    fetchAccount,
    fetchAccounts,
    fetchFeedConnectionAccounts,
    fetchFeedConnections,
    mapAccountToFeed,
    syncAllConnections,
    syncFeedConnection,
    unbindAccountFromFeed,
    setAccountSyncFromDate,
} from '@/lib/api';
import { useEntityConflict } from '@/components/conflict/useEntityConflict';
import { errorMessage } from '@/lib/errorMessage';
import { useMutation } from '@/lib/mutation';
import { invalidateHomeReads, invalidateLedgerRegister } from '@/lib/registerInvalidation';
import { useLedgerRole } from '@/lib/useLedgerRole';
import type { AccountSummary, FeedConnectionSummary, SyncResultDto } from '@/lib/types';
import { mappableAccountsOf } from './feedModel';

/**
 * Per-ledger SimpleFIN connection management: the connections and the ledger's accounts, the
 * reader's role over them, Sync now and Sync all with their results kept per connection, Disconnect
 * with its ask, and the account mapping writes (Map, Unmap, Sync from). The desktop's panel draws all
 * of it; the phone's section draws the run-and-watch half (sync, rename, disconnect) and reads the
 * mapping, which the desktop sets (the mapping writes are exposed here for the desktop alone).
 *
 * Daily flow:
 *   1. Sync a connected institution.
 *   2. Server pulls the latest accounts + transactions from SimpleFIN. FITID-dedup against
 *      existing rows; unmatched land directly in txn_headers with needs_review=true so the
 *      register's needs-review flow can surface them.
 *   3. If SimpleFIN returns accounts not yet mapped to a Coffer account, the mapping appears
 *      below the connection (the desktop's): pick the matching Coffer account and Map.
 *
 * Every write that names an account (Map, Unmap, Sync from) is version-guarded (FU-100, ADR-0126):
 * a row that has moved on opens the shared conflict dialog, which the drawing renders (`conflictDialog`).
 */
export function useFeedConnections(ledgerId: string) {
    const queryClient = useQueryClient();

    const connectionsQuery = useQuery({
        queryKey: ['feed-connections', ledgerId],
        queryFn: () => fetchFeedConnections(ledgerId),
    });
    const accountsQuery = useQuery({
        queryKey: ['accounts', ledgerId],
        queryFn: () => fetchAccounts(ledgerId),
    });
    // Connecting a bank, renaming or disconnecting it and choosing what it feeds are the
    // owner's (FU-095): the connection holds credentials to their accounts at the bank. An editor
    // still syncs, and keeps the sync schedule (PUT /schedules is an owner's or an
    // editor's); a viewer reads the connections and syncs nothing. The API refuses
    // the rest, so the controls are not offered.
    const { isOwner, canEdit } = useLedgerRole(ledgerId);

    const invalidateConnections = () =>
        queryClient.invalidateQueries({ queryKey: ['feed-connections', ledgerId] });

    // Keyed by connectionId so the per-connection sync and sync-all flows both populate the
    // same inline-summary surface independently.
    const [lastSync, setLastSync] = useState<ReadonlyMap<string, SyncResultDto>>(
        () => new Map(),
    );
    const [pendingDelete, setPendingDelete] = useState<FeedConnectionSummary | null>(null);

    const createMutation = useMutation({
        mutationFn: (setupToken: string) =>
            createFeedConnection(ledgerId, { setupToken }),
        onSuccess: invalidateConnections,
    });
    const deleteMutation = useMutation({
        mutationFn: (connectionId: string) =>
            deleteFeedConnection(ledgerId, connectionId),
        onSuccess: invalidateConnections,
    });
    const syncMutation = useMutation({
        mutationFn: (connectionId: string) =>
            syncFeedConnection(ledgerId, connectionId),
        onSuccess: (result, connectionId) => {
            invalidateConnections();
            // A sync landed new / changed transactions — refresh the register
            // surface (rows via the ADR-0079 canonical key) so a mounted register
            // on any of this ledger's accounts reflects them.
            invalidateLedgerRegister(queryClient, ledgerId);
            // The sync is a new run in Settings → Activity.
            queryClient.invalidateQueries({
                queryKey: ['ledger-operations', ledgerId],
            });
            // Slice 2c.4: the sync just upserted feed_connection_accounts
            // server-side. Invalidate the directory so the unified
            // accounts panel re-fetches and shows the bank's account
            // list (including any new accounts the bank surfaced).
            queryClient.invalidateQueries({
                queryKey: ['feed-connection-accounts', ledgerId, connectionId],
            });
            // Park the result on local state keyed by connection
            // so the row below this connection renders the summary.
            setLastSync((prior) => {
                const next = new Map(prior);
                next.set(connectionId, result);
                return next;
            });
        },
    });
    // Slice 2c.3: ledger-wide "Sync all" — walks every connection
    // server-side, sequentially. The server respects per-connection
    // serialization (DB UNIQUE + in-process semaphore), so even if
    // an individual connection has a sync mid-flight from another
    // tab, sync-all skips it cleanly via the failureCode path.
    const syncAllMutation = useMutation({
        mutationFn: () => syncAllConnections(ledgerId),
        onSuccess: (aggregate) => {
            invalidateConnections();
            invalidateLedgerRegister(queryClient, ledgerId);
            // Fan the aggregate result back into per-connection
            // lastSync state so each connection's inline summary
            // updates the same way it does for a per-connection
            // sync. Connections that hit a pre-flight failure
            // (failureCode set) are skipped — their status pill
            // already reflects the post-sync state.
            setLastSync((prior) => {
                const next = new Map(prior);
                for (const entry of aggregate.connections) {
                    if (entry.result) next.set(entry.connectionId, entry.result);
                    queryClient.invalidateQueries({
                        queryKey: ['ledger-operations', ledgerId],
                    });
                    // Slice 2c.4: same directory invalidation as the
                    // per-connection sync — every connection in the
                    // aggregate just upserted its feed_connection_accounts
                    // rows, so the unified accounts panel must re-fetch.
                    queryClient.invalidateQueries({
                        queryKey: ['feed-connection-accounts', ledgerId, entry.connectionId],
                    });
                }
                return next;
            });
        },
    });

    // Per-row in-flight tracking (slice 2c.2). The mutation is
    // shared across rows but `mappingInFlight` records which
    // simpleFinAccountId is currently being PATCHed, so only that
    // row's Map button + dropdown disable. Map clicks on other rows
    // queue independently. The mutation no longer auto-syncs on
    // success — concurrent syncs against the same connection were
    // the race source. Server-side enforcement layered on top via
    // the UNIQUE partial index from migration 040; the SPA changes
    // here are UX clarity only (project memory:
    // feedback_server_side_concurrency).
    const [mappingInFlight, setMappingInFlight] = useState<Set<string>>(
        () => new Set(),
    );

    // Binding, unbinding and the sync-from date write the account, so each names the
    // version the accounts list holds when the action is taken (FU-100, ADR-0126); a
    // row that has moved on opens the shared conflict dialog. Use current refreshes the
    // lists, which carry the account as it is now, and sends nothing more.
    const conflict = useEntityConflict();
    // An inactive account is not in the list (it is read without them), so one the list
    // does not hold is read on its own: its version is then the current one.
    const listedVersion = (accountId: string): number | null =>
        queryClient.getQueryData<AccountSummary[]>(['accounts', ledgerId])
            ?.find((a) => a.id === accountId)?.version ?? null;
    const versionOf = async (accountId: string): Promise<number> =>
        listedVersion(accountId) ?? (await fetchAccount(ledgerId, accountId)).version;

    // `seeded` is the version an open editor was seeded with (the sync-from editor holds
    // the account as it opened on it), so a refetch while it is open is not adopted; a
    // one-press action on a listed row names the row as the list shows it now.
    const guardedWrite = async (
        accountId: string, send: (version: number) => Promise<void>, seeded: number | null = null,
    ) => conflict.guard<void>({
        noun: 'account', action: 'change', version: seeded ?? await versionOf(accountId), send,
    });

    const mapMutation = useMutation({
        mutationFn: (args: {
            accountId: string;
            connectionId: string;
            simpleFinAccountId: string;
        }) =>
            guardedWrite(args.accountId, (version) => mapAccountToFeed(ledgerId, args.accountId, {
                feedConnectionId: args.connectionId,
                simpleFinAccountId: args.simpleFinAccountId,
                version,
            })),
        onMutate: (args) => {
            setMappingInFlight((s) => new Set(s).add(args.simpleFinAccountId));
        },
        onSettled: (_data, _err, args) => {
            setMappingInFlight((s) => {
                const next = new Set(s);
                next.delete(args.simpleFinAccountId);
                return next;
            });
        },
        onSuccess: (_, args) => {
            // Slice 2c.4: the unified accounts list is the source of
            // truth; invalidate it + the accounts list so both
            // re-fetch and the per-row binding flips in place. The home
            // screen reads the same accounts.
            queryClient.invalidateQueries({ queryKey: ['accounts', ledgerId] });
            invalidateHomeReads(queryClient, ledgerId);
            queryClient.invalidateQueries({
                queryKey: ['feed-connection-accounts', ledgerId, args.connectionId],
            });
        },
    });

    // Slice 2c.4: unmap (DELETE feed-mapping) shares the same
    // per-row in-flight tracking as map. The simpleFinAccountId is
    // the row identity in the UI; we look up the bound Coffer
    // account by it and DELETE its mapping. Optimistic via the
    // same invalidations as map.
    const unmapMutation = useMutation({
        mutationFn: (args: {
            connectionId: string;
            ledgerAccountId: string;
            simpleFinAccountId: string;
        }) =>
            guardedWrite(args.ledgerAccountId, (version) =>
                unbindAccountFromFeed(ledgerId, args.ledgerAccountId, version)),
        onMutate: (args) => {
            setMappingInFlight((s) => new Set(s).add(args.simpleFinAccountId));
        },
        onSettled: (_data, _err, args) => {
            setMappingInFlight((s) => {
                const next = new Set(s);
                next.delete(args.simpleFinAccountId);
                return next;
            });
        },
        onSuccess: (_, args) => {
            queryClient.invalidateQueries({ queryKey: ['accounts', ledgerId] });
            invalidateHomeReads(queryClient, ledgerId);
            queryClient.invalidateQueries({
                queryKey: ['feed-connection-accounts', ledgerId, args.connectionId],
            });
        },
    });

    // Slice 2c.5: user-resettable per-account sync watermark. The
    // PATCH writes accounts.last_simplefin_sync_at; the next sync
    // against this account's connection asks SimpleFIN for
    // transactions from (this − 7d) forward. Null clears the
    // watermark — next sync requests the full 90-day window.
    const setSyncFromMutation = useMutation({
        mutationFn: (args: {
            connectionId: string;
            ledgerAccountId: string;
            syncFromDate: string | null;
            /** The account's version when the editor opened; null when the list did not hold it. */
            openedVersion: number | null;
        }) =>
            guardedWrite(args.ledgerAccountId, (version) =>
                setAccountSyncFromDate(ledgerId, args.ledgerAccountId, {
                    syncFromDate: args.syncFromDate,
                    version,
                }), args.openedVersion),
        onSuccess: (_, args) => {
            // The write moved the account's version on: the list is read again, so the
            // next action names the new one.
            queryClient.invalidateQueries({ queryKey: ['accounts', ledgerId] });
            invalidateHomeReads(queryClient, ledgerId);
            queryClient.invalidateQueries({
                queryKey: ['feed-connection-accounts', ledgerId, args.connectionId],
            });
        },
    });

    const connections = connectionsQuery.data ?? [];
    const mappableAccounts = useMemo(
        () => mappableAccountsOf(accountsQuery.data),
        [accountsQuery.data],
    );

    return {
        connectionsQuery, connections, accountsQuery, mappableAccounts,
        isOwner, canEdit,
        createMutation, deleteMutation, syncMutation, syncAllMutation,
        mapMutation, unmapMutation, setSyncFromMutation,
        /** Each connection's last sync result, by connection id. */
        lastSync,
        /** Syncs one connection, dropping the result drawn for it until the new one lands. */
        syncNow: (connectionId: string) => {
            setLastSync((prior) => {
                const next = new Map(prior);
                next.delete(connectionId);
                return next;
            });
            syncMutation.mutate(connectionId);
        },
        isSyncing: (connectionId: string) =>
            syncMutation.isPending && syncMutation.variables === connectionId,
        isDeleting: (connectionId: string) =>
            deleteMutation.isPending && deleteMutation.variables === connectionId,
        /** The refusal of the last sync, said on the connection it was for; null on any other. */
        syncErrorOf: (connectionId: string): string | null =>
            syncMutation.isError && syncMutation.variables === connectionId
                ? errorMessage(syncMutation.error, 'Something went wrong.')
                : null,
        syncAll: () => syncAllMutation.mutate(),
        /** The connection a Disconnect is being asked about, or null. */
        pendingDelete,
        askDisconnect: (c: FeedConnectionSummary) => setPendingDelete(c),
        cancelDisconnect: () => setPendingDelete(null),
        confirmDisconnect: () => {
            if (pendingDelete === null) return;
            deleteMutation.mutate(pendingDelete.id, {
                onSettled: () => setPendingDelete(null),
            });
        },
        /** A Disconnect is on its way; the confirm dialog shows it pending. */
        disconnecting: deleteMutation.isPending,
        /** The bank-side accounts being mapped or unmapped, by feed account id. */
        mappingInFlight,
        mapAccount: (connectionId: string, accountId: string, simpleFinAccountId: string) =>
            mapMutation.mutate({ accountId, connectionId, simpleFinAccountId }),
        unmapAccount: (connectionId: string, ledgerAccountId: string, simpleFinAccountId: string) =>
            unmapMutation.mutate({ connectionId, ledgerAccountId, simpleFinAccountId }),
        setSyncFrom: (
            connectionId: string, ledgerAccountId: string, syncFromDate: string | null, openedVersion: number | null,
        ) => setSyncFromMutation.mutate({ connectionId, ledgerAccountId, syncFromDate, openedVersion }),
        /** The stale-version dialog of the guarded writes; the drawing renders it. */
        conflictDialog: conflict.dialog,
    };
}

/**
 * One connection's bank-side accounts, mapped and unmapped together (slice 2c.4, MD+ concept-parity per
 * ADR-0021). Backed by GET /feed-connections/{cid}/accounts, independent of any recent sync, so the list
 * is there the moment the page opens, not gated behind a fresh sync response. `listedVersion` is the
 * version the ledger's accounts list holds for an account now, null when it holds none.
 */
export function useConnectionAccounts(ledgerId: string, connectionId: string) {
    const queryClient = useQueryClient();
    const listedVersion = (accountId: string): number | null =>
        queryClient.getQueryData<AccountSummary[]>(['accounts', ledgerId])
            ?.find((a) => a.id === accountId)?.version ?? null;
    const query = useQuery({
        queryKey: ['feed-connection-accounts', ledgerId, connectionId],
        queryFn: () => fetchFeedConnectionAccounts(ledgerId, connectionId),
    });
    return { query, accounts: query.data ?? [], listedVersion };
}

/**
 * Renaming one connection: the name its row shows, a save, and the save's state.
 *
 * The new name goes into the list under ['feed-connections', ledgerId] at once. That
 * list is what this row, the Disconnect dialog, the sidebar and the Overview's Feeds &
 * checks read, so each shows the new name while the save is in flight. A refusal puts
 * the old name back there and is said under the row; the save's answer replaces the
 * connection, and the list is read again either way. There is no success notice: the
 * name is the confirmation.
 *
 * The list's own render reaches the row a moment after the press, so until it does the
 * row shows the name that was saved, and the old one never flashes back between the
 * field and the new name. That name is held against the connection it was saved from,
 * so the first newer connection the list passes in takes over from it.
 */
export function useConnectionRename(connection: FeedConnectionSummary) {
    const queryClient = useQueryClient();
    const key = ['feed-connections', connection.ledgerId];
    const [sent, setSent] = useState<{ name: string; from: FeedConnectionSummary } | null>(null);
    const renameIn = (list: FeedConnectionSummary[] | undefined, name: string | null, only?: string) =>
        list?.map((c) => (c.id === connection.id && (only === undefined || c.institutionName === only)
            ? { ...c, institutionName: name }
            : c));
    const mutation = useMutation({
        mutationFn: (name: string) =>
            renameFeedConnection(connection.ledgerId, connection.id, { name }),
        onMutate: async (name) => {
            await queryClient.cancelQueries({ queryKey: key });
            const previous = queryClient.getQueryData<FeedConnectionSummary[]>(key)
                ?.find((c) => c.id === connection.id)?.institutionName ?? null;
            queryClient.setQueryData<FeedConnectionSummary[]>(key, (list) => renameIn(list, name));
            return { previous };
        },
        // Only while the list still holds this save's name: a newer read stands.
        onError: (_error, name, sentFrom) => {
            queryClient.setQueryData<FeedConnectionSummary[]>(key, (list) =>
                renameIn(list, sentFrom?.previous ?? null, name));
        },
        onSuccess: (updated) => {
            queryClient.setQueryData<FeedConnectionSummary[]>(key, (list) =>
                list?.map((c) => (c.id === updated.id ? updated : c)));
        },
        onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
    });
    const held = sent !== null && sent.from === connection;
    return {
        name: held ? sent.name : (connection.institutionName ?? 'SimpleFIN'),
        pending: mutation.isPending || held,
        error: mutation.isError ? errorMessage(mutation.error, 'Something went wrong.') : null,
        save: (name: string) => {
            setSent({ name, from: connection });
            mutation.mutate(name);
        },
    };
}
