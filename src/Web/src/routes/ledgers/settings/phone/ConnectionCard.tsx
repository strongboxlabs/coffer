import { forwardRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';

import { Button } from '@/components/ui/Button';
import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';
import { errorMessage } from '@/lib/errorMessage';
import type {
    FeedConnectionAccountDto, FeedConnectionSummary, SyncErrorDto, SyncResultDto,
} from '@/lib/types';

import { PhoneKebab } from '../../home/phone/PhoneWidgetPanel';
import { ActionsSheet } from '../../phone/ActionsSheet';
import {
    accountMapping, feedErrorsHeading, lastSyncedWords, staleWords, statusClass, statusLabel, syncFromWords,
    syncSummaryModel,
} from '../feedModel';
import { useConnectionAccounts, useConnectionRename } from '../useFeedConnections';
import { RenameConnectionSheet } from './ConnectionSheets';

const NOTE = PHONE_FIELD_TEXT.note;

/** A refusal or a failure, said in a danger card as the desktop says it. */
const DANGER_CARD = 'rounded border border-state-danger/40 bg-state-danger-soft px-2.5 py-2 text-state-danger';

/**
 * One bank connection on a phone (ADR-0135 D6): its name with when it last synced, the status pill, a
 * 44px kebab for an owner (Rename in a sheet, Disconnect, which the section confirms), Sync now at 48px
 * for an owner or editor, the last sync's result as a card, and the bank's accounts as read-only rows.
 * The connection and its accounts are the desktop's reads (`useFeedConnections`, `useConnectionAccounts`);
 * choosing what an account feeds, its Sync from day and Unmap are drawn on the desktop layout only, so a
 * row says where its feed goes and does not offer to change it.
 *
 * A rename is `useConnectionRename`'s: the new name is in the list at once, a refusal puts the old one
 * back and is said under the row.
 */
export const ConnectionCard = forwardRef<HTMLButtonElement, {
    connection: FeedConnectionSummary;
    /** An owner: Rename and Disconnect are offered. */
    canConfigure: boolean;
    /** An owner or editor: Sync now is offered. */
    canSync: boolean;
    syncing: boolean;
    disconnecting: boolean;
    lastSync: SyncResultDto | null;
    syncError: string | null;
    onSync: () => void;
    onDisconnect: () => void;
}>(function ConnectionCard({
    connection, canConfigure, canSync, syncing, disconnecting, lastSync, syncError, onSync, onDisconnect,
}, kebabRef) {
    const rename = useConnectionRename(connection);
    const [actionsOpen, setActionsOpen] = useState(false);
    const [renameOpen, setRenameOpen] = useState(false);

    return (
        <li className="space-y-3 rounded border border-border bg-surface py-3 pl-3 pr-1">
            <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1 py-1">
                    <p className="break-words text-[0.9375rem] font-medium leading-[1.45]">{rename.name}</p>
                    <p className={cn('text-text-subtle', NOTE)}>{lastSyncedWords(connection)}</p>
                </div>
                <span
                    className={cn(
                        'mt-2 rounded px-1.5 py-0.5 text-[0.625rem] font-medium uppercase tracking-wider',
                        statusClass(connection.status),
                    )}
                >
                    {statusLabel(connection.status)}
                </span>
                {canConfigure ? (
                    <PhoneKebab
                        ref={kebabRef}
                        label={`Actions for ${rename.name}`}
                        onOpen={() => setActionsOpen(true)}
                    />
                ) : null}
            </div>

            {canSync ? (
                <div className="pr-2">
                    <Button
                        type="button"
                        variant="secondary"
                        size="touch"
                        className="w-full"
                        onClick={onSync}
                        pending={syncing || disconnecting}
                    >
                        <RefreshCw className={cn('size-icon-md', syncing && 'animate-spin')} aria-hidden />
                        Sync now
                    </Button>
                </div>
            ) : null}

            <div className="space-y-2 pr-2">
                {syncError ? <p role="alert" className={cn(DANGER_CARD, NOTE)}>{syncError}</p> : null}
                {rename.error !== null ? (
                    <p role="alert" className={cn(DANGER_CARD, NOTE)}>
                        Could not rename the connection. {rename.error}
                    </p>
                ) : null}
                {lastSync ? <SyncSummary result={lastSync} /> : null}
                <ConnectionAccounts ledgerId={connection.ledgerId} connectionId={connection.id} />
            </div>

            {actionsOpen ? (
                <ActionsSheet
                    title={rename.name}
                    items={[
                        { id: 'rename', label: 'Rename', onSelect: () => setRenameOpen(true) },
                        { id: 'disconnect', label: 'Disconnect', danger: true, onSelect: onDisconnect },
                    ]}
                    onClose={() => setActionsOpen(false)}
                />
            ) : null}
            {renameOpen ? (
                <RenameConnectionSheet
                    currentName={rename.name}
                    onSave={rename.save}
                    onCancel={() => setRenameOpen(false)}
                />
            ) : null}
        </li>
    );
});

/** What a connection's last sync pulled, in the desktop's words, with the bank's reported problems under it. */
function SyncSummary({ result }: { result: SyncResultDto }) {
    const summary = syncSummaryModel(result);
    return (
        <div className="space-y-2 rounded border border-border/60 bg-surface-muted/30 p-2.5">
            {summary.needsReauth ? (
                <div
                    role="alert"
                    className={cn('rounded border border-state-warning/40 bg-state-warning-soft p-2 text-state-warning', NOTE)}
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
                <p className={cn('text-text-muted', NOTE)}>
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
            {summary.errors.length > 0 ? <FeedErrorList errors={summary.errors} /> : null}
        </div>
    );
}

/** The problems a sync reported, as a card. */
function FeedErrorList({ errors }: { errors: readonly SyncErrorDto[] }) {
    return (
        <div className={cn(DANGER_CARD, 'p-2')}>
            <p className={cn('mb-1 font-medium', NOTE)}>{feedErrorsHeading(errors.length)}</p>
            <ul className={cn('space-y-0.5', NOTE)}>
                {errors.map((e, idx) => (
                    <li key={`${e.code}-${idx}`} className="break-words">
                        <span className="font-mono">{e.code}</span> — {e.message}
                    </li>
                ))}
            </ul>
        </div>
    );
}

/**
 * The bank-side accounts under one connection, read-only: each feed account (with its institution and,
 * when the provider has not mentioned it for a week, the desktop's stale note), then where it feeds
 * ("→ Checking A" with what its next sync will ask for) or "Not mapped", for every role: the phone has
 * no Map to offer. The list is read independently of any sync, so it is there when the page opens.
 */
function ConnectionAccounts({ ledgerId, connectionId }: { ledgerId: string; connectionId: string }) {
    const { query, accounts } = useConnectionAccounts(ledgerId, connectionId);
    if (query.isPending) {
        return <p className={cn('text-text-subtle', NOTE)}>Loading accounts…</p>;
    }
    if (query.isError) {
        return <p role="alert" className={cn(DANGER_CARD, NOTE)}>{errorMessage(query.error, 'Something went wrong.')}</p>;
    }
    if (accounts.length === 0) {
        return (
            <p className={cn('text-text-subtle', NOTE)}>
                No accounts yet on this connection — hit Sync to populate.
            </p>
        );
    }
    return (
        <ul className="divide-y divide-border rounded border border-border/60">
            {accounts.map((a) => <AccountRow key={a.simpleFinAccountId} account={a} />)}
        </ul>
    );
}

function AccountRow({ account }: { account: FeedConnectionAccountDto }) {
    const mapping = accountMapping(account);
    const stale = staleWords(account.lastSeenAt);
    return (
        <li className="space-y-0.5 px-2.5 py-2 text-sm">
            <p className="break-words">
                <span className="font-medium">{account.name}</span>
                {account.orgName ? <span className="text-text-subtle">{' '}· {account.orgName}</span> : null}
            </p>
            {stale !== null ? (
                <p
                    role="status"
                    className={cn('inline-block rounded bg-state-warning-soft px-1.5 py-0.5 text-state-warning', NOTE)}
                >
                    {stale}
                </p>
            ) : null}
            {mapping.kind === 'mapped' ? (
                <p className={cn('break-words text-text-muted', NOTE)}>
                    →{' '}<span className="font-medium text-text">{mapping.name}</span>
                    {' '}· {syncFromWords(mapping.syncFrom)}
                </p>
            ) : (
                <p className={cn('text-text-subtle', NOTE)}>Not mapped</p>
            )}
        </li>
    );
}
