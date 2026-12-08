import type {
    InvestmentIncomeLine,
    InvestmentIncomeLinesResult,
    ReportGroupTotal,
    ReportResult,
    ReportRow,
} from '@/types/report';

import { groupTotal } from '../reportTestFixtures';

// The Investment income report's figures as the server sends them (the summary's own
// shape, ADR-0118 D9): year to date, quarterly, by the category each payment was
// booked to. Every name and figure is invented. The by-security fixture is derived
// from these: 2026-Q3's five dividend lines by their
// security, and that quarter's interest, booked with no security.

export const BROKERAGE = 'acct-brokerage';
export const RETIREMENT = 'acct-retirement';
export const DIVIDENDS = 'cat-dividends';
export const DISTRIBUTIONS = 'cat-cap-gain-distributions';
export const INTEREST = 'cat-interest';
export const US_TOTAL = 'sec-us-total';
export const LARGE_CAP = 'sec-large-cap';
export const INTERNATIONAL = 'sec-international';
export const BOND = 'sec-bond';

export const YTD_FROM = '2026-01-01T00:00:00Z';
export const YTD_TO = '2026-11-29T00:00:00Z';

const cell = (period: string | null, groupId: string | null, groupName: string, amount: number): ReportRow => ({
    period, groupId, groupName, groupPath: [groupName], parentId: null, amount, currencyCode: 'USD',
});

/** Year to date, quarterly, by category. Group totals in name order, as a server might send them. */
export function incomeByCategoryQuarterly(over: Partial<ReportResult> = {}): ReportResult {
    const groups: ReportGroupTotal[] = [
        groupTotal({ groupId: DISTRIBUTIONS, groupName: 'Capital gain distributions', amount: 412.75, average: 103.19, percent: 20.6 }),
        groupTotal({ groupId: DIVIDENDS, groupName: 'Dividends', amount: 1_216.65, average: 304.16, percent: 60.7 }),
        groupTotal({ groupId: INTEREST, groupName: 'Interest', amount: 373.47, average: 93.37, percent: 18.6 }),
    ];
    return {
        rows: [
            cell('2026-Q1', DIVIDENDS, 'Dividends', 312.4),
            cell('2026-Q2', DIVIDENDS, 'Dividends', 335.1),
            cell('2026-Q3', DIVIDENDS, 'Dividends', 340.85),
            cell('2026-Q4', DIVIDENDS, 'Dividends', 228.3),
            cell('2026-Q4', DISTRIBUTIONS, 'Capital gain distributions', 412.75),
            cell('2026-Q1', INTEREST, 'Interest', 98.15),
            cell('2026-Q2', INTEREST, 'Interest', 101.62),
            cell('2026-Q3', INTEREST, 'Interest', 104.3),
            cell('2026-Q4', INTEREST, 'Interest', 69.4),
        ],
        total: 2_002.87,
        fromUtc: YTD_FROM,
        toUtc: YTD_TO,
        periodTotals: [
            { period: '2026-Q1', amount: 410.55 },
            { period: '2026-Q2', amount: 436.72 },
            { period: '2026-Q3', amount: 445.15 },
            { period: '2026-Q4', amount: 710.45 },
        ],
        groupTotals: groups,
        currencyCode: 'USD',
        rest: null,
        rateUnavailable: [],
        periodCount: 4,
        averageTotal: 500.72,
        previous: null,
        ...over,
    };
}

/** 2026-Q3 by security, no period (derived): its interest was booked with no security. */
export function incomeBySecurityQ3(): ReportResult {
    const g = (groupId: string | null, groupName: string, amount: number) => groupTotal({ groupId, groupName, amount });
    return {
        rows: [
            cell(null, US_TOTAL, 'US Total Market Index', 174.45),
            cell(null, BOND, 'Bond Index', 106.3),
            cell(null, null, '(no security)', 104.3),
            cell(null, INTERNATIONAL, 'International Index', 41.2),
            cell(null, LARGE_CAP, 'Large-Cap Stock B', 18.9),
        ],
        total: 445.15,
        fromUtc: '2026-07-01T00:00:00Z',
        toUtc: '2026-10-01T00:00:00Z',
        periodTotals: [],
        groupTotals: [
            g(US_TOTAL, 'US Total Market Index', 174.45),
            g(BOND, 'Bond Index', 106.3),
            g(null, '(no security)', 104.3),
            g(INTERNATIONAL, 'International Index', 41.2),
            g(LARGE_CAP, 'Large-Cap Stock B', 18.9),
        ],
        currencyCode: 'USD',
        rest: null,
        rateUnavailable: [],
        periodCount: null,
        averageTotal: null,
        previous: null,
    };
}

const line = (over: Partial<InvestmentIncomeLine> & Pick<InvestmentIncomeLine, 'legId' | 'postedOn' | 'amount'>): InvestmentIncomeLine => ({
    headerId: `h-${over.legId}`,
    accountId: BROKERAGE,
    accountName: 'Brokerage',
    categoryId: DIVIDENDS,
    categoryPath: ['Dividends'],
    securityId: US_TOTAL,
    ticker: null,
    securityName: 'US Total Market Index',
    action: 'dividend_cash',
    currencyCode: 'USD',
    convertedAmount: over.amount,
    ...over,
});

/** The five lines behind Dividends · 2026-Q3, newest first. */
export function dividendsQ3Lines(over: Partial<InvestmentIncomeLinesResult> = {}): InvestmentIncomeLinesResult {
    return {
        lines: [
            line({ legId: 'l1', postedOn: '2026-09-30', amount: 62.1 }),
            line({ legId: 'l2', postedOn: '2026-09-30', accountId: RETIREMENT, accountName: 'Retirement Account', action: 'dividend_reinvest', amount: 112.35 }),
            line({ legId: 'l3', postedOn: '2026-09-25', securityId: LARGE_CAP, securityName: 'Large-Cap Stock B', amount: 18.9 }),
            line({ legId: 'l4', postedOn: '2026-09-15', securityId: INTERNATIONAL, securityName: 'International Index', amount: 41.2 }),
            line({
                legId: 'l5', postedOn: '2026-07-31', accountId: RETIREMENT, accountName: 'Retirement Account',
                securityId: BOND, securityName: 'Bond Index', action: 'dividend_reinvest', amount: 106.3,
            }),
        ],
        count: 5,
        total: 340.85,
        currencyCode: 'USD',
        fromUtc: '2026-07-01T00:00:00Z',
        toUtc: '2026-10-01T00:00:00Z',
        offset: 0,
        limit: 100,
        hasMore: false,
        rateUnavailable: [],
        ...over,
    };
}
