import { describe, expect, it } from 'vitest';

import { rateUnavailableTitle } from '@/lib/conversion';

import { LEDGER_COLOURS, BENCHMARK_COLOURS, hueColours } from '../lineColours';
import {
    benchmarkFootnote, BENCHMARK_KEY, COMBINED_KEY, drawnLines, formatAxisPercent, formatPoints, hasLine,
    holdingKey, holdingReasonSentence, holdingsPerformanceCsv, holdingsPerformanceSpecFromSearch, lastValue, missingRates, plottableIds,
    reasonTitle, tickedIn,
} from './holdingsPerformanceModel';
import {
    ALPHA, BETA, DELTA, GAMMA, holdingsResult, VT, VT_REMOVED, withBenchmark,
} from './holdingsPerformanceTestFixtures';

// The Holdings performance report's spec, words and file, with no view around them.
// Every name and figure is invented.

describe('the spec read from a link', () => {
    it('fills since inception, monthly, no filter and no benchmark', () => {
        expect(holdingsPerformanceSpecFromSearch({ kind: 'holdings-performance' })).toEqual({
            kind: 'holdings-performance', measure: 'Net', groupBy: 'Account', bucket: 'Month', dateMode: 'Static',
            windowCount: undefined, windowUnit: undefined, windowAlign: undefined, from: undefined, to: undefined,
            accountIds: undefined, securityIds: undefined, benchmark: undefined,
        });
    });

    it('keeps the interval, the filters, the benchmark and the range it is given', () => {
        expect(holdingsPerformanceSpecFromSearch({
            kind: 'holdings-performance', bucket: 'Quarter', accountIds: ['acct-a'], securityIds: ['sec-a', 'sec-b'],
            benchmark: 'VT', dateMode: 'Static', from: '2025-01-01T00:00:00Z', to: '2026-01-01T00:00:00Z',
        })).toMatchObject({
            bucket: 'Quarter', accountIds: ['acct-a'], securityIds: ['sec-a', 'sec-b'], benchmark: 'VT',
            dateMode: 'Static', from: '2025-01-01T00:00:00Z', to: '2026-01-01T00:00:00Z',
        });
        expect(holdingsPerformanceSpecFromSearch({ kind: 'holdings-performance', dateMode: 'Sliding' }))
            .toMatchObject({ dateMode: 'Sliding', windowCount: 12, windowUnit: 'Month', windowAlign: true });
    });

    it('reads a period the report has no use for as a month, and an empty list or a bad symbol as none', () => {
        expect(holdingsPerformanceSpecFromSearch({ kind: 'holdings-performance', bucket: 'Day' }).bucket).toBe('Month');
        expect(holdingsPerformanceSpecFromSearch({ kind: 'holdings-performance', bucket: 'None' }).bucket).toBe('Month');
        const s = holdingsPerformanceSpecFromSearch({ kind: 'holdings-performance', accountIds: [], securityIds: [], benchmark: 'not a symbol' });
        expect(s.accountIds).toBeUndefined();
        expect(s.securityIds).toBeUndefined();
        expect(s.benchmark).toBeUndefined();
    });

    it('carries no key for which holdings are drawn', () => {
        const spec = holdingsPerformanceSpecFromSearch({ kind: 'holdings-performance', plotted: ['sec-a'] } as never);
        expect(Object.keys(spec).filter((k) => /plot|tick/i.test(k))).toEqual([]);
    });
});

describe('the words', () => {
    // A tenth is 10 points; the true minus, never a hyphen.
    it.each([
        [0.021, '+2.1'], [-0.05, '−5.0'], [0, '0.0'], [-0.00004, '0.0'], [0.1, '+10.0'], [1.2345, '+123.5'],
    ])('says %s points as %s', (f, text) => {
        expect(formatPoints(f)).toBe(text);
    });

    it.each([
        [0, '0%'], [0.1, '10%'], [-0.1, '−10%'], [0.25, '25%'], [0.05, '5%'], [0.0125, '1.3%'], [-0.0004, '0%'],
    ])('says an axis tick of %s as %s', (f, text) => {
        expect(formatAxisPercent(f)).toBe(text);
    });

    it('says under a year short, and any other reason as its sentence', () => {
        expect(reasonTitle('under_a_year_covered')).toBe('under a year covered');
        expect(reasonTitle('no_invested_base')).toBe('Nothing was held in this range, so there is no return to measure.');
        expect(reasonTitle('negative_cumulative_growth')).toBe('The holding was worth less than nothing, so there is no return to measure.');
        expect(reasonTitle('rate_unavailable')).toBe('A figure here needs an exchange rate the ledger does not hold.');
        expect(reasonTitle(null)).toBe('');
    });

    it('words under a year for a holding, not for the Returns report\'s rolling 12 months', () => {
        expect(holdingReasonSentence('under_a_year_covered')).toBe('Under a year was held, so a yearly rate would magnify a shorter stretch.');
        expect(holdingReasonSentence('under_a_year_covered')).not.toContain('12 months');
    });
});

describe('the lines', () => {
    it('finds a line\'s last value and whether it has one', () => {
        expect(lastValue([null, 0.1, null, 0.3, null])).toEqual({ i: 3, v: 0.3 });
        expect(lastValue([null, null])).toBeNull();
        // A zero is a value, never a gap.
        expect(lastValue([null, 0])).toEqual({ i: 1, v: 0 });
        expect(hasLine([null, 0])).toBe(true);
        expect(hasLine([null])).toBe(false);
    });

    it('offers every holding with a value at some period end, and no other', () => {
        const r = holdingsResult();
        r.series.holdings = r.series.holdings.map((h) => (h.securityId === GAMMA ? { ...h, values: [null, null, null, null, null, null] } : h));
        expect(plottableIds(r)).toEqual([ALPHA, BETA, DELTA]);
    });

    it('keeps the ticks that name a plottable holding, in the table\'s order', () => {
        const r = holdingsResult();
        expect(tickedIn(r, new Set([GAMMA, ALPHA, 'sec-gone']))).toEqual([ALPHA, GAMMA]);
        expect(tickedIn(r, new Set())).toEqual([]);
    });

    it('draws the combined line alone when nothing is ticked, and the benchmark beside it when there is one', () => {
        expect(drawnLines(holdingsResult(), []).map((d) => d.key)).toEqual([COMBINED_KEY]);
        expect(drawnLines(withBenchmark(), []).map((d) => [d.key, d.kind, d.name])).toEqual([
            [COMBINED_KEY, 'combined', 'All holdings'],
            [BENCHMARK_KEY, 'benchmark', 'Total World Fund (VT)'],
        ]);
    });

    it('draws each ticked holding between them, by its ticker or name, in the table\'s order whatever order it was ticked in', () => {
        const lines = drawnLines(withBenchmark(), [GAMMA, ALPHA]);
        expect(lines.map((d) => [d.key, d.kind, d.name])).toEqual([
            [COMBINED_KEY, 'combined', 'All holdings'],
            [holdingKey(ALPHA), 'holding', 'ALP'],
            [holdingKey(GAMMA), 'holding', 'GAM'],
            [BENCHMARK_KEY, 'benchmark', 'Total World Fund (VT)'],
        ]);
        expect(lines[0]!.colours).toBe(LEDGER_COLOURS);
        expect(lines.at(-1)!.colours).toBe(BENCHMARK_COLOURS);
    });

    it('keeps a holding\'s hue whichever others are ticked: its place in the table, not in the ticks', () => {
        const alone = drawnLines(holdingsResult(), [GAMMA]).find((d) => d.key === holdingKey(GAMMA))!;
        const among = drawnLines(holdingsResult(), [ALPHA, BETA, GAMMA]).find((d) => d.key === holdingKey(GAMMA))!;
        expect(alone.colours).toEqual(hueColours(3));
        expect(among.colours).toEqual(alone.colours);
        // Names the hues repeat past nine; the key and the tooltip tell them apart.
        expect(hueColours(9)).toEqual(hueColours(0));
    });

    it('draws no benchmark the ledger no longer holds, and no holding with no value', () => {
        const removed = { ...withBenchmark(), benchmark: VT_REMOVED };
        expect(drawnLines(removed, []).map((d) => d.key)).toEqual([COMBINED_KEY]);
        const r = holdingsResult();
        r.series.holdings = r.series.holdings.map((h) => (h.securityId === BETA ? { ...h, values: [null, null, null, null, null, null] } : h));
        expect(drawnLines(r, [BETA]).map((d) => d.key)).toEqual([COMBINED_KEY]);
    });

    it('leaves the combined line out when it has no value at all', () => {
        const r = holdingsResult();
        r.series.combined = { values: [null, null, null, null, null, null], reasons: Array(6).fill('rate_unavailable') };
        expect(drawnLines(r, [ALPHA]).map((d) => d.key)).toEqual([holdingKey(ALPHA)]);
    });
});

describe('the rates a figure needed', () => {
    it('names each pair and day once across the combined figures, the unattributed ones and every row', () => {
        const eur = { fromCurrency: 'EUR', toCurrency: 'USD', date: '2026-03-02', reason: 'rate_unavailable' as const };
        const gbp = { fromCurrency: 'GBP', toCurrency: 'USD', date: '2026-04-01', reason: 'rate_unavailable' as const };
        const r = holdingsResult();
        r.combined.rateUnavailable = [eur];
        r.unattributed.rateUnavailable = [eur, gbp];
        r.holdings[0]!.rateUnavailable = [gbp, eur];
        expect(missingRates(r)).toEqual([eur, gbp]);
        expect(missingRates(holdingsResult())).toEqual([]);
    });
});

describe('the benchmark footnote', () => {
    it('says nothing without a benchmark', () => {
        expect(benchmarkFootnote(null, 'USD')).toBeNull();
    });

    it('names the fund and says it starts from 0% the same day, as a total return', () => {
        const text = benchmarkFootnote(VT, 'USD')!;
        expect(text).toContain('The benchmark, Total World Fund (VT), is a total return');
        expect(text).toContain('starts from 0% on the same day as the combined line');
        expect(text).not.toContain('converted');
    });

    it('says a benchmark quoted in another currency is converted at each day\'s rate', () => {
        expect(benchmarkFootnote({ ...VT, currencyCode: 'EUR' }, 'USD')).toContain('Its closes are in EUR, converted into USD at each day’s rate.');
    });

    it('says a benchmark the ledger no longer holds is gone and where it comes back', () => {
        const text = benchmarkFootnote(VT_REMOVED, 'USD')!;
        expect(text).toBe('VT is no longer one of this ledger’s benchmarks, so no benchmark is drawn and there is no column. '
            + 'It comes back if VT is added again in Settings → Quotes.');
    });
});

describe('the file', () => {
    const lines = (text: string) => text.split('\r\n');

    it('writes a row per holding in the table\'s order and the combined row last', () => {
        const out = lines(holdingsPerformanceCsv(holdingsResult()));
        expect(out[0]).toBe('Holding,Ticker,Shares,Value,Income,Gain,Total return (%),A year (%),Covered from,Covered to,Covered days,Note,Currency');
        expect(out.slice(1, 6)).toEqual([
            'Alpha Index Fund,ALP,120.5,15000.25,210.40,1790.25,12.3,8.1,2025-01-31,2026-11-28,667,,USD',
            'Beta Stock,BET,40,6100.50,0.00,300.50,4.5,,2026-03-02,2026-11-28,272,"Added 2026-03-02. Under a year covered, so no yearly rate.",USD',
            expect.stringMatching(/^Delta Fund With A Very Long Name That Must Be Cut Short Before The Figures,,10,1800\.00,0\.00,0\.00,0\.0,,2026-01-01,2026-11-28,331,"Valued at cost where it had no price\. Under a year covered, so no yearly rate\.",USD$/),
            'Gamma Bond,GAM,,,12.50,-47.50,-3.1,,2026-01-01,2026-05-04,123,"Sold 2026-05-04. Under a year covered, so no yearly rate.",USD',
            'All holdings,,,22900.75,222.90,2042.75,9.8,5.7,2025-01-31,2026-11-28,667,,USD',
        ]);
        expect(out.at(-1)).toBe('');
    });

    it('adds the benchmark\'s column, in points, only while the ledger holds it', () => {
        const withBench = lines(holdingsPerformanceCsv(withBenchmark()));
        expect(withBench[0]).toContain('A year (%),vs VT (points),Covered from');
        expect(withBench[1]).toContain(',8.1,2.1,2025-01-31');
        expect(withBench[3]).toContain(',-5.0,');
        expect(withBench[5]).toContain(',5.7,1.2,2025-01-31');
        const removed = lines(holdingsPerformanceCsv({ ...withBenchmark(), benchmark: VT_REMOVED }));
        expect(removed[0]).not.toContain('vs VT');
    });

    it('writes "no rate" for a figure that needed a rate, and says why another is blank', () => {
        const r = holdingsResult();
        const eur = { fromCurrency: 'EUR', toCurrency: 'USD', date: '2026-03-02', reason: 'rate_unavailable' as const };
        r.holdings[1] = {
            ...r.holdings[1]!, endValue: null, income: null, gain: null, timeWeightedCumulative: null,
            timeWeightedAnnualized: null, reason: 'rate_unavailable', versusBenchmark: null, rateUnavailable: [eur],
        };
        const beta = lines(holdingsPerformanceCsv(r))[2]!;
        expect(beta).toBe('Beta Stock,BET,40,no rate,no rate,no rate,no rate,no rate,2026-03-02,2026-11-28,272,'
            + '"Added 2026-03-02. No EUR to USD rate for Mar 2, 2026.",USD');
    });

    it('guards a name a spreadsheet would run as a formula, and quotes one with a comma', () => {
        const r = holdingsResult();
        r.holdings[0] = { ...r.holdings[0]!, name: '=SUM(A1)', ticker: '+X' };
        r.holdings[1] = { ...r.holdings[1]!, name: 'Beta, Inc' };
        const out = lines(holdingsPerformanceCsv(r));
        expect(out[1]!.startsWith('\'=SUM(A1),\'+X,')).toBe(true);
        expect(out[2]!.startsWith('"Beta, Inc",BET,')).toBe(true);
    });

    it('writes the combined row\'s reason when it has no return', () => {
        const r = holdingsResult();
        r.combined = { ...r.combined, timeWeightedCumulative: null, timeWeightedAnnualized: null, reason: 'no_invested_base' };
        const note = lines(holdingsPerformanceCsv(r)).at(-2)!;
        expect(note).toContain('Nothing was held in this range');
        expect(note).not.toContain('index');
    });

    it('names the pair and the day in the combined row\'s note when a rate is missing', () => {
        const r = holdingsResult();
        const eur = { fromCurrency: 'EUR', toCurrency: 'USD', date: '2026-03-02', reason: 'rate_unavailable' as const };
        r.combined = {
            ...r.combined, timeWeightedCumulative: null, timeWeightedAnnualized: null,
            reason: 'rate_unavailable', rateUnavailable: [eur],
        };
        expect(lines(holdingsPerformanceCsv(r)).at(-2)).toContain(rateUnavailableTitle([eur]));
    });
});
