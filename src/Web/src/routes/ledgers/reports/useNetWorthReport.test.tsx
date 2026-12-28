import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, waitFor } from '@testing-library/react';

import { stubFetch } from '@/lib/annotations/fetchStub';

import { mountReportHook } from './reportHookTestKit';
import { ACCOUNTS, LEDGER, READER } from './reportLinesTestFixtures';
import { netWorthHistory, point, YTD_POINTS } from './netWorth/netWorthTestFixtures';
import { useNetWorthReport } from './useNetWorthReport';

// The Net worth report's view model, which the desktop view and the phone's will both draw: the
// history's read (only for a range with a start), the point whose balances are open, and the notes
// under the figures. The server mocked at fetch. Every name and figure is invented.

afterEach(() => {
    vi.unstubAllGlobals();
});

const SEARCH = 'kind=net-worth&dateMode=Sliding&windowCount=12&windowUnit=Month&windowAlign=true';

function serve(history = netWorthHistory()) {
    return stubFetch()
        .on('GET', /^\/api\/ledgers$/, [{ id: LEDGER, name: 'Household A', role: 'owner', currencyCode: 'USD' }])
        .on('GET', /^\/api\/auth\/me$/, READER)
        .on('GET', /\/accounts$/, ACCOUNTS)
        .on('GET', /\/reports\/net-worth-history$/, history);
}

const mount = (search = SEARCH) => mountReportHook(() => useNetWorthReport(), { search });

describe('useNetWorthReport', () => {
    it('reads the history of a range with a start, and holds its points, currency and the first change\'s note', async () => {
        const stub = serve();
        const mounted = await mount();

        expect(mounted.current().running).toBe(true);
        await waitFor(() => expect(mounted.current().running).toBe(false));
        expect(stub.callsTo('GET', /\/net-worth-history$/)).toHaveLength(1);
        expect(mounted.current().points).toHaveLength(YTD_POINTS.length);
        expect(mounted.current().result?.currencyCode).toBe('USD');
        expect(mounted.current().title).toBe('Net worth');
        expect(mounted.current().bucket).toBe('Month');
        expect(mounted.current().changeNote).toMatch(/is against 2025-12-31, when net worth was/);
    });

    it('asks nothing of a range with no start, which the server refuses, and is not running', async () => {
        const stub = serve();
        const mounted = await mount('kind=net-worth&dateMode=Static&to=2026-10-31');

        expect(mounted.current().hasStart).toBe(false);
        expect(mounted.current().running).toBe(false);
        await waitFor(() => expect(mounted.queryClient.isFetching()).toBe(0));
        expect(stub.callsTo('GET', /\/net-worth-history$/)).toHaveLength(0);
        expect(mounted.current().exportTable).toBeUndefined();
    });

    it('has no first-change note on a chart', async () => {
        serve();
        const mounted = await mount(`${SEARCH}&view=chart`);

        await waitFor(() => expect(mounted.current().running).toBe(false));
        expect(mounted.current().chart).toBe(true);
        expect(mounted.current().changeNote).toBeNull();
    });

    it('lists each missing rate once, however many points need it, and the points valued at cost', async () => {
        const missing = { fromCurrency: 'EUR', toCurrency: 'USD', date: '2026-03-31', reason: 'rate_unavailable' as const };
        serve(netWorthHistory({
            points: [
                point('2026-02-28', null, null, null, null, { rateUnavailable: [missing] }),
                point('2026-03-31', null, null, null, null, { rateUnavailable: [missing, { ...missing, date: '2026-04-01' }] }),
                point('2026-04-30', 1, -1, 0, 0, { unpricedSecurityCount: 2 }),
                point('2026-05-31', 1, -1, 0, 0, { unpricedSecurityCount: 3, noHistory: true }),
            ],
        }));
        const mounted = await mount();

        await waitFor(() => expect(mounted.current().running).toBe(false));
        expect(mounted.current().missing).toEqual([missing, { ...missing, date: '2026-04-01' }]);
        // A point before the ledger began is not "valued at cost".
        expect(mounted.current().unpriced.map((p) => p.unpricedSecurityCount)).toEqual([2]);
    });

    it('says a filter on only what no longer exists', async () => {
        serve();
        const mounted = await mount(`${SEARCH}&accountIds=acct-missing`);

        await waitFor(() => expect(mounted.current().gone).toBe(
            'Nothing matches: the account this report is filtered on no longer exists.',
        ));
    });
});

describe('useNetWorthReport: the open point', () => {
    it('belongs to the question that drew it: a change of period closes it, Table or Chart keeps it', async () => {
        serve();
        const mounted = await mount();
        await waitFor(() => expect(mounted.current().result).toBeDefined());

        act(() => mounted.current().openDrill('2026-10-31'));
        expect(mounted.current().drilled).toBe('2026-10-31');

        act(() => mounted.current().patch({ view: 'chart' }));
        await waitFor(() => expect(mounted.location().search.view).toBe('chart'));
        expect(mounted.current().drilled).toBe('2026-10-31');

        act(() => mounted.current().patch({ bucket: 'Quarter' }));
        await waitFor(() => expect(mounted.current().drilled).toBeNull());
    });

    it('closes when asked', async () => {
        serve();
        const mounted = await mount();
        await waitFor(() => expect(mounted.current().result).toBeDefined());
        act(() => mounted.current().openDrill('2026-10-31'));

        act(() => mounted.current().closeDrill());

        expect(mounted.current().drilled).toBeNull();
    });
});

describe('useNetWorthReport: the export', () => {
    it('builds the table as CSV from the answer to the question on screen', async () => {
        const stub = serve();
        const mounted = await mount();
        await waitFor(() => expect(mounted.current().result).toBeDefined());
        const table = mounted.current().exportTable!;

        const csv = await table.build();

        // Read from what is cached for the question: no second request.
        expect(stub.callsTo('GET', /\/net-worth-history$/)).toHaveLength(1);
        expect(csv).toContain('327392.3');
        expect(table.fileName).toContain('Net worth');
        expect(table.fileName).toMatch(/\.csv$/);
        expect(mounted.current().exportQuestion).toBe(mounted.current().requestKey);
    });
});
