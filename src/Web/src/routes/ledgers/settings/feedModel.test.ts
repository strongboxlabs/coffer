import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type {
    AccountSummary,
    FeedConnectionAccountDto,
    FeedConnectionSummary,
    SyncAllResultDto,
    SyncResultDto,
} from '@/lib/types';
import {
    STALE_ACCOUNT_DAYS,
    accountMapping,
    feedErrorsHeading,
    isStaleAccount,
    lastSyncedWords,
    mappableAccountsOf,
    staleWords,
    statusClass,
    statusLabel,
    syncAllSummaryModel,
    syncFromDay,
    syncFromWords,
    syncSummaryModel,
} from './feedModel';

// The Bank feeds section's pure rules (feedModel), which the desktop's panel and the phone's share. Every
// name and figure here is invented.

const NOW = Date.parse('2026-06-15T12:00:00Z');
beforeEach(() => { vi.useFakeTimers({ now: NOW }); });
afterEach(() => { vi.useRealTimers(); });

const connection = (over: Partial<FeedConnectionSummary> = {}): FeedConnectionSummary => ({
    id: 'c1', ledgerId: 'l1', provider: 'simplefin', institutionName: 'Institution A', status: 'active',
    lastSyncedAt: null, createdAt: '2026-01-01T00:00:00Z', ...over,
});

const result = (over: Partial<SyncResultDto> = {}): SyncResultDto => ({
    accountsDiscovered: 2, transactionsForReview: 5, transactionsStillPending: 0, alreadyKnown: 7,
    connectionStatus: 'active', errors: [], ...over,
});

describe('statusClass and statusLabel', () => {
    it('colours each status the pill can show, and an unknown one as disconnected', () => {
        expect(statusClass('active')).toBe('bg-state-success-soft text-state-success');
        expect(statusClass('needs_reauth')).toBe('bg-state-warning-soft text-state-warning');
        expect(statusClass('error')).toBe('bg-state-danger-soft text-state-danger');
        expect(statusClass('disconnected')).toBe('bg-surface-muted text-text-subtle');
        expect(statusClass('something-new')).toBe('bg-surface-muted text-text-subtle');
    });

    it('words a status with spaces for its underscores', () => {
        expect(statusLabel('needs_reauth')).toBe('needs reauth');
        expect(statusLabel('active')).toBe('active');
    });
});

describe('lastSyncedWords', () => {
    it('says not synced yet for a connection never synced', () => {
        expect(lastSyncedWords(connection())).toBe('Not synced yet');
    });

    it('says how long ago the last sync was', () => {
        expect(lastSyncedWords(connection({ lastSyncedAt: '2026-06-15T10:00:00Z' }))).toBe('Last synced 2h ago');
    });
});

describe('syncFromDay and syncFromWords', () => {
    it('reads the day of a stored watermark', () => {
        expect(syncFromDay('2026-03-01T00:00:00Z')).toBe('2026-03-01');
        expect(syncFromDay(null)).toBeNull();
    });

    it('says the day in effect, or the full 90-day window when there is none', () => {
        expect(syncFromWords('2026-03-01T00:00:00Z')).toBe('Current: 2026-03-01.');
        expect(syncFromWords(null)).toBe('Currently: full 90-day window.');
    });
});

describe('syncSummaryModel', () => {
    it('counts what a sync pulled, with the plural words', () => {
        expect(syncSummaryModel(result())).toEqual({
            needsReauth: false, accounts: 2, accountsWord: 'accounts', forReview: 5, forReviewWord: 'transactions',
            stillPending: 0, alreadyKnown: 7, errors: [],
        });
        expect(syncSummaryModel(result({ accountsDiscovered: 1, transactionsForReview: 1 })))
            .toMatchObject({ accountsWord: 'account', forReviewWord: 'transaction' });
    });

    it('says a connection that needs reconnecting', () => {
        expect(syncSummaryModel(result({ connectionStatus: 'needs_reauth' })).needsReauth).toBe(true);
    });
});

describe('syncAllSummaryModel', () => {
    const entry = (connectionId: string, r: SyncResultDto | null) => ({ connectionId, result: r, failureCode: r ? null : 'feed-sync-in-progress' });

    it('counts the connections synced and skipped, and sums what they pulled', () => {
        const aggregate: SyncAllResultDto = {
            connections: [
                entry('c1', result({ transactionsForReview: 3, transactionsStillPending: 1 })),
                entry('c2', result({ transactionsForReview: 4, transactionsStillPending: 2 })),
                entry('c3', null),
            ],
            hadAnyFailure: true,
        };
        expect(syncAllSummaryModel(aggregate)).toEqual({
            completed: 2, skipped: 1, connectionsWord: 'connections', totalForReview: 7, totalStillPending: 3, hadAnyFailure: true,
        });
    });

    it('says one connection in the singular, and skips nothing when all completed', () => {
        const aggregate: SyncAllResultDto = { connections: [entry('c1', result())], hadAnyFailure: false };
        expect(syncAllSummaryModel(aggregate)).toMatchObject({ completed: 1, skipped: 0, connectionsWord: 'connection' });
    });
});

describe('feedErrorsHeading', () => {
    it('counts the problems a feed reported', () => {
        expect(feedErrorsHeading(1)).toBe('SimpleFIN reported 1 problem:');
        expect(feedErrorsHeading(3)).toBe('SimpleFIN reported 3 problems:');
    });
});

describe('a stale account', () => {
    it('is one the provider has not returned for seven days', () => {
        expect(STALE_ACCOUNT_DAYS).toBe(7);
        expect(isStaleAccount('2026-06-08T12:00:00Z')).toBe(true);
        expect(isStaleAccount('2026-06-08T12:00:01Z')).toBe(false);
        expect(isStaleAccount('not a date')).toBe(false);
    });

    it('says since when it was last seen, only once it is stale', () => {
        expect(staleWords('2026-06-14T12:00:00Z')).toBeNull();
        expect(staleWords('2026-06-05T12:00:00Z')).toBe('Not seen since 10d ago');
    });
});

describe('mappableAccountsOf', () => {
    const account = (over: Partial<AccountSummary>): AccountSummary => ({
        id: 'a', ledgerId: 'l1', parentId: null, name: 'A', accountType: 'checking', categoryKind: null, currencyCode: 'USD',
        isActive: true, isSystem: false, feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null,
        isTradeCommission: false, institutionName: null, version: 1, ...over,
    } as AccountSummary);

    it('keeps the active, user-made accounts that no feed feeds, and no category', () => {
        const kept = mappableAccountsOf([
            account({ id: 'ok' }),
            account({ id: 'inactive', isActive: false }),
            account({ id: 'system', isSystem: true }),
            account({ id: 'category', accountType: 'category' }),
            account({ id: 'bound', feedConnectionId: 'c1' }),
        ]);
        expect(kept.map((a) => a.id)).toEqual(['ok']);
    });

    it('is empty before the accounts are read', () => {
        expect(mappableAccountsOf(undefined)).toEqual([]);
    });
});

describe('accountMapping', () => {
    const feedAccount = (over: Partial<FeedConnectionAccountDto> = {}): FeedConnectionAccountDto => ({
        simpleFinAccountId: 'f1', name: 'Feed account A', orgName: null, currency: 'USD', balance: null,
        lastSeenAt: '2026-06-14T00:00:00Z', boundLedgerAccountId: null, boundLedgerAccountName: null,
        boundLedgerAccountSyncFrom: null, ...over,
    });

    it('says a mapped row, with the name of the ledger account and the sync-from day', () => {
        expect(accountMapping(feedAccount({
            boundLedgerAccountId: 'a1', boundLedgerAccountName: 'Checking A', boundLedgerAccountSyncFrom: '2026-03-01T00:00:00Z',
        }))).toEqual({ kind: 'mapped', ledgerAccountId: 'a1', name: 'Checking A', syncFrom: '2026-03-01T00:00:00Z' });
    });

    it('names a mapped account the server did not name as unknown', () => {
        expect(accountMapping(feedAccount({ boundLedgerAccountId: 'a1' }))).toMatchObject({ kind: 'mapped', name: '(unknown)' });
    });

    it('says an unmapped row', () => {
        expect(accountMapping(feedAccount())).toEqual({ kind: 'unmapped' });
    });
});
