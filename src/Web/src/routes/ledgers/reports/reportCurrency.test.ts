import { describe, expect, it } from 'vitest';

import type { ReportResult } from '@/types/report';

import { currencyRules, reportRateUnavailable } from './reportCurrency';
import { groupTotal } from './reportTestFixtures';

// Every missing rate a report's figures needed (ADR-0114 D9), the compared window's
// among them. Every figure is invented.

const rate = (fromCurrency: string, date: string) => ({ fromCurrency, toCurrency: 'USD', date, reason: 'rate_unavailable' as const });

const BASE: ReportResult = {
    rows: [], total: 0, fromUtc: '2026-07-01T00:00:00Z', toUtc: '2026-10-01T00:00:00Z', periodTotals: [],
    groupTotals: [], currencyCode: 'USD', periodCount: null, averageTotal: null, previous: null,
};

describe('reportRateUnavailable', () => {
    it('lists the compared window\'s missing rates beside this window\'s', () => {
        const result: ReportResult = {
            ...BASE,
            total: null,
            rateUnavailable: [rate('CAD', '2026-08-03')],
            groupTotals: [groupTotal({
                groupId: 'cat-a', groupName: 'Category A', amount: 50, previous: null,
                previousRateUnavailable: [rate('EUR', '2026-04-15')],
            })],
            rest: { count: 1, total: 5, byPeriod: null, previous: null, previousRateUnavailable: [rate('GBP', '2026-04-20')] },
            previous: {
                fromUtc: '2026-04-01T00:00:00Z', toUtc: '2026-07-01T00:00:00Z', total: null, change: null, changePercent: null,
                rateUnavailable: [rate('EUR', '2026-04-15'), rate('GBP', '2026-04-20')],
            },
        };

        expect(reportRateUnavailable(result).map((r) => `${r.fromCurrency} ${r.date}`)).toEqual(expect.arrayContaining([
            'CAD 2026-08-03', 'EUR 2026-04-15', 'GBP 2026-04-20',
        ]));
    });

    it('lists the compared window\'s total gap when no group names one', () => {
        const result: ReportResult = {
            ...BASE,
            previous: {
                fromUtc: '2026-04-01T00:00:00Z', toUtc: '2026-07-01T00:00:00Z', total: null, change: null, changePercent: null,
                rateUnavailable: [rate('EUR', '2026-04-15')],
            },
        };
        expect(reportRateUnavailable(result)).toEqual([rate('EUR', '2026-04-15')]);
        expect(currencyRules(result, { measure: 'Spending', groupBy: 'Category', bucket: 'None', dateMode: 'Sliding' }).missing)
            .toEqual([rate('EUR', '2026-04-15')]);
    });

    it('is empty when every figure in both windows converted', () => {
        expect(reportRateUnavailable({
            ...BASE, previous: { fromUtc: '2026-04-01T00:00:00Z', toUtc: '2026-07-01T00:00:00Z', total: 0, change: 0, changePercent: null },
        })).toEqual([]);
    });
});
