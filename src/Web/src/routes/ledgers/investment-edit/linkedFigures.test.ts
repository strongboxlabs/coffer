import { describe, expect, it } from 'vitest';

import {
    LARGE_FRACTIONAL, POSITIONS, SHAPE_CURRENCIES, TYPICAL, type BoundaryPosition, type ShapeCurrency,
} from '@/lib/boundaryTestFixtures';
import type { LedgerInvestmentAction } from '@/lib/types';
import { applyLinkedEdit, NOTHING_DERIVED, type LinkedFlags } from './linkedFigures';
import type { InvestmentTxnDraft } from './validation';

/**
 * The Shares / Price / Amount link (ADR-0073 D2), on its own and over the boundary matrix
 * (engineering standards 5.2.1): each position in a 0-, 2- and 3-place currency. Every
 * expected figure is written out below from the position's own text, not computed by the
 * arithmetic under test.
 */

const BASE: InvestmentTxnDraft = {
    brokerageAccountId: 'brokerage', postedAt: '2026-05-03', transactedAt: '', action: 'buy', payee: '',
    memo: '', checkNumber: '', securityId: 'security', shares: null, price: null, amount: null,
    categoryAccountId: null, transferAccountId: null, feeAccountId: null, feeAmount: null, tags: [],
};

const CURRENCIES = Object.keys(SHAPE_CURRENCIES) as ShapeCurrency[];

/** shares × price, rounded once at the currency's places, half away from zero. */
const AMOUNT: Record<string, Record<ShapeCurrency, number>> = {
    [TYPICAL.name]: { JPY: 1800, USD: 1800, KWD: 1800 },
    [LARGE_FRACTIONAL.name]: { JPY: 1000000, USD: 999999.99, KWD: 999999.991 },
};

/** The price derived from that amount and the position's shares, at six places. */
const PRICE_FROM_AMOUNT: Record<string, Record<ShapeCurrency, number>> = {
    [TYPICAL.name]: { JPY: 180, USD: 180, KWD: 180 },
    [LARGE_FRACTIONAL.name]: { JPY: 8.1, USD: 8.1, KWD: 8.1 },
};

/** The share count derived from that amount and the position's price, at six places. */
const SHARES_FROM_AMOUNT: Record<string, Record<ShapeCurrency, number>> = {
    [TYPICAL.name]: { JPY: 10, USD: 10, KWD: 10 },
    [LARGE_FRACTIONAL.name]: { JPY: 123456.790123, USD: 123456.788889, KWD: 123456.789012 },
};

const MATRIX = POSITIONS.flatMap((p) => CURRENCIES.map((c) => [p.name, c, p] as const));

const edit = (
    draft: InvestmentTxnDraft,
    figure: 'shares' | 'price' | 'amount',
    value: number | null,
    currency: ShapeCurrency | null,
    flags: LinkedFlags = NOTHING_DERIVED,
    action: LedgerInvestmentAction = 'buy',
) => applyLinkedEdit(draft, { figure, value, action, currency }, flags);

const quantity = (p: BoundaryPosition) => Number(p.quantity);
const buyPrice = (p: BoundaryPosition) => Number(p.buyPrice);

describe('editing Shares', () => {
    it.each(MATRIX)('%s in %s works the amount out from shares × price', (name, currency, p) => {
        const out = edit({ ...BASE, price: buyPrice(p) }, 'shares', quantity(p), currency);
        expect(out.draft.shares).toBe(quantity(p));
        expect(out.draft.amount).toBe(AMOUNT[name]![currency]);
        expect(out.flags).toEqual({ sharesDerived: false, amountDerived: true });
    });

    it('takes the count typed as typed, not derived, even after one was derived', () => {
        const out = edit({ ...BASE, shares: 4, price: 2, amount: 8 }, 'shares', 5, 'USD',
            { sharesDerived: true, amountDerived: false });
        expect(out.flags.sharesDerived).toBe(false);
        expect(out.draft.amount).toBe(10);
    });

    it('leaves the amount alone while there is no price, or the count is cleared or zero', () => {
        expect(edit({ ...BASE, amount: 7 }, 'shares', 3, 'USD').draft.amount).toBe(7);
        expect(edit({ ...BASE, price: 2, amount: 7 }, 'shares', null, 'USD').draft.amount).toBe(7);
        expect(edit({ ...BASE, price: 2, amount: 7 }, 'shares', 0, 'USD').draft.amount).toBe(7);
    });

    it('rounds nothing while the currency is not known', () => {
        const out = edit({ ...BASE, price: 0.3333333 }, 'shares', 3, null);
        expect(out.draft.amount).toBe(0.9999999);
    });

    it('rounds half away from zero at the currency places', () => {
        // A product that lands exactly on half a minor unit rounds up in a currency with
        // none, and is exact in one with places.
        expect(edit({ ...BASE, price: 1 }, 'shares', 2.5, 'JPY').draft.amount).toBe(3);
        expect(edit({ ...BASE, price: 1 }, 'shares', 2.5, 'USD').draft.amount).toBe(2.5);
        expect(edit({ ...BASE, price: 20 }, 'shares', 0.125, 'JPY').draft.amount).toBe(3);
        // Half a minor unit in a two-place currency.
        expect(edit({ ...BASE, price: 0.005 }, 'shares', 1, 'USD').draft.amount).toBe(0.01);
    });

    it('works on magnitudes, so a sale\'s negative count gives a positive amount', () => {
        const out = edit({ ...BASE, price: 180 }, 'shares', -10, 'USD', NOTHING_DERIVED, 'sell');
        expect(out.draft.shares).toBe(-10);
        expect(out.draft.amount).toBe(1800);
    });

    it('does nothing to the others on an action outside the linked family', () => {
        const out = edit({ ...BASE, price: 2, amount: 7 }, 'shares', 3, 'USD', NOTHING_DERIVED, 'transfer_shares');
        expect(out.draft.shares).toBe(3);
        expect(out.draft.amount).toBe(7);
        expect(out.flags).toEqual(NOTHING_DERIVED);
    });

    it('is an exact product where doubles are not', () => {
        // The doubles' product of these two comes out a hair above the decimal product.
        expect(edit({ ...BASE, price: 0.2 }, 'shares', 0.1, 'USD').draft.amount).toBe(0.02);
    });
});

describe('editing Amount', () => {
    it.each(MATRIX)('%s in %s works the price out from amount ÷ shares', (name, currency, p) => {
        const amount = AMOUNT[name]![currency];
        const out = edit({ ...BASE, shares: quantity(p), price: 1 }, 'amount', amount, currency,
            { sharesDerived: true, amountDerived: true });
        expect(out.draft.amount).toBe(amount);
        expect(out.draft.price).toBe(PRICE_FROM_AMOUNT[name]![currency]);
        expect(out.draft.shares).toBe(quantity(p));
        // A typed Amount is authoritative again; the count was not touched.
        expect(out.flags).toEqual({ sharesDerived: true, amountDerived: false });
    });

    it('rounds the derived price at six places', () => {
        expect(edit({ ...BASE, shares: 3 }, 'amount', 100, 'USD').draft.price).toBe(33.333333);
        expect(edit({ ...BASE, shares: 30 }, 'amount', 1400, 'USD').draft.price).toBe(46.666667);
        expect(edit({ ...BASE, shares: 92.345678901234 }, 'amount', 1000, 'USD').draft.price)
            .toBe(10.828877);
    });

    it('leaves the price alone while there are no shares, or the amount is cleared', () => {
        expect(edit({ ...BASE, price: 5 }, 'amount', 100, 'USD').draft.price).toBe(5);
        expect(edit({ ...BASE, shares: 0, price: 5 }, 'amount', 100, 'USD').draft.price).toBe(5);
        const cleared = edit({ ...BASE, shares: 4, price: 5, amount: 20 }, 'amount', null, 'USD');
        expect(cleared.draft.amount).toBeNull();
        expect(cleared.draft.price).toBe(5);
    });

    it('divides by the count\'s magnitude, so a sale\'s price is positive', () => {
        const out = edit({ ...BASE, shares: -10 }, 'amount', 1800, 'USD', NOTHING_DERIVED, 'sell');
        expect(out.draft.price).toBe(180);
        expect(out.draft.shares).toBe(-10);
    });

    it('does nothing to the price on an action outside the linked family', () => {
        const out = edit({ ...BASE, shares: 4, price: 5 }, 'amount', 100, 'USD', NOTHING_DERIVED, 'misc');
        expect(out.draft.price).toBe(5);
    });
});

describe('editing Price', () => {
    describe('with a typed or stored Amount', () => {
        it.each(MATRIX)('%s in %s holds the amount and works the shares out', (name, currency, p) => {
            const amount = AMOUNT[name]![currency];
            const out = edit({ ...BASE, shares: 1, amount }, 'price', buyPrice(p), currency);
            expect(out.draft.price).toBe(buyPrice(p));
            expect(out.draft.amount).toBe(amount);
            expect(out.draft.shares).toBe(SHARES_FROM_AMOUNT[name]![currency]);
            expect(out.flags).toEqual({ sharesDerived: true, amountDerived: false });
        });

        it('keeps a negative count negative', () => {
            const out = edit({ ...BASE, shares: -1, amount: 500 }, 'price', 40, 'USD', NOTHING_DERIVED, 'sell');
            expect(out.draft.shares).toBe(-12.5);
        });

        it('rounds the derived count at six places', () => {
            expect(edit({ ...BASE, shares: 1, amount: 100 }, 'price', 3, 'USD').draft.shares).toBe(33.333333);
        });
    });

    describe('with no Amount, or one the editor derived', () => {
        it.each(MATRIX)('%s in %s keeps the shares and works the amount out', (name, currency, p) => {
            const out = edit({ ...BASE, shares: quantity(p) }, 'price', buyPrice(p), currency);
            expect(out.draft.shares).toBe(quantity(p));
            expect(out.draft.amount).toBe(AMOUNT[name]![currency]);
            expect(out.flags).toEqual({ sharesDerived: false, amountDerived: true });
        });

        it.each(MATRIX)('%s in %s works a derived amount out again as the price is typed over', (name, currency, p) => {
            const first = edit({ ...BASE, shares: quantity(p) }, 'price', 1, currency);
            const second = edit(first.draft, 'price', buyPrice(p), currency, first.flags);
            expect(second.draft.shares).toBe(quantity(p));
            expect(second.draft.amount).toBe(AMOUNT[name]![currency]);
            expect(second.flags.amountDerived).toBe(true);
        });

        it('treats a zero amount as none', () => {
            const out = edit({ ...BASE, shares: 2, amount: 0 }, 'price', 5, 'USD');
            expect(out.draft.amount).toBe(10);
            expect(out.draft.shares).toBe(2);
        });
    });

    it('changes only the price when it is cleared or zero, or nothing is held to work from', () => {
        const held = { ...BASE, shares: 2, amount: 10 };
        expect(edit(held, 'price', null, 'USD').draft).toEqual({ ...held, price: null });
        expect(edit(held, 'price', 0, 'USD').draft).toEqual({ ...held, price: 0 });
        expect(edit(BASE, 'price', 5, 'USD').draft).toEqual({ ...BASE, price: 5 });
        expect(edit(BASE, 'price', 5, 'USD').flags).toEqual(NOTHING_DERIVED);
    });

    it('changes only the price on an action outside the linked family', () => {
        const held = { ...BASE, shares: 2, amount: 10 };
        expect(edit(held, 'price', 5, 'USD', NOTHING_DERIVED, 'dividend_cash').draft)
            .toEqual({ ...held, price: 5 });
    });
});

describe('editing Price with Shares empty', () => {
    // The count worked out from a typed Amount takes the sign the action requires: a sale's
    // is negative, which validation demands, and every other action's is positive.
    const NEGATIVE: LedgerInvestmentAction[] = ['sell', 'sellx'];
    const POSITIVE: LedgerInvestmentAction[] = ['buy', 'buyx', 'dividend_reinvest'];
    const ACTION_MATRIX = NEGATIVE.flatMap((a) => MATRIX.map(([n, c, p]) => [a, n, c, p] as const));

    it.each(ACTION_MATRIX)('%s, %s in %s: the shares come out negative', (action, name, currency, p) => {
        const out = edit({ ...BASE, action, amount: AMOUNT[name]![currency] }, 'price', buyPrice(p), currency,
            NOTHING_DERIVED, action);
        expect(out.draft.shares).toBe(-SHARES_FROM_AMOUNT[name]![currency]);
        expect(out.draft.amount).toBe(AMOUNT[name]![currency]);
        expect(out.flags).toEqual({ sharesDerived: true, amountDerived: false });
    });

    it.each(POSITIVE.flatMap((a) => MATRIX.map(([n, c, p]) => [a, n, c, p] as const)))(
        '%s, %s in %s: the shares come out positive', (action, name, currency, p) => {
            const out = edit({ ...BASE, action, amount: AMOUNT[name]![currency] }, 'price', buyPrice(p), currency,
                NOTHING_DERIVED, action);
            expect(out.draft.shares).toBe(SHARES_FROM_AMOUNT[name]![currency]);
        },
    );

    it.each([null, 0])('takes the action\'s sign when the count is %s, which holds none', (held) => {
        const out = edit({ ...BASE, action: 'sell', shares: held, amount: 500 }, 'price', 40, 'USD',
            NOTHING_DERIVED, 'sell');
        expect(out.draft.shares).toBe(-12.5);
    });

    it('keeps the sign of a count already held, whatever the action requires', () => {
        expect(edit({ ...BASE, shares: -1, amount: 500 }, 'price', 40, 'USD').draft.shares).toBe(-12.5);
        expect(edit({ ...BASE, action: 'sell', shares: 1, amount: 500 }, 'price', 40, 'USD',
            NOTHING_DERIVED, 'sell').draft.shares).toBe(12.5);
    });
});

describe('the link as a person types', () => {
    it('does not rewrite the shares typed before the price, one key at a time', () => {
        let state = { draft: BASE as InvestmentTxnDraft, flags: NOTHING_DERIVED };
        const type = (figure: 'shares' | 'price' | 'amount', value: number | null) => {
            state = edit(state.draft, figure, value, 'USD', state.flags);
        };
        type('shares', 12.5);
        for (const price of [4, 40, 40.5, 40.51]) type('price', price);
        expect(state.draft.shares).toBe(12.5);
        expect(state.draft.amount).toBe(506.38);
    });

    it('back-solves the shares from an amount typed first, then the price a key at a time', () => {
        let state = { draft: BASE as InvestmentTxnDraft, flags: NOTHING_DERIVED };
        state = edit(state.draft, 'amount', 500, 'USD', state.flags);
        // No price yet, so the shares typed after the Amount derive nothing from it.
        state = edit(state.draft, 'shares', 1, 'USD', state.flags);
        expect(state.draft.amount).toBe(500);
        for (const price of [4, 40]) state = edit(state.draft, 'price', price, 'USD', state.flags);
        expect(state.draft.shares).toBe(12.5);
        expect(state.draft.amount).toBe(500);
        expect(state.flags).toEqual({ sharesDerived: true, amountDerived: false });
    });

    it('does not mutate the draft it is given', () => {
        const held = Object.freeze({ ...BASE, shares: 2, price: 3 });
        const out = edit(held, 'shares', 4, 'USD');
        expect(out.draft).not.toBe(held);
        expect(held.amount).toBeNull();
    });
});
