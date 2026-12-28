import type {
    SecurityDetail, SecurityHolding, SecurityHoldingLot, SecurityHoldings, SecuritySummary,
} from '@/lib/types';
import { formatLedgerDate as formatDate } from '@/lib/dates';
import {
    atDisplayPrecision, formatCurrency, formatPrice, formatQuantity, pricePlacesCap, productAtMinorUnits,
    quotientAtPlaces,
} from '@/lib/money';

import type { Figure, Tone } from '../holdingsFigures';

// The figures a security's page and the securities catalog print, decided apart from the markup:
// which figure reads "no rate", which a dash, which is red. The desktop page and tabs render from
// here and so does the phone's, so the rules (ADR-0114 D5-D15, ADR-0023 §H) live in one place.
// Pure module (no React): a figure that needs a missing rate is data here (`noRate`), drawn by the
// caller with the app's "no rate" marker.
//
// Every figure is the server's, in the currency its read names; nothing here sums across
// currencies. Prices (the latest price, a unit cost, an average cost per share) print through
// formatPrice and money through formatCurrency at its currency's places (ADR-0114 D15). A gain
// takes its sign and its red from the figure as it prints, so a residue below one minor unit is a
// zero, never a red negative zero.

export type { Figure, Tone };

/** A figure with no value and no rate to blame: this em dash, as the security pages have always printed it. */
export const DASH = '\u2014';

const text = (value: string): Figure => ({ text: value });

/** A money amount, or a dash when the server sent none. */
const money = (value: number | null, currency: string): string => (value === null ? DASH : formatCurrency(value, currency));

/** The class a gain tone draws: red for a loss, otherwise the text colour it sits in (never green). */
export const lossClass = (tone: Tone): string => (tone === 'danger' ? 'text-state-danger' : '');

/** A gain's tone, read off the figure as it prints at its currency's places. */
function shownGainTone(gain: number | null, currency: string): Tone {
    return gain !== null && atDisplayPrecision(gain, currency) < 0 ? 'danger' : 'default';
}

// ---- The page's hero -----------------------------------------------------------------------

/** One stat of the hero, in the order the page draws them. */
export interface SecurityStat {
    readonly label: 'Latest price' | 'Total quantity' | 'Cost basis' | 'Market value' | 'Unrealized';
    readonly figure: Figure;
    /** The small line beneath: "as of <date>" under the price, "avg <price>/sh" under the cost basis. */
    readonly sublabel?: string;
    /** Red when the figure prints as a loss; absent otherwise. */
    readonly tone?: 'danger';
}

export interface SecurityHeroFigures {
    readonly ticker: string | null;
    readonly name: string;
    /** The asset class in words ("unclassified" when none), then " · deactivated" for an inactive security. */
    readonly classLine: string;
    readonly stats: readonly SecurityStat[];
}

/**
 * The hero's figures. The price is in its own currency. The market value, the cost basis and the
 * unrealized gain sum the holdings across accounts, so they are combined figures in the reporting
 * currency, converted by the server (ADR-0114 D7); nothing here derives one. One that needs a
 * missing rate says "no rate", naming it (ADR-0114 D9); a market value or gain with no current
 * price is a dash. The average cost per share is worked out exactly and rounded once, at the most
 * places a price prints at, so it is the quotient of the decimals and not of two doubles.
 */
export function securityHeroFigures(detail: SecurityDetail): SecurityHeroFigures {
    const basis = detail.totalCostBasis;
    const cost = detail.costBasisCurrencyCode;
    const costPerShare =
        detail.totalQuantity !== 0 && basis !== null
            ? quotientAtPlaces(basis, detail.totalQuantity, pricePlacesCap(cost))
            : null;
    const gainCurrency = detail.unrealizedGainCurrencyCode;
    const shownGain = detail.unrealizedGain === null ? null : atDisplayPrecision(detail.unrealizedGain, gainCurrency);
    const marketValue = detail.marketValue;

    const stats: SecurityStat[] = [
        {
            label: 'Latest price',
            figure: text(detail.latestPrice !== null ? formatPrice(detail.latestPrice, detail.priceCurrencyCode) : DASH),
            sublabel: detail.latestPriceAsOf ? `as of ${formatDate(detail.latestPriceAsOf)}` : undefined,
        },
        {
            label: 'Total quantity',
            figure: text(detail.totalQuantity !== 0 ? formatQuantity(detail.totalQuantity) : '0'),
        },
        {
            label: 'Cost basis',
            figure: basis === null ? { noRate: detail.costBasisRateUnavailable } : text(formatCurrency(basis, cost)),
            sublabel: costPerShare !== null ? `avg ${formatPrice(costPerShare, cost)}/sh` : undefined,
        },
        {
            label: 'Market value',
            figure: marketValue !== null
                ? text(formatCurrency(marketValue, detail.marketValueCurrencyCode))
                : detail.marketValueRateUnavailable.length > 0
                    ? { noRate: detail.marketValueRateUnavailable }
                    : text(DASH),
        },
        {
            label: 'Unrealized',
            figure: shownGain !== null
                ? text(formatCurrency(shownGain, gainCurrency))
                : detail.unrealizedGainRateUnavailable.length > 0
                    ? { noRate: detail.unrealizedGainRateUnavailable }
                    : text(DASH),
            tone: shownGain !== null && shownGain < 0 ? 'danger' : undefined,
        },
    ];

    return {
        ticker: detail.ticker,
        name: detail.name,
        classLine: `${detail.assetClass?.replace(/_/g, ' ') ?? 'unclassified'}${!detail.isActive ? ' \u00b7 deactivated' : ''}`,
        stats,
    };
}

// ---- The Holdings tab ------------------------------------------------------------------------

/** One open lot, each figure in its brokerage's currency. */
export interface LotFigures {
    readonly acquired: string;
    readonly term: string;
    readonly shares: string;
    readonly unitCost: string;
    readonly cost: string;
    readonly value: string;
    readonly gain: { readonly text: string; readonly tone: Tone };
}

/** A position's open lot, as it prints in the brokerage's currency `c`. */
export function lotFigures(l: SecurityHoldingLot, c: string): LotFigures {
    return {
        acquired: formatDate(l.acquiredOn),
        term: l.term,
        shares: formatQuantity(l.quantity),
        unitCost: formatPrice(l.unitCost, c),
        cost: formatCurrency(l.cost, c),
        value: money(l.value, c),
        gain: { text: money(l.unrealizedGain, c), tone: shownGainTone(l.unrealizedGain, c) },
    };
}

/** One brokerage's position: its figures in its own currency, and its lots oldest first. */
export interface HoldingFigures {
    readonly accountId: string;
    readonly accountName: string;
    readonly currency: string;
    readonly shares: string;
    /** The cost per share, a dash for a position of no shares. */
    readonly avgCost: string;
    readonly costBasis: string;
    readonly value: Figure;
    readonly gain: { readonly figure: Figure; readonly tone: Tone };
    readonly lots: readonly LotFigures[];
}

export function holdingFigures(h: SecurityHolding): HoldingFigures {
    const c = h.currencyCode;
    return {
        accountId: h.accountId,
        accountName: h.accountName,
        currency: c,
        shares: formatQuantity(h.quantity),
        avgCost: h.quantity !== 0 ? formatPrice(h.costBasis / h.quantity, c) : DASH,
        costBasis: formatCurrency(h.costBasis, c),
        value: h.value === null && (h.rateUnavailable?.length ?? 0) > 0
            ? { noRate: h.rateUnavailable! }
            : text(money(h.value, c)),
        gain: { figure: text(money(h.unrealizedGain, c)), tone: shownGainTone(h.unrealizedGain, c) },
        lots: h.lots.map((l) => lotFigures(l, c)),
    };
}

/** The Total row, in the reporting currency, which equals the page's figures above. */
export interface HoldingsTotalFigures {
    readonly currency: string;
    readonly shares: string;
    readonly avgCost: string;
    readonly costBasis: Figure;
    readonly value: Figure;
    readonly gain: { readonly figure: Figure; readonly tone: Tone };
}

export function holdingsTotalFigures(data: SecurityHoldings): HoldingsTotalFigures {
    const reporting = data.currencyCode;
    const missing = data.rateUnavailable ?? [];
    /** A total null for want of a rate says so; null for no other reason is a dash. */
    const orMissing = (v: number | null): Figure =>
        v === null ? (missing.length > 0 ? { noRate: missing } : text(DASH)) : text(formatCurrency(v, reporting));
    return {
        currency: reporting,
        shares: formatQuantity(data.totalQuantity),
        avgCost: data.totalCostBasis !== null && data.totalQuantity !== 0
            ? formatPrice(data.totalCostBasis / data.totalQuantity, reporting)
            : DASH,
        // The cost basis names its missing rates even when the list is empty: it has no dash.
        costBasis: data.totalCostBasis === null ? { noRate: missing } : text(formatCurrency(data.totalCostBasis, reporting)),
        value: orMissing(data.totalValue),
        gain: { figure: orMissing(data.totalUnrealizedGain), tone: shownGainTone(data.totalUnrealizedGain, reporting) },
    };
}

// ---- The catalog -----------------------------------------------------------------------------

/** One catalog row, in the catalog's own columns. */
export interface CatalogCardFigures {
    readonly ticker: string | null;
    readonly cusip: string | null;
    readonly name: string;
    /** The asset class in words (underscores as spaces), a dash when none. */
    readonly assetClass: string;
    /** Total quantity, a dash for a security that is not held. */
    readonly quantity: string;
    /** The latest price, in its own currency; a dash when there is none. */
    readonly price: string;
    /** What the quantity comes to at the latest price, in the price's currency, rounded once to its
     *  minor units; a dash for a security not held or not priced. */
    readonly amount: string;
}

export function catalogCardFigures(s: SecuritySummary): CatalogCardFigures {
    return {
        ticker: s.ticker,
        cusip: s.cusip,
        name: s.name,
        assetClass: s.assetClass?.replace(/_/g, ' ') ?? DASH,
        quantity: s.totalQuantity !== 0 ? formatQuantity(s.totalQuantity) : DASH,
        price: s.latestPrice !== null ? formatPrice(s.latestPrice, s.priceCurrencyCode) : DASH,
        amount: s.totalQuantity !== 0 && s.latestPrice !== null
            ? formatCurrency(productAtMinorUnits(s.totalQuantity, s.latestPrice, s.priceCurrencyCode), s.priceCurrencyCode)
            : DASH,
    };
}
