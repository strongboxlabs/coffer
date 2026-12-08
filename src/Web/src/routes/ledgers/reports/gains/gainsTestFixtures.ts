import type {
    GainSale,
    GainSalesResult,
    GainsFigures,
    GainsGroupTotal,
    GainsResult,
    GainsRow,
    ReportTaxTreatment,
} from '@/types/report';

// The Capital gains report's figures as the server sends them: the four sales of the
// year to date, Brokerage taxable and Retirement
// Account tax-deferred. Every name and figure is invented. The quarterly blocks are
// derived from those sales (each sale in the quarter of its date; a quarter's
// figures are its sales' sums), as is the by-security grouping of all four sales.

export const BROKERAGE = 'acct-brokerage';
export const RETIREMENT = 'acct-retirement';
export const LARGE_CAP = 'sec-large-cap';
export const INTERNATIONAL = 'sec-international';
export const BOND = 'sec-bond';
export const US_TOTAL = 'sec-us-total';

export const YTD_FROM = '2026-01-01T00:00:00Z';
export const YTD_TO = '2026-11-29T00:00:00Z';

export const figures = (
    proceeds: number | null,
    cost: number | null,
    shortTerm: number | null,
    longTerm: number | null,
    gain: number | null,
): GainsFigures => ({ proceeds, cost, shortTerm, longTerm, gain });

const ZERO = figures(0, 0, 0, 0, 0);

const treatment = (groupKey: ReportTaxTreatment, groupName: string, f: GainsFigures): GainsGroupTotal => ({
    groupId: null, groupKey, groupName, ticker: null, figures: f, currencyCode: 'USD', rateUnavailable: [],
});

const bySecurity = (groupId: string, groupName: string, f: GainsFigures): GainsGroupTotal => ({
    groupId, groupKey: null, groupName, ticker: null, figures: f, currencyCode: 'USD', rateUnavailable: [],
});

export const TAXABLE = treatment('Taxable', 'Taxable', figures(9_125, 8_888.15, -168, 404.85, 236.85));
export const TAX_DEFERRED = treatment('TaxDeferred', 'Tax-deferred', figures(17_270, 15_250, 0, 2_020, 2_020));
export const ALL_TOTAL = figures(26_395, 24_138.15, -168, 2_424.85, 2_256.85);
export const TAXABLE_TOTAL = figures(9_125, 8_888.15, -168, 404.85, 236.85);

/** Year to date, by tax treatment, no period. */
export function gainsByTreatment(over: Partial<GainsResult> = {}): GainsResult {
    return {
        rows: [],
        groupTotals: [TAXABLE, TAX_DEFERRED],
        periodTotals: [],
        total: ALL_TOTAL,
        currencyCode: 'USD',
        fromUtc: YTD_FROM,
        toUtc: YTD_TO,
        rateUnavailable: [],
        ...over,
    };
}

/** By security, kept to taxable accounts (gain, largest first). */
export function gainsTaxableBySecurity(): GainsResult {
    return {
        rows: [],
        groupTotals: [
            bySecurity(LARGE_CAP, 'Large-Cap Stock B', figures(2_985, 2_580.15, 0, 404.85, 404.85)),
            bySecurity(INTERNATIONAL, 'International Index', figures(6_140, 6_308, -168, 0, -168)),
        ],
        periodTotals: [],
        total: TAXABLE_TOTAL,
        currencyCode: 'USD',
        fromUtc: YTD_FROM,
        toUtc: YTD_TO,
        rateUnavailable: [],
    };
}

const row = (period: string, g: GainsGroupTotal, f: GainsFigures): GainsRow => ({ ...g, figures: f, period });

/** By tax treatment, quarterly: each sale in its quarter (derived). Q4 has none. */
export function gainsByTreatmentQuarterly(): GainsResult {
    return {
        rows: [
            row('2026-Q1', TAXABLE, figures(2_985, 2_580.15, 0, 404.85, 404.85)),
            row('2026-Q2', TAX_DEFERRED, figures(9_920, 10_200, 0, -280, -280)),
            row('2026-Q3', TAXABLE, figures(6_140, 6_308, -168, 0, -168)),
            row('2026-Q3', TAX_DEFERRED, figures(7_350, 5_050, 0, 2_300, 2_300)),
        ],
        groupTotals: [TAXABLE, TAX_DEFERRED],
        periodTotals: [
            { period: '2026-Q1', figures: figures(2_985, 2_580.15, 0, 404.85, 404.85) },
            { period: '2026-Q2', figures: figures(9_920, 10_200, 0, -280, -280) },
            { period: '2026-Q3', figures: figures(13_490, 11_358, -168, 2_300, 2_132) },
            { period: '2026-Q4', figures: ZERO },
        ],
        total: ALL_TOTAL,
        currencyCode: 'USD',
        fromUtc: YTD_FROM,
        toUtc: YTD_TO,
        rateUnavailable: [],
    };
}

const sale = (over: Partial<GainSale> & Pick<GainSale, 'sellLegId' | 'soldOn' | 'figures' | 'lots'>): GainSale => ({
    headerId: `h-${over.sellLegId}`,
    accountId: BROKERAGE,
    accountName: 'Brokerage',
    securityId: LARGE_CAP,
    ticker: null,
    securityName: 'Large-Cap Stock B',
    taxTreatment: 'Taxable',
    quantity: 0,
    term: 'Long',
    currencyCode: 'USD',
    rateUnavailable: [],
    ...over,
});

/** S2 then S1 (newest first): the sales behind Taxable · Total gain. */
export function taxableSales(): GainSalesResult {
    return {
        sales: [
            sale({
                sellLegId: 'leg-s2', soldOn: '2026-08-21', securityId: INTERNATIONAL, securityName: 'International Index',
                quantity: 200, figures: figures(6_140, 6_308, -168, 0, -168), term: 'Short',
                lots: [{ acquiredOn: '2026-01-15', quantity: 200, cost: 6_308, term: 'Short' }],
            }),
            sale({
                sellLegId: 'leg-s1', soldOn: '2026-03-12', quantity: 15, figures: figures(2_985, 2_580.15, 0, 404.85, 404.85),
                term: 'Long', lots: [{ acquiredOn: '2022-04-08', quantity: 15, cost: 2_580.15, term: 'Long' }],
            }),
        ],
        total: TAXABLE_TOTAL,
        currencyCode: 'USD',
        count: 2,
        offset: 0,
        limit: 100,
        hasMore: false,
        rateUnavailable: [],
    };
}
