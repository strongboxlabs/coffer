import { describe, expect, it } from 'vitest';

import {
    abs, add, compare, dec, divide, fromNumber, fromString, min, mul, placesOf, roundAwayFromZero,
    sign, sub, sum, toNumber, toPlainString, trim, type Decimal,
} from './decimal';
import {
    EXACT_COVER_11, PRODUCTION_99, TRANSFER_SHAPES, naiveSumIsInexact, naiveWalkLeavesResidue,
} from './boundaryTestFixtures';

const s = (v: number | string | Decimal) => toPlainString(dec(v));

describe('decimal', () => {
    it('reads a number as its shortest round-trip text, not the double under it', () => {
        expect(fromNumber(0.1)).toEqual({ units: 1n, scale: 1 });
        expect(s(45678.913)).toBe('45678.913');
        expect(s(1e21)).toBe('1000000000000000000000');
        expect(s(1.5e-7)).toBe('0.00000015');
        expect(s(-0)).toBe('0');
        expect(s('-0.000')).toBe('0');
        expect(s('.5')).toBe('0.5');
    });

    it('refuses what is not a finite decimal', () => {
        expect(() => fromNumber(Number.NaN)).toThrow(RangeError);
        expect(() => fromNumber(Number.POSITIVE_INFINITY)).toThrow(RangeError);
        expect(() => fromNumber(Number.NEGATIVE_INFINITY)).toThrow(RangeError);
        // The largest number is a finite decimal, read exactly; only toNumber of a figure
        // past it reads as Infinity, which the money helpers turn away (money.test.ts).
        expect(s(Number.MAX_VALUE)).toBe(`17976931348623157${'0'.repeat(292)}`);
        expect(toNumber(mul(fromNumber(Number.MAX_VALUE), dec(10)))).toBe(Number.POSITIVE_INFINITY);
        expect(() => fromString('')).toThrow(RangeError);
        expect(() => fromString('1,000')).toThrow(RangeError);
        expect(() => fromString('.')).toThrow(RangeError);
    });

    it('adds exactly where doubles do not', () => {
        expect(0.1 + 0.2).not.toBe(0.3);
        expect(toNumber(add(dec(0.1), dec(0.2)))).toBe(0.3);
        expect(s(sub(dec('10'), dec('0.001')))).toBe('9.999');
    });

    it.each(TRANSFER_SHAPES.map((shape) => [shape.name, shape] as const))(
        'sums the lots of %s to the exact count moved',
        (_, shape) => {
            const total = sum(shape.lots.map((l) => fromNumber(l.quantity)));
            expect(toPlainString(total)).toBe(shape.shares);
            expect(compare(total, dec(shape.shares))).toBe(0);
        },
    );

    it('is needed: the production shape\'s double sum misses its count', () => {
        expect(naiveSumIsInexact(PRODUCTION_99)).toBe(true);
    });

    // The fixture's header names which shapes reach which double failure; these pin it,
    // so a shape edited into a comfortable one fails here rather than passing vacuously.
    it('holds the shapes that reach each double failure, as the fixture says', () => {
        const byName = (n: string) => TRANSFER_SHAPES.find((x) => x.name === n)!;
        for (const n of ['typical, 99 lots', 'large-fractional, 11 lots', 'large-fractional, 99 lots']) {
            expect(naiveSumIsInexact(byName(n))).toBe(true);
        }
        expect(naiveSumIsInexact(byName('typical, 1 lot'))).toBe(false);
        // The reported 11-lot shape: the doubles add up, but the walk leaves a residue.
        expect(naiveSumIsInexact(EXACT_COVER_11)).toBe(false);
        expect(naiveWalkLeavesResidue(EXACT_COVER_11)).toBe(true);
        expect(naiveWalkLeavesResidue(PRODUCTION_99)).toBe(true);
    });

    it('multiplies at the sum of the scales, as a decimal does', () => {
        const product = mul(dec('123456.789012'), dec('8.100000081000'));
        expect(product.scale).toBe(18);
        // The exact product is the six-place count times the 8.1 part, plus the same count
        // times the nine-place remainder: eighteen places, none lost.
        expect(s(product)).toBe('1000000.000997199909972');
    });

    it.each([
        ['0.005', 2, '0.01'],
        ['-0.005', 2, '-0.01'],
        ['0.0049999', 2, '0'],
        ['2.5', 0, '3'],
        ['-2.5', 0, '-3'],
        ['1.2345', 6, '1.2345'],
        ['999999.995', 2, '1000000'],
    ])('rounds %s at %i places half away from zero to %s', (value, places, expected) => {
        expect(s(roundAwayFromZero(dec(value), places))).toBe(expected);
    });

    it('divides at the places asked, half away from zero', () => {
        expect(s(divide(dec('265'), dec('35'), 6))).toBe('7.571429');
        expect(s(divide(dec('-1'), dec('8'), 2))).toBe('-0.13');
        expect(s(divide(dec('1'), dec('-8'), 2))).toBe('-0.13');
        // Boundary.LargeFractional's basis over its shares, at the column's 12 places.
        expect(s(divide(dec('999999.99'), dec('123456.789012'), 12))).toBe('8.099999991923');
        expect(() => divide(dec('1'), dec('0'), 2)).toThrow(RangeError);
    });

    it('compares, takes the smaller and the magnitude, and signs', () => {
        expect(compare(dec('1.10'), dec('1.1'))).toBe(0);
        expect(compare(dec('-2'), dec('1'))).toBe(-1);
        expect(s(min(dec('300'), dec('120.5')))).toBe('120.5');
        expect(s(abs(dec('-3.25')))).toBe('3.25');
        expect(sign(dec('0.000'))).toBe(0);
        expect(sign(dec('-0.001'))).toBe(-1);
    });

    it('trims trailing zeros, and pads to the places asked', () => {
        expect(trim(dec('300.000'))).toEqual({ units: 300n, scale: 0 });
        expect(placesOf(dec('120.500'))).toBe(1);
        expect(toPlainString(dec('300'), 1)).toBe('300.0');
        expect(toPlainString(dec('-0.5'), 3)).toBe('-0.500');
    });
});
