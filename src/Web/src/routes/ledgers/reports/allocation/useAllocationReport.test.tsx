import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, waitFor } from '@testing-library/react';

import type { AllocationResult } from '@/lib/types/portfolio';

import { accountOf, mountKindHook } from '../kindHookHarness';
import { VIEW_OPTIONS } from '../reportControlLabels';
import { exportFileName } from '../reportExport';
import { allocationByClass, allocationBySecurity, bucket, US_TOTAL } from './allocationTestFixtures';
import { allocationTableCsv, bucketKey } from './allocationModel';
import { useAllocationReport } from './useAllocationReport';

// The Asset allocation report's page model (ADR-0118 D7): the spec the URL holds, the
// ranked buckets, the bucket whose holdings are open, and the table as CSV. The server is
// mocked at fetch with the server's wire shapes; every name and figure is invented. The
// report reads and writes no money: the figures are the server's, passed through.
// Today is 2026-11-28.

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 10, 28, 15, 0, 0));
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    cleanup();
});

const ACCOUNTS = [accountOf({ id: 'acct-brokerage', name: 'Brokerage', accountType: 'investment' })];
const BY_CLASS = 'kind=allocation&asOf=EndOfLastMonth&grouping=AssetClass&view=chart';

function open(search = BY_CLASS, answer: AllocationResult = allocationByClass()) {
    return mountKindHook(useAllocationReport, search, {
        accounts: ACCOUNTS,
        routes: (stub) => {
            stub.on('GET', /\/securities$/, []);
            stub.on('GET', /\/reports\/allocation$/, answer);
        },
    });
}
const settled = async (m: ReturnType<typeof open>) => {
    await waitFor(() => expect(m.current().result).toBeDefined());
    await waitFor(() => expect(m.current().running).toBe(false));
};

describe('useAllocationReport: what it asks', () => {
    it('reads the spec from the URL: the as-of, the grouping and the view', async () => {
        const m = open();
        await settled(m);
        const asked = m.stub.callsTo('GET', /\/reports\/allocation$/).at(-1)!.search;
        expect(asked.get('asOf')).toBe('EndOfLastMonth');
        expect(asked.get('grouping')).toBe('AssetClass');
        expect(asked.get('today')).toBe('2026-11-28');
        expect(m.current().grouping).toBe('AssetClass');
        expect(m.current().chart).toBe(true);
        expect(m.current().title).toBe('Asset allocation');
    });

    it('is the table when the URL says table, and offers Table and Chart in that order', async () => {
        const m = open('kind=allocation&grouping=AssetClass&view=table');
        await settled(m);
        expect(m.current().chart).toBe(false);
        expect(VIEW_OPTIONS.map((o) => o.value)).toEqual(['table', 'chart']);
    });

    it('says the day it values: the spec\'s as of today before it answers, the server\'s holdings day after', async () => {
        const m = open();
        await settled(m);
        expect(m.current().asOfDay).toBe('2026-10-31');
        expect(m.current().holdingsAsOf).toBe('2026-10-31');
    });
});

describe('useAllocationReport: a control', () => {
    it('writes the patch into the URL under its kind and replaces the history entry', async () => {
        const m = open();
        await settled(m);
        const entries = m.router.history.length;
        act(() => m.current().patch({ grouping: 'Security' }));
        await waitFor(() => expect(m.router.state.location.search).toMatchObject({ kind: 'allocation', grouping: 'Security', asOf: 'EndOfLastMonth' }));
        expect(m.router.history.length).toBe(entries);
    });

    it('lists the buckets in the server\'s order, never re-sorted', async () => {
        const m = open(BY_CLASS, allocationByClass({ buckets: [bucket('cash', 3_412.5, 2.3), bucket('equity', 106_321.8, 71.5)] }));
        await settled(m);
        expect(m.current().rows.map((r) => r.bucket)).toEqual(['cash', 'equity']);
    });
});

describe('useAllocationReport: the holdings drill', () => {
    it('opens a bucket, names it by its key, and closes', async () => {
        const m = open();
        await settled(m);
        const row = m.current().rows[0]!;
        act(() => m.current().openDrill(row));
        expect(m.current().drilled).toBe(row);
        expect(m.current().drilledKey).toBe(bucketKey(row));
        act(() => m.current().closeDrill());
        expect(m.current().drilled).toBeNull();
        expect(m.current().drilledKey).toBeNull();
    });

    it('keeps the bucket open across Table and Chart, and closes it when the question changes', async () => {
        const m = open(BY_CLASS, allocationBySecurity());
        await settled(m);
        act(() => m.current().openDrill(m.current().rows[0]!));
        expect(m.current().drilledKey).toBe(US_TOTAL);
        expect(m.current().drilled).not.toBeNull();
        act(() => m.current().patch({ view: 'table' }));
        await waitFor(() => expect(m.current().chart).toBe(false));
        expect(m.current().drilled).not.toBeNull();
        act(() => m.current().patch({ asOf: 'EndOfLastYear' }));
        await waitFor(() => expect(m.current().drilled).toBeNull());
    });
});

describe('useAllocationReport: what the body says', () => {
    it('is empty with the desktop\'s sentence when nothing was held', async () => {
        const m = open(BY_CLASS, allocationByClass({ buckets: [] }));
        await settled(m);
        expect(m.current().empty).toBe(true);
        expect(m.current().emptyText).toBe('Nothing was held on 2026-10-31.');
    });

    it('is not empty with buckets held', async () => {
        const m = open();
        await settled(m);
        expect(m.current().empty).toBe(false);
    });

    it('says a filter on accounts the ledger no longer has before it says nothing was held', async () => {
        const m = open('kind=allocation&accountIds=acct-gone', allocationByClass({ buckets: [] }));
        await settled(m);
        await waitFor(() => expect(m.current().emptyText)
            .toBe('Nothing matches: the account this report is filtered on no longer exists.'));
    });
});

describe('useAllocationReport: the table as CSV', () => {
    it('is built from the answer already read, with the as-of day in its name, and asks for nothing more', async () => {
        const m = open();
        await settled(m);
        const asks = m.stub.callsTo('GET', /\/reports\/allocation$/).length;
        expect(m.current().csv.fileName).toBe(exportFileName('Asset allocation', '2026-10-31'));
        expect(await m.current().csv.build()).toBe(allocationTableCsv(allocationByClass(), 'AssetClass'));
        expect(m.stub.callsTo('GET', /\/reports\/allocation$/)).toHaveLength(asks);
    });
});
