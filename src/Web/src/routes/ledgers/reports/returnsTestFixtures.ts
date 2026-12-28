import type { ReturnsReason, ReturnsSeries, ReturnsSeriesPoint, ReturnsSeriesResult } from '@/types/report';

// Returns series as the endpoint sends them, for the tests that draw the chart or the table without the page.
// Every account, name and figure is invented.

export const RETURNS_ENDS = ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31', '2026-06-30'];

export interface Cell { index: number | null; gain?: number | null; reason?: ReturnsReason; mwr?: number | null }

/** One series from a row of cells, one per period end. */
export function seriesOf(
    scope: 'ledger' | 'account', name: string | null, id: string | null, currency: string, cells: Cell[],
): ReturnsSeries {
    const points: ReturnsSeriesPoint[] = cells.map((c, i) => {
        const prev = cells.slice(0, i).reverse().find((x) => x.index !== null)?.index ?? null;
        return {
            periodEnd: `${RETURNS_ENDS[i]}T00:00:00Z`,
            index: c.index,
            indexUnavailableReason: c.index === null ? (c.reason ?? 'no_invested_base') : null,
            periodReturn: c.index !== null && prev !== null ? c.index / prev - 1 : null,
            periodReturnUnavailableReason: c.index !== null && prev === null ? 'before_first_funding' : null,
            coveredDays: c.index === null ? 0 : 30 * (i + 1),
            gain: c.gain ?? null,
            gainUnavailableReason: c.gain == null ? 'no_invested_base' : null,
            mwrTrailingYear: c.mwr ?? null,
            mwrUnavailableReason: c.mwr == null ? 'under_a_year_covered' : null,
            rateUnavailable: [],
            benchmark: null,
            benchmarkUnavailableReason: null,
            benchmarkUnavailableDate: null,
            benchmarkRateUnavailable: [],
        };
    });
    return { scope, accountIds: null, accountId: id, accountName: name, currencyCode: currency, points };
}

/** Starts a period late. */
export const LEDGER_SERIES = seriesOf('ledger', null, null, 'USD', [
    { index: null, reason: 'before_first_funding' },
    { index: 100, gain: 0 },
    { index: 104, gain: 400 },
    { index: 108, gain: 900 },
    { index: 110, gain: 1000 },
    { index: 112.4, gain: 1240, mwr: 0.071 },
]);

/** Stops for two periods in the middle, then resumes. */
export const GAPPED = seriesOf('account', 'Brokerage A', 'acct-a', 'USD', [
    { index: 100, gain: 0 },
    { index: 103, gain: 300 },
    { index: null },
    { index: null },
    { index: 105, gain: 500 },
    { index: 107, gain: 700 },
]);

export const STEADY = seriesOf('account', 'Brokerage B', 'acct-b', 'EUR', [
    { index: null, reason: 'before_first_funding' },
    { index: 100, gain: 0 },
    { index: 101, gain: 80 },
    { index: 102, gain: 150 },
    { index: 104, gain: 310 },
    { index: 106, gain: 460 },
]);

export function returnsResultOf(series: ReturnsSeries[]): ReturnsSeriesResult {
    return {
        from: '2026-01-01T00:00:00Z', to: '2026-06-30T00:00:00Z', interval: 'month', series, benchmark: null,
        computedAt: '2026-07-01T00:00:00Z', engineVersion: 'test', summary: null,
    };
}
