import { formatRelative } from '@/lib/ledgerOperationDisplay';
import type {
    AccountSummary,
    FeedConnectionAccountDto,
    FeedConnectionSummary,
    SyncAllResultDto,
    SyncErrorDto,
    SyncResultDto,
} from '@/lib/types';

/** The colours of a connection's status pill. */
export function statusClass(status: string): string {
    switch (status) {
        case 'active':
            return 'bg-state-success-soft text-state-success';
        case 'needs_reauth':
            return 'bg-state-warning-soft text-state-warning';
        case 'error':
            return 'bg-state-danger-soft text-state-danger';
        case 'disconnected':
        default:
            return 'bg-surface-muted text-text-subtle';
    }
}

/** A status as the pill words it. */
export const statusLabel = (status: string): string => status.replace(/_/g, ' ');

/** When a connection last synced, under its name. */
export function lastSyncedWords(connection: FeedConnectionSummary): string {
    return connection.lastSyncedAt
        ? `Last synced ${formatRelative(connection.lastSyncedAt)}`
        : 'Not synced yet';
}

/** The day a stored sync-from watermark names, or null for none. */
export const syncFromDay = (syncFrom: string | null): string | null =>
    syncFrom ? syncFrom.slice(0, 10) : null;

/**
 * What the next sync of an account will ask for, in the desktop's words: the day in effect, or the
 * full 90-day window when there is no watermark. The desktop prints it in the open Sync from editor;
 * the phone prints it on the read-only row, where its editor is not drawn.
 */
export function syncFromWords(syncFrom: string | null): string {
    const day = syncFromDay(syncFrom);
    return day !== null ? `Current: ${day}.` : 'Currently: full 90-day window.';
}

/** What a connection's sync pulled, as data, with the plural words the sentence uses. */
export interface SyncSummaryModel {
    /** SimpleFIN rejected the stored access: the connection must be re-connected. */
    needsReauth: boolean;
    accounts: number;
    accountsWord: 'account' | 'accounts';
    forReview: number;
    forReviewWord: 'transaction' | 'transactions';
    stillPending: number;
    alreadyKnown: number;
    errors: readonly SyncErrorDto[];
}

export function syncSummaryModel(result: SyncResultDto): SyncSummaryModel {
    return {
        needsReauth: result.connectionStatus === 'needs_reauth',
        accounts: result.accountsDiscovered,
        accountsWord: result.accountsDiscovered === 1 ? 'account' : 'accounts',
        forReview: result.transactionsForReview,
        forReviewWord: result.transactionsForReview === 1 ? 'transaction' : 'transactions',
        stillPending: result.transactionsStillPending,
        alreadyKnown: result.alreadyKnown,
        errors: result.errors,
    };
}

/**
 * The ledger-wide sync summary (slice 2c.3): counters across all connections, and whether any
 * connection had a partial, needs-reauth or pre-flight failure, so the reader is directed to the
 * affected row's inline detail.
 */
export function syncAllSummaryModel(aggregate: SyncAllResultDto) {
    const completed = aggregate.connections.filter((c) => c.result !== null).length;
    return {
        completed,
        skipped: aggregate.connections.length - completed,
        connectionsWord: completed === 1 ? 'connection' : 'connections',
        totalForReview: aggregate.connections.reduce((sum, c) => sum + (c.result?.transactionsForReview ?? 0), 0),
        totalStillPending: aggregate.connections.reduce((sum, c) => sum + (c.result?.transactionsStillPending ?? 0), 0),
        hadAnyFailure: aggregate.hadAnyFailure,
    };
}

/** The line over a sync's reported problems. */
export const feedErrorsHeading = (count: number): string =>
    `SimpleFIN reported ${count} ${count === 1 ? 'problem' : 'problems'}:`;

/**
 * How long an account may go unseen in a provider pull before the row says so.
 *
 * Seven days rather than one or two: a pull happens daily at most, providers have bad
 * days, and a badge that cries wolf every time a bank has an outage gets ignored — at
 * which point it is worse than absent. A week is comfortably longer than any transient
 * failure and comfortably shorter than a person noticing missing transactions on their
 * own.
 */
export const STALE_ACCOUNT_DAYS = 7;

/**
 * Whether the provider last returned this account long enough ago for the row to say so.
 *
 * Unsaid, the failure the note exists to expose — a bank quietly dropping an
 * account from its listing — presents as transactions that simply stop arriving, which
 * is the hardest shape to notice in a register that never claims to be complete.
 *
 * DELIBERATELY NOT "this account was removed". A total connection failure returns no
 * accounts at all, so every row on that connection goes stale together and a per-row
 * message cannot tell the two apart. The connection's own status and last-synced time
 * are what disambiguate, so this says only what it knows: when the provider last mentioned it.
 *
 * Outside any component on purpose: reading the clock in a render body changes the result without
 * a state change, so React cannot know when to re-render it. A row that goes stale while the panel
 * is open updates on the next fetch or remount, not on a timer; for a seven-day threshold that is
 * not worth an interval.
 */
export function isStaleAccount(lastSeenAt: string): boolean {
    const ageMs = Date.now() - new Date(lastSeenAt).getTime();
    return Number.isFinite(ageMs) && ageMs >= STALE_ACCOUNT_DAYS * 24 * 60 * 60 * 1000;
}

/** "Not seen since 10d ago" for a stale account; null while it is not stale. */
export function staleWords(lastSeenAt: string): string | null {
    return isStaleAccount(lastSeenAt) ? `Not seen since ${formatRelative(lastSeenAt)}` : null;
}

/**
 * The accounts the mapping picker offers: real (not categories, not system, active) and not yet bound
 * to ANY feed connection. Mig 106 collapsed the old is_hidden flag into is_active; inactive accounts
 * shouldn't surface as map candidates. Hiding the bound ones keeps a reader from double-mapping.
 */
export function mappableAccountsOf(accounts: readonly AccountSummary[] | undefined): AccountSummary[] {
    return (accounts ?? []).filter((a) =>
        a.isActive
        && !a.isSystem
        && a.accountType !== 'category'
        && a.feedConnectionId === null);
}

/** Where a bank-side account stands: mapped to a ledger account (named, with its sync-from), or not. */
export type AccountMapping =
    | { kind: 'mapped'; ledgerAccountId: string; name: string; syncFrom: string | null }
    | { kind: 'unmapped' };

export function accountMapping(account: FeedConnectionAccountDto): AccountMapping {
    if (account.boundLedgerAccountId === null) return { kind: 'unmapped' };
    return {
        kind: 'mapped',
        ledgerAccountId: account.boundLedgerAccountId,
        name: account.boundLedgerAccountName ?? '(unknown)',
        syncFrom: account.boundLedgerAccountSyncFrom,
    };
}
