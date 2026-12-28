import { describe, expect, it } from 'vitest';

import { LARGE_FRACTIONAL, TYPICAL, type BoundaryPosition, type ShapeCurrency } from '@/lib/boundaryTestFixtures';
import { secondAmountSide, secondAmountToSend, type SecondAmountContext } from './secondAmount';
import { emptyDraft, type PostingDraft } from './postingDraft';
import {
    amountDirection,
    amountIsRed,
    amountMagnitudeText,
    amountTextSign,
    flippedSignPatch,
    newLineSignPatch,
    postingNegative,
    typedAmountPatch,
} from './signedAmount';
import type { AccountSummary } from '@/lib/types';

/**
 * ADR-0134 D5: the bank Amount's sign key. A blank Amount starts negative (money out); the
 * key's sign is kept while the field is empty and the second amount's caption follows the
 * key, not the text. Every name and figure is synthetic.
 */

const posting = (over: Partial<PostingDraft> = {}): PostingDraft => ({ ...emptyDraft(), ...over });

describe('the sign of an Amount', () => {
    it('reads a figure\'s own sign, and none for blank, unparseable or zero', () => {
        expect(amountTextSign('-5')).toBe('negative');
        expect(amountTextSign('5')).toBe('positive');
        for (const none of ['', '   ', '0', '0.00', '-0', '-0.00', '.', 'abc', 'Infinity']) {
            expect(amountTextSign(none), `"${none}"`).toBe('none');
        }
    });

    it('starts a blank Amount negative, as bankDirection reads it', () => {
        expect(postingNegative(posting())).toBe(true);
        expect(amountDirection(posting())).toBe('received');
    });

    it('keeps the key\'s chosen sign on a blank or zero, and "-0" is neither red nor a sign', () => {
        for (const text of ['', '0', '-0', '0.00']) {
            expect(postingNegative(posting({ amount: text, blankPositive: true })), text).toBe(false);
            expect(postingNegative(posting({ amount: text })), text).toBe(true);
            expect(amountIsRed(text), text).toBe(false);
        }
        expect(amountIsRed('-0.01')).toBe(true);
        expect(amountIsRed('0.01')).toBe(false);
    });

    it('ignores blankPositive once there is a figure: the figure carries its sign', () => {
        expect(postingNegative(posting({ amount: '-5', blankPositive: true }))).toBe(true);
        expect(postingNegative(posting({ amount: '5' }))).toBe(false);
    });

    it('drops every minus from what the box shows', () => {
        expect(amountMagnitudeText('-12.50')).toBe('12.50');
        expect(amountMagnitudeText('--3')).toBe('3');
        expect(amountMagnitudeText('')).toBe('');
    });
});

describe('typing into the box', () => {
    it('writes a typed figure with the key\'s sign, and a typed minus is ignored', () => {
        expect(typedAmountPatch(posting(), '12.5')).toEqual({ amount: '-12.5', blankPositive: false });
        expect(typedAmountPatch(posting(), '-12.5')).toEqual({ amount: '-12.5', blankPositive: false });
        expect(typedAmountPatch(posting({ amount: '5' }), '12.5')).toEqual({ amount: '12.5', blankPositive: true });
    });

    it('writes a blank as blank and remembers the sign the key showed', () => {
        expect(typedAmountPatch(posting({ amount: '-5' }), '')).toEqual({ amount: '', blankPositive: false });
        expect(typedAmountPatch(posting({ amount: '5' }), '')).toEqual({ amount: '', blankPositive: true });
    });

    it('does not put a minus on a zero, and keeps the sign for the figure that follows', () => {
        // "0" then "0." then "0.5": the sign is applied once there is a size.
        let p = posting();
        for (const typed of ['0', '0.', '0.5']) p = { ...p, ...typedAmountPatch(p, typed) };
        expect(p.amount).toBe('-0.5');
        expect(typedAmountPatch(posting(), '0').amount).toBe('0');
        expect(typedAmountPatch(posting(), '0.00').amount).toBe('0.00');
    });
});

describe('pressing the key', () => {
    it('flips a blank without writing text: the sign is the only thing that changes', () => {
        expect(flippedSignPatch(posting())).toEqual({ amount: '', blankPositive: true });
        expect(flippedSignPatch(posting({ blankPositive: true }))).toEqual({ amount: '', blankPositive: false });
    });

    it('flips a zero and drops a stray minus from it', () => {
        expect(flippedSignPatch(posting({ amount: '-0' }))).toEqual({ amount: '0', blankPositive: true });
    });

    it('rewrites a figure with the other sign, and remembers it for after a clear', () => {
        expect(flippedSignPatch(posting({ amount: '-12.50' }))).toEqual({ amount: '12.50', blankPositive: true });
        expect(flippedSignPatch(posting({ amount: '12.50' }))).toEqual({ amount: '-12.50', blankPositive: false });
    });

    it('is its own inverse on a figure', () => {
        const start = posting({ amount: '-1234.567' });
        const once = { ...start, ...flippedSignPatch(start) };
        expect({ ...once, ...flippedSignPatch(once) }.amount).toBe('-1234.567');
    });
});

describe('a line added by Add split', () => {
    it('takes the first line\'s sign, positive or negative, whatever its figure', () => {
        expect(newLineSignPatch(posting({ amount: '5' }))).toEqual({ blankPositive: true });
        expect(newLineSignPatch(posting({ amount: '-5' }))).toEqual({ blankPositive: false });
        // A first line with no figure yet carries the sign its key shows.
        expect(newLineSignPatch(posting({ blankPositive: true }))).toEqual({ blankPositive: true });
        expect(newLineSignPatch(posting())).toEqual({ blankPositive: false });
    });

    it('carries nothing without a first line', () => {
        expect(newLineSignPatch(undefined)).toEqual({});
    });
});

// ── The second amount follows the key ────────────────────────────────────

const account = (id: string, accountType: AccountSummary['accountType'], currencyCode: string): AccountSummary =>
    ({ id, name: id, accountType, currencyCode }) as AccountSummary;

const CTX = (currency: ShapeCurrency): SecondAmountContext => ({
    sourceAccountId: 'src',
    accounts: [account('src', 'bank', currency), account('other', 'bank', currency === 'USD' ? 'EUR' : 'USD')],
    currency,
    accountName: (id) => id,
});

describe('the second amount\'s direction', () => {
    it('follows the key on a blank Amount, not the empty text (the defect: it read Received under a positive key)', () => {
        const blankPositive = posting({ counterpartyId: 'other', amount: '', blankPositive: true });
        expect(secondAmountSide(blankPositive, CTX('USD'))?.direction).toBe('sent');
        const blankNegative = posting({ counterpartyId: 'other', amount: '' });
        expect(secondAmountSide(blankNegative, CTX('USD'))?.direction).toBe('received');
    });

    it('is unchanged for every text the desktop can type', () => {
        const direction = (amount: string) =>
            secondAmountSide(posting({ counterpartyId: 'other', amount }), CTX('USD'))?.direction;
        expect(direction('')).toBe('received');
        expect(direction('0')).toBe('received');
        expect(direction('-0')).toBe('received');
        expect(direction('abc')).toBe('received');
        expect(direction('-5')).toBe('received');
        expect(direction('5')).toBe('sent');
        expect(direction('0.01')).toBe('sent');
    });
});

// ── Over the boundary matrix: flip a blank, type, and the body's signs agree ──

// Each position's amount at the currency's places (the contract suites' written-out figures),
// the figure the second amount is typed as, and the size the other account's figure is saved at.
const CASES: ReadonlyArray<[BoundaryPosition, ShapeCurrency, string]> = [
    [TYPICAL, 'JPY', '1800'],
    [TYPICAL, 'USD', '1800'],
    [TYPICAL, 'KWD', '1800'],
    [LARGE_FRACTIONAL, 'JPY', '1000000'],
    [LARGE_FRACTIONAL, 'USD', '999999.99'],
    [LARGE_FRACTIONAL, 'KWD', '999999.991'],
];

describe.each(CASES.map(([p, c, amount]) => [p.name, c, amount] as const))(
    'ADR-0134 D5 over the boundary matrix: %s in %s',
    (_name, currency, amount) => {
        it('a blank flipped positive then typed is positive, and its second amount is the negative (sent)', () => {
            let p = posting({ counterpartyId: 'other', otherAmount: '7.50', otherFixed: true });
            p = { ...p, ...flippedSignPatch(p) };
            p = { ...p, ...typedAmountPatch(p, amount) };
            expect(p.amount).toBe(amount);
            const side = secondAmountSide(p, CTX(currency))!;
            expect(side.direction).toBe('sent');
            expect(secondAmountToSend(p, side)).toBe(-7.5);
        });

        it('a blank left on the opening sign, then typed, is negative, and its second amount is positive (received)', () => {
            let p = posting({ counterpartyId: 'other', otherAmount: '7.50', otherFixed: true });
            p = { ...p, ...typedAmountPatch(p, amount) };
            expect(p.amount).toBe(`-${amount}`);
            const side = secondAmountSide(p, CTX(currency))!;
            expect(side.direction).toBe('received');
            expect(secondAmountToSend(p, side)).toBe(7.5);
        });

        it('the caption and the body agree before the figure is typed, whichever way the key is pressed', () => {
            for (const presses of [0, 1, 2, 3]) {
                let p = posting({ counterpartyId: 'other', otherAmount: '7.50', otherFixed: true });
                for (let i = 0; i < presses; i++) p = { ...p, ...flippedSignPatch(p) };
                const side = secondAmountSide(p, CTX(currency))!;
                expect(side.direction).toBe(postingNegative(p) ? 'received' : 'sent');
                p = { ...p, ...typedAmountPatch(p, amount) };
                expect(secondAmountSide(p, CTX(currency))!.direction).toBe(side.direction);
            }
        });
    },
);

describe('production shapes', () => {
    it('keeps a figure finer than its currency as typed: the save rounds it, not the key', () => {
        // A figure finer than its currency's places (the three typed below) is rounded at save. The text is not
        // rounded while it is typed or flipped, so the rounding happens once, where it always did.
        for (const typed of ['12.345', '1234.5', '1.2345']) {
            const p = posting({ ...typedAmountPatch(posting(), typed) });
            expect(p.amount).toBe(`-${typed}`);
            expect({ ...p, ...flippedSignPatch(p) }.amount).toBe(typed);
        }
    });
});
