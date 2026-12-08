import type { NetWorthHistory, NetWorthHistoryPoint } from '@/lib/types';

import { CLUB_TREASURY } from '../balances/balancesTestFixtures';

// The Household ledger's net worth, Year to date by month (synthetic data):
// every name and figure is invented. Today is 2026-11-28.

export const point = (
    day: string, assets: number | null, liabilities: number | null, netWorth: number | null, change: number | null,
    over: Partial<NetWorthHistoryPoint> = {},
): NetWorthHistoryPoint => ({
    asOf: `${day}T23:59:59.999999Z`, assets, liabilities, netWorth, change,
    unpricedSecurityCount: 0, noHistory: false, rateUnavailable: [], ...over,
});

/** Eleven points: each month-end of the year, and today. */
export const YTD_POINTS: NetWorthHistoryPoint[] = [
    point('2026-01-31', 512_480.20, -219_940.15, 292_540.05, 2_635.39),
    point('2026-02-28', 514_905.66, -219_322.80, 295_582.86, 3_042.81),
    point('2026-03-31', 509_870.12, -218_790.44, 291_079.68, -4_503.18),
    point('2026-04-30', 516_240.90, -218_120.06, 298_120.84, 7_041.16),
    point('2026-05-31', 520_615.33, -217_505.61, 303_109.72, 4_988.88),
    point('2026-06-30', 523_980.47, -216_890.20, 307_090.27, 3_980.55),
    point('2026-07-31', 527_114.85, -216_402.97, 310_711.88, 3_621.61),
    point('2026-08-31', 525_602.10, -215_630.55, 309_971.55, -740.33),
    point('2026-09-30', 531_877.42, -214_960.33, 316_917.09, 6_945.54),
    point('2026-10-31', 537_653.30, -213_858.17, 323_795.13, 6_878.04),
    point('2026-11-28', 540_434.93, -213_042.63, 327_392.30, 3_597.17),
];

export const netWorthHistory = (over: Partial<NetWorthHistory> = {}): NetWorthHistory => ({
    fromUtc: '2026-01-01T00:00:00Z',
    toUtc: '2026-11-28T23:59:59.999999Z',
    interval: 'month',
    currencyCode: 'USD',
    points: YTD_POINTS,
    previous: point('2025-12-31', null, null, 289_904.66, null),
    excludedAccounts: [{ accountId: CLUB_TREASURY, name: 'Club Treasury', balance: null }],
    ...over,
});
