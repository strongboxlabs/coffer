import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { stubFetch, problem, type FetchStub } from '@/lib/annotations/fetchStub';
import type { RegisterEntry, VersionedSelectionRequest } from '@/lib/types';

import {
    ApiError,
    approveInvestmentTransaction,
    approveTransaction,
    bulkApproveTransactions,
    bulkDeleteTransactions,
    bulkEditTransactions,
    bulkMoveToAccount,
    bulkSetReconStatus,
    bulkUnhideTransactions,
    deleteInvestmentTransaction,
    deleteTransaction,
    mergeInvestmentTransaction,
    mergeTransaction,
    patchInvestmentTransaction,
    patchTransaction,
    setReconStatus,
} from '@/lib/api';
import {
    bulkConflictWords,
    versionOfHeader,
    versionsOfHeaders,
    windowVersionOfHeader,
    withHeaderVersions,
} from './transactionVersion';

/**
 * FU-100 on the wire, mocked at `fetch`: which writes name a version, where, and which
 * do not. A write that quietly stopped sending one would defeat the check without any
 * screen noticing, so each is asserted from the request the server would receive.
 */

const LEDGER = 'led-1';
const ACCOUNT = 'acc-1';

let stub: FetchStub;
beforeEach(() => {
    stub = stubFetch();
});
afterEach(() => {
    vi.unstubAllGlobals();
});

const explicit: VersionedSelectionRequest = {
    kind: 'explicit', accountId: ACCOUNT, headerIds: ['hdr-1', 'hdr-2'],
    headerVersions: { 'hdr-1': 3, 'hdr-2': 8 },
};
const everything: VersionedSelectionRequest = {
    kind: 'all', accountId: ACCOUNT, statusFilter: 'all', selectedAt: '2026-10-02T00:00:00Z', excludeIds: [],
};

describe('single-header writes name the version they were made on', () => {
    it('a bank PATCH carries it in the body', async () => {
        stub.on('PATCH', /\/transactions\/hdr-1$/, { entries: [] });
        await patchTransaction(LEDGER, 'hdr-1', { payee: 'Corner Shop', version: 7 }, ACCOUNT);
        expect(stub.calls[0]!.body).toEqual({ payee: 'Corner Shop', version: 7 });
    });

    it('an investment PATCH carries it in the body', async () => {
        stub.on('PATCH', /\/investment-transactions\/hdr-1$/, { entries: [] });
        await patchInvestmentTransaction(LEDGER, 'hdr-1', { payee: 'Corner Shop', version: 7 }, ACCOUNT);
        expect(stub.calls[0]!.body).toEqual({ payee: 'Corner Shop', version: 7 });
    });

    it('a merge names the survivor\'s version and the edited row\'s', async () => {
        stub.on('POST', /\/transactions\/hdr-1\/merge$/, { entries: [] });
        stub.on('POST', /\/investment-transactions\/hdr-1\/merge$/, { entries: [] });
        await mergeTransaction(LEDGER, 'hdr-1', 'hdr-2', ACCOUNT, { version: 7, fromVersion: 4 });
        await mergeInvestmentTransaction(LEDGER, 'hdr-1', 'hdr-2', ACCOUNT, { version: 7, fromVersion: 4 });
        expect(stub.calls.map((c) => c.body)).toEqual([
            { fromHeaderId: 'hdr-2', fromVersion: 4, version: 7 },
            { fromHeaderId: 'hdr-2', fromVersion: 4, version: 7 },
        ]);
    });

    it('an approve sends it as If-Match', async () => {
        stub.on('POST', /\/approve$/, { entries: [] });
        await approveTransaction(LEDGER, 'hdr-1', ACCOUNT, 7);
        await approveInvestmentTransaction(LEDGER, 'hdr-1', ACCOUNT, 7);
        expect(stub.calls.map((c) => c.headers.get('If-Match'))).toEqual(['"7"', '"7"']);
    });

    it('a delete sends it as If-Match', async () => {
        stub.on('DELETE', /\/transactions\/hdr-1$/, { kind: 'hard-deleted' });
        stub.on('DELETE', /\/investment-transactions\/hdr-1$/, { kind: 'hard-deleted' });
        await deleteTransaction(LEDGER, 'hdr-1', 7);
        await deleteInvestmentTransaction(LEDGER, 'hdr-1', 7);
        expect(stub.calls.map((c) => c.headers.get('If-Match'))).toEqual(['"7"', '"7"']);
    });

    it('a recon toggle names none: it is exempt', async () => {
        stub.on('PUT', /\/recon-status$/, undefined);
        await setReconStatus(LEDGER, 'hdr-1', { accountId: ACCOUNT, status: 'cleared' });
        const call = stub.calls[0]!;
        expect(call.headers.get('If-Match')).toBeNull();
        expect(JSON.stringify(call.body)).not.toMatch(/version/i);
    });
});

describe('bulk writes name the versions of an explicit selection, and a select-all none', () => {
    const sentSelection = () => (stub.calls[0]!.body as { selection: Record<string, unknown> }).selection;

    it.each([
        ['delete', () => bulkDeleteTransactions(LEDGER, explicit), /bulk-delete$/],
        ['unhide', () => bulkUnhideTransactions(LEDGER, explicit), /bulk-unhide$/],
        ['approve', () => bulkApproveTransactions(LEDGER, explicit), /bulk-approve$/],
        ['move', () => bulkMoveToAccount(LEDGER, explicit, 'acc-2'), /bulk-move-account$/],
        ['edit', () => bulkEditTransactions(LEDGER, explicit, { field: 'memo', memo: 'note' }), /bulk-set-memo$/],
    ])('%s', async (_name, call, route) => {
        stub.on('POST', route, {});
        await call();
        expect(sentSelection()).toMatchObject({ kind: 'explicit', headerVersions: { 'hdr-1': 3, 'hdr-2': 8 } });
    });

    it.each([
        ['delete', () => bulkDeleteTransactions(LEDGER, everything), /bulk-delete$/],
        ['approve', () => bulkApproveTransactions(LEDGER, everything), /bulk-approve$/],
        ['edit', () => bulkEditTransactions(LEDGER, everything, { field: 'memo', memo: 'note' }), /bulk-set-memo$/],
    ])('a select-all %s names none', async (_name, call, route) => {
        stub.on('POST', route, {});
        await call();
        expect(sentSelection()).not.toHaveProperty('headerVersions');
    });

    it('a bulk recon status names none: it is exempt', async () => {
        stub.on('POST', /bulk-recon-status$/, { updated: 2 });
        await bulkSetReconStatus(LEDGER, everything, ACCOUNT, 'cleared');
        expect(JSON.stringify(stub.calls[0]!.body)).not.toMatch(/version/i);
    });
});

describe('versions are read off the window', () => {
    const entry = (headerId: string, version: number): RegisterEntry => ({
        kind: 'txn', groupId: null, legs: null, txn: { headerId, version } as never,
    });
    const split: RegisterEntry = {
        kind: 'group', groupId: 'g-1', txn: null,
        legs: [{ headerId: 'hdr-3', version: 5 } as never, { headerId: 'hdr-3', version: 5 } as never],
    };
    const window = [entry('hdr-1', 3), entry('hdr-2', 8), split];

    it('finds a header\'s version, a split\'s included', () => {
        expect(versionOfHeader(window, 'hdr-2')).toBe(8);
        expect(versionOfHeader(window, 'hdr-3')).toBe(5);
        expect(windowVersionOfHeader(window, 'hdr-3')).toBe(5);
        expect(windowVersionOfHeader(window, 'hdr-9')).toBeUndefined();
    });

    it('refuses to name a header the window does not show, rather than send without a version', () => {
        expect(() => versionOfHeader(window, 'hdr-9')).toThrow(/hdr-9/);
    });

    it('fills an explicit selection and leaves a select-all alone', () => {
        expect(versionsOfHeaders(window, ['hdr-1', 'hdr-3'])).toEqual({ 'hdr-1': 3, 'hdr-3': 5 });
        expect(withHeaderVersions({ kind: 'explicit', accountId: ACCOUNT, headerIds: ['hdr-1'] }, window))
            .toEqual({ kind: 'explicit', accountId: ACCOUNT, headerIds: ['hdr-1'], headerVersions: { 'hdr-1': 3 } });
        expect(withHeaderVersions(everything, window)).toBe(everything);
    });

    it('fails closed for a selected header the window does not show', () => {
        expect(() => versionsOfHeaders(window, ['hdr-1', 'hdr-9'])).toThrow(/no longer loaded/);
        // An installed app has no reload button to find, so the instruction names the app.
        expect(() => withHeaderVersions(
            { kind: 'explicit', accountId: ACCOUNT, headerIds: ['hdr-9'] }, window)).toThrow(/Reload Coffer and select them again\./);
    });
});

describe('a refused version reaches the caller whole', () => {
    it('carries the header, its current version and its current entries', async () => {
        stub.on('PATCH', /\/transactions\/hdr-1$/, problem(
            409, 'This transaction changed.', 'transaction-version-conflict',
            { headerId: 'hdr-1', currentVersion: 9, currentEntries: [{ kind: 'txn' }] },
        ));
        const error = await patchTransaction(LEDGER, 'hdr-1', { version: 7 }, ACCOUNT).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(ApiError);
        expect((error as ApiError).versionConflict).toEqual({
            headerId: 'hdr-1', currentVersion: 9, currentEntries: [{ kind: 'txn' }],
        });
    });

    it('carries a bulk refusal\'s count and ids, and words it plainly', async () => {
        stub.on('POST', /bulk-delete$/, problem(
            409, 'Rows changed.', 'bulk-version-conflict', { staleCount: 2, staleHeaderIds: ['hdr-1', 'hdr-2'] },
        ));
        const error = await bulkDeleteTransactions(LEDGER, explicit).catch((e: unknown) => e) as ApiError;
        expect(error.bulkVersionConflict).toEqual({ staleCount: 2, staleHeaderIds: ['hdr-1', 'hdr-2'], staleKeys: [] });
        expect(bulkConflictWords(error)).toBe('2 of the selected rows changed since you loaded them. Nothing was changed.');
    });
});
