import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, waitFor } from '@testing-library/react';

import type { HoldingsPerformanceResult } from '@/types/report';

import { accountOf, mountKindHook } from '../kindHookHarness';
import { exportFileName } from '../reportExport';
import {
    ALPHA, BETA, BROKERAGE, DELTA, GAMMA, VT, VT_REMOVED,
    holdingsResult, withBenchmark,
} from './holdingsPerformanceTestFixtures';
import { BENCHMARK_KEY, COMBINED_KEY, holdingKey, holdingsPerformanceCsv } from './holdingsPerformanceModel';
import { hiddenInactiveMessage, plottedLines, useHoldingsPerformanceReport } from './useHoldingsPerformanceReport';

// The Holdings performance report's page model (ADR-0127): the spec the URL holds, the
// holdings the chart plots, the lines it then draws, and the table as CSV. Ticks are
// desktop-only browser state: with none, the page draws the combined line and the
// benchmark, which is all the phone ever shows. The server is mocked at fetch with the
// server's wire shapes; every name and figure is invented. The report writes no money,
// and every figure is the server's, passed through. Today is 2026-11-28.

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 10, 28, 15, 0, 0));
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    cleanup();
});

const SINCE_INCEPTION = 'kind=holdings-performance';
const ACCOUNTS = [
    accountOf({ id: BROKERAGE, name: 'Brokerage', accountType: 'investment' }),
    accountOf({ id: 'acct-eur', name: 'Brokerage EUR', accountType: 'investment', currencyCode: 'EUR' }),
];
const keys = (r: HoldingsPerformanceResult, ticked: string[] = []) =>
    plottedLines(r, new Set(ticked)).lines.map((l) => l.key);

function open(search = SINCE_INCEPTION, answer: HoldingsPerformanceResult = holdingsResult(), role?: string) {
    return mountKindHook(useHoldingsPerformanceReport, search, {
        accounts: ACCOUNTS,
        role,
        routes: (stub) => {
            stub.on('GET', /\/securities$/, []);
            stub.on('GET', /\/reports\/holdings-performance$/, answer);
        },
    });
}
const settled = async (m: ReturnType<typeof open>) => {
    await waitFor(() => expect(m.current().result).toBeDefined());
    await waitFor(() => expect(m.current().running).toBe(false));
};

describe('plottedLines: the lines a result draws for the holdings ticked', () => {
    it('is the combined line with nothing ticked, and the benchmark after it when the ledger holds it', () => {
        expect(keys(holdingsResult())).toEqual([COMBINED_KEY]);
        expect(keys(withBenchmark())).toEqual([COMBINED_KEY, BENCHMARK_KEY]);
    });

    it('needs no ticks argument: the phone has none', () => {
        expect(plottedLines(withBenchmark()).lines.map((l) => l.key)).toEqual([COMBINED_KEY, BENCHMARK_KEY]);
        expect(plottedLines(withBenchmark()).plotted).toEqual([]);
    });

    it('draws each ticked holding that has a value, between the combined line and the benchmark, in the table\'s order', () => {
        expect(keys(withBenchmark(), [BETA, ALPHA])).toEqual([COMBINED_KEY, holdingKey(ALPHA), holdingKey(BETA), BENCHMARK_KEY]);
        expect(plottedLines(withBenchmark(), new Set([BETA, ALPHA])).plotted).toEqual([ALPHA, BETA]);
    });

    it('ignores a tick for a holding the result does not have, and for one with no value at any period end', () => {
        const noValue = holdingsResult();
        noValue.series.holdings = noValue.series.holdings.map((h) => (h.securityId === GAMMA ? { ...h, values: [null, null, null, null, null, null] } : h));
        expect(keys(noValue, ['sec-gone', GAMMA])).toEqual([COMBINED_KEY]);
        expect(plottedLines(noValue, new Set([GAMMA])).plotted).toEqual([]);
    });

    it('leaves a benchmark the ledger no longer holds out', () => {
        const gone = { ...withBenchmark(), benchmark: VT_REMOVED };
        expect(keys(gone)).toEqual([COMBINED_KEY]);
    });
});

describe('useHoldingsPerformanceReport: what it asks', () => {
    it('reads the spec from the URL: the interval, the benchmark and the accounts', async () => {
        const m = open('kind=holdings-performance&bucket=Quarter&benchmark=VT&accountIds=acct-brokerage', withBenchmark());
        await settled(m);
        const asked = m.stub.callsTo('GET', /\/reports\/holdings-performance$/).at(-1)!.search;
        expect(asked.get('interval')).toBe('quarter');
        expect(asked.get('benchmark')).toBe('VT');
        expect(asked.getAll('accountIds')).toEqual([BROKERAGE]);
        expect(m.current().title).toBe('Holdings performance');
        expect(m.current().benchmark).toEqual(VT);
    });

    it('shows inactive securities unless the URL unticks the box, and sends nothing for the default', async () => {
        const on = open();
        await settled(on);
        expect(on.current().showInactive).toBe(true);
        expect(on.stub.callsTo('GET', /\/reports\/holdings-performance$/).at(-1)!.search.has('showInactive')).toBe(false);
        cleanup();
        const off = open('kind=holdings-performance&showInactive=false');
        await settled(off);
        expect(off.current().showInactive).toBe(false);
    });

    it('can be edited by an editor and not by a viewer', async () => {
        const owner = open();
        await settled(owner);
        await waitFor(() => expect(owner.current().canEdit).toBe(true));
        cleanup();
        const viewer = open(SINCE_INCEPTION, holdingsResult(), 'viewer');
        await settled(viewer);
        expect(viewer.current().canEdit).toBe(false);
    });
});

describe('useHoldingsPerformanceReport: a control', () => {
    it('writes the patch into the URL under its kind, replaces the history entry and asks again', async () => {
        const m = open();
        await settled(m);
        const entries = m.router.history.length;
        act(() => m.current().patch({ bucket: 'Year' }));
        await waitFor(() => expect(m.router.state.location.search).toMatchObject({ kind: 'holdings-performance', bucket: 'Year' }));
        expect(m.router.history.length).toBe(entries);
        await waitFor(() => expect(m.stub.callsTo('GET', /\/reports\/holdings-performance$/).at(-1)!.search.get('interval')).toBe('year'));
    });

    it('says the currency a benchmark converts into: the one account\'s before the answer, the answer\'s after', async () => {
        let release: () => void = () => {};
        const held = new Promise<void>((resolve) => { release = resolve; });
        const m = mountKindHook(useHoldingsPerformanceReport, 'kind=holdings-performance&accountIds=acct-eur', {
            accounts: ACCOUNTS,
            routes: (stub) => {
                stub.on('GET', /\/securities$/, []);
                stub.on('GET', /\/reports\/holdings-performance$/, () => held.then(() => holdingsResult()));
            },
        });
        await waitFor(() => expect(m.current().running).toBe(true));
        await waitFor(() => expect(m.current().seriesCurrency).toBe('EUR'));
        release();
        await settled(m);
        expect(m.current().seriesCurrency).toBe('USD');
    });
});

describe('useHoldingsPerformanceReport: the ticks', () => {
    it('draws the combined line only, with nothing ticked, and nothing is plotted', async () => {
        const m = open();
        await settled(m);
        expect(m.current().plotted).toEqual([]);
        expect(m.current().lines.map((l) => l.key)).toEqual([COMBINED_KEY]);
        expect(m.current().anyLine).toBe(true);
        expect(m.current().plottable).toEqual([ALPHA, BETA, DELTA, GAMMA]);
    });

    it('draws a holding when it is ticked, and lets it go when it is ticked again', async () => {
        const m = open();
        await settled(m);
        act(() => m.current().toggle(ALPHA));
        expect(m.current().plotted).toEqual([ALPHA]);
        expect(m.current().lines.map((l) => l.key)).toEqual([COMBINED_KEY, holdingKey(ALPHA)]);
        act(() => m.current().toggle(ALPHA));
        expect(m.current().plotted).toEqual([]);
    });

    it('ticks every holding from the header, unticks them all the next time, and Clear lets them go', async () => {
        const m = open();
        await settled(m);
        act(() => m.current().toggleAll());
        expect(m.current().plotted).toEqual([ALPHA, BETA, DELTA, GAMMA]);
        act(() => m.current().toggleAll());
        expect(m.current().plotted).toEqual([]);
        act(() => m.current().toggle(BETA));
        act(() => m.current().clearTicks());
        expect(m.current().ticked.size).toBe(0);
    });

    it('keeps the ticks out of the URL, the request and the file', async () => {
        const m = open();
        await settled(m);
        const asks = m.stub.callsTo('GET', /\/reports\/holdings-performance$/).length;
        act(() => m.current().toggle(ALPHA));
        expect(m.router.state.location.search).not.toHaveProperty('ticked');
        expect(m.stub.callsTo('GET', /\/reports\/holdings-performance$/)).toHaveLength(asks);
        expect(await m.current().csv.build()).toBe(holdingsPerformanceCsv(holdingsResult()));
    });
});

describe('useHoldingsPerformanceReport: what the body says', () => {
    it('names each missing rate once, and the notes under the table', async () => {
        const rate = { fromCurrency: 'EUR', toCurrency: 'USD', date: '2026-10-31', reason: 'rate_unavailable' as const };
        const base = withBenchmark();
        const answer: HoldingsPerformanceResult = {
            ...base,
            combined: { ...base.combined, rateUnavailable: [rate] },
            unattributed: { income: 12.34, fees: 0, rateUnavailable: [rate] },
            holdings: base.holdings.map((h, i) => (i === 0 ? { ...h, rateUnavailable: [rate] } : h)),
        };
        const m = open(SINCE_INCEPTION, answer);
        await settled(m);
        expect(m.current().missing).toEqual([rate]);
        expect(m.current().unattributedShown).toBe(true);
        expect(m.current().benchNote).toContain('The benchmark, Total World Fund (VT), is a total return');
    });

    it('shows no unattributed note when income and fees are both zero and nothing needs a rate', async () => {
        const m = open();
        await settled(m);
        expect(m.current().unattributedShown).toBe(false);
        expect(m.current().benchNote).toBeNull();
    });

    it('says no holding is in the window, in the sentence for a filter, none, or hidden inactive securities', async () => {
        const empty = holdingsResult({ holdings: [] });
        const plain = open(SINCE_INCEPTION, empty);
        await settled(plain);
        expect(plain.current().noHoldings).toBe(true);
        expect(plain.current().noHoldingsText)
            .toBe('Holdings performance needs shares held in an investment account. Widen the window, or choose Since inception.');
        cleanup();
        const filtered = open(`${SINCE_INCEPTION}&accountIds=${BROKERAGE}`, empty);
        await settled(filtered);
        expect(filtered.current().noHoldingsText)
            .toBe('No holding in this window matches the filters. Widen the window, or change the filters.');
        cleanup();
        const hidden = open(SINCE_INCEPTION, holdingsResult({ holdings: [], hiddenInactive: 2 }));
        await settled(hidden);
        expect(hidden.current().hidden).toBe(2);
        expect(hidden.current().noHoldingsText).toBe(hiddenInactiveMessage(2));
    });

    it('says a filter on accounts the ledger no longer has before anything else', async () => {
        const m = open(`${SINCE_INCEPTION}&accountIds=acct-gone`, holdingsResult({ holdings: [] }));
        await settled(m);
        await waitFor(() => expect(m.current().noHoldingsText)
            .toBe('Nothing matches: the account this report is filtered on no longer exists.'));
    });

    it('says the hidden count in the singular and the plural', () => {
        expect(hiddenInactiveMessage(1)).toBe('1 inactive security is hidden. Tick Show inactive securities to list them.');
        expect(hiddenInactiveMessage(3)).toBe('3 inactive securities are hidden. Tick Show inactive securities to list them.');
    });

    it('is no dates when the range holds no period end, and not before it answers', async () => {
        const m = open();
        await settled(m);
        expect(m.current().noDates).toBe(false);
        cleanup();
        const none = open(SINCE_INCEPTION, holdingsResult({ series: { ...holdingsResult().series, dates: [] } }));
        await settled(none);
        expect(none.current().noDates).toBe(true);
    });
});

describe('useHoldingsPerformanceReport: the table as CSV', () => {
    it('is built from the answer already read, with the range in its name, and asks for nothing more', async () => {
        const m = open();
        await settled(m);
        const asks = m.stub.callsTo('GET', /\/reports\/holdings-performance$/).length;
        expect(m.current().csv.fileName).toBe(exportFileName('Holdings performance', 'Since inception'));
        expect(await m.current().csv.build()).toBe(holdingsPerformanceCsv(holdingsResult()));
        expect(m.stub.callsTo('GET', /\/reports\/holdings-performance$/)).toHaveLength(asks);
    });
});
