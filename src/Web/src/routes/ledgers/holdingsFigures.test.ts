import { describe, expect, it } from 'vitest';

import {
    POSITIONS,
    SHAPE_CURRENCIES,
    type BoundaryPosition,
    type ShapeCurrency,
} from '@/lib/boundaryTestFixtures';
import {
    atDisplayPrecision,
    formatCurrency,
    formatPrice,
    formatShares,
    roundToMinorUnits,
} from '@/lib/money';
import type { PortfolioSummaryDto, PositionDto, RateUnavailable } from '@/lib/types';

import {
    NDASH,
    fmtPercent,
    portfolioFigures,
    positionFigures,
    shownPercentChange,
    toneClass,
} from './holdingsFigures';

/**
 * What the portfolio summary and a position print, over the boundary matrix (engineering
 * standards 5.2.1): every position in every currency of the money dimension, so a
 * whole-unit and a three-place currency are held to the same rules as a two-place one.
 * Every name and figure is synthetic.
 */

const CURRENCIES = Object.keys(SHAPE_CURRENCIES) as ShapeCurrency[];
const MATRIX = POSITIONS.flatMap((p) => CURRENCIES.map((c) => [`${p.name} in ${c}`, p, c] as const));

const MISSING: RateUnavailable[] = [
    { fromCurrency: 'EUR', toCurrency: 'USD', date: '2026-05-15', reason: 'rate_unavailable' },
];

function position(p: BoundaryPosition, currency: ShapeCurrency, over: Partial<PositionDto> = {}): PositionDto {
    const quantity = Number(p.quantity);
    const costPerShare = Number(p.buyPrice);
    const costBasis = roundToMinorUnits(quantity * costPerShare, currency);
    const currentValue = roundToMinorUnits(quantity * costPerShare * 1.25, currency);
    return {
        securityId: 'sec-1', ticker: 'IDX', name: 'Index Fund', assetClass: null,
        quantity, costBasis, costPerShare,
        currentPrice: costPerShare * 1.25, priceAsOf: '2026-05-15',
        currentValue, unrealizedGain: currentValue - costBasis, percentChange: 25,
        ...over,
    };
}

function summary(p: BoundaryPosition, currency: ShapeCurrency, over: Partial<PortfolioSummaryDto> = {}): PortfolioSummaryDto {
    const base = position(p, currency);
    const cash = roundToMinorUnits(base.costBasis / 4, currency);
    return {
        portfolioValue: base.currentValue, costBasis: base.costBasis,
        unrealizedGain: base.unrealizedGain, percentChange: base.percentChange,
        cashBalance: cash, total: base.currentValue! + cash,
        ...over,
    };
}

describe('positionFigures', () => {
    it.each(MATRIX)('prints a priced position as stored: %s', (_, p, currency) => {
        const dto = position(p, currency);
        const f = positionFigures(dto, currency);

        expect(f.title).toBe('IDX');
        expect(f.subtitle).toBe('Index Fund');
        expect(f.shares).toBe(formatShares(dto.quantity));
        expect(f.price).toEqual({ text: formatPrice(dto.currentPrice!, currency) });
        expect(f.costPerShare).toBe(formatPrice(dto.costPerShare, currency));
        expect(f.costBasis).toBe(formatCurrency(dto.costBasis, currency));
        expect(f.value).toEqual({ foreign: false, figure: { text: formatCurrency(dto.currentValue, currency) } });
        expect(f.gain).toEqual({
            figure: { text: formatCurrency(atDisplayPrecision(dto.unrealizedGain!, currency), currency) },
            tone: 'default',
        });
        expect(f.percent).toEqual({ figure: { text: '25.00%' }, tone: 'default' });
    });

    it.each(MATRIX)('draws a loss red and a residue below one minor unit as a plain zero: %s', (_, p, currency) => {
        const loss = positionFigures(position(p, currency, { unrealizedGain: -5, percentChange: -3.456 }), currency);
        expect(loss.gain.tone).toBe('danger');
        expect(loss.percent).toEqual({ figure: { text: '-3.46%' }, tone: 'danger' });

        // A tenth of the currency's smallest unit prints as a zero, so it is not a loss.
        const residue = -(10 ** -SHAPE_CURRENCIES[currency]) / 10;
        const zero = positionFigures(position(p, currency, { unrealizedGain: residue, percentChange: -0.004 }), currency);
        expect(zero.gain.tone).toBe('default');
        expect(zero.percent).toEqual({ figure: { text: '0.00%' }, tone: 'default' });
    });

    it.each(MATRIX)('prints an unpriced position\'s current figures as dashes: %s', (_, p, currency) => {
        const f = positionFigures(position(p, currency, {
            currentPrice: null, currentValue: null, unrealizedGain: null, percentChange: null,
        }), currency);

        expect(f.price).toEqual({ text: NDASH });
        expect(f.value).toEqual({ foreign: false, figure: { text: NDASH } });
        expect(f.gain).toEqual({ figure: { text: NDASH }, tone: 'subtle' });
        expect(f.percent).toEqual({ figure: { text: NDASH }, tone: 'subtle' });
    });

    it.each(MATRIX)('values a position priced in another currency at the account\'s, the price\'s beneath: %s', (_, p, currency) => {
        const priceCurrency = currency === 'USD' ? 'JPY' : 'USD';
        // The position's own figures, as inexact floats: the value in the price's currency
        // is quantity x current price, and the account's is that at a rate, each rounded
        // to its own currency's places as the API stores it.
        const quantity = Number(p.quantity);
        const currentPrice = Number(p.buyPrice) * 1.25;
        const inPrice = roundToMinorUnits(quantity * currentPrice, priceCurrency);
        const inAccount = roundToMinorUnits(quantity * currentPrice * 1.5, currency);
        const dto = position(p, currency, {
            priceCurrencyCode: priceCurrency, accountValue: inAccount, currentValue: inPrice,
        });
        const f = positionFigures(dto, currency);

        expect(f.price).toEqual({ text: formatPrice(dto.currentPrice!, priceCurrency) });
        expect(f.value).toEqual({
            foreign: true,
            inAccount: { text: formatCurrency(inAccount, currency) },
            inPrice: formatCurrency(inPrice, priceCurrency),
        });    });

    it('says no rate where the rate is missing, and a dash where a price is', () => {
        const [, p, currency] = MATRIX[0]!;
        const f = positionFigures(position(p, currency, {
            priceCurrencyCode: 'EUR', accountValue: null, unrealizedGain: null, percentChange: null,
            rateUnavailable: MISSING,
        }), currency);

        expect(f.value).toMatchObject({ foreign: true, inAccount: { noRate: MISSING } });
        expect(f.gain.figure).toEqual({ noRate: MISSING });
        expect(f.percent.figure).toEqual({ noRate: MISSING });
    });

    it('names a position without a ticker by its name alone', () => {
        const [, p, currency] = MATRIX[0]!;
        const f = positionFigures(position(p, currency, { ticker: null }), currency);

        expect(f.title).toBe('Index Fund');
        expect(f.subtitle).toBeNull();
    });
});

describe('portfolioFigures', () => {
    it.each(MATRIX)('prints the four figures at the currency\'s places: %s', (_, p, currency) => {
        const s = summary(p, currency);
        const f = portfolioFigures(s, currency);

        expect(f.total).toEqual({ text: formatCurrency(s.total, currency) });
        expect(f.portfolio).toEqual({ text: formatCurrency(s.portfolioValue, currency) });
        expect(f.cash).toEqual({ text: formatCurrency(s.cashBalance, currency) });
        expect(f.unrealized).toEqual({
            kind: 'gain',
            amount: formatCurrency(atDisplayPrecision(s.unrealizedGain!, currency), currency),
            percent: '25.00%',
            tone: 'default',
        });
    });

    it.each(MATRIX)('draws the unrealized figure red when either part prints as a loss: %s', (_, p, currency) => {
        const lossAmount = portfolioFigures(summary(p, currency, { unrealizedGain: -5, percentChange: 3 }), currency);
        const lossPercent = portfolioFigures(summary(p, currency, { unrealizedGain: 5, percentChange: -3 }), currency);
        // A gain that prints as a zero beside a percent that prints as a loss: red, as the percent is.
        const residue = -(10 ** -SHAPE_CURRENCIES[currency]) / 10;
        const zeroGain = portfolioFigures(summary(p, currency, { unrealizedGain: residue, percentChange: -3 }), currency);
        const zeroBoth = portfolioFigures(summary(p, currency, { unrealizedGain: residue, percentChange: -0.004 }), currency);

        expect(lossAmount.unrealized).toMatchObject({ kind: 'gain', tone: 'danger' });
        expect(lossPercent.unrealized).toMatchObject({ kind: 'gain', tone: 'danger' });
        expect(zeroGain.unrealized).toMatchObject({ kind: 'gain', tone: 'danger' });
        expect(zeroBoth.unrealized).toMatchObject({ kind: 'gain', tone: 'default', percent: '0.00%' });
    });

    it.each(MATRIX)('says no rate for a figure that needs one, and a dash for one with no value: %s', (_, p, currency) => {
        const needsRate = portfolioFigures(summary(p, currency, {
            total: null, portfolioValue: null, unrealizedGain: null, percentChange: null, rateUnavailable: MISSING,
        }), currency);
        const noValue = portfolioFigures(summary(p, currency, {
            total: null, unrealizedGain: null, percentChange: null,
        }), currency);

        expect(needsRate.total).toEqual({ noRate: MISSING });
        expect(needsRate.portfolio).toEqual({ noRate: MISSING });
        expect(needsRate.cash).toEqual({ text: formatCurrency(summary(p, currency).cashBalance, currency) });
        expect(needsRate.unrealized).toEqual({ kind: 'figure', figure: { noRate: MISSING } });
        expect(noValue.total).toEqual({ text: NDASH });
        expect(noValue.unrealized).toEqual({ kind: 'figure', figure: { text: NDASH } });
    });
});

describe('the percent and tone words', () => {
    it('prints two places with the sign on a loss only, and no negative zero', () => {
        expect(fmtPercent(25)).toBe('25.00%');
        expect(fmtPercent(-3.456)).toBe('-3.46%');
        expect(fmtPercent(-0.004)).toBe('0.00%');
        expect(fmtPercent(0.004)).toBe('0.00%');
        expect(shownPercentChange(-0.004)).toBe(-0);
        expect(shownPercentChange(-3.456)).toBe(-3.46);
    });

    it('colours by tone, never green', () => {
        expect(toneClass('danger')).toBe('text-state-danger');
        expect(toneClass('default')).toBe('text-text');
        expect(toneClass('subtle')).toBe('text-text-subtle');
    });
});
