import { describe, expect, it } from 'vitest';

import {
    CURRENCY_SHAPES,
    POSITIONS,
    PRODUCTION_99,
    SHAPE_CURRENCIES,
    type BoundaryPosition,
    type ShapeCurrency,
} from '@/lib/boundaryTestFixtures';
import { formatLedgerDate } from '@/lib/dates';
import { formatCurrency, formatPrice, formatQuantity, pricePlacesCap } from '@/lib/money';
import type {
    RateUnavailable, SecurityDetail, SecurityHolding, SecurityHoldings, SecuritySummary,
} from '@/lib/types';

import {
    DASH,
    catalogCardFigures,
    holdingFigures,
    holdingsTotalFigures,
    lossClass,
    lotFigures,
    securityHeroFigures,
} from './securityFigures';

/**
 * What a security's page and the catalog print, over the boundary matrix (engineering standards
 * 5.2.1): every position in every currency of the money dimension, so a whole-unit and a three-place
 * currency are held to the same rules as a two-place one. The expected figures are worked out here on
 * BigInt, independently of lib/decimal, so a test asserts against them rather than against the
 * arithmetic it is testing. Every name and figure is synthetic.
 */

const CURRENCIES = Object.keys(SHAPE_CURRENCIES) as ShapeCurrency[];
const MATRIX = POSITIONS.flatMap((p) => CURRENCIES.map((c) => [`${p.name} in ${c}`, p, c] as const));

const MISSING: RateUnavailable[] = [
    { fromCurrency: 'EUR', toCurrency: 'USD', date: '2026-05-15', reason: 'rate_unavailable' },
];

// ---- BigInt oracle ----------------------------------------------------------------------------

const QS = 12;

/** `text` as units at `scale` decimals. */
function units(text: string, scale: number): bigint {
    const [whole = '0', fraction = ''] = text.split('.');
    if (fraction.length > scale) throw new Error(`${text} has more than ${scale} places`);
    return BigInt(whole + fraction.padEnd(scale, '0'));
}

/** Units at `scale` as plain decimal text with exactly `scale` places. */
function text(u: bigint, scale: number): string {
    const digits = u.toString().padStart(scale + 1, '0');
    return scale === 0 ? digits : `${digits.slice(0, -scale)}.${digits.slice(-scale)}`;
}

/** Round-half-away division of non-negative integers. */
const divRound = (n: bigint, d: bigint): bigint => (n * 2n + d) / (d * 2n);

/** a x b rounded to `places`, half away from zero (a and b non-negative decimal texts). */
function product(a: string, b: string, places: number): string {
    const scale = QS + QS;
    const u = units(a, QS) * units(b, QS);
    return text(divRound(u, 10n ** BigInt(scale - places)), places);
}

/** a / b rounded to `places`, half away from zero. */
function quotient(a: string, b: string, places: number): string {
    const n = units(a, QS) * 10n ** BigInt(places);
    return text(divRound(n, units(b, QS)), places);
}

// ---- fixtures ----------------------------------------------------------------------------------

/** The latest price of a position bought at `buyPrice`: a quarter above it, so the position is in gain. */
const latestOf = (p: BoundaryPosition): string => product(p.buyPrice, '1.25', 6);

function detail(p: BoundaryPosition, currency: ShapeCurrency, over: Partial<SecurityDetail> = {}): SecurityDetail {
    const places = SHAPE_CURRENCIES[currency];
    const latest = latestOf(p);
    return {
        id: 'sec-1', version: 1, ticker: 'FNDA', cusip: null, name: 'Fund A', assetClass: 'multi_asset',
        exchange: null, isActive: true,
        totalQuantity: Number(p.quantity),
        totalCostBasis: Number(product(p.quantity, p.buyPrice, places)),
        latestPrice: Number(latest), latestPriceAsOf: '2026-10-01', recentPrices: [], quoteSymbol: null,
        autoPrice: true, quoteSymbolPublic: true, vehicleType: null, region: null, equitySize: null,
        equityStyle: null, fiDuration: null, fiCredit: null, taxCharacter: null,
        classificationSource: null, classificationConfidence: null,
        priceCurrencyCode: currency, holdingsCurrencyCode: currency,
        shareDecimals: 4, hasMoneydanceImportedTrades: false,
        costBasisCurrencyCode: currency, costBasisRateUnavailable: [],
        marketValue: Number(product(p.quantity, latest, places)), marketValueCurrencyCode: currency,
        marketValueRateUnavailable: [],
        unrealizedGain: Number(product(p.quantity, latest, places)) - Number(product(p.quantity, p.buyPrice, places)),
        unrealizedGainCurrencyCode: currency, unrealizedGainRateUnavailable: [],
        ...over,
    };
}

const stat = (d: SecurityDetail, label: string) => securityHeroFigures(d).stats.find((s) => s.label === label)!;

describe('securityHeroFigures', () => {
    it.each(MATRIX)('prints a priced security in its currencies: %s', (_, p, currency) => {
        const places = SHAPE_CURRENCIES[currency];
        const d = detail(p, currency);
        const f = securityHeroFigures(d);

        expect(f.stats.map((s) => s.label)).toEqual(
            ['Latest price', 'Total quantity', 'Cost basis', 'Market value', 'Unrealized']);
        expect(f.ticker).toBe('FNDA');
        expect(f.name).toBe('Fund A');
        expect(f.classLine).toBe('multi asset');

        expect(stat(d, 'Latest price')).toEqual({
            label: 'Latest price', figure: { text: formatPrice(Number(latestOf(p)), currency) },
            sublabel: `as of ${formatLedgerDate('2026-10-01')}`,
        });
        expect(stat(d, 'Total quantity').figure).toEqual({ text: formatQuantity(Number(p.quantity)) });

        const basis = product(p.quantity, p.buyPrice, places);
        // The average per share is the exact quotient, rounded once at the most places a price prints at.
        const avg = quotient(basis, p.quantity, pricePlacesCap(currency));
        expect(stat(d, 'Cost basis')).toEqual({
            label: 'Cost basis', figure: { text: formatCurrency(Number(basis), currency) },
            sublabel: `avg ${formatPrice(Number(avg), currency)}/sh`,
        });
        expect(stat(d, 'Market value').figure).toEqual({
            text: formatCurrency(Number(product(p.quantity, latestOf(p), places)), currency),
        });
        expect(stat(d, 'Unrealized').figure).toEqual({ text: formatCurrency(d.unrealizedGain!, currency) });
        expect(stat(d, 'Unrealized').tone).toBeUndefined();
    });

    it.each(MATRIX)('draws a loss red and a residue below one minor unit as a plain zero: %s', (_, p, currency) => {
        const loss = stat(detail(p, currency, { unrealizedGain: -5 }), 'Unrealized');
        expect(loss.tone).toBe('danger');
        expect(loss.figure).toEqual({ text: formatCurrency(-5, currency) });

        // A tenth of the currency's smallest unit prints as a zero, so it is not a loss.
        const residue = -(10 ** -SHAPE_CURRENCIES[currency]) / 10;
        const zero = stat(detail(p, currency, { unrealizedGain: residue }), 'Unrealized');
        expect(zero.tone).toBeUndefined();
        expect(zero.figure).toEqual({ text: formatCurrency(0, currency) });
    });

    it('names the missing rate for a figure that needs one, and a dash for one with no value and no reason', () => {
        const d = detail(POSITIONS[0]!, 'USD', {
            totalCostBasis: null, costBasisRateUnavailable: MISSING,
            marketValue: null, marketValueRateUnavailable: MISSING,
            unrealizedGain: null, unrealizedGainRateUnavailable: MISSING,
        });
        expect(stat(d, 'Cost basis')).toEqual({ label: 'Cost basis', figure: { noRate: MISSING }, sublabel: undefined });
        expect(stat(d, 'Market value').figure).toEqual({ noRate: MISSING });
        expect(stat(d, 'Unrealized').figure).toEqual({ noRate: MISSING });
        expect(stat(d, 'Unrealized').tone).toBeUndefined();

        const unpriced = detail(POSITIONS[0]!, 'USD', {
            latestPrice: null, latestPriceAsOf: null, marketValue: null, unrealizedGain: null,
        });
        expect(stat(unpriced, 'Latest price')).toEqual({ label: 'Latest price', figure: { text: DASH }, sublabel: undefined });
        expect(stat(unpriced, 'Market value').figure).toEqual({ text: DASH });
        expect(stat(unpriced, 'Unrealized').figure).toEqual({ text: DASH });
    });

    it('prints a cost basis that is unvalued with no reason as no rate over nothing, as the page always has', () => {
        const d = detail(POSITIONS[0]!, 'USD', { totalCostBasis: null, costBasisRateUnavailable: [] });
        expect(stat(d, 'Cost basis').figure).toEqual({ noRate: [] });
    });

    it('has no average per share for a security that is not held, and prints its quantity as 0', () => {
        const d = detail(POSITIONS[0]!, 'USD', { totalQuantity: 0, totalCostBasis: 0 });
        expect(stat(d, 'Cost basis').sublabel).toBeUndefined();
        expect(stat(d, 'Total quantity').figure).toEqual({ text: '0' });
    });

    it('says unclassified for no asset class, and deactivated for an inactive security', () => {
        expect(securityHeroFigures(detail(POSITIONS[0]!, 'USD', { assetClass: null })).classLine).toBe('unclassified');
        expect(securityHeroFigures(detail(POSITIONS[0]!, 'USD', { assetClass: 'fixed_income', isActive: false })).classLine)
            .toBe('fixed income \u00b7 deactivated');
    });
});

// ---- holdings -------------------------------------------------------------------------------------

function holding(p: BoundaryPosition, currency: ShapeCurrency, over: Partial<SecurityHolding> = {}): SecurityHolding {
    const places = SHAPE_CURRENCIES[currency];
    const cost = Number(product(p.quantity, p.buyPrice, places));
    const value = Number(product(p.quantity, latestOf(p), places));
    return {
        accountId: 'acct-1', accountName: 'Brokerage A', currencyCode: currency, quantity: Number(p.quantity),
        costBasis: cost, value, unrealizedGain: value - cost,
        lots: [{ acquiredOn: '2026-01-15', quantity: Number(p.quantity), unitCost: Number(p.buyPrice), cost, value, unrealizedGain: value - cost, term: 'Long' }],
        ...over,
    };
}

describe('holdingFigures', () => {
    it.each(MATRIX)('prints a brokerage\'s position and its lot in its own currency: %s', (_, p, currency) => {
        const h = holding(p, currency);
        const f = holdingFigures(h);

        expect(f).toMatchObject({ accountId: 'acct-1', accountName: 'Brokerage A', currency });
        expect(f.shares).toBe(formatQuantity(Number(p.quantity)));
        // The brokerage's average is the stored basis over the stored count, as the table has always printed it.
        expect(f.avgCost).toBe(formatPrice(h.costBasis / h.quantity, currency));
        expect(f.costBasis).toBe(formatCurrency(h.costBasis, currency));
        expect(f.value).toEqual({ text: formatCurrency(h.value!, currency) });
        expect(f.gain).toEqual({ figure: { text: formatCurrency(h.unrealizedGain!, currency) }, tone: 'default' });
        expect(f.lots).toEqual([{
            acquired: formatLedgerDate('2026-01-15'), term: 'Long', shares: formatQuantity(Number(p.quantity)),
            unitCost: formatPrice(Number(p.buyPrice), currency), cost: formatCurrency(h.costBasis, currency),
            value: formatCurrency(h.value!, currency),
            gain: { text: formatCurrency(h.unrealizedGain!, currency), tone: 'default' },
        }]);
    });

    it.each(MATRIX)('draws a loss red, and a residue below one minor unit a plain zero: %s', (_, p, currency) => {
        expect(holdingFigures(holding(p, currency, { unrealizedGain: -5 })).gain.tone).toBe('danger');
        const residue = -(10 ** -SHAPE_CURRENCIES[currency]) / 10;
        expect(holdingFigures(holding(p, currency, { unrealizedGain: residue })).gain.tone).toBe('default');
        expect(lotFigures({ ...holding(p, currency).lots[0]!, unrealizedGain: -5 }, currency).gain.tone).toBe('danger');
        expect(lotFigures({ ...holding(p, currency).lots[0]!, unrealizedGain: residue }, currency).gain.tone).toBe('default');
    });

    it('prints a position with no shares, no value and no gain as dashes', () => {
        const f = holdingFigures(holding(POSITIONS[0]!, 'USD', {
            quantity: 0, value: null, unrealizedGain: null,
            lots: [{ acquiredOn: '2026-01-15', quantity: 1, unitCost: 1, cost: 1, value: null, unrealizedGain: null, term: 'Short' }],
        }));

        expect(f.avgCost).toBe(DASH);
        expect(f.value).toEqual({ text: DASH });
        expect(f.gain).toEqual({ figure: { text: DASH }, tone: 'default' });
        expect(f.lots[0]).toMatchObject({ value: DASH, gain: { text: DASH, tone: 'default' } });
    });

    it('reads no rate for a value that needs one, and a dash when none is named', () => {
        expect(holdingFigures(holding(POSITIONS[0]!, 'USD', { value: null, rateUnavailable: MISSING })).value)
            .toEqual({ noRate: MISSING });
        expect(holdingFigures(holding(POSITIONS[0]!, 'USD', { value: null, rateUnavailable: [] })).value)
            .toEqual({ text: DASH });
    });

    it('prints a 99-lot transfer\'s counts exactly as stored, and each lot at its own places', () => {
        const s = PRODUCTION_99;
        const h: SecurityHolding = {
            accountId: 'acct-1', accountName: 'Brokerage A', currencyCode: 'USD',
            quantity: Number(s.shares), costBasis: Number(s.basis), value: null, unrealizedGain: null,
            lots: s.lots.map((l) => ({
                acquiredOn: l.acquiredAt.slice(0, 10), quantity: l.quantity, unitCost: l.unitCost,
                cost: Number(l.basisText), value: null, unrealizedGain: null, term: 'Long' as const,
            })),
        };
        const f = holdingFigures(h);

        // The sum of the lots is the exact decimal sum, not the neighbouring double of it.
        expect(f.shares.replace(/[^0-9]/g, '')).toBe(s.shares.replace(/[^0-9]/g, ''));
        expect(f.lots).toHaveLength(99);
        s.lots.forEach((l, i) => {
            expect(f.lots[i]!.shares.replace(/[^0-9]/g, '')).toBe(l.quantityText.replace(/[^0-9]/g, ''));
            expect(f.lots[i]!.cost).toBe(formatCurrency(Number(l.basisText), 'USD'));
        });
    });

    it.each(CURRENCY_SHAPES.map((s) => [s.name, s] as const))('prints each lot\'s basis at the currency\'s places: %s', (_, s) => {
        const h: SecurityHolding = {
            accountId: 'acct-1', accountName: 'Brokerage A', currencyCode: s.currency,
            quantity: Number(s.shares), costBasis: Number(s.basis), value: null, unrealizedGain: null,
            lots: s.lots.map((l) => ({
                acquiredOn: l.acquiredAt.slice(0, 10), quantity: l.quantity, unitCost: l.unitCost,
                cost: Number(l.basisText), value: null, unrealizedGain: null, term: 'Long' as const,
            })),
        };
        const f = holdingFigures(h);

        s.lots.forEach((l, i) => expect(f.lots[i]!.cost).toBe(formatCurrency(Number(l.basisText), s.currency)));
        expect(f.costBasis).toBe(formatCurrency(Number(s.basis), s.currency));
    });
});

function holdings(p: BoundaryPosition, currency: ShapeCurrency, over: Partial<SecurityHoldings> = {}): SecurityHoldings {
    const h = holding(p, currency);
    return {
        accounts: [h], totalQuantity: h.quantity, totalCostBasis: h.costBasis, totalValue: h.value,
        totalUnrealizedGain: h.unrealizedGain, currencyCode: currency, ...over,
    };
}

describe('holdingsTotalFigures', () => {
    it.each(MATRIX)('prints the total in the reporting currency: %s', (_, p, currency) => {
        const d = holdings(p, currency);
        const f = holdingsTotalFigures(d);

        expect(f.currency).toBe(currency);
        expect(f.shares).toBe(formatQuantity(d.totalQuantity));
        expect(f.avgCost).toBe(formatPrice(d.totalCostBasis! / d.totalQuantity, currency));
        expect(f.costBasis).toEqual({ text: formatCurrency(d.totalCostBasis!, currency) });
        expect(f.value).toEqual({ text: formatCurrency(d.totalValue!, currency) });
        expect(f.gain).toEqual({ figure: { text: formatCurrency(d.totalUnrealizedGain!, currency) }, tone: 'default' });
    });

    it('reads no rate for each total that needs one; the cost basis names its list even when empty', () => {
        const none = holdingsTotalFigures(holdings(POSITIONS[0]!, 'USD', {
            totalCostBasis: null, totalValue: null, totalUnrealizedGain: null, rateUnavailable: undefined,
        }));
        expect(none.costBasis).toEqual({ noRate: [] });
        expect(none.value).toEqual({ text: DASH });
        expect(none.gain).toEqual({ figure: { text: DASH }, tone: 'default' });
        expect(none.avgCost).toBe(DASH);

        const missing = holdingsTotalFigures(holdings(POSITIONS[0]!, 'USD', {
            totalCostBasis: null, totalValue: null, totalUnrealizedGain: null, rateUnavailable: MISSING,
        }));
        expect(missing.costBasis).toEqual({ noRate: MISSING });
        expect(missing.value).toEqual({ noRate: MISSING });
        expect(missing.gain).toEqual({ figure: { noRate: MISSING }, tone: 'default' });
    });

    it('has no average for a total of no shares, and draws a total loss red', () => {
        expect(holdingsTotalFigures(holdings(POSITIONS[0]!, 'USD', { totalQuantity: 0 })).avgCost).toBe(DASH);
        expect(holdingsTotalFigures(holdings(POSITIONS[0]!, 'USD', { totalUnrealizedGain: -5 })).gain.tone).toBe('danger');
    });
});

describe('lossClass', () => {
    it('is red for a loss and nothing else: a gain is never green', () => {
        expect(lossClass('danger')).toBe('text-state-danger');
        expect(lossClass('default')).toBe('');
        expect(lossClass('subtle')).toBe('');
    });
});

// ---- catalog ---------------------------------------------------------------------------------------

function summary(over: Partial<SecuritySummary> = {}): SecuritySummary {
    return {
        id: 'sec-1', ticker: 'FNDA', cusip: '000AAA001', name: 'Fund A', assetClass: 'fixed_income', exchange: null,
        isActive: true, totalQuantity: 100, latestPrice: 123.45, latestPriceAsOf: '2026-10-01',
        priceCurrencyCode: 'USD', shareDecimals: 4, ...over,
    };
}

describe('catalogCardFigures', () => {
    it.each(MATRIX)('prints the amount the quantity comes to at the latest price, rounded once: %s', (_, p, currency) => {
        const places = SHAPE_CURRENCIES[currency];
        const price = '12.34';
        const f = catalogCardFigures(summary({
            totalQuantity: Number(p.quantity), latestPrice: Number(price), priceCurrencyCode: currency,
        }));

        expect(f.quantity).toBe(formatQuantity(Number(p.quantity)));
        expect(f.price).toBe(formatPrice(Number(price), currency));
        expect(f.amount).toBe(formatCurrency(Number(product(p.quantity, price, places)), currency));
    });

    it.each([
        ['USD', '12.345', '1'],
        ['USD', '1.005', '1'],
        ['JPY', '1234.5', '1'],
        ['KWD', '1.2345', '1'],
    ])('rounds half away from zero at the price currency\'s places: %s %s', (currency, price, quantity) => {
        const places = SHAPE_CURRENCIES[currency as ShapeCurrency];
        const f = catalogCardFigures(summary({ totalQuantity: Number(quantity), latestPrice: Number(price), priceCurrencyCode: currency }));

        expect(f.amount).toBe(formatCurrency(Number(product(quantity, price, places)), currency));
    });

    it('prints the caption, ticker and CUSIP as stored, with the class\'s underscores as spaces', () => {
        expect(catalogCardFigures(summary())).toMatchObject({
            ticker: 'FNDA', cusip: '000AAA001', name: 'Fund A', assetClass: 'fixed income',
        });
        expect(catalogCardFigures(summary({ ticker: null, cusip: null, assetClass: null }))).toMatchObject({
            ticker: null, cusip: null, assetClass: DASH,
        });
    });

    it('prints dashes for a security that is not held or not priced', () => {
        expect(catalogCardFigures(summary({ totalQuantity: 0 }))).toMatchObject({ quantity: DASH, amount: DASH });
        expect(catalogCardFigures(summary({ latestPrice: null }))).toMatchObject({ price: DASH, amount: DASH });
    });
});
