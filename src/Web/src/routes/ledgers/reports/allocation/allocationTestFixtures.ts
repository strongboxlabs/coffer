import type { AllocationResult, AllocationRow } from '@/lib/types/portfolio';
import type { AllocationHolding, AllocationHoldingsResult } from '@/types/report';

// The Asset allocation report's figures as the server sends them: both brokerages on
// 2026-10-31. Every name and figure is invented. The holdings' percents of their class
// are derived from their values.

export const US_TOTAL = 'sec-us-total';
export const LARGE_CAP = 'sec-large-cap';
export const INTERNATIONAL = 'sec-international';
export const BOND = 'sec-bond';
export const MONEY_MARKET = 'sec-money-market';

export const bucket = (name: string, marketValue: number | null, percent: number | null, over: Partial<AllocationRow> = {}): AllocationRow => ({
    bucket: name, bucketId: null, marketValue, percent, currencyCode: 'USD', rateUnavailable: [], ...over,
});

/** By asset class on 2026-10-31. */
export function allocationByClass(over: Partial<AllocationResult> = {}): AllocationResult {
    return {
        buckets: [
            bucket('equity', 106_321.8, 71.5),
            bucket('fixed_income', 38_986.5, 26.2),
            bucket('cash', 3_412.5, 2.3),
        ],
        totalMarketValue: 148_720.8,
        asOf: '2026-10-31T23:59:59.999999Z',
        excludedBrokerageCash: 2_104.6,
        undecomposedMultiAssets: [],
        currencyCode: 'USD',
        rateUnavailable: [],
        ...over,
    };
}

/** The same holdings by security: each bucket the security, by its id. */
export function allocationBySecurity(): AllocationResult {
    return allocationByClass({
        buckets: [
            bucket('US Total Market Index', 87_438, 58.8, { bucketId: US_TOTAL }),
            bucket('Bond Index', 38_986.5, 26.2, { bucketId: BOND }),
            bucket('Large-Cap Stock B', 9_568.8, 6.4, { bucketId: LARGE_CAP }),
            bucket('International Index', 9_315, 6.3, { bucketId: INTERNATIONAL }),
            bucket('Money Market Fund', 3_412.5, 2.3, { bucketId: MONEY_MARKET }),
        ],
    });
}

export const holding = (securityId: string, name: string, value: number, percentOfBucket: number, over: Partial<AllocationHolding> = {}): AllocationHolding => ({
    securityId, ticker: null, name, accountId: null, accountName: null, value, share: 1, percentOfBucket,
    currencyCode: 'USD', rateUnavailable: [], ...over,
});

/** The Equity bucket's holdings (they add to the bucket's value). */
export function equityHoldings(over: Partial<AllocationHoldingsResult> = {}): AllocationHoldingsResult {
    return {
        bucket: 'equity', bucketId: null, asOf: '2026-10-31',
        holdings: [
            holding(US_TOTAL, 'US Total Market Index', 87_438, 82.2),
            holding(LARGE_CAP, 'Large-Cap Stock B', 9_568.8, 9.0),
            holding(INTERNATIONAL, 'International Index', 9_315, 8.8),
        ],
        total: 106_321.8,
        currencyCode: 'USD',
        rateUnavailable: [],
        ...over,
    };
}
