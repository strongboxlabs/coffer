import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, waitFor } from '@testing-library/react';

import type { ReportResult } from '@/types/report';
import type { DrillTarget } from '../reportDrill';

import { accountOf, mountKindHook } from '../kindHookHarness';
import { VIEW_OPTIONS } from '../reportControlLabels';
import { exportFileName } from '../reportExport';
import { incomeTableCsv } from './incomeModel';
import {
    BROKERAGE,
    DIVIDENDS,
    incomeByCategoryQuarterly,
    incomeBySecurityQ3,
    RETIREMENT,
} from './incomeTestFixtures';
import { useIncomeReport } from './useIncomeReport';

// The Investment income report's page model (ADR-0118 D9): the spec the URL holds, the
// answer drawn in the aggregation's shape, the currency rules that withhold the chart,
// the figure whose lines are open, and the two CSV exports. The server is mocked at fetch
// with the server's wire shapes; every name and figure is invented. The report reads and
// writes no money: the figures are the server's, passed through. Today is 2026-11-28.

let saved: { name: string }[] = [];
beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 10, 28, 15, 0, 0));
    saved = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
        saved.push({ name: this.download });
    });
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    cleanup();
});

const YTD = 'dateMode=Sliding&windowCount=1&windowUnit=Year&windowAlign=true';
const CATALOG_INCOME = `kind=investment-income&grouping=Category&bucket=Quarter&${YTD}`;
const ACCOUNTS = [
    accountOf({ id: BROKERAGE, name: 'Brokerage', accountType: 'investment' }),
    accountOf({ id: RETIREMENT, name: 'Retirement Account', accountType: 'investment' }),
];
const TARGET = {
    group: { id: DIVIDENDS },
    name: { parts: ['Dividends'] },
    period: '2026-Q3',
    amount: 340.85,
    currencyCode: 'USD',
} as unknown as DrillTarget;

function open(search = CATALOG_INCOME, answer: ReportResult = incomeByCategoryQuarterly()) {
    return mountKindHook(useIncomeReport, search, {
        accounts: ACCOUNTS,
        routes: (stub) => {
            stub.on('GET', /\/securities$/, []);
            stub.on('GET', /\/reports\/investment-income$/, answer);
            stub.on('GET', /\/reports\/investment-income\/lines\.csv$/, () => new Response('Date\r\n', { headers: { 'Content-Type': 'text/csv' } }));
        },
    });
}
const settled = async (m: ReturnType<typeof open>) => {
    await waitFor(() => expect(m.current().result).toBeDefined());
    await waitFor(() => expect(m.current().running).toBe(false));
};

describe('useIncomeReport: what it asks', () => {
    it('reads the spec from the URL: the grouping, the period and the range', async () => {
        const m = open();
        await settled(m);
        const asked = m.stub.callsTo('GET', /\/reports\/investment-income$/).at(-1)!.search;
        expect(asked.get('grouping')).toBe('Category');
        expect(asked.get('bucket')).toBe('Quarter');
        expect(asked.get('today')).toBe('2026-11-28');
        expect(m.current().grouping).toBe('Category');
        expect(m.current().chart).toBe(false);
        expect(m.current().title).toBe('Investment income');
        expect(m.current().currency).toBe('USD');
    });

    it('groups by category, drawn as a table, when the URL says neither, and offers Table then Chart', async () => {
        const m = open(`kind=investment-income&${YTD}`);
        await settled(m);
        expect(m.current().grouping).toBe('Category');
        expect(m.current().chart).toBe(false);
        expect(VIEW_OPTIONS.map((o) => o.value)).toEqual(['table', 'chart']);
    });

    it('draws the aggregation\'s spec: no roll-up, no cap, no comparison', async () => {
        const m = open(`${CATALOG_INCOME}&rollup=true&topN=3`);
        await settled(m);
        expect(m.current().drawn.rollup).toBe(false);
        expect(m.current().drawn.topN).toBeUndefined();
        expect(m.current().drawn.compare).toBeUndefined();
    });
});

describe('useIncomeReport: the answer drawn in the aggregation\'s shape', () => {
    it('has the periods, a row per group, and the periods\' note', async () => {
        const m = open();
        await settled(m);
        expect(m.current().periods).toEqual(['2026-Q1', '2026-Q2', '2026-Q3', '2026-Q4']);
        expect(m.current().rows.map((r) => r.name)).toEqual(expect.arrayContaining(['Dividends', 'Interest']));
        expect(m.current().empty).toBe(false);
        expect(m.current().note).toBe('2026-Q4 is to date.');
    });

    it('draws the chart\'s rows for a category chart, once the ledger\'s system categories are known', async () => {
        const m = open(`${CATALOG_INCOME}&view=chart`);
        await settled(m);
        expect(m.current().chart).toBe(true);
        expect(m.current().systemIds).not.toBeNull();
        expect(m.current().chartWithheld).toBe(false);
        expect(m.current().chartRows.length).toBeGreaterThan(0);
    });

    it('withholds the chart for rows in several currencies, and for a figure with no rate', async () => {
        const base = incomeByCategoryQuarterly();
        const eur = open(`${CATALOG_INCOME}&view=chart`, { ...base, rows: [{ ...base.rows[0]!, currencyCode: 'EUR' }, ...base.rows.slice(1)] });
        await settled(eur);
        expect(eur.current().crossCurrency).toEqual(['EUR', 'USD']);
        expect(eur.current().chartWithheld).toBe(true);
        expect(eur.current().chartRows).toEqual([]);
        cleanup();
        const rate = { fromCurrency: 'EUR', toCurrency: 'USD', date: '2026-10-31', reason: 'rate_unavailable' as const };
        const norate = open(`${CATALOG_INCOME}&view=chart`, { ...base, rateUnavailable: [rate] });
        await settled(norate);
        expect(norate.current().missing).toEqual([rate]);
        expect(norate.current().chartWithheld).toBe(true);
        expect(norate.current().chartRows).toEqual([]);
    });
});

describe('useIncomeReport: a control', () => {
    it('writes the patch into the URL under its kind and replaces the history entry', async () => {
        const m = open();
        await settled(m);
        const entries = m.router.history.length;
        act(() => m.current().patch({ grouping: 'Security' }));
        await waitFor(() => expect(m.router.state.location.search).toMatchObject({ kind: 'investment-income', grouping: 'Security', bucket: 'Quarter' }));
        expect(m.router.history.length).toBe(entries);
    });
});

describe('useIncomeReport: the lines drill', () => {
    it('opens a figure and closes it', async () => {
        const m = open();
        await settled(m);
        act(() => m.current().openDrill(TARGET));
        expect(m.current().drilled).toBe(TARGET);
        act(() => m.current().closeDrill());
        expect(m.current().drilled).toBeNull();
    });

    it('stays open across Table and Chart, and closes when the question changes', async () => {
        const m = open();
        await settled(m);
        act(() => m.current().openDrill(TARGET));
        act(() => m.current().patch({ view: 'chart' }));
        await waitFor(() => expect(m.current().chart).toBe(true));
        expect(m.current().drilled).toBe(TARGET);
        act(() => m.current().patch({ grouping: 'Security' }));
        await waitFor(() => expect(m.current().drilled).toBeNull());
    });
});

describe('useIncomeReport: what the body says', () => {
    it('is empty with the sentence for no filter, and the filtered one when a filter is on', async () => {
        const none = open(CATALOG_INCOME, incomeByCategoryQuarterly({ rows: [], groupTotals: [], periodTotals: [] }));
        await settled(none);
        expect(none.current().empty).toBe(true);
        expect(none.current().emptyText).toBe('No investment income in this range. Widen the range.');
        cleanup();
        const filtered = open(`${CATALOG_INCOME}&accountIds=${BROKERAGE}`, incomeByCategoryQuarterly({ rows: [], groupTotals: [], periodTotals: [] }));
        await settled(filtered);
        expect(filtered.current().emptyText)
            .toBe('No investment income in this range matches the filters. Widen the range, or change the filters.');
    });

    it('says a filter on accounts the ledger no longer has before it says nothing was found', async () => {
        const m = open(`${CATALOG_INCOME}&accountIds=acct-gone`, incomeByCategoryQuarterly({ rows: [], groupTotals: [], periodTotals: [] }));
        await settled(m);
        await waitFor(() => expect(m.current().emptyText)
            .toBe('Nothing matches: the account this report is filtered on no longer exists.'));
    });
});

describe('useIncomeReport: the two files', () => {
    it('builds the table as CSV from the answer already read, with the range in its name, and asks for nothing more', async () => {
        const m = open();
        await settled(m);
        const asks = m.stub.callsTo('GET', /\/reports\/investment-income$/).length;
        expect(m.current().csv.fileName).toBe(exportFileName('Investment income', 'Year to date'));
        expect(await m.current().csv.build()).toBe(
            incomeTableCsv(incomeByCategoryQuarterly(), 'Category', ['2026-Q1', '2026-Q2', '2026-Q3', '2026-Q4']),
        );
        expect(m.stub.callsTo('GET', /\/reports\/investment-income$/)).toHaveLength(asks);
    });

    it('has the server build every income line, under its own name and with no drill', async () => {
        const m = open();
        await settled(m);
        expect(m.current().serverCsv.label).toBe('Transactions as CSV');
        expect(m.current().serverCsv.fileName).toBe('Investment income Year to date transactions.csv');
        const file = await m.current().serverCsv.fetch();
        expect(await file.text()).toBe('Date\r\n');
        const asked = m.stub.callsTo('GET', /\/reports\/investment-income\/lines\.csv$/).at(-1)!.search;
        expect(asked.has('drillGroupId')).toBe(false);
        expect(asked.get('grouping')).toBe('Category');
        expect(asked.get('filename')).toBe('Investment income Year to date transactions.csv');
        expect(saved).toEqual([]);
    });

    it('names the by-security table by its grouping in the CSV header', async () => {
        const m = open('kind=investment-income&grouping=Security&bucket=None&dateMode=Static&from=2026-07-01&to=2026-10-01', incomeBySecurityQ3());
        await settled(m);
        const csv = await m.current().csv.build();
        expect(csv.split('\r\n')[0]).toMatch(/^Security,/);
    });
});
