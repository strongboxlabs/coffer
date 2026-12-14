import { describe, it, expect } from 'vitest';

import table from './currencyMinorUnits.json';
import {
    amountInputMode,
    amountPlaceholder,
    amountStep,
    amountText,
    atDisplayPrecision,
    currencyAffix,
    formatAsSent,
    formatCurrency,
    formatCurrencyWhole,
    formatFxRate,
    formatInvariantAmount,
    formatPrice,
    formatSignedAmount,
    formatSignedChange,
    formatExactShares,
    productAtMinorUnits,
    quotientAtPlaces,
    roundDecimalToMinorUnits,
    roundToMinorUnits,
    sumAmounts,
} from './money';
import { fromString } from './decimal';

// Each currency's places come from the ISO 4217 table, never from Intl's own digits
// (ADR-0114 D15). A reference formatter with the digits stated is what the canonical
// formatters must print; the expected places are worked out here from the raw file.

const LIST_ONE: Readonly<Record<string, number | null | undefined>> = table.minorUnits;
const CODES = Object.keys(LIST_ONE);

function isoPlaces(code: string): number {
    const exponent = LIST_ONE[code];
    return exponent !== null && exponent !== undefined && exponent <= 3 ? exponent : 2;
}

function reference(code: string, min: number, max: number, signDisplay?: 'auto'): Intl.NumberFormat {
    return new Intl.NumberFormat(undefined, {
        style: 'currency',
        currency: code,
        minimumFractionDigits: min,
        maximumFractionDigits: max,
        ...(signDisplay ? { signDisplay } : {}),
    });
}

// A whole figure shows the minimum places (trailing zeros); a long fraction shows the
// maximum. A negative carries the sign.
const PROBES = [1, 1234.56789, -0.123456];

describe('formatCurrency and formatSignedAmount', () => {
    it('print every listed currency at its own places', () => {
        expect(CODES.length).toBeGreaterThan(150);
        for (const code of CODES) {
            const places = isoPlaces(code);
            for (const value of PROBES) {
                expect([code, value, formatCurrency(value, code)])
                    .toEqual([code, value, reference(code, places, places).format(value)]);
                expect([code, value, formatSignedAmount(value, code)])
                    .toEqual([code, value, reference(code, places, places, 'auto').format(value)]);
            }
        }
    });

    it('follow ISO 4217 where the browser\'s own digits differ from it', () => {
        const differing = CODES.filter((code) => {
            const own = new Intl.NumberFormat(undefined, { style: 'currency', currency: code }).resolvedOptions();
            return own.maximumFractionDigits !== isoPlaces(code);
        });
        // Fail loudly rather than pass with nothing checked: the ISO and CLDR digits are
        // known to differ for several codes, so an empty list means this test is blind.
        expect(differing.length).toBeGreaterThan(0);
        for (const code of differing) {
            const places = isoPlaces(code);
            expect([code, formatCurrency(1.5, code)]).toEqual([code, reference(code, places, places).format(1.5)]);
        }
    });

    it('print a stored code the table refuses at two places, not the table\'s or the browser\'s', () => {
        // CLF: the list gives it four places, and so does the browser.
        expect(formatCurrency(1.23456, 'CLF')).toBe(reference('CLF', 2, 2).format(1.23456));
        expect(formatCurrency(1.23456, 'CLF')).not.toBe(reference('CLF', 4, 4).format(1.23456));
        // A code the list does not hold.
        expect(formatCurrency(1.23456, 'ABC')).toBe(reference('ABC', 2, 2).format(1.23456));
        // An N.A. entry.
        expect(formatSignedAmount(-1.23456, 'XAU')).toBe(reference('XAU', 2, 2, 'auto').format(-1.23456));
    });
});

describe('formatSignedChange', () => {
    it('signs a rise and a fall, and leaves no change unsigned', () => {
        expect(formatSignedChange(25, 'USD')).toBe('+$25.00');
        expect(formatSignedChange(-75, 'USD')).toBe('-$75.00');
        expect(formatSignedChange(0, 'USD')).toBe('$0.00');
        // A negated zero is no fall.
        expect(formatSignedChange(-0, 'USD')).toBe('$0.00');
    });

    it('prints at the currency\'s own places', () => {
        expect(formatSignedChange(1234.5, 'JPY')).toBe(
            new Intl.NumberFormat(undefined, { style: 'currency', currency: 'JPY', minimumFractionDigits: 0, maximumFractionDigits: 0, signDisplay: 'exceptZero' }).format(1234.5),
        );
        expect(formatSignedChange(-1.2345, 'KWD')).toBe(
            new Intl.NumberFormat(undefined, { style: 'currency', currency: 'KWD', minimumFractionDigits: 3, maximumFractionDigits: 3, signDisplay: 'exceptZero' }).format(-1.2345),
        );
    });

    it('prints nothing for a change it is not given', () => {
        expect(formatSignedChange(null, 'USD')).toBe('');
    });
});

describe('formatInvariantAmount', () => {
    it('writes plain digits at the currency\'s places, a leading minus and no grouping or symbol', () => {
        expect(formatInvariantAmount(1234.5, 'USD')).toBe('1234.50');
        expect(formatInvariantAmount(-1234567.891, 'USD')).toBe('-1234567.89');
        expect(formatInvariantAmount(0.1 + 0.2, 'USD')).toBe('0.30');
        expect(formatInvariantAmount(1234.5, 'JPY')).toBe('1235');
        expect(formatInvariantAmount(-1.2345, 'KWD')).toBe('-1.235');
    });

    it('rounds half away from zero, and writes no negative zero', () => {
        expect(formatInvariantAmount(1.005, 'USD')).toBe('1.01');
        expect(formatInvariantAmount(-1.005, 'USD')).toBe('-1.01');
        expect(formatInvariantAmount(-0.004, 'USD')).toBe('0.00');
        expect(formatInvariantAmount(-0, 'USD')).toBe('0.00');
    });

    it('writes no exponent for a tiny or a huge figure', () => {
        expect(formatInvariantAmount(1e-7, 'USD')).toBe('0.00');
        expect(formatInvariantAmount(1e21, 'USD')).toBe('1000000000000000000000.00');
    });
});

describe('formatPrice', () => {
    it('shows at least the currency\'s places and at most six, or the currency\'s if more', () => {
        // Three-place currency: three to six.
        expect(formatPrice(1, 'KWD')).toBe(reference('KWD', 3, 3).format(1));
        expect(formatPrice(1.123456789, 'KWD')).toBe(reference('KWD', 6, 6).format(1.123456789));
        // Whole-unit currency: none to six.
        expect(formatPrice(5, 'JPY')).toBe(reference('JPY', 0, 0).format(5));
        expect(formatPrice(1.123456789, 'JPY')).toBe(reference('JPY', 6, 6).format(1.123456789));
        // Two-place currency: two to six, as before.
        expect(formatPrice(1, 'USD')).toBe(reference('USD', 2, 2).format(1));
        expect(formatPrice(1.123456789, 'USD')).toBe(reference('USD', 6, 6).format(1.123456789));
    });
});

describe('atDisplayPrecision', () => {
    it('rounds a whole-unit currency to whole units, a half away from zero', () => {
        expect(atDisplayPrecision(0.5, 'JPY')).toBe(1);
        expect(atDisplayPrecision(-0.5, 'JPY')).toBe(-1);
        expect(atDisplayPrecision(2.4, 'JPY')).toBe(2);
    });

    it('takes a residue below a whole unit to a plain zero', () => {
        expect(Object.is(atDisplayPrecision(-0.3, 'JPY'), 0)).toBe(true);
    });

    it('keeps a three-place currency\'s third place', () => {
        expect(atDisplayPrecision(1.2346, 'KWD')).toBe(1.235);
    });
});

describe('formatFxRate', () => {
    it('prints one unit of the first currency in the second, at four to six places', () => {
        expect(formatFxRate(0.72, 'CAD', 'USD')).toBe('1 CAD = 0.7200 USD');
        expect(formatFxRate(0.0066123456, 'JPY', 'USD')).toBe('1 JPY = 0.006612 USD');
    });

    it('prints nothing for a rate it is not given', () => {
        expect(formatFxRate(null, 'CAD', 'USD')).toBe('');
    });
});

describe('formatCurrencyWhole', () => {
    it('prints whole units with no cents, at seven digits too', () => {
        expect(formatCurrencyWhole(24269.4, 'USD')).toBe('$24,269');
        expect(formatCurrencyWhole(1234567, 'USD')).toBe('$1,234,567');
    });
});

// The one money rounding (ADR-0114 D15): half away from zero, at the currency's places,
// and nothing at all while the currency is null.
describe('roundToMinorUnits', () => {
    it('rounds a whole-unit currency half away from zero, of either sign', () => {
        expect(roundToMinorUnits(2.5, 'JPY')).toBe(3);
        // A negative midpoint goes down, away from zero: a Math.round rounding would go up.
        expect(roundToMinorUnits(-2.5, 'JPY')).toBe(-3);
        expect(roundToMinorUnits(2.4, 'JPY')).toBe(2);
        expect(roundToMinorUnits(-2.4, 'JPY')).toBe(-2);
    });

    it('rounds a two-place midpoint the double holds just under it, away from zero', () => {
        // The double nearest this midpoint is below it, so rounding the binary value
        // (as a fixed-digits rounding does) goes down; the decimal digits go up.
        expect(roundToMinorUnits(1.005, 'USD')).toBe(1.01);
        expect(roundToMinorUnits(-1.005, 'USD')).toBe(-1.01);
        expect(roundToMinorUnits(0.125, 'EUR')).toBe(0.13);
        expect(roundToMinorUnits(1.004, 'USD')).toBe(1);
    });

    it('rounds a three-place currency at its third place', () => {
        expect(roundToMinorUnits(1.0005, 'KWD')).toBe(1.001);
        expect(roundToMinorUnits(-1.0005, 'KWD')).toBe(-1.001);
        expect(roundToMinorUnits(1.2344, 'KWD')).toBe(1.234);
    });

    it('returns a figure already at its places as it is, and a residue as a plain zero', () => {
        expect(roundToMinorUnits(12.34, 'USD')).toBe(12.34);
        expect(roundToMinorUnits(7, 'JPY')).toBe(7);
        expect(Object.is(roundToMinorUnits(-0.0000001, 'USD'), 0)).toBe(true);
        expect(roundToMinorUnits(0.0000006, 'KWD')).toBe(0);
    });

    it('rounds a stored code the table refuses at two places, as it is shown', () => {
        expect(roundToMinorUnits(1.235, 'CLF')).toBe(1.24);
    });

    it('rounds nothing while the currency is null', () => {
        expect(roundToMinorUnits(1.23456, null)).toBe(1.23456);
        expect(roundToMinorUnits(-2.5, undefined)).toBe(-2.5);
    });
});

describe('the money input helpers', () => {
    it('give a whole-unit currency a whole step, a bare zero and the numeric keypad', () => {
        expect(amountStep('JPY')).toBe('1');
        expect(amountPlaceholder('JPY')).toBe('0');
        expect(amountInputMode('JPY')).toBe('numeric');
    });

    it('give a three-place currency a step and a placeholder at three places', () => {
        expect(amountStep('KWD')).toBe('0.001');
        expect(amountPlaceholder('KWD')).toBe('0.000');
        expect(amountInputMode('KWD')).toBe('decimal');
    });

    it('give a two-place currency the step and placeholder it always had', () => {
        expect(amountStep('USD')).toBe('0.01');
        expect(amountPlaceholder('USD')).toBe('0.00');
        expect(amountInputMode('USD')).toBe('decimal');
    });

    it('default nothing while the currency is null', () => {
        expect(amountStep(null)).toBe('any');
        expect(amountPlaceholder(null)).toBe('');
        expect(amountInputMode(null)).toBe('decimal');
    });
});

describe('amountText', () => {
    it('seeds a stored figure with its trailing zeros, at the currency\'s places', () => {
        expect(amountText(1.5, 'KWD')).toBe('1.500');
        expect(amountText(5, 'USD')).toBe('5.00');
        expect(amountText(-0.1, 'USD')).toBe('-0.10');
        expect(amountText(12, 'JPY')).toBe('12');
    });

    it('keeps every digit of a stored figure finer than its currency', () => {
        // Stored before each currency kept its own places (ADR-0114 D15): seeding must not
        // round it, or an edit that leaves it alone would change it.
        expect(amountText(1234.5, 'JPY')).toBe('1234.5');
        expect(amountText(-1.2345, 'USD')).toBe('-1.2345');
    });

    it('writes a figure out without an exponent', () => {
        expect(amountText(0.0000001, 'USD')).toBe('0.0000001');
    });

    it('seeds no figure as empty, and pads nothing while the currency is null', () => {
        expect(amountText(null, 'USD')).toBe('');
        expect(amountText(undefined, 'USD')).toBe('');
        expect(amountText(1.5, null)).toBe('1.5');
        expect(amountText(-0, 'USD')).toBe('0.00');
    });
});

describe('currencyAffix', () => {
    it('puts the symbol before the figure where the formatter does', () => {
        expect(currencyAffix('USD', 'en-US')).toEqual({ symbol: '$', position: 'before' });
        // A dollar in another currency is told apart, as the displayed amount does.
        expect(currencyAffix('CAD', 'en-US')).toEqual({ symbol: 'CA$', position: 'before' });
    });

    it('puts the symbol after the figure for a locale that writes it there', () => {
        expect(currencyAffix('EUR', 'de-DE')).toEqual({ symbol: '€', position: 'after' });
    });

    it('agrees with formatCurrency in the browser\'s own locale', () => {
        const affix = currencyAffix('EUR');
        expect(affix).not.toBeNull();
        const printed = formatCurrency(1, 'EUR');
        const at = printed.indexOf(affix!.symbol);
        expect(at).toBeGreaterThanOrEqual(0);
        expect(affix!.position).toBe(at < printed.indexOf('1') ? 'before' : 'after');
    });

    it('gives no symbol for a null currency or a code still being typed', () => {
        expect(currencyAffix(null)).toBeNull();
        expect(currencyAffix('')).toBeNull();
        expect(currencyAffix('US')).toBeNull();
    });
});

describe('formatAsSent', () => {
    it('keeps every digit, a trailing zero and the sign, grouped for the locale', () => {
        expect(formatAsSent('1234.5', 'en-US')).toBe('1,234.5');
        expect(formatAsSent('-1234.50', 'en-US')).toBe('-1,234.50');
        expect(formatAsSent('1234567.000', 'en-US')).toBe('1,234,567.000');
        expect(formatAsSent('12', 'en-US')).toBe('12');
    });

    it('groups and points for a locale that writes a decimal comma', () => {
        expect(formatAsSent('-1234.50', 'de-DE')).toBe('-1.234,50');
    });

    it('writes every digit, the fraction too, in a locale whose numerals are not Latin', () => {
        const shown = formatAsSent('-1234.50', 'ar-EG');
        expect(shown).not.toMatch(/[0-9]/);
        expect(shown).toMatch(/٫[٠-٩]{2}$/);
        expect(shown).toBe(
            new Intl.NumberFormat('ar-EG', { minimumFractionDigits: 2 }).format(-1234.5),
        );
    });

    it('keeps every digit of a figure longer than a double holds, and a sent plus sign', () => {
        expect(formatAsSent('12345678901234567890.123456789', 'en-US')).toBe(
            '12,345,678,901,234,567,890.123456789',
        );
        expect(formatAsSent('+3.0', 'en-US')).toBe('+3.0');
    });

    it('returns text that is not a plain decimal as it came', () => {
        expect(formatAsSent('n/a', 'en-US')).toBe('n/a');
    });
});

// Exact share arithmetic (ADR-0119 D14): a product, a quotient and a sum of counts are
// worked out on decimals, then rounded once, half away from zero, as the server rounds.
describe('sumAmounts adds the decimals the figures name', () => {
    // Each total is the figure the decimals give, where a running sum of doubles lands a
    // hair under or over it. The inputs make that happen at 0, 2 and 3 places, and at the
    // magnitudes a ledger reaches.
    it.each([
        { name: 'two places', values: [0.1, 0.2], total: 0.3 },
        { name: 'two places, midpoint', values: [0.145, 0.145, 0.145], total: 0.435 },
        { name: 'no places', values: Array.from({ length: 15 }, () => 4.1), total: 61.5 },
        { name: 'three places', values: [0.0045, 0.0045, 0.0045], total: 0.0135 },
        { name: 'ninety-nine three-place quantities', values: Array.from({ length: 99 }, () => 0.001), total: 0.099 },
        { name: 'a large position and a cent', values: [999999999999.99, 0.01], total: 1000000000000 },
        { name: 'a refund cancelling a charge', values: [0.1, 0.2, -0.3], total: 0 },
    ])('$name', ({ values, total }) => {
        expect(sumAmounts(values)).toBe(total);
    });

    it('is zero for nothing, and skips what is not a finite number', () => {
        expect(sumAmounts([])).toBe(0);
        expect(sumAmounts([1.5, Number.NaN, Number.POSITIVE_INFINITY, 2])).toBe(3.5);
    });

    it('reads a set, not only an array', () => {
        expect(sumAmounts(new Set([0.1, 0.2]))).toBe(0.3);
    });
});

describe('exact share and price arithmetic', () => {
    it('rounds a count times a price at the currency, from the exact product', () => {
        // Three of a price a half cent over a whole cent is exactly half a cent over a whole
        // cent; as doubles it falls just short of that half.
        expect(3 * 1.005).toBe(3.0149999999999997);
        expect(productAtMinorUnits(3, 1.005, 'USD')).toBe(3.02);
        expect(productAtMinorUnits(3, 1.005, 'JPY')).toBe(3);
        expect(productAtMinorUnits(3, 1.0005, 'KWD')).toBe(3.002);
        expect(productAtMinorUnits(3, 1.005, null)).toBe(3.015);
        // Boundary.LargeFractional: its basis at two places.
        expect(productAtMinorUnits(123456.789012, 8.1, 'USD')).toBe(999999.99);
    });

    it('divides at the places asked, half away from zero', () => {
        expect(quotientAtPlaces(999999.99, 123456.789012, 6)).toBe(8.1);
        expect(quotientAtPlaces(265, 35, 6)).toBe(7.571429);
        expect(quotientAtPlaces(0.0000005, 1, 6)).toBe(0.000001);
    });

    // A derived figure the editor writes into a field: never Infinity or NaN, and never a
    // throw out of an input's change handler.
    it.each([
        ['an infinite count', Number.POSITIVE_INFINITY, 8.1],
        ['a negative infinite price', 3, Number.NEGATIVE_INFINITY],
        ['a NaN', Number.NaN, 8.1],
        ['a product past the largest number', Number.MAX_VALUE, 10],
    ])('derives no amount from %s', (_, a, b) => {
        expect(productAtMinorUnits(a, b, 'USD')).toBeNull();
        expect(productAtMinorUnits(a, b, null)).toBeNull();
    });

    it.each([
        ['an infinite amount', Number.POSITIVE_INFINITY, 3],
        ['an infinite count', 999999.99, Number.NEGATIVE_INFINITY],
        ['a NaN', Number.NaN, 3],
        ['a zero divisor', 999999.99, 0],
        ['a quotient past the largest number', Number.MAX_VALUE, 0.5],
    ])('derives no price or count from %s', (_, a, b) => {
        expect(quotientAtPlaces(a, b, 6)).toBeNull();
    });

    it('still derives the largest figure that is a number', () => {
        expect(productAtMinorUnits(Number.MAX_VALUE, 1, null)).toBe(Number.MAX_VALUE);
        expect(quotientAtPlaces(Number.MAX_VALUE, 1, 0)).toBe(Number.MAX_VALUE);
    });

    it('rounds an exact figure at its currency, and not at all without one', () => {
        expect(roundDecimalToMinorUnits(fromString('0.005'), 'USD')).toEqual(fromString('0.01'));
        expect(roundDecimalToMinorUnits(fromString('0.0005'), 'KWD')).toEqual(fromString('0.001'));
        expect(roundDecimalToMinorUnits(fromString('0.5'), 'JPY')).toEqual(fromString('1'));
        expect(roundDecimalToMinorUnits(fromString('0.0005'), null)).toEqual(fromString('0.0005'));
    });

    it.each([
        ['45678.913', 0, '45,678.913'],
        ['45678.913000000000', 0, '45,678.913'],
        ['300', 0, '300'],
        ['300', 1, '300.0'],
        ['123456.789012', 0, '123,456.789012'],
        ['0.000000000001', 0, '0.000000000001'],
        ['9999999999999.999999999999', 0, '9,999,999,999,999.999999999999'],
    ])('prints the count %s exactly, at %i places at least, as %s', (value, minPlaces, expected) => {
        expect(formatExactShares(fromString(value), minPlaces)).toBe(expected);
    });
});
