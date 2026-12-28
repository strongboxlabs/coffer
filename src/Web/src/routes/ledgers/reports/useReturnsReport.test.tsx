import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, waitFor } from '@testing-library/react';

import type { RateUnavailable } from '@/lib/types';
import type { ReturnsBenchmark, ReturnsReason, ReturnsSeries, ReturnsSeriesPoint, ReturnsSeriesResult } from '@/types/report';

import { RETURNS_REPORT_NAME } from './catalog';
import { accountOf, mountKindHook } from './kindHookHarness';
import { exportFileName, returnsTableCsv } from './reportExport';
import { RETURNS_SHOW_OPTIONS, RETURNS_VIEW_OPTIONS } from './investmentControlOptions';
import { useReturnsReport } from './useReturnsReport';

// The Returns report's page model (ADR-0104 D6, ADR-0118 D10): the spec the URL holds,
// the series named as the subtitle names them, the benchmark and missing-rate notes, the
// currency a benchmark is drawn against, and the table as CSV. The server is mocked at
// fetch with the endpoint's wire shape; every account, name and figure is invented. The
// report writes no money, and every figure is the server's, passed through.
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

const ENDS = ['2026-01-31', '2026-02-28', '2026-03-31'];
const VT: ReturnsBenchmark = { symbol: 'VT', name: 'Total World Fund', currencyCode: 'USD', unavailableReason: null };

interface Cell {
    index: number | null;
    reason?: ReturnsReason;
    rates?: RateUnavailable[];
    mwrRates?: boolean;
    benchmark?: number | null;
    benchmarkGap?: string;
}

function seriesOf(scope: ReturnsSeries['scope'], name: string | null, ids: string[] | null, currency: string, cells: Cell[]): ReturnsSeries {
    const points: ReturnsSeriesPoint[] = cells.map((c, i) => ({
        periodEnd: `${ENDS[i]}T00:00:00Z`,
        index: c.index,
        indexUnavailableReason: c.index === null ? (c.reason ?? 'no_invested_base') : null,
        periodReturn: null,
        periodReturnUnavailableReason: null,
        coveredDays: c.index === null ? 0 : 30 * (i + 1),
        gain: c.index === null ? null : 12.34,
        gainUnavailableReason: c.index === null ? (c.reason ?? 'no_invested_base') : null,
        mwrTrailingYear: null,
        mwrUnavailableReason: 'under_a_year_covered',
        rateUnavailable: c.rates ?? [],
        benchmark: c.benchmark ?? null,
        benchmarkUnavailableReason: c.benchmarkGap !== undefined ? 'benchmark_unavailable' : null,
        benchmarkUnavailableDate: c.benchmarkGap ?? null,
        benchmarkRateUnavailable: [],
    }));
    return {
        scope, accountIds: ids, accountId: scope === 'account' ? (ids?.[0] ?? null) : null,
        accountName: name, currencyCode: currency, points,
    };
}

const LEDGER_LINE = seriesOf('ledger', null, null, 'USD', [{ index: 100 }, { index: 104.5 }, { index: 108.25 }]);

function resultOf(series: ReturnsSeries[], benchmark: ReturnsBenchmark | null = null): ReturnsSeriesResult {
    return {
        from: '2026-01-01T00:00:00Z', to: '2026-03-31T00:00:00Z', interval: 'month', series, benchmark,
        computedAt: '2026-04-01T00:00:00Z', engineVersion: 'test', summary: null,
    };
}

const ACCOUNTS = [
    accountOf({ id: 'acct-a', name: 'Brokerage A', accountType: 'investment' }),
    accountOf({ id: 'acct-b', name: 'Brokerage B', accountType: 'investment', currencyCode: 'EUR' }),
];

function open(search = 'kind=returns', answer: ReturnsSeriesResult = resultOf([LEDGER_LINE]), role?: string) {
    return mountKindHook(useReturnsReport, search, {
        accounts: ACCOUNTS,
        role,
        routes: (stub) => {
            stub.on('GET', /\/reports\/returns-series$/, answer);
        },
    });
}
const settled = async (m: ReturnType<typeof open>) => {
    await waitFor(() => expect(m.current().result).toBeDefined());
    await waitFor(() => expect(m.current().running).toBe(false));
};

describe('useReturnsReport: what it asks', () => {
    it('asks the returns endpoint for the spec the URL holds, since inception by default', async () => {
        const m = open('kind=returns&bucket=Quarter');
        await settled(m);
        const asked = m.stub.callsTo('GET', /\/reports\/returns-series$/).at(-1)!.search;
        expect(asked.get('interval')).toBe('quarter');
        expect(asked.get('showEachAccount')).toBe('false');
        expect(asked.has('windowCount')).toBe(false);
        expect(m.current().title).toBe(RETURNS_REPORT_NAME);
        expect(m.current().sinceInception).toBe(true);
        // The server's interval names the answer's columns.
        expect(m.current().interval).toBe('month');
    });

    it('is not since inception with a start date or a sliding window', async () => {
        const dated = open('kind=returns&from=2026-01-01');
        await settled(dated);
        expect(dated.current().sinceInception).toBe(false);
        cleanup();
        const sliding = open('kind=returns&dateMode=Sliding&windowCount=3&windowUnit=Year&windowAlign=true');
        await settled(sliding);
        expect(sliding.current().sinceInception).toBe(false);
    });

    it('draws the Index chart unless the URL says Gain or table, and lists the choices in the control\'s order', async () => {
        const index = open();
        await settled(index);
        expect([index.current().show, index.current().chart, index.current().gainChart]).toEqual(['index', true, false]);
        cleanup();
        const gain = open('kind=returns&returnsShow=gain');
        await settled(gain);
        expect([gain.current().show, gain.current().chart, gain.current().gainChart]).toEqual(['gain', true, true]);
        cleanup();
        const table = open('kind=returns&view=table&returnsShow=gain');
        await settled(table);
        expect([table.current().chart, table.current().gainChart]).toEqual([false, false]);
        expect(RETURNS_VIEW_OPTIONS.map((o) => o.value)).toEqual(['chart', 'table']);
        expect(RETURNS_SHOW_OPTIONS.map((o) => o.value)).toEqual(['index', 'gain']);
    });

    it('can be edited by an editor and not by a viewer', async () => {
        const owner = open();
        await settled(owner);
        await waitFor(() => expect(owner.current().canEdit).toBe(true));
        cleanup();
        const viewer = open('kind=returns', resultOf([LEDGER_LINE]), 'viewer');
        await settled(viewer);
        expect(viewer.current().canEdit).toBe(false);
    });
});

describe('useReturnsReport: a control', () => {
    it('writes the patch into the URL under its kind, replaces the history entry and asks again', async () => {
        const m = open();
        await settled(m);
        const entries = m.router.history.length;
        act(() => m.current().patch({ bucket: 'Year' }));
        await waitFor(() => expect(m.router.state.location.search).toMatchObject({ kind: 'returns', bucket: 'Year' }));
        expect(m.router.history.length).toBe(entries);
        await waitFor(() => expect(m.stub.callsTo('GET', /\/reports\/returns-series$/).at(-1)!.search.get('interval')).toBe('year'));
    });
});

describe('useReturnsReport: the series, named as the subtitle names them', () => {
    it('names a group\'s combined line by its accounts, and says an account the ledger lost', async () => {
        const group = seriesOf('accounts', 'server name', ['acct-a', 'acct-b'], 'USD', [{ index: 100 }]);
        const lost = seriesOf('accounts', 'server name', ['acct-a', 'acct-gone'], 'USD', [{ index: 100 }]);
        const m = open('kind=returns&accountIds=acct-a&accountIds=acct-b', resultOf([group, lost]));
        await settled(m);
        await waitFor(() => expect(m.current().series[0]!.accountName).toBe('Brokerage A and Brokerage B'));
        expect(m.current().series[1]!.accountName).toBe('Brokerage A and an account that no longer exists');
    });

    it('has values, or says no period ended when no line has a point', async () => {
        const some = open();
        await settled(some);
        expect(some.current().anyValues).toBe(true);
        expect(some.current().noPoints).toBe(false);
        cleanup();
        const none = open('kind=returns', resultOf([seriesOf('ledger', null, null, 'USD', [])]));
        await settled(none);
        expect(none.current().anyValues).toBe(false);
        expect(none.current().noPoints).toBe(true);
    });
});

describe('useReturnsReport: the benchmark', () => {
    const withBenchmark = (cells: Cell[]) => resultOf([seriesOf('ledger', null, null, 'USD', cells)], VT);

    it('shows a benchmark still in the ledger on the Index chart and not on Gain', async () => {
        const answer = withBenchmark([{ index: 100, benchmark: 100 }, { index: 104, benchmark: 103 }]);
        const index = open('kind=returns&benchmark=VT', answer);
        await settled(index);
        expect(index.current().benchmark).toEqual(VT);
        expect(index.current().benchmarkShown).toBe(true);
        cleanup();
        const gain = open('kind=returns&benchmark=VT&returnsShow=gain', answer);
        await settled(gain);
        expect(gain.current().benchmarkShown).toBe(false);
        expect(gain.current().historyNote).toBeNull();
    });

    it('does not show a benchmark the ledger no longer holds', async () => {
        const gone: ReturnsBenchmark = { symbol: 'VT', name: null, currencyCode: null, unavailableReason: 'benchmark_not_in_ledger' };
        const m = open('kind=returns&benchmark=VT', resultOf([LEDGER_LINE], gone));
        await settled(m);
        expect(m.current().benchmarkShown).toBe(false);
        expect(m.current().historyNote).toBeNull();
    });

    it('says the first day its history is missing, and that the line breaks or is not drawn', async () => {
        const breaks = open('kind=returns&benchmark=VT', withBenchmark([
            { index: 100, benchmark: 100 }, { index: 104, benchmarkGap: '2026-02-28' }, { index: 106, benchmarkGap: '2026-03-31' },
        ]));
        await settled(breaks);
        expect(breaks.current().historyNote)
            .toBe('No VT history is stored for Feb 28, 2026 and 1 other point, so the benchmark line breaks there.');
        cleanup();
        const none = open('kind=returns&benchmark=VT', withBenchmark([{ index: 100, benchmarkGap: '2026-01-31' }]));
        await settled(none);
        expect(none.current().historyNote)
            .toBe('No VT history is stored for Jan 31, 2026, so no benchmark line is drawn.');
    });

    it('draws the benchmark against the combined line, and says its currency before the answer comes', async () => {
        let release: () => void = () => {};
        const held = new Promise<void>((resolve) => { release = resolve; });
        const eur = seriesOf('ledger', null, null, 'EUR', [{ index: 100 }]);
        const m = mountKindHook(useReturnsReport, 'kind=returns&accountIds=acct-b', {
            accounts: ACCOUNTS,
            routes: (stub) => { stub.on('GET', /\/reports\/returns-series$/, () => held.then(() => resultOf([eur]))); },
        });
        await waitFor(() => expect(m.current().running).toBe(true));
        // The one account the report names, before its series answers.
        await waitFor(() => expect(m.current().seriesCurrency).toBe('EUR'));
        release();
        await settled(m);
        expect(m.current().anchor).toBe(m.current().series[0]);
        expect(m.current().seriesCurrency).toBe('EUR');
    });

    it('says the ledger\'s currency before the answer comes when the report names no one account', async () => {
        let release: () => void = () => {};
        const held = new Promise<void>((resolve) => { release = resolve; });
        const m = mountKindHook(useReturnsReport, 'kind=returns', {
            accounts: ACCOUNTS,
            routes: (stub) => { stub.on('GET', /\/reports\/returns-series$/, () => held.then(() => resultOf([LEDGER_LINE]))); },
        });
        await waitFor(() => expect(m.current().running).toBe(true));
        await waitFor(() => expect(m.current().seriesCurrency).toBe('USD'));
        release();
        await settled(m);
    });
});

describe('useReturnsReport: missing rates', () => {
    const RATE: RateUnavailable = { fromCurrency: 'EUR', toCurrency: 'USD', date: '2026-02-28', reason: 'rate_unavailable' };

    it('names the rates a drawn line lacked on the chart, and every rate a cell needed on the table', async () => {
        const drawn = seriesOf('ledger', null, null, 'USD', [{ index: null, reason: 'rate_unavailable', rates: [RATE] }, { index: 100 }]);
        const mwrOnly = seriesOf('ledger', null, null, 'USD', [{ index: 100, rates: [RATE] }]);
        const chart = open('kind=returns', resultOf([drawn]));
        await settled(chart);
        expect(chart.current().missing).toEqual([RATE]);
        cleanup();
        const chartMwr = open('kind=returns', resultOf([mwrOnly]));
        await settled(chartMwr);
        expect(chartMwr.current().missing).toEqual([]);
        cleanup();
        const table = open('kind=returns&view=table', resultOf([mwrOnly]));
        await settled(table);
        expect(table.current().missing).toEqual([RATE]);
        expect(table.current().seriesMissing).toEqual([]);
    });
});

describe('useReturnsReport: the table as CSV', () => {
    it('is built from the answer already read, with the range in its name, and asks for nothing more', async () => {
        const m = open();
        await settled(m);
        const asks = m.stub.callsTo('GET', /\/reports\/returns-series$/).length;
        expect(m.current().csv.fileName).toBe(exportFileName('Returns', 'Since inception'));
        expect(await m.current().csv.build()).toBe(returnsTableCsv([LEDGER_LINE], null, true));
        expect(m.stub.callsTo('GET', /\/reports\/returns-series$/)).toHaveLength(asks);
    });
});
