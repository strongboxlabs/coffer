import type {
    PortfolioFigures,
    PortfolioGroup,
    PortfolioLotsResult,
    PortfolioResult,
    PortfolioRow,
} from '@/types/report';

// The Portfolio report's figures as the server sends them: both brokerages on
// 2026-10-31. Every name and figure is invented. The Account grouping's per-brokerage
// figures are derived from the holdings
// (each security's shares × its price; percents of the same total).

export const BROKERAGE = 'acct-brokerage';
export const RETIREMENT = 'acct-retirement';
export const US_TOTAL = 'sec-us-total';
export const BOND = 'sec-bond';
export const LARGE_CAP = 'sec-large-cap';
export const INTERNATIONAL = 'sec-international';
export const MONEY_MARKET = 'sec-money-market';

export const figures = (
    value: number | null,
    costBasis: number | null,
    unrealizedGain: number | null,
    gainPercent: number | null,
    percentOfPortfolio: number | null,
): PortfolioFigures => ({ value, costBasis, unrealizedGain, gainPercent, percentOfPortfolio });

export const security = (
    securityId: string,
    name: string,
    quantity: number,
    price: number,
    f: PortfolioFigures,
    over: Partial<PortfolioRow> = {},
): PortfolioRow => ({
    kind: 'security', securityId, ticker: null, name, accountId: null, accountName: null,
    quantity, price, pricedFrom: 'close', figures: f, currencyCode: 'USD', rateUnavailable: [], ...over,
});

export const cash = (accountId: string, accountName: string, value: number, percent: number): PortfolioRow => ({
    kind: 'cash', securityId: null, ticker: null, name: 'Cash', accountId, accountName,
    quantity: null, price: null, pricedFrom: null,
    figures: figures(value, null, null, null, percent), currencyCode: 'USD', rateUnavailable: [],
});

/** By security, both brokerages, on 2026-10-31. */
export function portfolioBySecurity(over: Partial<PortfolioResult> = {}): PortfolioResult {
    return {
        asOf: '2026-10-31',
        asOfUtc: '2026-10-31T23:59:59.999999Z',
        grouping: 'Security',
        currencyCode: 'USD',
        groups: [{
            groupId: null, groupName: null, subtotal: null, currencyCode: 'USD', rateUnavailable: [],
            rows: [
                security(US_TOTAL, 'US Total Market Index', 590, 148.2, figures(87_438, 66_160, 21_278, 32.2, 58.0)),
                security(BOND, 'Bond Index', 3_950, 9.87, figures(38_986.5, 40_290, -1_303.5, -3.2, 25.8)),
                security(LARGE_CAP, 'Large-Cap Stock B', 45, 212.64, figures(9_568.8, 7_740.5, 1_828.3, 23.6, 6.3)),
                security(INTERNATIONAL, 'International Index', 300, 31.05, figures(9_315, 9_012, 303, 3.4, 6.2)),
                security(MONEY_MARKET, 'Money Market Fund', 3_412.5, 1, figures(3_412.5, 3_412.5, 0, 0, 2.3)),
                cash(BROKERAGE, 'Brokerage', 2_104.6, 1.4),
            ],
        }],
        total: figures(150_825.4, 126_615, 22_105.8, 17.5, 100),
        rateUnavailable: [],
        ...over,
    };
}

/** The same holdings by account: each brokerage's securities, its cash and its subtotal. */
export function portfolioByAccount(): PortfolioResult {
    const brokerage: PortfolioGroup = {
        groupId: BROKERAGE, groupName: 'Brokerage', currencyCode: 'USD', rateUnavailable: [],
        subtotal: figures(52_110.4, 41_112.5, 8_893.3, 21.6, 34.6),
        rows: [
            security(US_TOTAL, 'US Total Market Index', 210, 148.2, figures(31_122, 24_360, 6_762, 27.8, 20.6), { accountId: BROKERAGE, accountName: 'Brokerage' }),
            security(LARGE_CAP, 'Large-Cap Stock B', 45, 212.64, figures(9_568.8, 7_740.5, 1_828.3, 23.6, 6.3), { accountId: BROKERAGE, accountName: 'Brokerage' }),
            security(INTERNATIONAL, 'International Index', 300, 31.05, figures(9_315, 9_012, 303, 3.4, 6.2), { accountId: BROKERAGE, accountName: 'Brokerage' }),
            cash(BROKERAGE, 'Brokerage', 2_104.6, 1.4),
        ],
    };
    const retirement: PortfolioGroup = {
        groupId: RETIREMENT, groupName: 'Retirement Account', currencyCode: 'USD', rateUnavailable: [],
        subtotal: figures(98_715, 85_502.5, 13_212.5, 15.5, 65.4),
        rows: [
            security(US_TOTAL, 'US Total Market Index', 380, 148.2, figures(56_316, 41_800, 14_516, 34.7, 37.3), { accountId: RETIREMENT, accountName: 'Retirement Account' }),
            security(BOND, 'Bond Index', 3_950, 9.87, figures(38_986.5, 40_290, -1_303.5, -3.2, 25.8), { accountId: RETIREMENT, accountName: 'Retirement Account' }),
            security(MONEY_MARKET, 'Money Market Fund', 3_412.5, 1, figures(3_412.5, 3_412.5, 0, 0, 2.3), { accountId: RETIREMENT, accountName: 'Retirement Account' }),
        ],
    };
    return { ...portfolioBySecurity(), grouping: 'Account', groups: [brokerage, retirement] };
}

/** US Total Market Index's lots on 2026-10-31, across both brokerages. */
export function usTotalLots(over: Partial<PortfolioLotsResult> = {}): PortfolioLotsResult {
    const lot = (accountId: string, accountName: string, acquiredOn: string, quantity: number, cost: number, value: number, unrealizedGain: number, term: 'Short' | 'Long') =>
        ({ accountId, accountName, acquiredOn, quantity, cost, value, unrealizedGain, term });
    return {
        asOf: '2026-10-31', securityId: US_TOTAL, ticker: null, name: 'US Total Market Index', accountId: null,
        quantity: 590,
        lots: [
            lot(RETIREMENT, 'Retirement Account', '2020-09-10', 200, 20_200, 29_640, 9_440, 'Long'),
            lot(BROKERAGE, 'Brokerage', '2021-03-15', 120, 11_850, 17_784, 5_934, 'Long'),
            lot(BROKERAGE, 'Brokerage', '2023-06-02', 90, 12_510, 13_338, 828, 'Long'),
            lot(RETIREMENT, 'Retirement Account', '2026-02-20', 180, 21_600, 26_676, 5_076, 'Short'),
        ],
        total: { quantity: 590, cost: 66_160, value: 87_438, unrealizedGain: 21_278 },
        currencyCode: 'USD',
        rateUnavailable: [],
        ...over,
    };
}
