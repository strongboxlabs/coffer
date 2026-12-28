import { afterEach, describe, expect, it, vi } from 'vitest';

import { problem, stubFetch } from '@/lib/annotations/fetchStub';

import type { PinnedReport, ReportDrill, ReportSpec } from '../../types/report';
import { ApiError } from './_request';
import {
    REPORT_LINES_PAGE, ReportNameTakenError, createSavedReport, fetchAllocationHoldings, fetchAllocationReport, fetchBalances,
    fetchGainSales, fetchGains, fetchHoldingsPerformance, fetchInvestmentIncome, fetchInvestmentIncomeLines, fetchInvestmentIncomeLinesCsv,
    fetchLoanSchedule, fetchNetWorthReport, fetchPortfolio, fetchPortfolioLots, fetchReportLines, fetchReportLinesCsv,
    isTransactionsSort, patchSavedReport, reorderPins, reportLinesQuery, specToQuery,
} from './report';

// What a spec asks the server, key by key. Every id and name is invented.

const base: ReportSpec = {
    measure: 'Spending', groupBy: 'Category', bucket: 'Month',
    dateMode: 'Sliding', windowCount: 12, windowUnit: 'Month', windowAlign: true,
};

const query = (spec: ReportSpec) => new URLSearchParams(specToQuery(spec));

describe('specToQuery for the aggregation', () => {
    it('sends every key the question depends on, defaults spelled out', () => {
        expect(Object.fromEntries(query({ ...base, bucket: 'None', windowAlign: false }))).toEqual({
            measure: 'Spending', groupBy: 'Category', bucket: 'None',
            dateMode: 'Sliding', windowCount: '12', windowUnit: 'Month', windowAlign: 'false', windowComplete: 'false',
            dateBasis: 'Posted', rollup: 'false',
        });
    });

    it('fills a key the spec leaves out with the one default, never leaving it to the server', () => {
        const q = query({ measure: 'Income', groupBy: 'Payee', bucket: 'Year', dateMode: 'Sliding' });
        expect(q.get('windowCount')).toBe('12');
        expect(q.get('windowUnit')).toBe('Month');
        expect(q.get('windowAlign')).toBe('true');
        expect(q.get('dateBasis')).toBe('Posted');
        expect(q.get('rollup')).toBe('false');
    });

    it('sends a fixed range as Static with the bounds it has, and no window', () => {
        const q = query({ ...base, dateMode: 'Static', windowCount: undefined, from: '2025-01-01T00:00:00Z', to: '2026-01-01T00:00:00Z' });
        expect(q.get('dateMode')).toBe('Static');
        expect(q.get('from')).toBe('2025-01-01T00:00:00Z');
        expect(q.get('to')).toBe('2026-01-01T00:00:00Z');
        for (const k of ['windowCount', 'windowUnit', 'windowAlign', 'windowComplete']) expect(q.has(k)).toBe(false);

        const allTime = query({ ...base, dateMode: 'Static', windowCount: undefined });
        expect(allTime.get('dateMode')).toBe('Static');
        expect(allTime.has('from')).toBe(false);
        expect(allTime.has('to')).toBe(false);
    });

    it('sends complete periods only for an aligned window', () => {
        expect(query({ ...base, windowCount: 1, windowComplete: true }).get('windowComplete')).toBe('true');
        expect(query({ ...base, windowAlign: false, windowComplete: true }).get('windowComplete')).toBe('false');
    });

    it('repeats a filter with several values, one key each', () => {
        const q = query({
            ...base,
            accountIds: ['acct-a', 'acct-b'], categoryIds: ['cat-a'], payees: ['Payee A', 'Payee & Co'],
            tagIds: ['tag-a', 'tag-b'],
        });
        expect(q.getAll('accountIds')).toEqual(['acct-a', 'acct-b']);
        expect(q.getAll('categoryIds')).toEqual(['cat-a']);
        expect(q.getAll('payees')).toEqual(['Payee A', 'Payee & Co']);
        expect(q.getAll('tagIds')).toEqual(['tag-a', 'tag-b']);
        // The old one-tag key is gone from what is sent.
        expect(q.has('tagId')).toBe(false);
    });

    it('sends each scalar filter that is on, and nothing for one that is off', () => {
        const on = query({
            ...base, noPayee: true, untagged: true, minAmount: 0, maxAmount: 250.5, text: 'refund', cleared: 'NotCleared',
            dateBasis: 'Tax', compare: 'PreviousYear', topN: 20,
        });
        expect(Object.fromEntries(on)).toMatchObject({
            noPayee: 'true', untagged: 'true', minAmount: '0', maxAmount: '250.5', text: 'refund', cleared: 'NotCleared',
            dateBasis: 'Tax', compare: 'PreviousYear', topN: '20',
        });

        // Anchored on a key that is always sent, then each filter that is off is absent.
        const off = query({ ...base, noPayee: false, untagged: false, text: '', accountIds: [] });
        expect(off.get('measure')).toBe('Spending');
        for (const k of ['noPayee', 'untagged', 'minAmount', 'maxAmount', 'text', 'cleared', 'compare', 'topN', 'accountIds']) {
            expect(off.has(k)).toBe(false);
        }
    });

    it('never sends what only the browser reads', () => {
        const q = query({ ...base, view: 'chart', chartStack: 'grouped', sortBy: 'Total', sortDir: 'asc', kinds: ['Expense'] });
        expect(q.get('measure')).toBe('Spending');
        for (const k of ['view', 'chartStack', 'sortBy', 'sortDir', 'kinds', 'kind']) expect(q.has(k)).toBe(false);
    });
});

describe('specToQuery for the Transactions report', () => {
    const list: ReportSpec = { ...base, kind: 'transactions', windowCount: 3 };

    it('sends its own keys: the range, the date basis, the filters, the kinds and the sort', () => {
        const q = query({
            ...list, kinds: ['Expense', 'Transfer'], sortBy: 'Amount', sortDir: 'asc',
            accountIds: ['acct-a'], dateBasis: 'Tax',
        });
        expect(q.get('kind')).toBe('transactions');
        expect(q.getAll('kinds')).toEqual(['Expense', 'Transfer']);
        expect(q.get('sortBy')).toBe('Amount');
        expect(q.get('sortDir')).toBe('asc');
        expect(q.getAll('accountIds')).toEqual(['acct-a']);
        expect(q.get('dateBasis')).toBe('Tax');
        expect(q.get('windowCount')).toBe('3');
    });

    it('sorts newest first unless told, and sends no kinds when every kind is wanted', () => {
        const q = query(list);
        expect(q.get('sortBy')).toBe('Date');
        expect(q.get('sortDir')).toBe('desc');
        // Absent kinds is every kind and the adjustment lines no kind names.
        expect(q.has('kinds')).toBe(false);
    });

    it('sends nothing a transaction list has no use for', () => {
        const q = query({ ...list, rollup: true, topN: 10, compare: 'PreviousYear', view: 'chart' });
        expect(q.get('kind')).toBe('transactions');
        for (const k of ['measure', 'groupBy', 'bucket', 'rollup', 'topN', 'compare', 'view']) expect(q.has(k)).toBe(false);
    });

    it('sorts by date where a link carries a sort the list has no column for', () => {
        const q = query({ ...list, sortBy: 'Total', sortDir: 'asc' });
        expect(q.get('sortBy')).toBe('Date');
        expect(q.get('sortDir')).toBe('asc');
        expect(isTransactionsSort('Payee')).toBe(true);
        expect(isTransactionsSort('Percent')).toBe(false);
        expect(isTransactionsSort(undefined)).toBe(false);
    });
});

describe('reportLinesQuery', () => {
    const drill = (group: ReportDrill['group'], period: string | null = null, window: ReportDrill['window'] = 'current'): ReportDrill =>
        ({ group, period, window });
    const of = (d: ReportDrill | null) => {
        const q = reportLinesQuery({ ...base, rollup: true, topN: 10 }, d);
        // The figure's own parameters, beside the spec's.
        return Object.fromEntries([...q.entries()].filter(([k]) => k.startsWith('drill')));
    };

    it('asks with the request that drew the figure', () => {
        const q = reportLinesQuery({ ...base, rollup: true, topN: 10, compare: 'PreviousYear' }, drill({ by: 'total' }));
        expect(q.get('measure')).toBe('Spending');
        expect(q.get('rollup')).toBe('true');
        expect(q.get('topN')).toBe('10');
        expect(q.get('compare')).toBe('PreviousYear');
        expect(q.has('kind')).toBe(false);
    });

    it('names the figure\'s group by its one parameter', () => {
        expect(of(drill({ by: 'group', groupId: 'cat-a' }))).toEqual({ drillGroupId: 'cat-a' });
        expect(of(drill({ by: 'payee', payee: 'Payee, A & B' }))).toEqual({ drillPayee: 'Payee, A & B' });
        expect(of(drill({ by: 'noPayee' }))).toEqual({ drillNoPayee: 'true' });
        expect(of(drill({ by: 'untagged' }))).toEqual({ drillUntagged: 'true' });
        expect(of(drill({ by: 'kind', kind: 'Income' }))).toEqual({ drillKind: 'Income' });
        expect(of(drill({ by: 'rest' }))).toEqual({ drillRest: 'true' });
        // The Total row is every posting the report counts: no group parameter.
        expect(of(drill({ by: 'total' }))).toEqual({});
    });

    it('names a period, and the compared window, only when the figure has them', () => {
        expect(of(drill({ by: 'group', groupId: 'cat-a' }, '2026-Q3'))).toEqual({ drillGroupId: 'cat-a', drillPeriod: '2026-Q3' });
        expect(of(drill({ by: 'total' }, null, 'previous'))).toEqual({ drillWindow: 'previous' });
    });

    it('asks the Transactions report\'s question when there is no figure', () => {
        const q = reportLinesQuery({ ...base, kind: 'transactions' }, null);
        expect(q.get('kind')).toBe('transactions');
        expect([...q.keys()].some((k) => k.startsWith('drill'))).toBe(false);
    });
});

describe('fetchReportLines and fetchReportLinesCsv', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('read a page of lines with the user\'s today, an offset and a limit', async () => {
        const stub = stubFetch().on('GET', /\/reports\/lines$/, {
            lines: [], count: 0, total: 0, currencyCode: 'USD', moneyIn: null, moneyOut: null, net: null,
            fromUtc: null, toUtc: null, offset: 100, limit: 100, hasMore: false,
        });
        await fetchReportLines('ledger-1', base, { group: { by: 'payee', payee: 'Payee A' }, period: '2026-05', window: 'current' }, 100);
        const call = stub.callsTo('GET', /\/reports\/lines$/)[0]!;
        expect(call.path).toBe('/api/ledgers/ledger-1/reports/lines');
        expect(call.search.get('drillPayee')).toBe('Payee A');
        expect(call.search.get('drillPeriod')).toBe('2026-05');
        expect(call.search.get('offset')).toBe('100');
        expect(call.search.get('limit')).toBe(String(REPORT_LINES_PAGE));
        expect(call.search.get('today')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });

    it('read every line as the server\'s file, with the file\'s name, and no paging', async () => {
        const stub = stubFetch().on('GET', /\/reports\/lines\.csv$/, 'csv');
        const blob = await fetchReportLinesCsv('ledger-1', { ...base, kind: 'transactions' }, null, 'Report A Last 3 months transactions.csv');
        // The response's body whole, as the file to save (the stub answers a JSON string).
        expect(blob.size).toBe('"csv"'.length);
        const call = stub.callsTo('GET', /\/reports\/lines\.csv$/)[0]!;
        expect(call.search.get('kind')).toBe('transactions');
        expect(call.search.get('filename')).toBe('Report A Last 3 months transactions.csv');
        expect(call.search.has('offset')).toBe(false);
        expect(call.search.has('limit')).toBe(false);
    });
});

describe('specToQuery for the balance, investment and loan reports (ADR-0118)', () => {
    const range = { dateMode: 'Sliding', windowCount: 1, windowUnit: 'Year', windowAlign: true } as const;
    const placeholders = { measure: 'Spending', groupBy: 'Category', bucket: 'Month', dateMode: 'Sliding' } as const;
    // Keys no new report reads, set on every spec: none of them may be sent.
    const inert: Partial<ReportSpec> = {
        measure: 'Income', groupBy: 'Payee', rollup: true, topN: 10, compare: 'PreviousYear', dateBasis: 'Tax',
        categoryIds: ['cat-a'], payees: ['Payee A'], noPayee: true, tagIds: ['tag-a'], untagged: true,
        minAmount: 1, maxAmount: 2, text: 'x', cleared: 'Cleared', sortBy: 'Total', sortDir: 'asc', kinds: ['Expense'],
        view: 'chart', chartStack: 'grouped', returnsShow: 'gain', benchmark: 'VT',
    };
    const keys = (spec: ReportSpec) => [...new Set(new URLSearchParams(specToQuery({ ...inert, ...spec })).keys())].sort();

    it('sends Net worth its range, its period and its accounts', () => {
        const q = query({ ...inert, ...placeholders, kind: 'net-worth', bucket: 'Quarter', ...range, accountIds: ['acct-a', 'acct-b'] });
        expect(Object.fromEntries(q)).toMatchObject({
            bucket: 'Quarter', dateMode: 'Sliding', windowCount: '1', windowUnit: 'Year', windowAlign: 'true', windowComplete: 'false',
        });
        expect(q.getAll('accountIds')).toEqual(['acct-a', 'acct-b']);
        expect(keys({ ...placeholders, kind: 'net-worth', ...range, accountIds: ['acct-a'] }))
            .toEqual(['accountIds', 'bucket', 'dateMode', 'windowAlign', 'windowComplete', 'windowCount', 'windowUnit']);
    });

    it('sends the as-of reports their day and grouping, Today and the default when absent', () => {
        expect(Object.fromEntries(query({ ...placeholders, kind: 'balances' }))).toEqual({ asOf: 'Today', grouping: 'Type' });
        expect(Object.fromEntries(query({ ...placeholders, kind: 'portfolio' }))).toEqual({ asOf: 'Today', grouping: 'Security' });
        expect(Object.fromEntries(query({ ...placeholders, kind: 'allocation' }))).toEqual({ asOf: 'Today', grouping: 'AssetClass' });

        const q = query({ ...placeholders, kind: 'portfolio', asOf: '2026-10-31', grouping: 'Account', accountIds: ['acct-a'], securityIds: ['sec-a', 'sec-b'] });
        expect(q.get('asOf')).toBe('2026-10-31');
        expect(q.get('grouping')).toBe('Account');
        expect(q.getAll('securityIds')).toEqual(['sec-a', 'sec-b']);
        expect(keys({ ...placeholders, kind: 'balances', asOf: 'EndOfLastMonth', accountIds: ['acct-a'] })).toEqual(['accountIds', 'asOf', 'grouping']);
        expect(keys({ ...placeholders, kind: 'allocation', securityIds: ['sec-a'] })).toEqual(['asOf', 'grouping']);
        expect(keys({ ...placeholders, kind: 'portfolio', securityIds: ['sec-a'] })).toEqual(['asOf', 'grouping', 'securityIds']);
    });

    it('sends Capital gains its range, period, grouping and three filters', () => {
        const q = query({
            ...placeholders, kind: 'gains', bucket: 'None', grouping: 'TaxTreatment', ...range,
            accountIds: ['acct-a'], securityIds: ['sec-a'], taxTreatments: ['Taxable', 'NotSet'],
        });
        expect(q.get('bucket')).toBe('None');
        expect(q.get('grouping')).toBe('TaxTreatment');
        expect(q.getAll('taxTreatments')).toEqual(['Taxable', 'NotSet']);
        expect(keys({ ...placeholders, kind: 'gains', bucket: 'None', ...range, taxTreatments: ['Taxable'] })).toEqual([
            'bucket', 'dateMode', 'grouping', 'taxTreatments', 'windowAlign', 'windowComplete', 'windowCount', 'windowUnit',
        ]);
        expect(query({ ...placeholders, kind: 'gains', bucket: 'None' }).get('grouping')).toBe('Security');
    });

    it('sends Investment income its range, period, grouping, accounts and securities', () => {
        expect(keys({
            ...placeholders, kind: 'investment-income', bucket: 'Quarter', dateMode: 'Static', from: '2026-01-01T00:00:00Z',
            accountIds: ['acct-a'], securityIds: ['sec-a'], taxTreatments: ['Taxable'],
        })).toEqual(['accountIds', 'bucket', 'dateMode', 'from', 'grouping', 'securityIds']);
        expect(query({ ...placeholders, kind: 'investment-income', bucket: 'None' }).get('grouping')).toBe('Category');
    });

    it('sends the Loan schedule its loan, and nothing when it names none', () => {
        expect(Object.fromEntries(query({ ...inert, ...placeholders, kind: 'loan-schedule', loanAccountId: 'loan-a' }))).toEqual({ loanAccountId: 'loan-a' });
        expect(specToQuery({ ...inert, ...placeholders, kind: 'loan-schedule' })).toBe('');
    });

    it('sends Holdings performance its interval, accounts, securities, benchmark and window, and never which holdings a chart draws', () => {
        const q = query({
            ...placeholders, kind: 'holdings-performance', bucket: 'Quarter', accountIds: ['acct-a'],
            securityIds: ['sec-a'], benchmark: 'VT', dateMode: 'Static', from: '2024-01-01T00:00:00Z',
        });
        expect(Object.fromEntries(q)).toEqual({
            interval: 'quarter', accountIds: 'acct-a', securityIds: 'sec-a', benchmark: 'VT', from: '2024-01-01T00:00:00Z',
        });
        // A list repeats its key.
        expect(query({
            ...placeholders, kind: 'holdings-performance', accountIds: ['acct-a', 'acct-b'], securityIds: ['sec-a', 'sec-b'],
        }).getAll('securityIds')).toEqual(['sec-a', 'sec-b']);
        // Since inception sends no mode and no dates, as Returns does; a sliding window sends its keys and no complete flag.
        expect(Object.fromEntries(query({ ...placeholders, kind: 'holdings-performance', dateMode: 'Static' }))).toEqual({ interval: 'month' });
        expect(Object.fromEntries(query({
            ...placeholders, kind: 'holdings-performance', dateMode: 'Sliding', windowCount: 3, windowUnit: 'Year', windowAlign: true,
        }))).toEqual({ interval: 'month', dateMode: 'Sliding', windowCount: '3', windowUnit: 'Year', windowAlign: 'true' });
    });

    it('sends Holdings performance showInactive=false only when the box is unticked, never true', () => {
        const base = { ...placeholders, kind: 'holdings-performance', dateMode: 'Static' } as const;
        expect(Object.fromEntries(query({ ...base, showInactive: false }))).toEqual({ interval: 'month', showInactive: 'false' });
        expect(Object.fromEntries(query({ ...base, showInactive: true }))).toEqual({ interval: 'month' });
        expect(Object.fromEntries(query(base))).toEqual({ interval: 'month' });
        // Another report never sends it.
        expect(query({ ...placeholders, kind: 'returns', showInactive: false, dateMode: 'Static' }).has('showInactive')).toBe(false);
    });

    it('sends Returns its accounts and Show each account, and none of the keys they replace', () => {
        const q = query({ ...placeholders, kind: 'returns', accountIds: ['acct-a', 'acct-b'], showEachAccount: true, dateMode: 'Static' });
        expect(q.getAll('accountIds')).toEqual(['acct-a', 'acct-b']);
        expect(q.get('showEachAccount')).toBe('true');
        expect(q.has('accountId')).toBe(false);
        expect(q.has('includeAccounts')).toBe(false);
        expect(Object.fromEntries(query({ ...placeholders, kind: 'returns', dateMode: 'Static' }))).toEqual({ interval: 'month', showEachAccount: 'false' });
    });
});

describe('the new reports\' reads', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    const spec = (over: Partial<ReportSpec>): ReportSpec => ({
        measure: 'Spending', groupBy: 'Category', bucket: 'Month', dateMode: 'Sliding', ...over,
    });
    const reports = '/api/ledgers/ledger-1/reports';

    it('read each report from its own route, with the spec and the user\'s today', async () => {
        const stub = stubFetch().on('GET', /\/reports\//, {});
        await fetchNetWorthReport('ledger-1', spec({ kind: 'net-worth' }));
        await fetchBalances('ledger-1', spec({ kind: 'balances', asOf: 'EndOfLastMonth' }));
        await fetchPortfolio('ledger-1', spec({ kind: 'portfolio' }));
        await fetchAllocationReport('ledger-1', spec({ kind: 'allocation', grouping: 'Region' }));
        await fetchGains('ledger-1', spec({ kind: 'gains', bucket: 'None' }));
        await fetchInvestmentIncome('ledger-1', spec({ kind: 'investment-income', bucket: 'Quarter' }));
        await fetchLoanSchedule('ledger-1', spec({ kind: 'loan-schedule', loanAccountId: 'loan-a' }));
        await fetchHoldingsPerformance('ledger-1', spec({ kind: 'holdings-performance', securityIds: ['sec-a'], benchmark: 'VT' }));
        expect(stub.calls.map((c) => c.path)).toEqual([
            `${reports}/net-worth-history`, `${reports}/balances`, `${reports}/portfolio`, `${reports}/allocation`,
            `${reports}/gains`, `${reports}/investment-income`, `${reports}/loan-schedule`, `${reports}/holdings-performance`,
        ]);
        for (const c of stub.calls) expect(c.search.get('today')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(stub.calls[1]!.search.get('asOf')).toBe('EndOfLastMonth');
        expect(stub.calls[3]!.search.get('grouping')).toBe('Region');
        expect(stub.calls[6]!.search.get('loanAccountId')).toBe('loan-a');
        expect(stub.calls[7]!.search.getAll('securityIds')).toEqual(['sec-a']);
        expect(stub.calls[7]!.search.get('benchmark')).toBe('VT');
    });

    it('name a drilled figure by its own parameters beside the report\'s', async () => {
        const stub = stubFetch().on('GET', /\/reports\//, {});
        await fetchPortfolioLots('ledger-1', spec({ kind: 'portfolio', grouping: 'Account' }), { securityId: 'sec-a', accountId: 'acct-a' });
        await fetchPortfolioLots('ledger-1', spec({ kind: 'portfolio' }), { securityId: 'sec-a', accountId: null });
        await fetchAllocationHoldings('ledger-1', spec({ kind: 'allocation' }), { by: 'bucket', bucket: 'Equity' });
        await fetchAllocationHoldings('ledger-1', spec({ kind: 'allocation', grouping: 'Security' }), { by: 'id', bucketId: 'sec-a' });
        await fetchGainSales('ledger-1', spec({ kind: 'gains', bucket: 'None', grouping: 'TaxTreatment' }), { group: { by: 'treatment', treatment: 'Taxable' }, period: null });
        await fetchGainSales('ledger-1', spec({ kind: 'gains', bucket: 'Quarter' }), { group: { by: 'group', groupId: 'sec-a' }, period: '2026-Q3' });
        await fetchGainSales('ledger-1', spec({ kind: 'gains', bucket: 'None' }), { group: { by: 'total' }, period: null });

        const drill = (i: number) => Object.fromEntries([...stub.calls[i]!.search.entries()].filter(([k]) =>
            ['securityId', 'accountId', 'bucket', 'bucketId', 'drillGroupId', 'drillGroupKey', 'drillPeriod'].includes(k)));
        expect(stub.calls.map((c) => c.path.slice(reports.length))).toEqual([
            '/portfolio/lots', '/portfolio/lots', '/allocation/holdings', '/allocation/holdings', '/gains/sales', '/gains/sales', '/gains/sales',
        ]);
        expect(drill(0)).toEqual({ securityId: 'sec-a', accountId: 'acct-a' });
        expect(drill(1)).toEqual({ securityId: 'sec-a' });
        expect(drill(2)).toEqual({ bucket: 'Equity' });
        expect(drill(3)).toEqual({ bucketId: 'sec-a' });
        // A gains report's own `bucket` is its period; the drill names a figure, not an allocation row.
        expect(drill(4)).toEqual({ bucket: 'None', drillGroupKey: 'Taxable' });
        expect(drill(5)).toEqual({ bucket: 'Quarter', drillGroupId: 'sec-a', drillPeriod: '2026-Q3' });
        expect(drill(6)).toEqual({ bucket: 'None' });
        expect(stub.calls[2]!.search.get('asOf')).toBe('Today');
    });

    it('read a page of income lines, and every line as the server\'s file', async () => {
        const stub = stubFetch()
            .on('GET', /\/investment-income\/lines$/, {})
            .on('GET', /\/investment-income\/lines\.csv$/, 'csv');
        const income = spec({ kind: 'investment-income', bucket: 'Quarter', grouping: 'Category' });
        await fetchInvestmentIncomeLines('ledger-1', income, { group: { by: 'group', groupId: 'cat-a' }, period: '2026-Q3' }, 100);
        await fetchInvestmentIncomeLines('ledger-1', income, { group: { by: 'noGroup' }, period: null }, 0, 25);
        await fetchInvestmentIncomeLinesCsv('ledger-1', income, null, 'Investment income Year to date transactions.csv');

        const [page, noGroup, csv] = stub.calls;
        expect(page!.search.get('drillGroupId')).toBe('cat-a');
        expect(page!.search.get('drillPeriod')).toBe('2026-Q3');
        expect(page!.search.get('offset')).toBe('100');
        expect(page!.search.get('limit')).toBe(String(REPORT_LINES_PAGE));
        expect(noGroup!.search.get('drillNoGroup')).toBe('true');
        expect(noGroup!.search.has('drillPeriod')).toBe(false);
        expect(noGroup!.search.get('limit')).toBe('25');
        expect(csv!.path).toBe(`${reports}/investment-income/lines.csv`);
        expect(csv!.search.get('filename')).toBe('Investment income Year to date transactions.csv');
        expect([...csv!.search.keys()].some((k) => k.startsWith('drill') || k === 'offset' || k === 'limit')).toBe(false);
        expect(csv!.search.get('grouping')).toBe('Category');
    });
});

describe('saved report details and the pins\' order', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    /** The server's refusal of a name the owner already uses (ADR-0104 D3): a business rule's 422. */
    const nameTaken = (name: string) => problem(
        422, `You already have a report named ${name}.`, 'saved-report-name-taken',
    );

    it('creates with a description, and with none as null', async () => {
        const stub = stubFetch().on('POST', /\/reports\/saved$/, { id: 'rep-1' });
        await createSavedReport('ledger-1', 'Report A', base, 'ledger', 'What report A is for.');
        await createSavedReport('ledger-1', 'Report B', base);
        const [described, bare] = stub.callsTo('POST', /\/reports\/saved$/);
        expect(described!.body).toEqual({ name: 'Report A', spec: base, visibility: 'ledger', description: 'What report A is for.' });
        expect(bare!.body).toMatchObject({ name: 'Report B', visibility: 'private', description: null });
    });

    it('patches only what it is given, a null description clearing one', async () => {
        const stub = stubFetch().on('PATCH', /\/reports\/saved\/rep-1$/, { id: 'rep-1' });
        await patchSavedReport('ledger-1', 'rep-1', { name: 'Report A', description: null, visibility: 'private' });
        await patchSavedReport('ledger-1', 'rep-1', { spec: base });
        const [details, spec] = stub.callsTo('PATCH', /\/reports\/saved\/rep-1$/);
        expect(details!.body).toEqual({ name: 'Report A', description: null, visibility: 'private' });
        expect(spec!.body).toEqual({ spec: base });
    });

    it('reads the name-taken refusal on a create or a rename by its code, naming the name sent', async () => {
        stubFetch()
            .on('POST', /\/reports\/saved$/, nameTaken('Report A'))
            .on('PATCH', /\/reports\/saved\/rep-1$/, nameTaken('Report B'));

        const created = await createSavedReport('ledger-1', 'Report A', base).catch((e: unknown) => e);
        expect(created).toBeInstanceOf(ReportNameTakenError);
        expect((created as ReportNameTakenError).takenName).toBe('Report A');
        expect((created as ReportNameTakenError).message).toBe('You already have a report named Report A.');

        const renamed = await patchSavedReport('ledger-1', 'rep-1', { name: 'Report B' }).catch((e: unknown) => e);
        expect(renamed).toBeInstanceOf(ReportNameTakenError);
        expect((renamed as ApiError).status).toBe(422);
        expect((renamed as ApiError).detail).toBe('You already have a report named Report B.');
        expect((renamed as ApiError).code).toBe('saved-report-name-taken');
    });

    it('says the server\'s own sentence for a taken name, not one of its own', async () => {
        stubFetch().on('POST', /\/reports\/saved$/, problem(422, 'That name is in use.', 'saved-report-name-taken'));
        const refused = await createSavedReport('ledger-1', 'Report A', base).catch((e: unknown) => e);
        expect(refused).toBeInstanceOf(ReportNameTakenError);
        expect((refused as ReportNameTakenError).message).toBe('That name is in use.');
        expect((refused as ReportNameTakenError).detail).toBe('That name is in use.');
    });

    it('reads no other 422 as a taken name, whatever its status', async () => {
        stubFetch().on('PATCH', /\/reports\/saved\/rep-1$/, problem(422, 'Refused for another reason.', 'some-other-rule'));
        const refused = await patchSavedReport('ledger-1', 'rep-1', { name: 'Report A' }).catch((e: unknown) => e);
        expect(refused).toBeInstanceOf(ApiError);
        expect(refused).not.toBeInstanceOf(ReportNameTakenError);
        expect((refused as ApiError).code).toBe('some-other-rule');
    });

    it('leaves every other refusal as it was', async () => {
        stubFetch().on('PATCH', /\/reports\/saved\/rep-1$/, () => new Response(
            JSON.stringify({ error: 'description must be at most 500 characters.' }),
            { status: 400, headers: { 'Content-Type': 'application/json' } },
        ));
        const refused = await patchSavedReport('ledger-1', 'rep-1', { name: 'Report A' }).catch((e: unknown) => e);
        expect(refused).toBeInstanceOf(ApiError);
        expect(refused).not.toBeInstanceOf(ReportNameTakenError);
        expect((refused as ApiError).status).toBe(400);
    });

    it('puts the whole pin list in its new order, each pin by the one id it has', async () => {
        const stub = stubFetch().on('PUT', /\/reports\/pins\/order$/, undefined);
        const pin = (savedReportId: string | null, catalogKey: string | null): PinnedReport =>
            ({ savedReportId, catalogKey, name: null, spec: null, sortOrder: 0 });
        await reorderPins('ledger-1', [pin('rep-b', null), pin(null, 'transactions'), pin('rep-a', null)]);
        const call = stub.callsTo('PUT', /\/reports\/pins\/order$/)[0]!;
        expect(call.path).toBe('/api/ledgers/ledger-1/reports/pins/order');
        expect(call.body).toEqual({
            pins: [{ savedReportId: 'rep-b' }, { catalogKey: 'transactions' }, { savedReportId: 'rep-a' }],
        });
    });
});
