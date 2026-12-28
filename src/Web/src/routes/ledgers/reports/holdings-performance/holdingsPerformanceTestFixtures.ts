import type {
    HoldingPerformanceRow,
    HoldingsPerformanceResult,
    ReturnsBenchmark,
} from '@/types/report';

// The Holdings performance report's answer as the server sends it (camelCase, returns as
// fractions, dates as `yyyy-MM-dd` or an instant). Every name and figure is invented.
// Today is 2026-11-28 in the tests that use it.

export const BROKERAGE = 'acct-brokerage';
export const RETIREMENT = 'acct-retirement';
export const ALPHA = 'sec-alpha';
export const BETA = 'sec-beta';
export const GAMMA = 'sec-gamma';
export const DELTA = 'sec-delta';

/** The period ends of the fixture's series: six month ends, the last the last instant counted. */
export const DATES = [
    '2026-06-30T23:59:59.9999999Z',
    '2026-07-31T23:59:59.9999999Z',
    '2026-08-31T23:59:59.9999999Z',
    '2026-09-30T23:59:59.9999999Z',
    '2026-10-31T23:59:59.9999999Z',
    '2026-11-28T23:59:59.9999999Z',
];

/** The benchmark the ledger holds. */
export const VT: ReturnsBenchmark = { symbol: 'VT', name: 'Total World Fund', currencyCode: 'USD', unavailableReason: null };

/** A benchmark symbol the ledger no longer holds. */
export const VT_REMOVED: ReturnsBenchmark = { symbol: 'VT', name: null, currencyCode: null, unavailableReason: 'benchmark_not_in_ledger' };

const row = (over: Partial<HoldingPerformanceRow> & Pick<HoldingPerformanceRow, 'securityId' | 'name'>): HoldingPerformanceRow => ({
    ticker: null,
    endShares: null,
    endValue: null,
    startValue: 0,
    netBought: 0,
    income: 0,
    gain: 0,
    timeWeightedCumulative: null,
    timeWeightedAnnualized: null,
    reason: null,
    versusBenchmark: null,
    versusBenchmarkReason: null,
    coveredFrom: null,
    coveredTo: null,
    coveredDays: null,
    soldOn: null,
    addedOn: null,
    pricedAtCost: false,
    rateUnavailable: [],
    ...over,
});

/**
 * Alpha, held across the whole window with more than a year covered (a yearly rate); Beta,
 * added inside the window (under a year); Gamma, sold in full; and Delta, held with no
 * price (valued at cost). In the server's order: held by end value, then sold.
 */
export function holdingsRows(): HoldingPerformanceRow[] {
    return [
        row({
            securityId: ALPHA, ticker: 'ALP', name: 'Alpha Index Fund', endShares: 120.5, endValue: 15_000.25,
            startValue: 12_000, netBought: 1_000, income: 210.4, gain: 1_790.25,
            timeWeightedCumulative: 0.123, timeWeightedAnnualized: 0.0812, versusBenchmark: 0.021,
            coveredFrom: '2025-01-31T00:00:00Z', coveredTo: '2026-11-28T23:59:59.9999999Z', coveredDays: 667,
        }),
        row({
            securityId: BETA, ticker: 'BET', name: 'Beta Stock', endShares: 40, endValue: 6_100.5,
            startValue: 0, netBought: 5_800, income: 0, gain: 300.5,
            timeWeightedCumulative: 0.045, reason: 'under_a_year_covered', versusBenchmark: 0.01,
            coveredFrom: '2026-03-02T00:00:00Z', coveredTo: '2026-11-28T23:59:59.9999999Z', coveredDays: 272, addedOn: '2026-03-02',
        }),
        row({
            securityId: DELTA, name: 'Delta Fund With A Very Long Name That Must Be Cut Short Before The Figures', endShares: 10, endValue: 1_800,
            startValue: 1_800, netBought: 0, income: 0, gain: 0,
            timeWeightedCumulative: 0, reason: 'under_a_year_covered', versusBenchmark: -0.05,
            coveredFrom: '2026-01-01T00:00:00Z', coveredTo: '2026-11-28T23:59:59.9999999Z', coveredDays: 331, pricedAtCost: true,
        }),
        row({
            securityId: GAMMA, ticker: 'GAM', name: 'Gamma Bond', endShares: null, endValue: null,
            startValue: 2_000, netBought: -1_940, income: 12.5, gain: -47.5,
            timeWeightedCumulative: -0.031, reason: 'under_a_year_covered', versusBenchmark: -0.07,
            coveredFrom: '2026-01-01T00:00:00Z', coveredTo: '2026-05-04T00:00:00Z', coveredDays: 123, soldOn: '2026-05-04',
        }),
    ];
}

/** Every holding's line, one value per date, null where it is not held. */
export function holdingsLines(): { securityId: string; values: (number | null)[] }[] {
    return [
        { securityId: ALPHA, values: [0.05, 0.07, 0.09, 0.1, 0.11, 0.123] },
        { securityId: BETA, values: [0.01, 0.02, 0.0, 0.03, 0.04, 0.045] },
        { securityId: DELTA, values: [0, 0, 0, 0, 0, 0] },
        { securityId: GAMMA, values: [-0.031, null, null, null, null, null] },
    ];
}

export function holdingsResult(over: Partial<HoldingsPerformanceResult> = {}): HoldingsPerformanceResult {
    return {
        from: '2025-01-31T00:00:00Z',
        to: '2026-11-28T23:59:59.9999999Z',
        interval: 'month',
        scope: 'ledger',
        currencyCode: 'USD',
        holdings: holdingsRows(),
        combined: {
            startValue: 15_800, endValue: 22_900.75, netBought: 4_860, income: 222.9, gain: 2_042.75,
            timeWeightedCumulative: 0.098, timeWeightedAnnualized: 0.0571, reason: null,
            versusBenchmark: 0.012, versusBenchmarkReason: null,
            coveredFrom: '2025-01-31T00:00:00Z', coveredTo: '2026-11-28T23:59:59.9999999Z', coveredDays: 667,
            rateUnavailable: [],
        },
        unattributed: { income: 0, fees: 0, rateUnavailable: [] },
        series: {
            dates: DATES,
            combined: { values: [0.02, 0.03, 0.05, 0.07, 0.085, 0.098], reasons: [null, null, null, null, null, null] },
            holdings: holdingsLines(),
            benchmark: null,
        },
        benchmark: null,
        computedAt: '2026-11-28T12:00:00Z',
        engineVersion: 'test',
        ...over,
    };
}

/** The same answer with the benchmark VT drawn beside the combined line. */
export function withBenchmark(result: HoldingsPerformanceResult = holdingsResult()): HoldingsPerformanceResult {
    return {
        ...result,
        benchmark: VT,
        series: { ...result.series, benchmark: { values: [0.01, 0.02, 0.04, 0.05, 0.07, 0.086], reasons: [null, null, null, null, null, null] } },
    };
}
