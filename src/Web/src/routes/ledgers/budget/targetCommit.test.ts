import { describe, expect, it } from 'vitest';

import { POSITIONS, SHAPE_CURRENCIES, type BoundaryPosition, type ShapeCurrency } from '@/lib/boundaryTestFixtures';
import { amountText } from '@/lib/money';

import { decideTargetCommit } from './targetCommit';

// What a target field's text comes to. Every name and figure is invented; the expected
// figures are worked out here on BigInt, apart from the money helpers under test.

const row = (over: { target?: number | null; targetCurrencyCode?: string | null } = {}) => ({
    target: null, targetCurrencyCode: null, ...over,
});

interface Exact { units: bigint; scale: number }
function exact(text: string): Exact {
    const [whole, fraction = ''] = text.split('.');
    return { units: BigInt(whole! + fraction), scale: fraction.length };
}
/** `text` rounded half away from zero to `places`, as text at those places. */
function roundedText(value: Exact, places: number): string {
    let { units } = value;
    if (value.scale > places) {
        const drop = 10n ** BigInt(value.scale - places);
        const rest = units % drop;
        units = units / drop + (rest * 2n >= drop ? 1n : 0n);
    } else {
        units *= 10n ** BigInt(places - value.scale);
    }
    const digits = units.toString().padStart(places + 1, '0');
    return places === 0 ? digits : `${digits.slice(0, -places)}.${digits.slice(-places)}`;
}
/** quantity x unit cost, exactly: a position's basis before any rounding. */
function basisOf(p: BoundaryPosition): Exact {
    const q = exact(p.quantity);
    const c = exact(p.buyPrice);
    return { units: q.units * c.units, scale: q.scale + c.scale };
}
const asText = (e: Exact) => {
    const digits = e.units.toString().padStart(e.scale + 1, '0');
    return e.scale === 0 ? digits : `${digits.slice(0, -e.scale)}.${digits.slice(-e.scale)}`;
};

describe('decideTargetCommit: a typed figure', () => {
    const currencies = Object.entries(SHAPE_CURRENCIES) as [ShapeCurrency, number][];
    describe.each(POSITIONS)('over the $name position', (position) => {
        it.each(currencies)('stores the position\'s basis once, at %s\'s places', (currency, places) => {
            const typed = asText(basisOf(position));
            const expected = Number(roundedText(basisOf(position), places));

            expect(decideTargetCommit(typed, 'enter', row(), currency, 3))
                .toEqual({ kind: 'set', amount: expected, version: 3 });
            // A blur commits a typed figure as Enter does.
            expect(decideTargetCommit(typed, 'blur', row(), currency, 3))
                .toEqual({ kind: 'set', amount: expected, version: 3 });
        });

        it.each(currencies)('sends nothing when %s\'s rounded basis is the target already stored', (currency, places) => {
            const typed = asText(basisOf(position));
            const stored = Number(roundedText(basisOf(position), places));

            expect(decideTargetCommit(typed, 'enter', row({ target: stored, targetCurrencyCode: currency }), currency, 3))
                .toEqual({ kind: 'none' });
        });
    });

    it.each([
        ['12.345', 'USD', 12.35],
        ['1.005', 'USD', 1.01],
        ['1234.5', 'JPY', 1235],
        ['1.2345', 'KWD', 1.235],
        ['0.1', 'USD', 0.1],
        ['0', 'USD', 0],
        // An inexact float sum, as a figure typed from a calculator's own output arrives.
        [String(0.1 + 0.2), 'USD', 0.3],
        [String(0.1 + 0.2), 'KWD', 0.3],
    ] as const)('stores %s in %s as %s, half away from zero', (typed, currency, amount) => {
        expect(decideTargetCommit(typed, 'enter', row(), currency, 0)).toEqual({ kind: 'set', amount, version: 0 });
    });

    it('names the version the field opened on, whatever the row holds now', () => {
        const refetched = { target: 40, targetCurrencyCode: 'USD', targetVersion: 5 };
        expect(decideTargetCommit('50', 'blur', refetched, 'USD', 3)).toEqual({ kind: 'set', amount: 50, version: 3 });
    });

    it('leaves a stored figure finer than its currency as it is when the text is that figure', () => {
        // The figure left exactly as the row holds it returns before any rounding, so a stored
        // figure finer than its currency is not rewritten by that same text.
        const finer = row({ target: 12.345, targetCurrencyCode: 'USD' });
        expect(decideTargetCommit('12.345', 'blur', finer, 'USD', 2)).toEqual({ kind: 'none' });
        // Text that rounds to the stored figure is unchanged too.
        expect(decideTargetCommit('12.345', 'enter', row({ target: 12.35, targetCurrencyCode: 'USD' }), 'USD', 2))
            .toEqual({ kind: 'none' });
        // The field is seeded with every digit the stored figure carries (amountText), so a visit
        // that changes nothing sends nothing.
        expect(decideTargetCommit(amountText(12.345, 'USD'), 'blur', finer, 'USD', 2)).toEqual({ kind: 'none' });
    });

    it('sends nothing when an inexact float sum rounds to the stored target', () => {
        const inexact = String(0.1 + 0.2);
        expect(decideTargetCommit(inexact, 'enter', row({ target: 0.3, targetCurrencyCode: 'USD' }), 'USD', 1)).toEqual({ kind: 'none' });
        expect(decideTargetCommit(inexact, 'blur', row({ target: 0.3, targetCurrencyCode: 'KWD' }), 'KWD', 1)).toEqual({ kind: 'none' });
    });

    it('sends nothing for a figure equal to the stored target', () => {
        expect(decideTargetCommit('300', 'enter', row({ target: 300, targetCurrencyCode: 'USD' }), 'USD', 3)).toEqual({ kind: 'none' });
        expect(decideTargetCommit(' 300.00 ', 'blur', row({ target: 300, targetCurrencyCode: 'USD' }), 'USD', 3)).toEqual({ kind: 'none' });
    });

    it('keeps the old value for a negative figure or a non-number', () => {
        const stored = row({ target: 300, targetCurrencyCode: 'USD' });
        expect(decideTargetCommit('-1', 'enter', stored, 'USD', 3)).toEqual({ kind: 'keep', reason: 'negative' });
        expect(decideTargetCommit('-0.001', 'blur', stored, 'USD', 3)).toEqual({ kind: 'keep', reason: 'negative' });
        expect(decideTargetCommit('abc', 'enter', stored, 'USD', 3)).toEqual({ kind: 'keep', reason: 'not-a-number' });
        expect(decideTargetCommit('Infinity', 'blur', stored, 'USD', 3)).toEqual({ kind: 'keep', reason: 'not-a-number' });
    });
});

describe('decideTargetCommit: an empty field', () => {
    it('clears a target the row showed, by Enter or blur, at the opened version', () => {
        const stored = row({ target: 300, targetCurrencyCode: 'USD' });
        expect(decideTargetCommit('', 'enter', stored, 'USD', 4)).toEqual({ kind: 'clear', version: 4 });
        expect(decideTargetCommit('   ', 'blur', stored, 'USD', 4)).toEqual({ kind: 'clear', version: 4 });
    });

    it('clears a stored zero, which is a target and not an absent one', () => {
        expect(decideTargetCommit('', 'blur', row({ target: 0, targetCurrencyCode: 'USD' }), 'USD', 1)).toEqual({ kind: 'clear', version: 1 });
    });

    it('clears a target that did not convert only on Enter: a blur left a field nobody changed', () => {
        const unconverted = row({ target: null, targetCurrencyCode: 'EUR' });
        expect(decideTargetCommit('', 'enter', unconverted, 'USD', 2)).toEqual({ kind: 'clear', version: 2 });
        expect(decideTargetCommit('', 'blur', unconverted, 'USD', 2)).toEqual({ kind: 'none' });
    });

    it('sends nothing for a row with no target', () => {
        expect(decideTargetCommit('', 'enter', row(), 'USD', 0)).toEqual({ kind: 'none' });
        expect(decideTargetCommit('', 'blur', row(), 'USD', 0)).toEqual({ kind: 'none' });
    });
});
