import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, waitFor } from '@testing-library/react';

import { stubFetch, type StubbedCall } from '@/lib/annotations/fetchStub';
import type { AccountSummary } from '@/lib/types';
import type { ReportResult } from '@/types/report';

import { ACCOUNTS, CARD_B, DINING, line, page } from './reportLinesTestFixtures';
import { mountReportHook } from './reportHookTestKit';
import type { DrillTarget } from './reportDrill';
import { countLabel, useDrillLines } from './useDrillLines';
import { useReportSpec } from './useReportSpec';

// A figure's transactions, read with the request that drew it, as the desktop panel and the phone
// sheet both show them: the title and count, the server's own figure, Load more, Export CSV and
// "Open as Transactions report". The server mocked at fetch. Every name and figure is invented.

afterEach(() => {
    vi.unstubAllGlobals();
});

const RESULT = {
    rows: [], total: 111.75, fromUtc: '2026-01-01T00:00:00Z', toUtc: '2026-11-26T00:00:00Z', periodTotals: [], groupTotals: [],
    currencyCode: 'USD', periodCount: 4, averageTotal: 27.94, previous: null,
} as unknown as ReportResult;

const TARGET: DrillTarget = {
    group: { by: 'group', groupId: DINING },
    name: { parents: [], leaf: 'Dining' },
    period: '2026-Q3', window: 'current', amount: 61.75, currencyCode: 'USD',
};

const DINING_LINES = [
    line({ accountId: CARD_B, accountName: 'Card B', payee: 'Payee A', amount: 18.4, convertedAmount: 18.4 }),
    line({ accountId: CARD_B, accountName: 'Card B', payee: 'Payee C', amount: 43.35, convertedAmount: 43.35 }),
];

const YTD = 'measure=Spending&groupBy=Category&bucket=Quarter&dateMode=Sliding&windowCount=1&windowUnit=Year&windowAlign=true';

function mount(opts: { target?: DrillTarget; accounts?: readonly AccountSummary[]; reportName?: string } = {}) {
    return mountReportHook(() => {
        const s = useReportSpec(undefined, 'Income and Expenses');
        return useDrillLines({
            ledgerId: s.ledgerId, request: s.spec, target: opts.target ?? TARGET, result: RESULT,
            names: { accounts: opts.accounts ?? ACCOUNTS }, accounts: opts.accounts ?? ACCOUNTS, back: { ...s.search, back: undefined },
            reportName: opts.reportName ?? 'Report A',
        });
    }, { search: YTD });
}

const linesOf = (stub: ReturnType<typeof stubFetch>) => stub.callsTo('GET', /\/reports\/lines$/);

describe('useDrillLines', () => {
    it('reads the figure\'s lines with the request that drew it, and the group, period and window it names', async () => {
        const stub = stubFetch().on('GET', /\/reports\/lines$/, page(DINING_LINES, { total: 61.75 }));
        const mounted = await mount();

        await waitFor(() => expect(mounted.current().first).toBeDefined());
        const [call] = linesOf(stub);
        expect(call!.search.get('groupBy')).toBe('Category');
        expect(call!.search.get('drillGroupId')).toBe(DINING);
        expect(call!.search.get('drillPeriod')).toBe('2026-Q3');
        expect(mounted.current().lines).toHaveLength(2);
    });

    it('titles the panel with what was clicked and when, and counts the lines as they arrive', async () => {
        stubFetch().on('GET', /\/reports\/lines$/, page(DINING_LINES, { total: 61.75 }));
        const mounted = await mount();

        expect(mounted.current().title).toBe('Dining · 2026-Q3');
        expect(mounted.current().status).toBe('Loading…');
        await waitFor(() => expect(mounted.current().status).toBe('2 transactions'));
        expect(mounted.current().shown).toBe('Showing all 2');
    });

    it('says the whole range for a figure with no period, and the compared window by its dates', async () => {
        stubFetch().on('GET', /\/reports\/lines$/, page([]));
        const whole = await mount({ target: { ...TARGET, period: null } });
        expect(whole.current().when).toMatch(/\S/);
        expect(whole.current().when).not.toBe('2026-Q3');

        const previous = await mount({ target: { ...TARGET, period: null, window: 'previous' } });
        expect(previous.current().when).toBe('Previous');
    });

    it('prints the cell\'s own figure until the lines arrive, then the server\'s', async () => {
        stubFetch().on('GET', /\/reports\/lines$/, page(DINING_LINES, { total: 62 }));
        const mounted = await mount();

        expect(mounted.current().figure).toEqual({ kind: 'amount', text: '$61.75' });
        await waitFor(() => expect(mounted.current().figure).toEqual({ kind: 'amount', text: '$62.00' }));
    });

    it('withholds a figure the server could not convert, naming the missing rate', async () => {
        const missing = [{ fromCurrency: 'EUR', toCurrency: 'USD', date: '2026-09-27', reason: 'rate_unavailable' as const }];
        stubFetch().on('GET', /\/reports\/lines$/, page(DINING_LINES, { total: null, rateUnavailable: missing }));
        const mounted = await mount();

        await waitFor(() => expect(mounted.current().figure).toEqual({ kind: 'withheld', missing }));
    });

    it('pages a hundred at a time: Load more reads the next page and the footer says how many are shown', async () => {
        const stub = stubFetch().on('GET', /\/reports\/lines$/, (call: StubbedCall) => (call.search.get('offset') === '0'
            ? page([DINING_LINES[0]!], { count: 2, total: 61.75, hasMore: true, offset: 0, limit: 1 })
            : page([DINING_LINES[1]!], { count: 2, total: 61.75, hasMore: false, offset: 1, limit: 1 })));
        const mounted = await mount();

        await waitFor(() => expect(mounted.current().shown).toBe('Showing 1 of 2'));
        expect(mounted.current().linesQuery.hasNextPage).toBe(true);
        await act(async () => { await mounted.current().linesQuery.fetchNextPage(); });

        await waitFor(() => expect(mounted.current().shown).toBe('Showing all 2'));
        expect(linesOf(stub)).toHaveLength(2);
        expect(mounted.current().lines).toHaveLength(2);
    });

    it('offers "Open as Transactions report" once the lines are in, and not while they are', async () => {
        stubFetch().on('GET', /\/reports\/lines$/, page(DINING_LINES, { total: 61.75 }));
        const mounted = await mount();

        expect(mounted.current().openAs).toBeNull();
        await waitFor(() => expect(mounted.current().openAs).not.toBeNull());
        expect(mounted.current().openAs).toMatchObject({ kind: 'transactions' });
        expect(mounted.current().openAs?.name).toBe('Dining · 2026-Q3');
    });

    it('exports the figure\'s transactions as the server writes them, named for the report and the figure', async () => {
        const stub = stubFetch()
            .on('GET', /\/reports\/lines$/, page(DINING_LINES, { total: 61.75 }))
            .on('GET', /\/reports\/lines\.csv$/, 'Posted date\r\n');
        URL.createObjectURL = () => 'blob:1';
        URL.revokeObjectURL = () => undefined;
        const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
        const mounted = await mount();
        await waitFor(() => expect(mounted.current().first).toBeDefined());

        await act(async () => { await mounted.current().exportCsv(); });

        const [call] = stub.callsTo('GET', /\/reports\/lines\.csv$/);
        expect(call!.search.get('filename')).toBe('Report A Dining 2026-Q3 transactions.csv');
        expect(click).toHaveBeenCalledTimes(1);
        expect(mounted.current().exporting).toBe(false);
        expect(mounted.current().exportError).toBeNull();
    });
});

describe('countLabel', () => {
    it('says transactions, or lines for a figure counted once per tag, and a singular for one', () => {
        expect(countLabel(1, false)).toBe('1 transaction');
        expect(countLabel(1042, false)).toBe('1,042 transactions');
        expect(countLabel(2, true)).toBe('2 lines');
        expect(countLabel(1, true)).toBe('1 line');
    });
});
