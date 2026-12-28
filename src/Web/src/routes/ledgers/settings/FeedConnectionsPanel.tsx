import { useCallback, useMemo, useRef, useState } from 'react';
import { Pencil, RefreshCw, Trash2 } from 'lucide-react';

import { fetchSchedule, saveSchedule } from '@/lib/api';
import { serverDayInputValue, shiftDateInputValue, todayInputValue } from '@/lib/dates';
import { errorMessage } from '@/lib/errorMessage';
import type {
    AccountSummary,
    FeedConnectionAccountDto,
    FeedConnectionSummary,
    SyncAllResultDto,
    SyncErrorDto,
    SyncResultDto,
} from '@/lib/types';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { IconButton } from '@/components/ui/IconButton';
import { InlineNameInput, type InlineNameEnd } from '@/components/ui/InlineNameInput';
import { Input } from '@/components/ui/Input';
import { Panel, PanelBody, PanelHead } from '@/components/ui/Panel';
import { pendingChoiceProps } from '@/components/ui/pending';
import { useFocusHandOff, useRowRemovalFocus } from '@/components/ui/rowRemovalFocus';
import { ScheduleControl } from '@/components/ScheduleControl';

import {
    feedErrorsHeading,
    lastSyncedWords,
    staleWords,
    statusClass,
    statusLabel,
    syncAllSummaryModel,
    syncFromDay,
    syncSummaryModel,
} from './feedModel';
import { useConnectionAccounts, useConnectionRename, useFeedConnections } from './useFeedConnections';

/**
 * Per-ledger SimpleFIN connection management.
 *
 * Connect + list + disconnect, Sync now, and the mapping wizard for
 * SimpleFIN accounts the user hasn't yet bound to a Coffer account.
 *
 * Daily flow:
 *   1. Click Sync on a connected institution.
 *   2. Server pulls the latest accounts + transactions from
 *      SimpleFIN. FITID-dedup against existing rows; unmatched
 *      land directly in txn_headers with needs_review=true so
 *      the register's needs-review flow can surface them.
 *   3. If SimpleFIN returns accounts not yet mapped to a Coffer
 *      account, the wizard appears below the connection — pick
 *      the matching Coffer account, click Map; on success re-sync
 *      to pull that account's transactions.
 */
export function FeedConnectionsPanel({ ledgerId }: { ledgerId: string }) {
    const {
        connectionsQuery, connections, mappableAccounts, isOwner, canEdit, createMutation, syncAllMutation,
        lastSync, syncNow, isSyncing, isDeleting, syncErrorOf, syncAll, pendingDelete, askDisconnect,
        cancelDisconnect, confirmDisconnect, disconnecting, mappingInFlight, mapAccount, unmapAccount, setSyncFrom,
        conflictDialog,
    } = useFeedConnections(ledgerId);

    const [setupToken, setSetupToken] = useState('');
    // A connection made clears the setup token, which leaves Connect disabled
    // with focus on it; focus goes to the field it waits on (ADR-0023 §L).
    const setupTokenRef = useRef<HTMLInputElement>(null);
    // A disconnected connection takes its row's Disconnect with it: focus goes to
    // the next row's Disconnect, the previous row's, or the setup token field
    // that adds one, as Connect is disabled until a token is pasted (ADR-0023 §L).
    const disconnectControl = useRowRemovalFocus(
        connections.map((c) => c.id),
        setupTokenRef,
    );

    // Enter in the setup-token field presses Connect, so the press holds it as
    // a click does, and Connect refuses it while unavailable or busy. The field
    // stays enabled while a connect is in flight, so the field it was pressed
    // in keeps focus, but it is pending (read-only): the connect's success
    // clears it, which would drop anything typed meanwhile (ADR-0023 §L).
    const connectRef = useRef<HTMLButtonElement | null>(null);
    function handleConnect() {
        const trimmed = setupToken.trim();
        if (trimmed.length === 0) return;
        createMutation.mutate(trimmed, {
            onSuccess: () => setSetupToken(''),
        });
    }

    return (
        <>
            <header className="mb-5 flex items-start justify-between gap-4">
                <div className="min-w-0 flex-1">
                    <h2 className="text-base font-semibold">Bank feeds</h2>
                    <p className="mt-1 text-sm text-text-muted">
                        SimpleFIN connections for this ledger.
                        {/* Connecting is the owner's, so only the owner is told how. */}
                        {isOwner ? (
                            <>
                                {' '}Generate a setup token at{' '}
                                <a
                                    href="https://bridge.simplefin.org/"
                                    target="_blank"
                                    rel="noreferrer"
                                    className="font-medium text-accent hover:underline"
                                >
                                    bridge.simplefin.org
                                </a>{' '}
                                and paste it below to link an institution.
                            </>
                        ) : null}
                    </p>
                </div>
                {canEdit && connections.length > 0 ? (
                    <Button
                        type="button"
                        variant="secondary"
                        className="shrink-0"
                        onClick={syncAll}
                        pending={syncAllMutation.isPending}
                        pendingLabel="Syncing all…"
                    >
                        Sync all
                    </Button>
                ) : null}
            </header>
            {syncAllMutation.isError ? (
                <p
                    role="alert"
                    className="mb-3 rounded border border-state-danger/40 bg-state-danger-soft px-2 py-1 text-xs text-state-danger"
                >
                    {errorMessage(syncAllMutation.error, 'Something went wrong.')}
                </p>
            ) : null}
            {syncAllMutation.data ? (
                <SyncAllSummary aggregate={syncAllMutation.data} />
            ) : null}

            {canEdit ? (
            <Panel className="mb-6">
                <PanelHead>
                    <span className="text-sm font-semibold">Sync automatically</span>
                </PanelHead>
                <PanelBody className="space-y-2">
                    <ScheduleControl
                        queryKey={['schedule', ledgerId, 'feed-sync']}
                        load={() => fetchSchedule(ledgerId, 'feed-sync')}
                        save={(body) => saveSchedule(ledgerId, 'feed-sync', body)}
                        label="Sync every connection once a day"
                        note="skips connections that need reconnecting"
                    />
                    {/* Said, not implied. The scheduler stores an hour and a minute and
                        always advances by a day, so daily is genuinely all that can be
                        expressed — and someone expecting intra-day refreshes would
                        otherwise discover the gap by finding stale balances. */}
                    <p className="text-xs text-text-muted">
                        Once a day, at the time you pick. More frequent syncing is not
                        available yet. A connection that needs reconnecting is skipped
                        rather than retried, so it will not use up your bank&apos;s
                        patience — reconnect it here and the next run picks it up.
                    </p>
                </PanelBody>
            </Panel>
            ) : null}

            {isOwner ? (
                <Panel className="mb-6">
                    <PanelHead>
                        <span className="text-sm font-semibold">
                            Connect a new institution
                        </span>
                    </PanelHead>
                    <PanelBody>
                        <label
                            htmlFor="simplefin-setup-token"
                            className="mb-1 block text-xs font-medium text-text-muted"
                        >
                            SimpleFIN setup token
                        </label>
                        <div className="flex gap-2">
                            <Input
                                ref={setupTokenRef}
                                id="simplefin-setup-token"
                                autoComplete="off"
                                autoCapitalize="off"
                                autoCorrect="off"
                                spellCheck={false}
                                pending={createMutation.isPending}
                                value={setupToken}
                                onChange={(e) => setSetupToken(e.target.value)}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                        e.preventDefault();
                                        connectRef.current?.click();
                                    }
                                }}
                                placeholder="Paste the base64 token from simplefin.org/setup…"
                                className="font-mono text-xs"
                            />
                            <Button
                                ref={connectRef}
                                type="button"
                                variant="primary"
                                onClick={handleConnect}
                                disabled={setupToken.trim().length === 0}
                                pending={createMutation.isPending}
                                pendingLabel="Connecting…"
                                fallbackFocusRef={setupTokenRef}
                            >
                                Connect
                            </Button>
                        </div>
                        {createMutation.isError ? (
                            <p
                                role="alert"
                                className="mt-2 text-xs text-state-danger"
                            >
                                {errorMessage(createMutation.error, 'Something went wrong.')}
                            </p>
                        ) : null}
                    </PanelBody>
                </Panel>
            ) : (
                <p className="mb-6 text-sm text-text-muted">
                    Only an owner of this ledger can connect or disconnect a bank, or choose
                    which accounts it feeds.
                    {/* Said only to whoever can: an editor syncs, a viewer does not. */}
                    {canEdit ? ' You can sync the connections that exist.' : null}
                </p>
            )}

            <Panel>
                <PanelHead>
                    <span className="text-sm font-semibold">
                        {connections.length === 0
                            ? 'No connected institutions yet'
                            : `Connected (${connections.length})`}
                    </span>
                </PanelHead>
                <PanelBody>
                    {connectionsQuery.isPending ? (
                        <p className="text-sm text-text-subtle">Loading…</p>
                    ) : connectionsQuery.isError ? (
                        <p role="alert" className="text-sm text-state-danger">
                            {errorMessage(connectionsQuery.error, 'Something went wrong.')}
                        </p>
                    ) : connections.length === 0 ? (
                        <p className="text-sm text-text-subtle">
                            Connect an institution above to start syncing
                            transactions. Existing transactions you've
                            already imported from Moneydance will be
                            matched automatically when the first sync
                            runs.
                        </p>
                    ) : (
                        <ul className="divide-y divide-border">
                            {connections.map((c) => (
                                <ConnectionRow
                                    key={c.id}
                                    connection={c}
                                    mappableAccounts={mappableAccounts}
                                    isSyncing={isSyncing(c.id)}
                                    isDeleting={isDeleting(c.id)}
                                    lastSync={lastSync.get(c.id) ?? null}
                                    syncError={syncErrorOf(c.id)}
                                    onSync={() => syncNow(c.id)}
                                    onDelete={() => askDisconnect(c)}
                                    disconnectRef={disconnectControl(c.id)}
                                    onMap={(accountId, simpleFinAccountId) =>
                                        mapAccount(c.id, accountId, simpleFinAccountId)
                                    }
                                    onUnmap={(ledgerAccountId, simpleFinAccountId) =>
                                        unmapAccount(c.id, ledgerAccountId, simpleFinAccountId)
                                    }
                                    onSetSyncFrom={(ledgerAccountId, syncFromDate, openedVersion) =>
                                        setSyncFrom(c.id, ledgerAccountId, syncFromDate, openedVersion)
                                    }
                                    mappingInFlight={mappingInFlight}
                                    canConfigure={isOwner}
                                    canSync={canEdit}
                                />
                            ))}
                        </ul>
                    )}
                </PanelBody>
            </Panel>

            <ConfirmDialog
                open={pendingDelete !== null}
                variant="danger"
                title={`Disconnect ${pendingDelete?.institutionName ?? 'SimpleFIN'}?`}
                body="The connection will be removed and no further syncs will run. Already-imported transactions stay; you can reconnect later."
                confirmLabel="Disconnect"
                onCancel={cancelDisconnect}
                onConfirm={confirmDisconnect}
                isConfirming={disconnecting}
            />
            {conflictDialog}
        </>
    );
}

// --------------------------------------------------------------------
// One connection row + (optional) sync-result panel + mapping wizard
// --------------------------------------------------------------------

function ConnectionRow({
    connection,
    mappableAccounts,
    isSyncing,
    isDeleting,
    lastSync,
    syncError,
    mappingInFlight,
    onSync,
    onDelete,
    disconnectRef,
    onMap,
    onUnmap,
    onSetSyncFrom,
    canConfigure,
    canSync,
}: {
    connection: FeedConnectionSummary;
    /** Given the row's Disconnect, which takes the row away (useRowRemovalFocus). */
    disconnectRef: (el: HTMLElement | null) => void;
    mappableAccounts: readonly AccountSummary[];
    isSyncing: boolean;
    isDeleting: boolean;
    lastSync: SyncResultDto | null;
    syncError: string | null;
    mappingInFlight: ReadonlySet<string>;
    onSync: () => void;
    onDelete: () => void;
    onMap: (accountId: string, simpleFinAccountId: string) => void;
    onUnmap: (ledgerAccountId: string, simpleFinAccountId: string) => void;
    onSetSyncFrom: (ledgerAccountId: string, syncFromDate: string | null, openedVersion: number | null) => void;
    /** An owner: Rename, Disconnect and the account mapping are offered. */
    canConfigure: boolean;
    /** An owner or editor: Sync now is offered. */
    canSync: boolean;
}) {
    const rename = useConnectionRename(connection);
    const [editingName, setEditingName] = useState(false);
    // Enter or Escape ends editing with focus in the field, which goes with it: focus goes
    // back to the pencil as it returns. A blur leaves focus where the reader put it.
    const focusPencilOnReturn = useRef(false);
    const pencilRef = useCallback((el: HTMLButtonElement | null) => {
        if (el !== null && focusPencilOnReturn.current) {
            focusPencilOnReturn.current = false;
            el.focus();
        }
    }, []);
    function stopEditing(how: InlineNameEnd) {
        if (how === 'key') focusPencilOnReturn.current = true;
        setEditingName(false);
    }

    return (
        <li className="py-2">
            <div className="flex items-center gap-3">
                <div className="min-w-0 flex-1">
                    {editingName ? (
                        <InlineNameInput
                            label="Connection name"
                            initial={rename.name}
                            maxLength={80}
                            className="w-full max-w-fixed-344px text-sm font-medium"
                            onCommit={(name, how) => {
                                if (name !== rename.name) rename.save(name);
                                stopEditing(how);
                            }}
                            onCancel={stopEditing}
                        />
                    ) : (
                        <div className="flex min-w-0 items-center gap-1">
                            <p className="min-w-0 truncate text-sm font-medium">
                                {rename.name}
                            </p>
                            {canConfigure ? (
                                <IconButton
                                    ref={pencilRef}
                                    size="sm"
                                    aria-label="Rename connection"
                                    title="Rename"
                                    className="shrink-0"
                                    onClick={() => setEditingName(true)}
                                    pending={rename.pending || isDeleting}
                                >
                                    <Pencil className="size-icon-xs" aria-hidden />
                                </IconButton>
                            ) : null}
                        </div>
                    )}
                    <p className="text-[0.6875rem] text-text-subtle">
                        {lastSyncedWords(connection)}
                    </p>
                </div>
                <span
                    className={
                        'rounded px-1.5 py-0.5 text-[0.625rem] font-medium uppercase tracking-wider ' +
                        statusClass(connection.status)
                    }
                >
                    {statusLabel(connection.status)}
                </span>
                {canSync ? (
                    <IconButton
                        aria-label="Sync now"
                        title="Sync now"
                        onClick={onSync}
                        pending={isSyncing || isDeleting}
                    >
                        <RefreshCw
                            className={
                                'size-icon-sm ' + (isSyncing ? 'animate-spin' : '')
                            }
                            aria-hidden
                        />
                    </IconButton>
                ) : null}
                {canConfigure ? (
                    <IconButton
                        ref={disconnectRef}
                        aria-label="Disconnect"
                        title="Disconnect"
                        onClick={onDelete}
                        pending={isDeleting}
                    >
                        <Trash2 className="size-icon-sm" aria-hidden />
                    </IconButton>
                ) : null}
            </div>

            {syncError ? (
                <p
                    role="alert"
                    className="mt-2 rounded border border-state-danger/40 bg-state-danger-soft px-2 py-1 text-[0.6875rem] text-state-danger"
                >
                    {syncError}
                </p>
            ) : null}

            {rename.error !== null ? (
                <p
                    role="alert"
                    className="mt-2 rounded border border-state-danger/40 bg-state-danger-soft px-2 py-1 text-[0.6875rem] text-state-danger"
                >
                    Could not rename the connection. {rename.error}
                </p>
            ) : null}

            {lastSync ? <SyncSummary result={lastSync} /> : null}

            <ConnectionAccountsList
                ledgerId={connection.ledgerId}
                connectionId={connection.id}
                mappableAccounts={mappableAccounts}
                mappingInFlight={mappingInFlight}
                onMap={onMap}
                onUnmap={onUnmap}
                onSetSyncFrom={onSetSyncFrom}
                canConfigure={canConfigure}
            />
        </li>
    );
}

function SyncSummary({
    result,
}: {
    result: SyncResultDto;
}) {
    const summary = syncSummaryModel(result);
    return (
        <div className="mt-2 space-y-2 rounded border border-border/60 bg-surface-muted/30 p-2">
            {summary.needsReauth ? (
                <div
                    role="alert"
                    className="rounded border border-state-warning/40 bg-state-warning-soft p-2 text-[0.6875rem] text-state-warning"
                >
                    <p className="font-medium">Re-connect required.</p>
                    <p className="mt-1">
                        SimpleFIN rejected the stored access URL (403).
                        Disconnect this institution and reconnect with a
                        fresh setup token from{' '}
                        <a
                            href="https://bridge.simplefin.org/"
                            target="_blank"
                            rel="noreferrer"
                            className="font-medium underline"
                        >
                            bridge.simplefin.org
                        </a>{' '}
                        to resume syncing.
                    </p>
                </div>
            ) : (
                <p className="text-[0.6875rem] text-text-muted">
                    Synced <strong>{summary.accounts}</strong>{' '}
                    {summary.accountsWord} —{' '}
                    <strong>{summary.forReview}</strong> new
                    {' '}{summary.forReviewWord} for review
                    {summary.stillPending > 0 ? (
                        <>
                            {', '}
                            <strong>{summary.stillPending}</strong>{' '}
                            still pending at the bank
                        </>
                    ) : null}
                    , <strong>{summary.alreadyKnown}</strong> already known.
                </p>
            )}
            {summary.errors.length > 0 ? (
                <FeedErrorList errors={summary.errors} />
            ) : null}
        </div>
    );
}

function SyncAllSummary({ aggregate }: { aggregate: SyncAllResultDto }) {
    // Slice 2c.3 ledger-wide sync summary. Aggregates counters
    // across all connections + flags whether any connection had
    // a partial/needs_reauth/pre-flight failure so the SPA can
    // direct the user to the affected row's inline detail.
    const { completed, skipped, connectionsWord, totalForReview, totalStillPending, hadAnyFailure } =
        syncAllSummaryModel(aggregate);
    return (
        <div
            className={
                'mb-4 rounded border p-3 text-sm ' +
                (hadAnyFailure
                    ? 'border-state-warning/40 bg-state-warning-soft text-state-warning'
                    : 'border-state-success/40 bg-state-success-soft text-state-success')
            }
        >
            <p className="font-medium">
                Synced <strong>{completed}</strong>{' '}
                {connectionsWord}
                {skipped > 0 ? ` (${skipped} skipped)` : ''} —{' '}
                <strong>{totalForReview}</strong> new for review
                {totalStillPending > 0 ? (
                    <>
                        {', '}
                        <strong>{totalStillPending}</strong> still pending at the bank
                    </>
                ) : null}
                .
            </p>
            {hadAnyFailure ? (
                <p className="mt-1 text-xs">
                    One or more connections need attention. Expand the
                    affected institutions below for details.
                </p>
            ) : null}
        </div>
    );
}

function FeedErrorList({ errors }: { errors: readonly SyncErrorDto[] }) {
    return (
        <div className="rounded border border-state-danger/40 bg-state-danger-soft p-2">
            <p className="mb-1 text-[0.6875rem] font-medium text-state-danger">
                {feedErrorsHeading(errors.length)}
            </p>
            <ul className="space-y-0.5 text-[0.6875rem] text-state-danger">
                {errors.map((e, idx) => (
                    <li key={`${e.code}-${idx}`}>
                        <span className="font-mono">{e.code}</span> — {e.message}
                    </li>
                ))}
            </ul>
        </div>
    );
}

// ---------------------------------------------------------------------------
// Unified per-connection accounts list (slice 2c.4)
// ---------------------------------------------------------------------------
// MD+ concept-parity (per ADR-0021): show ALL bank-side accounts in one
// list — mapped + unmapped together — with the binding state surfaced
// per-row. Picking from the dropdown re-binds; clicking Unmap clears.
// Backed by GET /feed-connections/{cid}/accounts (independent of any
// recent sync) so the list is visible the moment the user opens the
// page, not gated behind a fresh sync response.

function ConnectionAccountsList({
    ledgerId,
    connectionId,
    mappableAccounts,
    mappingInFlight,
    onMap,
    onUnmap,
    onSetSyncFrom,
    canConfigure,
}: {
    ledgerId: string;
    connectionId: string;
    mappableAccounts: readonly AccountSummary[];
    mappingInFlight: ReadonlySet<string>;
    onMap: (accountId: string, simpleFinAccountId: string) => void;
    onUnmap: (ledgerAccountId: string, simpleFinAccountId: string) => void;
    onSetSyncFrom: (ledgerAccountId: string, syncFromDate: string | null, openedVersion: number | null) => void;
    canConfigure: boolean;
}) {
    // The version the ledger's accounts list holds for an account now, null when it holds none.
    const { query: accountsQuery, accounts, listedVersion } = useConnectionAccounts(ledgerId, connectionId);

    if (accountsQuery.isPending) {
        return (
            <p className="mt-2 text-[0.6875rem] text-text-subtle">
                Loading accounts…
            </p>
        );
    }
    if (accountsQuery.isError) {
        return (
            <p
                role="alert"
                className="mt-2 rounded border border-state-danger/40 bg-state-danger-soft px-2 py-1 text-[0.6875rem] text-state-danger"
            >
                {errorMessage(accountsQuery.error, 'Something went wrong.')}
            </p>
        );
    }
    if (accounts.length === 0) {
        return (
            <p className="mt-2 text-[0.6875rem] text-text-subtle">
                No accounts yet on this connection — hit Sync to populate.
            </p>
        );
    }
    return (
        <ul className="mt-2 divide-y divide-border rounded border border-border/60">
            {accounts.map((a) => (
                <ConnectionAccountRow
                    key={a.simpleFinAccountId}
                    account={a}
                    mappableAccounts={mappableAccounts}
                    mappingInFlight={mappingInFlight}
                    onMap={onMap}
                    onUnmap={onUnmap}
                    onSetSyncFrom={onSetSyncFrom}
                    listedVersion={listedVersion}
                    canConfigure={canConfigure}
                />
            ))}
        </ul>
    );
}

function StaleAccountNote({ lastSeenAt }: { lastSeenAt: string }) {
    const words = staleWords(lastSeenAt);
    if (words === null) return null;
    return (
        <span
            role="status"
            className="ml-2 rounded bg-state-warning-soft px-1.5 py-0.5 text-[0.6875rem] text-state-warning"
        >
            {words}
        </span>
    );
}

function ConnectionAccountRow({
    account,
    mappableAccounts,
    mappingInFlight,
    onMap,
    onUnmap,
    onSetSyncFrom,
    listedVersion,
    canConfigure,
}: {
    account: FeedConnectionAccountDto;
    /** The version the accounts list holds for an account now (null: it holds none). */
    listedVersion: (accountId: string) => number | null;
    mappableAccounts: readonly AccountSummary[];
    mappingInFlight: ReadonlySet<string>;
    onMap: (accountId: string, simpleFinAccountId: string) => void;
    onUnmap: (ledgerAccountId: string, simpleFinAccountId: string) => void;
    onSetSyncFrom: (ledgerAccountId: string, syncFromDate: string | null, openedVersion: number | null) => void;
    canConfigure: boolean;
}) {
    const inFlight = mappingInFlight.has(account.simpleFinAccountId);
    const bound = account.boundLedgerAccountId !== null;
    const [pickerValue, setPickerValue] = useState<string>('');
    const [syncFromOpen, setSyncFromOpen] = useState(false);
    // The bound account's version when the sync-from editor opened: what its Apply names,
    // whatever a refetch brings in while the date is being chosen (ADR-0126).
    const syncOpenedAt = useRef<number | null>(null);
    // A mapping that lands swaps the row's controls: Map gives way to Sync
    // from… and Unmap, and Unmap to the picker and Map. The first control of
    // the set that takes the pressed one's place takes its focus (ADR-0023 §L).
    const pickerEl = useRef<HTMLSelectElement | null>(null);
    const syncFromEl = useRef<HTMLButtonElement | null>(null);
    const fromMap = useFocusHandOff(() => syncFromEl.current);
    const fromUnmap = useFocusHandOff(() => pickerEl.current);

    // The picker shows every unbound Coffer account PLUS the currently-
    // bound one (so the row's own binding is visible even though
    // global `mappableAccounts` filters bound rows out for other rows
    // to prevent double-map).
    const options = useMemo(() => {
        if (bound) {
            // Show ONLY the current binding when bound — change via
            // unmap-then-remap to keep the model simple. Re-binding
            // in-place is a 2-step from the user POV.
            return [] as readonly AccountSummary[];
        }
        return mappableAccounts;
    }, [bound, mappableAccounts]);

    return (
        <li className="px-2 py-1.5 text-xs">
            <div className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 flex-1 truncate">
                    <span className="font-medium">{account.name}</span>
                    {account.orgName ? (
                        <span className="text-text-subtle">
                            {' '}· {account.orgName}
                        </span>
                    ) : null}
                    <StaleAccountNote lastSeenAt={account.lastSeenAt} />
                </span>
                {bound ? (
                    <>
                        <span className="text-text-muted">
                            →{' '}
                            <span className="font-medium text-text">
                                {account.boundLedgerAccountName ?? '(unknown)'}
                            </span>
                        </span>
                        {canConfigure ? (
                            <>
                                <Button
                                    ref={syncFromEl}
                                    type="button"
                                    variant="secondary"
                                    size="sm"
                                    onClick={() => {
                                        if (!syncFromOpen) {
                                            syncOpenedAt.current = listedVersion(account.boundLedgerAccountId!);
                                        }
                                        setSyncFromOpen(!syncFromOpen);
                                    }}
                                    pending={inFlight}
                                >
                                    Sync from…
                                </Button>
                                <Button
                                    ref={fromUnmap}
                                    type="button"
                                    variant="secondary"
                                    size="sm"
                                    onClick={() =>
                                        onUnmap(account.boundLedgerAccountId!, account.simpleFinAccountId)
                                    }
                                    pending={inFlight}
                                    pendingLabel="Unmapping…"
                                >
                                    Unmap
                                </Button>
                            </>
                        ) : null}
                    </>
                ) : !canConfigure ? (
                    <span className="text-text-subtle">Not mapped</span>
                ) : (
                    <>
                        <select
                            ref={pickerEl}
                            value={pickerValue}
                            className="h-control-28px rounded border border-border bg-surface px-2 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                            {...pendingChoiceProps<HTMLSelectElement>(inFlight, {
                                onChange: (e) => setPickerValue(e.target.value),
                            })}
                        >
                            <option value="">Pick a Coffer account…</option>
                            {options.map((a) => (
                                <option key={a.id} value={a.id}>
                                    {a.name}
                                </option>
                            ))}
                        </select>
                        <Button
                            ref={fromMap}
                            type="button"
                            variant="secondary"
                            size="sm"
                            onClick={() => {
                                if (pickerValue.length === 0) return;
                                onMap(pickerValue, account.simpleFinAccountId);
                            }}
                            disabled={pickerValue.length === 0}
                            pending={inFlight}
                            pendingLabel="Mapping…"
                        >
                            Map
                        </Button>
                    </>
                )}
            </div>

            {bound && syncFromOpen ? (
                <SyncFromEditor
                    currentSyncFrom={account.boundLedgerAccountSyncFrom}
                    onClose={() => setSyncFromOpen(false)}
                    onApply={(syncFromDate) => {
                        onSetSyncFrom(account.boundLedgerAccountId!, syncFromDate, syncOpenedAt.current);
                        setSyncFromOpen(false);
                    }}
                />
            ) : null}
        </li>
    );
}

// ---------------------------------------------------------------------------
// Inline "Sync from…" editor (slice 2c.5)
// ---------------------------------------------------------------------------
// Lets the user reset the per-account SimpleFIN sync watermark. Two
// affordances:
//   * Pick an explicit date → next sync asks SimpleFIN for transactions
//     from that date forward (server adds the standard 7-day overlap).
//   * Clear → next sync asks for the full 90-day window.
//
// The applied watermark is just a hint; SimpleFIN itself caps history
// at 90 days, so dates older than that are capped at request time.

function SyncFromEditor({
    currentSyncFrom,
    onClose,
    onApply,
}: {
    currentSyncFrom: string | null;
    onClose: () => void;
    onApply: (syncFromDate: string | null) => void;
}) {
    // Default to 90 days ago — the widest window SimpleFIN exposes.
    // If we have a current watermark, prefer that as the starting
    // value so the user sees what's currently in effect. The default is 90 days before
    // the day it is where the person is (the day a date input shows); the field stops at
    // the server's day, the latest start the server accepts.
    const defaultDate = useMemo(() => {
        if (currentSyncFrom) return currentSyncFrom.slice(0, 10);
        return shiftDateInputValue(todayInputValue(), -90);
    }, [currentSyncFrom]);
    const [draft, setDraft] = useState(defaultDate);
    const latestDay = serverDayInputValue();

    function handleApply() {
        if (draft.length === 0) return;
        // Treat the date as UTC midnight so the server stores a
        // consistent value regardless of the browser's timezone.
        onApply(`${draft}T00:00:00Z`);
    }

    return (
        <div className="mt-2 rounded border border-border/60 bg-surface-muted/30 p-2 text-[0.6875rem]">
            <p className="mb-1 font-medium text-text">Sync this account from…</p>
            <p className="mb-2 text-text-subtle">
                Next sync will request transactions from this date forward.
                SimpleFIN caps history at 90 days — earlier dates will be
                capped server-side.
                {syncFromDay(currentSyncFrom) !== null ? (
                    <>
                        {' '}Current: <strong>{syncFromDay(currentSyncFrom)}</strong>.
                    </>
                ) : (
                    <> Currently: full 90-day window.</>
                )}
            </p>
            <div className="flex flex-wrap items-center gap-2">
                <input
                    type="date"
                    value={draft}
                    max={latestDay}
                    onChange={(e) => setDraft(e.target.value)}
                    className="h-control-28px rounded border border-border bg-surface px-2 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                />
                <Button type="button" variant="secondary" size="sm" onClick={onClose}>
                    Cancel
                </Button>
                <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => onApply(null)}
                    title="Clear the watermark — next sync requests the full 90 days."
                >
                    Reset to 90 days
                </Button>
                <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    onClick={handleApply}
                    disabled={draft.length === 0}
                >
                    Apply
                </Button>
            </div>
        </div>
    );
}
