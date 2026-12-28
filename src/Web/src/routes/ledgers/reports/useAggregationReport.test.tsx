import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, waitFor } from '@testing-library/react';

import { problem, stubFetch, type StubbedCall } from '@/lib/annotations/fetchStub';
import type { ReportResult, ReportRow } from '@/types/report';

import { ALL_GROUPS } from './chartSeries';
import type { DrillTarget } from './reportDrill';
import { mountReportHook } from './reportHookTestKit';
import { ACCOUNTS, DINING, LEDGER, READER } from './reportLinesTestFixtures';
import { groupTotal } from './reportTestFixtures';
import { useAggregationReport } from './useAggregationReport';

// The Income and Expenses report's view model, which the desktop view and the phone's will both
// draw: the spec and the two requests it makes (a table's own, a chart's cut), the read, the rows
// and periods, the figure whose transactions are open and the table's CSV. The server mocked at
// fetch. Every name and figure is invented.

afterEach(() => {
    vi.unstubAllGlobals();
});

const cell = (period: string, amount: number, over: Partial<ReportRow> = {}): ReportRow => ({
    period, groupId: DINING, groupName: 'Dining', groupPath: ['Dining'], parentId: null, amount, currencyCode: 'USD', ...over,
});
const SUMMARY: ReportResult = {
    rows: [cell('2026-Q2', 50), cell('2026-Q3', 61.75)], total: 111.75,
    fromUtc: '2026-01-01T00:00:00Z', toUtc: '2026-11-26T00:00:00Z',
    periodTotals: [{ period: '2026-Q2', amount: 50 }, { period: '2026-Q3', amount: 61.75 }],
    groupTotals: [groupTotal({ groupId: DINING, groupName: 'Dining', amount: 111.75, average: 55.88, percent: 100 })],
    currencyCode: 'USD', periodCount: 2, averageTotal: 55.88, previous: null,
};
const CHARTED: ReportResult = { ...SUMMARY, rows: SUMMARY.rows.map((r) => ({ ...r, drawn: true })) };

const YTD = 'measure=Spending&groupBy=Category&bucket=Quarter&dateMode=Sliding&windowCount=1&windowUnit=Year&windowAlign=true';
const TARGET: DrillTarget = {
    group: { by: 'group', groupId: DINING }, name: { parents: [], leaf: 'Dining' },
    period: '2026-Q3', window: 'current', amount: 61.75, currencyCode: 'USD',
};

function serve(summary: (call: StubbedCall) => unknown = (c) => (c.search.has('topN') ? CHARTED : SUMMARY)) {
    return stubFetch()
        .on('GET', /^\/api\/ledgers$/, [{ id: LEDGER, name: 'Household A', role: 'owner', currencyCode: 'USD' }])
        .on('GET', /^\/api\/auth\/me$/, READER)
        .on('GET', /\/accounts$/, ACCOUNTS)
        .on('GET', /\/tags$/, [])
        .on('GET', /\/reports\/summary$/, summary);
}

const mount = (search = YTD) => mountReportHook(() => useAggregationReport(), { search });
const summaries = (stub: ReturnType<typeof stubFetch>) => stub.callsTo('GET', /\/reports\/summary$/);

describe('useAggregationReport: what it reads', () => {
    it('asks a table for the spec\'s own cut and nothing cut for a chart\'s every group, flat and uncompared', async () => {
        const stub = serve();
        const table = await mount(`${YTD}&rollup=true&compare=PreviousYear`);
        await waitFor(() => expect(table.current().result).toBeDefined());
        const [tableCall] = summaries(stub);
        expect(tableCall!.search.has('topN')).toBe(false);
        expect(tableCall!.search.get('rollup')).toBe('true');
        expect(tableCall!.search.get('compare')).toBe('PreviousYear');

        const chart = await mount(`${YTD}&view=chart&rollup=true&compare=PreviousYear`);
        await waitFor(() => expect(chart.current().result).toBeDefined());
        const chartCall = summaries(stub).find((c) => c.search.has('topN'))!;
        expect(chartCall.search.get('topN')).toBe(String(ALL_GROUPS));
        expect(chartCall.search.get('rollup')).not.toBe('true');
        expect(chartCall.search.has('compare')).toBe(false);
    });

    it('is running until the answer arrives, then holds the rows, the periods and the currency', async () => {
        serve();
        const mounted = await mount();

        expect(mounted.current().running).toBe(true);
        expect(mounted.current().currency).toBeNull();
        await waitFor(() => expect(mounted.current().running).toBe(false));
        expect(mounted.current().currency).toBe('USD');
        expect(mounted.current().rows.map((r) => r.name)).toEqual(['Dining']);
        expect(mounted.current().periods).toEqual(expect.arrayContaining(['2026-Q2', '2026-Q3']));
        expect(mounted.current().title).toBe('Income and Expenses');
    });

    it('draws a chart from the rows the server marked drawn, once its colours are known', async () => {
        serve();
        const mounted = await mount(`${YTD}&view=chart`);

        await waitFor(() => expect(mounted.current().running).toBe(false));
        expect(mounted.current().chart).toBe(true);
        expect(mounted.current().chartRows.length).toBeGreaterThan(0);
        expect(mounted.current().systemIds).not.toBeNull();
    });

    it('says a filter on only what no longer exists', async () => {
        serve();
        const mounted = await mount(`${YTD}&accountIds=acct-missing`);

        await waitFor(() => expect(mounted.current().gone).toBe(
            'Nothing matches: the account this report is filtered on no longer exists.',
        ));
    });

    it('holds an empty answer as no rows, and a refused read as an error with no result', async () => {
        serve(() => ({ ...SUMMARY, rows: [], groupTotals: [], periodTotals: [], total: 0 }));
        const empty = await mount();
        await waitFor(() => expect(empty.current().result).toBeDefined());
        expect(empty.current().rows).toEqual([]);

        serve(() => problem(500, 'The report could not run.', 'boom'));
        const failed = await mount(`${YTD}&measure=Income`);
        await waitFor(() => expect(failed.current().query.isError).toBe(true));
        expect(failed.current().result).toBeUndefined();
    });
});

describe('useAggregationReport: the open figure', () => {
    it('keeps the figure open through a sort, and closes it when the request changes', async () => {
        serve();
        const mounted = await mount();
        await waitFor(() => expect(mounted.current().result).toBeDefined());

        act(() => mounted.current().openDrill(TARGET));
        expect(mounted.current().drill).toEqual(TARGET);

        // A sort is client-only: it changes no request.
        act(() => mounted.current().patch({ sortBy: 'Total', sortDir: 'desc' }));
        await waitFor(() => expect(mounted.location().search.sortBy).toBe('Total'));
        expect(mounted.current().drill).toEqual(TARGET);

        act(() => mounted.current().patch({ measure: 'Income' }));
        await waitFor(() => expect(mounted.current().drill).toBeNull());
    });

    it('lets it go for good: undoing the change does not bring back a figure nobody opened', async () => {
        serve();
        const mounted = await mount();
        await waitFor(() => expect(mounted.current().result).toBeDefined());
        act(() => mounted.current().openDrill(TARGET));

        act(() => mounted.current().patch({ measure: 'Income' }));
        await waitFor(() => expect(mounted.current().drill).toBeNull());
        act(() => mounted.current().patch({ measure: 'Spending' }));

        await waitFor(() => expect(mounted.location().search.measure).toBe('Spending'));
        expect(mounted.current().drill).toBeNull();
    });

    it('closes the figure when asked', async () => {
        serve();
        const mounted = await mount();
        await waitFor(() => expect(mounted.current().result).toBeDefined());
        act(() => mounted.current().openDrill(TARGET));

        act(() => mounted.current().closeDrill());

        expect(mounted.current().drill).toBeNull();
    });

    it('names the report a figure\'s Transactions report comes back to, never one it was itself opened from', async () => {
        serve();
        const mounted = await mount(`${YTD}&name=Report%20A`);

        expect(mounted.current().here).toMatchObject({ name: 'Report A', measure: 'Spending' });
        expect(mounted.current().here.back).toBeUndefined();
    });
});

describe('useAggregationReport: the exports', () => {
    it('builds the table\'s CSV from the table\'s own question even on a chart, where the screen holds another', async () => {
        const stub = serve();
        const mounted = await mount(`${YTD}&view=chart`);
        await waitFor(() => expect(mounted.current().result).toBeDefined());
        const table = mounted.current().exportTable!;

        const csv = await table.build();

        expect(csv).toContain('Dining');
        expect(csv).toContain('111.75');
        // The table's question has no cut: a chart's `topN` is not in it.
        expect(summaries(stub).some((c) => !c.search.has('topN'))).toBe(true);
        expect(table.fileName).toMatch(/\.csv$/);
        expect(table.fileName).toContain('Income and Expenses');
    });

    it('offers no table to export before there is an answer, and always the transactions behind it', async () => {
        serve(() => new Promise(() => undefined));
        const mounted = await mount();

        expect(mounted.current().exportTable).toBeUndefined();
        expect(mounted.current().exportTransactions.spec).toBe(mounted.current().spec);
        expect(mounted.current().exportTransactions.fileName).toMatch(/transactions\.csv$/);
        expect(mounted.current().exportQuestion).toContain('measure=Spending');
    });
});
