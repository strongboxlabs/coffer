import type { PortfolioSummaryDto, PositionDto, RateUnavailable } from '@/lib/types';
import { atDisplayPrecision, formatCurrency, formatPrice, formatShares } from '@/lib/money';

// The figures the portfolio summary and the positions table print, decided apart from
// the markup: which figure reads "no rate", which a dash, which is red. The desktop
// bar and table render from here and so does any other surface that shows the same
// summary or position, so the rules (ADR-0114 D5-D15, ADR-0023 §H) live in one place.
// Pure module (no React): a figure that needs a missing rate is data here (`noRate`),
// drawn by the caller with the app's "no rate" marker.

/** En dash: a figure with no value and no rate to blame. */
export const NDASH = '–';

/** A printed figure: its text, or the currencies whose missing rate it waits on. */
export type Figure = { readonly text: string } | { readonly noRate: readonly RateUnavailable[] };

/** A figure with this text. */
const text = (value: string): Figure => ({ text: value });

/** A figure null for want of a rate says so; one null for no other reason is a dash. */
function missingFigure(missing: readonly RateUnavailable[]): Figure {
    return missing.length > 0 ? { noRate: missing } : text(NDASH);
}

/** How a gain or a percent is drawn: a loss is red, a gain default text (never green,
 *  ADR-0023 §H), and one with no value subtle. */
export type Tone = 'danger' | 'default' | 'subtle';

/** The text-colour class of a tone. */
export function toneClass(tone: Tone): string {
    switch (tone) {
        case 'danger': return 'text-state-danger';
        case 'default': return 'text-text';
        case 'subtle': return 'text-text-subtle';
    }
}

/**
 * Two decimals, `-` on a loss and no sign on a gain (ADR-0023 §H). A change that prints
 * as a zero is a plain zero, as the gain beside it is, never a negative one.
 */
export function fmtPercent(value: number): string {
    const shown = value.toFixed(2);
    return `${/^-0\.0+$/.test(shown) ? shown.slice(1) : shown}%`;
}

/** A percent change at the two places `fmtPercent` prints it; a printed zero is never below zero. */
export function shownPercentChange(value: number): number {
    return Number(value.toFixed(2));
}

/** A loss is news, so it is red; a gain is default text, never green (ADR-0023 §H). */
export function gainTone(gain: number): Tone {
    return gain < 0 ? 'danger' : 'default';
}

export interface PortfolioFigures {
    total: Figure;
    portfolio: Figure;
    cash: Figure;
    /** Unrealized gain and percent: one span prints both, so it is red when either prints as a loss. */
    unrealized:
        | { readonly kind: 'figure'; readonly figure: Figure }
        | { readonly kind: 'gain'; readonly amount: string; readonly percent: string; readonly tone: Tone };
}

/**
 * The portfolio summary's four figures, in the account's currency. A figure that needs
 * a missing rate reads "no rate" (ADR-0114 D9); the server leaves one null for no other
 * reason, so a null with nothing named is a dash.
 */
export function portfolioFigures(
    summary: PortfolioSummaryDto,
    currency: string,
): PortfolioFigures {
    const missing = summary.rateUnavailable ?? [];
    const figure = (v: number | null): Figure => (
        v !== null ? text(formatCurrency(v, currency)) : missingFigure(missing));
    const { unrealizedGain, percentChange } = summary;
    return {
        total: figure(summary.total),
        portfolio: figure(summary.portfolioValue),
        cash: figure(summary.cashBalance),
        unrealized: unrealizedGain === null || percentChange === null
            ? { kind: 'figure', figure: figure(null) }
            : {
                kind: 'gain',
                amount: formatCurrency(atDisplayPrecision(unrealizedGain, currency), currency),
                percent: fmtPercent(percentChange),
                tone: gainTone(Math.min(
                    atDisplayPrecision(unrealizedGain, currency), shownPercentChange(percentChange))),
            },
    };
}

export interface PositionFigures {
    /** The ticker, else the name. */
    title: string;
    /** The name beneath the ticker; null when the title is the name already. */
    subtitle: string | null;
    shares: string;
    /** The latest price in its own currency; a dash when the position is unpriced. */
    price: Figure;
    costPerShare: string;
    costBasis: string;
    /** The value. A position priced in another currency is valued in the account's at
     *  the latest rate (`inAccount`), its value in the price's currency beneath
     *  (`inPrice`); one in the account's currency has one figure. */
    value:
        | { readonly foreign: false; readonly figure: Figure }
        | { readonly foreign: true; readonly inAccount: Figure; readonly inPrice: string | null };
    gain: { readonly figure: Figure; readonly tone: Tone };
    percent: { readonly figure: Figure; readonly tone: Tone };
}

/**
 * One position's figures, in the account's `currency`.
 *
 * Un-priced positions print their current* figures as a dash: better signal than a zero
 * amount / 0% which would imply "actually zero." The price is in its own currency: the
 * account's unless named (ADR-0114 D5). A position priced in another currency is valued
 * in the account's currency at the latest rate, `accountValue`, which is what the account
 * adds up and what the gain compares with the cost (ADR-0114 D7); its value in the
 * price's currency shows beneath, so the conversion can be read off the row.
 */
export function positionFigures(p: PositionDto, currency: string): PositionFigures {
    const hasPrice = p.currentPrice !== null;
    const priceCurrency = p.priceCurrencyCode ?? currency;
    const foreign = p.priceCurrencyCode !== undefined && p.priceCurrencyCode !== currency;
    const nullFigure = missingFigure(p.rateUnavailable ?? []);
    // The prices (price, cost per share) print through formatPrice, and the money through
    // formatCurrency at the currency's places (ADR-0114 D15). The gain takes its sign and
    // its red from the figure as it prints, so a residue below one minor unit is a zero.
    // The percent takes its own, from its two printed places: a gain that prints as a
    // zero beside a percent that prints as a loss leaves the percent red.
    const shownGain = p.unrealizedGain === null ? null : atDisplayPrecision(p.unrealizedGain, currency);
    const shownPercent = p.percentChange === null ? null : shownPercentChange(p.percentChange);

    return {
        title: p.ticker ?? p.name,
        subtitle: p.ticker !== null ? p.name : null,
        shares: formatShares(p.quantity),
        price: hasPrice ? text(formatPrice(p.currentPrice!, priceCurrency)) : text(NDASH),
        costPerShare: formatPrice(p.costPerShare, currency),
        costBasis: formatCurrency(p.costBasis, currency),
        value: !foreign
            ? {
                foreign: false,
                figure: p.currentValue !== null ? text(formatCurrency(p.currentValue, currency)) : text(NDASH),
            }
            : {
                foreign: true,
                inAccount: p.accountValue != null ? text(formatCurrency(p.accountValue, currency)) : nullFigure,
                inPrice: p.currentValue !== null ? formatCurrency(p.currentValue, priceCurrency) : null,
            },
        gain: {
            figure: shownGain !== null ? text(formatCurrency(shownGain, currency)) : nullFigure,
            tone: shownGain === null ? 'subtle' : gainTone(shownGain),
        },
        percent: {
            figure: p.percentChange !== null ? text(fmtPercent(p.percentChange)) : nullFigure,
            tone: shownPercent === null ? 'subtle' : gainTone(shownPercent),
        },
    };
}
