import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, waitFor } from '@testing-library/react';

import { problem, stubFetch } from '@/lib/annotations/fetchStub';
import type { SavedReport } from '@/types/report';

import {
    REPORT_CATALOG_PATH, REPORT_OTHER, REPORT_OWNER, mountReportHook, savedReportFixture,
} from './reportHookTestKit';
import { useReportsCatalog } from './useReportsCatalog';

// The Reports page's reads and its delete, shared by the desktop page and the phone catalog: the
// saved reports with the words their cards use, who may change which, and a delete that asks first.
// The server mocked at fetch. Every name is invented.

afterEach(() => {
    vi.unstubAllGlobals();
});

function serve(reports: SavedReport[], reader = REPORT_OWNER, onDelete?: () => unknown) {
    return stubFetch()
        .on('GET', /^\/api\/ledgers$/, [{ id: 'ledger-1', name: 'Household A', role: 'owner', currencyCode: 'USD' }])
        .on('GET', /^\/api\/auth\/me$/, reader)
        .on('GET', /\/reports\/saved$/, () => reports)
        .on('GET', /\/reports\/pins$/, [])
        .on('GET', /\/accounts$/, [])
        .on('GET', /\/tags$/, [])
        .on('GET', /\/securities$/, [])
        .on('DELETE', /\/reports\/saved\/[^/]+$/, onDelete ?? (() => undefined));
}

const mount = () => mountReportHook(() => useReportsCatalog(), { path: REPORT_CATALOG_PATH });

describe('useReportsCatalog: the reads', () => {
    it('lists the saved reports with each spec as its own report reads it, and names the ledger', async () => {
        serve([savedReportFixture(), savedReportFixture({ id: 'rep-2', name: 'Report B', spec: { kind: 'balances' } as SavedReport['spec'] })]);
        const mounted = await mount();

        await waitFor(() => expect(mounted.current().saved).toHaveLength(2));
        expect(mounted.current().specs[0]).toMatchObject({ measure: 'Spending', groupBy: 'Category', view: 'table' });
        expect(mounted.current().specs[1]).toMatchObject({ kind: 'balances', grouping: 'Type', asOf: 'Today' });
        await waitFor(() => expect(mounted.current().ledger?.name).toBe('Household A'));
    });

    it('is pending until the list is read, and says a list that could not be read', async () => {
        stubFetch()
            .on('GET', /^\/api\/ledgers$/, [])
            .on('GET', /^\/api\/auth\/me$/, REPORT_OWNER)
            .on('GET', /\/reports\/saved$/, problem(500, 'Could not read.', 'boom'));
        const mounted = await mount();

        expect(mounted.current().savedQuery.isPending).toBe(true);
        await waitFor(() => expect(mounted.current().savedQuery.isError).toBe(true));
        expect(mounted.current().saved).toEqual([]);
    });

    it('reads the tags a card names only when a saved spec filters on one', async () => {
        const stub = serve([savedReportFixture()]);
        const none = await mount();
        await waitFor(() => expect(none.current().saved).toHaveLength(1));
        expect(stub.callsTo('GET', /\/tags$/)).toHaveLength(0);

        const filtered = serve([savedReportFixture({ spec: { measure: 'Spending', groupBy: 'Category', bucket: 'Month', tagIds: ['tag-a'] } as unknown as SavedReport['spec'] })]);
        const withTag = await mount();
        await waitFor(() => expect(filtered.callsTo('GET', /\/tags$/)).toHaveLength(1));
        expect(withTag.current().saved).toHaveLength(1);
    });

    it('lets only the owner change a report: nobody until the reader is known, and not a report someone else wrote', async () => {
        serve([savedReportFixture(), savedReportFixture({ id: 'rep-2', ownerUserId: REPORT_OTHER.id, ownerName: REPORT_OTHER.displayName })]);
        const mounted = await mount();

        await waitFor(() => expect(mounted.current().readerId).toBe(REPORT_OWNER.id));
        expect(mounted.current().isMine(mounted.current().saved[0]!)).toBe(true);
        expect(mounted.current().isMine(mounted.current().saved[1]!)).toBe(false);
    });
});

describe('useReportsCatalog: delete', () => {
    it('asks first, and deletes nothing until confirmed', async () => {
        const stub = serve([savedReportFixture()]);
        const mounted = await mount();
        await waitFor(() => expect(mounted.current().saved).toHaveLength(1));

        act(() => mounted.current().askDelete(mounted.current().saved[0]!));

        expect(mounted.current().pendingDelete?.id).toBe('rep-1');
        expect(stub.callsTo('DELETE', /\/reports\/saved\/rep-1$/)).toHaveLength(0);
        act(() => mounted.current().cancelDelete());
        expect(mounted.current().pendingDelete).toBeNull();
    });

    it('deletes the report asked about, reads the saved reports and the pins again, and closes the confirm', async () => {
        const reports = [savedReportFixture()];
        const stub = serve(reports, REPORT_OWNER, () => { reports.splice(0); });
        const mounted = await mount();
        await waitFor(() => expect(mounted.current().saved).toHaveLength(1));
        act(() => mounted.current().askDelete(mounted.current().saved[0]!));
        // The rail's pins carry each saved report's name and spec: they must be read again.
        mounted.queryClient.setQueryData(['report-pins', 'ledger-1'], []);
        const readsBefore = stub.callsTo('GET', /\/reports\/saved$/).length;

        act(() => mounted.current().confirmDelete());

        await waitFor(() => expect(mounted.current().pendingDelete).toBeNull());
        expect(stub.callsTo('DELETE', /\/reports\/saved\/rep-1$/)).toHaveLength(1);
        expect(mounted.queryClient.getQueryState(['report-pins', 'ledger-1'])?.isInvalidated).toBe(true);
        await waitFor(() => expect(stub.callsTo('GET', /\/reports\/saved$/).length).toBeGreaterThan(readsBefore));
        await waitFor(() => expect(mounted.current().saved).toHaveLength(0));
    });

    it('stays open on a refusal and says it, and a later ask starts without it', async () => {
        serve([savedReportFixture()], REPORT_OWNER, () => problem(404, 'That report is gone.', 'not-found'));
        const mounted = await mount();
        await waitFor(() => expect(mounted.current().saved).toHaveLength(1));
        act(() => mounted.current().askDelete(mounted.current().saved[0]!));

        act(() => mounted.current().confirmDelete());

        await waitFor(() => expect(mounted.current().deleteError).toBe('That report is gone.'));
        expect(mounted.current().pendingDelete?.id).toBe('rep-1');
        act(() => mounted.current().cancelDelete());
        act(() => mounted.current().askDelete(mounted.current().saved[0]!));
        await waitFor(() => expect(mounted.current().deleteError).toBeNull());
    });

    it('says a shared report is shared before it is deleted', async () => {
        serve([savedReportFixture({ visibility: 'ledger' })]);
        const mounted = await mount();
        await waitFor(() => expect(mounted.current().saved).toHaveLength(1));

        act(() => mounted.current().askDelete(mounted.current().saved[0]!));

        expect(mounted.current().deleteBody).toBe(
            '"Report A" is shared — deleting it removes it for everyone on this ledger. The transactions it reports on are untouched.',
        );
    });

    it('says a private report goes alone', async () => {
        serve([savedReportFixture()]);
        const mounted = await mount();
        await waitFor(() => expect(mounted.current().saved).toHaveLength(1));

        act(() => mounted.current().askDelete(mounted.current().saved[0]!));

        expect(mounted.current().deleteBody).toBe('"Report A" will be removed. The transactions it reports on are untouched.');
    });
});
