import { describe, expect, it } from 'vitest';

import { formatCurrency } from '@/lib/money';
import type { LedgerOperationSummary, SyncRunDetail } from '@/lib/types';
import {
    DAYS_OPTIONS,
    NEEDS_REAUTH_LINE,
    PROVIDER_OPTIONS,
    errorAccount,
    errorGroups,
    hasRunDetail,
    promotionFigure,
    runDetailModel,
} from './activityModel';

// The Activity log's pure rules (activityModel), which the desktop's panel and the phone's share. Every
// name and figure here is invented.

const run = (over: Partial<LedgerOperationSummary> = {}): LedgerOperationSummary => ({
    id: 'r1', family: 'ingest', providerKey: 'simplefin', triggeredVia: 'manual', status: 'completed',
    startedAt: '2026-01-02T03:04:05Z', completedAt: '2026-01-02T03:04:09Z', triggeredByUserId: null,
    details: {}, errorCount: 0, feedConnectionId: null, ...over,
});

const detail = (over: Partial<SyncRunDetail> & { errorMessage?: string | null; status?: string } = {}): SyncRunDetail => ({
    summary: {
        id: 'r1', feedConnectionId: null, status: over.status ?? 'completed', txnsFetched: 0, txnsInserted: 0,
        txnsPromoted: 0, txnsAlreadyKnown: 0, txnsStillPending: 0, errorMessage: over.errorMessage ?? null,
        startedAt: '2026-01-02T03:04:05Z', completedAt: null, triggeredByUserId: null, errorCount: 0, promotionCount: 0,
    } as SyncRunDetail['summary'],
    errors: over.errors ?? [],
    promotions: over.promotions ?? [],
});

describe('the filter lists', () => {
    it('has the ten operations in the desktop order, all first, and the five periods', () => {
        expect(PROVIDER_OPTIONS.map((o) => o.label)).toEqual([
            'All operations', 'SimpleFIN', 'OFX', 'QIF', 'CSV import', 'Fidelity CSV import', 'Moneydance import',
            'Demo examples', 'Quotes', 'Rates and benchmarks backfill', 'Snapshot restore',
        ]);
        expect(PROVIDER_OPTIONS[0].value).toBe('');
        expect(DAYS_OPTIONS.map((o) => [o.value, o.label])).toEqual([
            [1, 'Last day'], [3, 'Last 3 days'], [7, 'Last week'], [30, 'Last 30 days'], [0, 'All time'],
        ]);
    });
});

describe('hasRunDetail', () => {
    it('is false for a clean run, which has nothing behind its line', () => {
        expect(hasRunDetail(run())).toBe(false);
        expect(hasRunDetail(run({ status: 'partial' }))).toBe(false);
    });

    it('is true for a run with errors, cleared charges, a failure, or a needed re-connect', () => {
        expect(hasRunDetail(run({ errorCount: 1 }))).toBe(true);
        expect(hasRunDetail(run({ details: { txns_promoted: 2 } }))).toBe(true);
        expect(hasRunDetail(run({ status: 'failed' }))).toBe(true);
        expect(hasRunDetail(run({ status: 'needs_reauth' }))).toBe(true);
    });

    it('is true for a Demo examples run that stopped partway, and no other partial run', () => {
        expect(hasRunDetail(run({ providerKey: 'demo', status: 'partial' }))).toBe(true);
        expect(hasRunDetail(run({ providerKey: 'demo', status: 'completed' }))).toBe(false);
    });
});

describe('errorGroups', () => {
    const err = (code: string, providerKey: string | null) => ({
        code, message: 'm', simpleFinConnectionId: null, simpleFinAccountId: null, providerKey, accountLabel: null,
    });

    it('groups by source in the order each first appears, and one group with no source for a sync', () => {
        const groups = errorGroups([err('a', 'yahoo'), err('b', null), err('c', 'yahoo'), err('d', null)]);
        expect(groups.map((g) => [g.source, g.errors.map((e) => e.code)])).toEqual([
            ['yahoo', ['a', 'c']],
            [null, ['b', 'd']],
        ]);
    });

    it('is empty for no errors', () => {
        expect(errorGroups([])).toEqual([]);
    });
});

describe('errorAccount', () => {
    const base = { code: 'c', message: 'Could not read it.', simpleFinConnectionId: null, providerKey: null };

    it('prefers the label the server resolved', () => {
        expect(errorAccount({ ...base, simpleFinAccountId: 'ACT-1', accountLabel: 'Checking A' })).toBe('Checking A');
    });

    it('falls back to the feed\'s id, unless the message already carries it', () => {
        expect(errorAccount({ ...base, simpleFinAccountId: 'ACT-1', accountLabel: null })).toBe('ACT-1');
        expect(errorAccount({ ...base, message: 'Account ACT-1 failed.', simpleFinAccountId: 'ACT-1', accountLabel: null })).toBeNull();
    });

    it('is null for an error about no account', () => {
        expect(errorAccount({ ...base, simpleFinAccountId: null, accountLabel: null })).toBeNull();
    });
});

describe('promotionFigure', () => {
    it('prints at the currency\'s own places, and as stored with no symbol when there is no currency', () => {
        expect(promotionFigure(12.5, 'USD')).toBe(formatCurrency(12.5, 'USD'));
        expect(promotionFigure(12.5, 'USD')).toContain('12.50');
        expect(promotionFigure(1235, 'JPY')).toBe(formatCurrency(1235, 'JPY'));
        expect(promotionFigure(1235, 'JPY')).not.toContain('.');
        expect(promotionFigure(12.5, null)).toBe('12.5');
    });
});

describe('runDetailModel', () => {
    it('reads a failed run\'s message as the failure', () => {
        const m = runDetailModel(detail({ status: 'failed', errorMessage: 'The run stopped.' }));
        expect(m.failure).toBe('The run stopped.');
        expect(m.empty).toBe(false);
    });

    it('says what a needs-reauth run means when it records no message of its own', () => {
        const m = runDetailModel(detail({ status: 'needs_reauth' }));
        expect(m.failure).toBe(NEEDS_REAUTH_LINE);
        expect(NEEDS_REAUTH_LINE).toBe(
            "The bank refused this connection's stored access, so nothing was pulled. Re-connect it in Settings → Bank feeds.",
        );
    });

    it('counts a cleared charge whose amount did not move, and lists the ones that did', () => {
        const m = runDetailModel(detail({
            promotions: [
                { headerId: 'h1', wasAmount: 10, becameAmount: 10, promotedAt: '', currencyCode: 'USD' },
                { headerId: 'h2', wasAmount: 10, becameAmount: 12.34, promotedAt: '', currencyCode: 'USD' },
            ],
        }));
        expect(m.sameAmount).toBe(1);
        expect(m.changed.map((p) => p.headerId)).toEqual(['h2']);
        expect(m.empty).toBe(false);
    });

    it('is empty when nothing was recorded', () => {
        const m = runDetailModel(detail());
        expect(m.empty).toBe(true);
        expect(m.failure).toBeNull();
        expect(m.groups).toEqual([]);
    });
});
