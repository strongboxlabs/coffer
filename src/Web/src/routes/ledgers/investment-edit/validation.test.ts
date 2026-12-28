import { describe, it, expect } from 'vitest';
import {
    draftToCreateRequest,
    draftToPatchRequest,
    draftToStoredRequest,
    exceedsSharePlaces,
    sharePlacesRefusalTail,
    seedTransactedAt,
    shownFieldsOnly,
    validate,
    type InvestmentTxnDraft,
} from './validation';

/**
 * Per-action validation tests against the ADR-0029 matrix. Each test
 * exercises one action's required-field set + at least one rejection
 * path. The pure-function design lets these run without rendering
 * anything.
 */

const BROKERAGE = '00000000-0000-0000-0000-0000000000aa';
const SECURITY  = '00000000-0000-0000-0000-0000000000bb';
const CATEGORY  = '00000000-0000-0000-0000-0000000000cc';
const TRANSFER  = '00000000-0000-0000-0000-0000000000dd';
const FEE_CAT   = '00000000-0000-0000-0000-0000000000ee';

function emptyDraft(): InvestmentTxnDraft {
    return {
        brokerageAccountId: BROKERAGE,
        postedAt: '2026-05-21',
        transactedAt: '',
        action: null,
        payee: '',
        memo: '',
        checkNumber: '',
        securityId: null,
        shares: null,
        price: null,
        amount: null,
        categoryAccountId: null,
        transferAccountId: null,
        feeAccountId: null,
        feeAmount: null,
        tags: [],
    };
}

describe('tax date — payload builders', () => {
    // The tax date is stored as entered: blank is "not entered" and goes as
    // null, never as the posted date. The investment PATCH is wholesale, so an
    // entered value must ride on every save.
    const buy = (): InvestmentTxnDraft => ({
        ...emptyDraft(),
        action: 'buy',
        securityId: SECURITY,
        shares: 10,
        price: 100,
    });
    const opened = { memo: '', tags: [] };

    it('a create sends null for a blank tax date, not the posted date', () => {
        expect(draftToCreateRequest(buy()).transactedAt).toBeNull();
    });

    it('a stored template body sends null for a blank tax date', () => {
        expect(draftToStoredRequest(buy(), opened).transactedAt).toBeNull();
    });

    it('sends the tax date when one is set', () => {
        const req = draftToCreateRequest({ ...buy(), transactedAt: '2026-05-18' });
        expect(req.transactedAt).toBe('2026-05-18T00:00:00.000Z');
    });

    it('sends an entered tax date on the posted day as entered', () => {
        const req = draftToCreateRequest({ ...buy(), transactedAt: '2026-05-21' });
        expect(req.transactedAt).toBe('2026-05-21T00:00:00.000Z');
    });

    it('PATCH carries an entered tax date, and null for a blank one', () => {
        const req = draftToPatchRequest({ ...buy(), transactedAt: '2026-05-18' }, opened);
        expect(req.transactedAt).toBe('2026-05-18T00:00:00.000Z');

        const blank = draftToPatchRequest(buy(), opened);
        expect('transactedAt' in blank).toBe(true);
        expect(blank.transactedAt).toBeNull();
    });

    it('an untouched save of an entered same-day tax date resends it', () => {
        // Seed and writer together: a seed that blanked a same-day value would
        // make this PATCH send null, which clears the entry.
        const header = { postedAt: '2026-05-21T00:00:00Z', transactedAt: '2026-05-21T00:00:00Z' };
        const draft = { ...buy(), transactedAt: seedTransactedAt(header) };
        expect(draftToPatchRequest(draft, opened).transactedAt).toBe('2026-05-21T00:00:00.000Z');
    });
});

describe('memo and tags on a PATCH follow presence', () => {
    const buy = (over: Partial<InvestmentTxnDraft> = {}): InvestmentTxnDraft => ({
        ...emptyDraft(),
        action: 'buy',
        securityId: SECURITY,
        shares: 10,
        price: 100,
        ...over,
    });

    it('omits both when nothing changed, so an untouched save writes neither', () => {
        const req = draftToPatchRequest(
            buy({ memo: 'Quarterly rebalance', tags: ['Retirement'] }),
            { memo: 'Quarterly rebalance', tags: ['Retirement'] },
        );
        expect('memo' in req).toBe(false);
        expect('tags' in req).toBe(false);
        // Everything else is still the wholesale new state.
        expect(req.action).toBe('buy');
    });

    it('omits them for a brokerage left inheriting the other side\'s value', () => {
        const req = draftToPatchRequest(buy(), { memo: '', tags: [] });
        expect('memo' in req).toBe(false);
        expect('tags' in req).toBe(false);
    });

    it('sends a changed memo trimmed, and a cleared one as null', () => {
        expect(draftToPatchRequest(buy({ memo: '  Monthly ' }), { memo: '', tags: [] }).memo)
            .toBe('Monthly');
        const cleared = draftToPatchRequest(buy({ memo: '' }), { memo: 'Monthly', tags: [] });
        expect('memo' in cleared).toBe(true);
        expect(cleared.memo).toBeNull();
    });

    it('sends changed tags, an emptied set as []', () => {
        expect(draftToPatchRequest(buy({ tags: ['a'] }), { memo: '', tags: [] }).tags).toEqual(['a']);
        expect(draftToPatchRequest(buy({ tags: [] }), { memo: '', tags: ['a'] }).tags).toEqual([]);
    });

    it('a create still sends what the draft holds', () => {
        const req = draftToCreateRequest(buy({ memo: ' Monthly ', tags: ['a'] }));
        expect(req.memo).toBe('Monthly');
        expect(req.tags).toEqual(['a']);
    });
});

describe('seedTransactedAt', () => {
    it('seeds an entered tax date on the posted day', () => {
        // Stored values are entered values: one on the posted day was typed,
        // and the field shows it.
        expect(seedTransactedAt({ transactedAt: '2026-05-15T00:00:00Z' })).toBe('2026-05-15');
    });

    it('seeds a different-day tax date', () => {
        expect(seedTransactedAt({ transactedAt: '2026-04-28T00:00:00Z' })).toBe('2026-04-28');
    });

    it('reads the UTC day of a stamp with a time', () => {
        expect(seedTransactedAt({ transactedAt: '2026-04-28T23:30:00Z' })).toBe('2026-04-28');
    });

    it('treats a null or absent tax date as blank (not entered)', () => {
        expect(seedTransactedAt({ transactedAt: null })).toBe('');
        expect(seedTransactedAt({})).toBe('');
    });
});

describe('validate — action gate', () => {
    it('rejects empty action with a single top-level error', () => {
        const errors = validate(emptyDraft());
        expect(errors).toEqual({ action: expect.any(String) });
    });

    it('rejects missing brokerage account', () => {
        const draft: InvestmentTxnDraft = {
            ...emptyDraft(),
            action: 'buy',
            brokerageAccountId: null,
        };
        const errors = validate(draft);
        expect(errors.brokerageAccount).toBeDefined();
    });
});

describe('validate — buy / sell shape (security + shares + price)', () => {
    it('accepts a complete buy', () => {
        const draft: InvestmentTxnDraft = {
            ...emptyDraft(),
            action: 'buy',
            securityId: SECURITY,
            shares: 10,
            price: 650,
            amount: 6500,
        };
        expect(validate(draft)).toEqual({});
    });

    it('rejects buy with zero shares', () => {
        const draft: InvestmentTxnDraft = {
            ...emptyDraft(),
            action: 'buy',
            securityId: SECURITY,
            shares: 0,
            price: 650,
        };
        expect(validate(draft).shares).toMatch(/non-zero/i);
    });

    it('rejects buy with negative shares (sign-pinned by action)', () => {
        const draft: InvestmentTxnDraft = {
            ...emptyDraft(),
            action: 'buy',
            securityId: SECURITY,
            shares: -10,            // wrong direction for buy
            price: 650,
        };
        expect(validate(draft).shares).toMatch(/positive/i);
    });

    it('requires shares to be negative on sell', () => {
        const draft: InvestmentTxnDraft = {
            ...emptyDraft(),
            action: 'sell',
            securityId: SECURITY,
            shares: 5,              // wrong direction for sell
            price: 700,
        };
        expect(validate(draft).shares).toMatch(/negative.*sell/i);
    });

    it('rejects buy with non-positive price', () => {
        const draft: InvestmentTxnDraft = {
            ...emptyDraft(),
            action: 'buy',
            securityId: SECURITY,
            shares: 10,
            price: 0,
        };
        expect(validate(draft).price).toMatch(/positive/i);
    });
});

describe('validate — buyx / sellx shape (adds transfer destination)', () => {
    it('accepts a complete buyx', () => {
        const draft: InvestmentTxnDraft = {
            ...emptyDraft(),
            action: 'buyx',
            securityId: SECURITY,
            shares: 10,
            price: 650,
            amount: 6500,
            transferAccountId: TRANSFER,
        };
        expect(validate(draft)).toEqual({});
    });

    it('rejects sellx missing the transfer destination', () => {
        const draft: InvestmentTxnDraft = {
            ...emptyDraft(),
            action: 'sellx',
            securityId: SECURITY,
            shares: -5,
            price: 700,
        };
        expect(validate(draft).transfer).toBeDefined();
    });
});

describe('validate — dividend_cash shape (security + amount + category)', () => {
    it('accepts a complete dividend_cash', () => {
        const draft: InvestmentTxnDraft = {
            ...emptyDraft(),
            action: 'dividend_cash',
            securityId: SECURITY,
            amount: 25.40,
            categoryAccountId: CATEGORY,
        };
        expect(validate(draft)).toEqual({});
    });

    it('rejects dividend_cash missing amount', () => {
        const draft: InvestmentTxnDraft = {
            ...emptyDraft(),
            action: 'dividend_cash',
            securityId: SECURITY,
            categoryAccountId: CATEGORY,
        };
        expect(validate(draft).amount).toBeDefined();
    });

    it('rejects dividend_cash missing category', () => {
        const draft: InvestmentTxnDraft = {
            ...emptyDraft(),
            action: 'dividend_cash',
            securityId: SECURITY,
            amount: 25.40,
        };
        expect(validate(draft).category).toBeDefined();
    });
});

describe('validate — dividend_reinvest shape', () => {
    it('accepts a complete dividend_reinvest', () => {
        const draft: InvestmentTxnDraft = {
            ...emptyDraft(),
            action: 'dividend_reinvest',
            securityId: SECURITY,
            shares: 0.025,
            price: 480.30,
            amount: 12.01,
            categoryAccountId: CATEGORY,
        };
        expect(validate(draft)).toEqual({});
    });
});

describe('validate — divx shape (income + transfer)', () => {
    it('accepts a complete divx', () => {
        const draft: InvestmentTxnDraft = {
            ...emptyDraft(),
            action: 'divx',
            securityId: SECURITY,
            amount: 5.98,
            categoryAccountId: CATEGORY,
            transferAccountId: TRANSFER,
        };
        expect(validate(draft)).toEqual({});
    });

    it('rejects divx missing transfer destination', () => {
        const draft: InvestmentTxnDraft = {
            ...emptyDraft(),
            action: 'divx',
            securityId: SECURITY,
            amount: 5.98,
            categoryAccountId: CATEGORY,
        };
        expect(validate(draft).transfer).toBeDefined();
    });
});

describe('validate — transfer shape (amount + transfer only; no security)', () => {
    it('accepts a complete transfer', () => {
        const draft: InvestmentTxnDraft = {
            ...emptyDraft(),
            action: 'transfer',
            amount: 1000,
            transferAccountId: TRANSFER,
        };
        expect(validate(draft)).toEqual({});
    });

    it("doesn't require security on transfer", () => {
        const draft: InvestmentTxnDraft = {
            ...emptyDraft(),
            action: 'transfer',
            amount: 1000,
            transferAccountId: TRANSFER,
        };
        expect(validate(draft).security).toBeUndefined();
    });
});

describe('validate — misc shape (security optional; amount + category required)', () => {
    it('accepts a misc income (positive amount)', () => {
        const draft: InvestmentTxnDraft = {
            ...emptyDraft(),
            action: 'misc',
            amount: 50,
            categoryAccountId: CATEGORY,
        };
        expect(validate(draft)).toEqual({});
    });

    it('accepts a misc expense (negative amount)', () => {
        const draft: InvestmentTxnDraft = {
            ...emptyDraft(),
            action: 'misc',
            amount: -25,
            categoryAccountId: CATEGORY,
        };
        expect(validate(draft)).toEqual({});
    });

    it("doesn't require security on misc (optional per matrix)", () => {
        const draft: InvestmentTxnDraft = {
            ...emptyDraft(),
            action: 'misc',
            amount: 50,
            categoryAccountId: CATEGORY,
            // securityId left null on purpose
        };
        expect(validate(draft).security).toBeUndefined();
    });
});

describe('validate — fee field paired-presence rule', () => {
    const happyBuy: InvestmentTxnDraft = {
        ...emptyDraft(),
        action: 'buy',
        securityId: SECURITY,
        shares: 10,
        price: 650,
        amount: 6500,
    };

    it('accepts buy with both fee account AND positive fee amount', () => {
        const draft = { ...happyBuy, feeAccountId: FEE_CAT, feeAmount: 0.89 };
        expect(validate(draft)).toEqual({});
    });

    it('rejects fee amount without fee account', () => {
        const draft = { ...happyBuy, feeAmount: 0.89 };
        expect(validate(draft).feeAmount).toMatch(/category|account/i);
    });

    it('rejects fee account without fee amount', () => {
        const draft = { ...happyBuy, feeAccountId: FEE_CAT };
        expect(validate(draft).feeAmount).toMatch(/required/i);
    });

    it('rejects non-positive fee amount', () => {
        const draft = { ...happyBuy, feeAccountId: FEE_CAT, feeAmount: 0 };
        expect(validate(draft).feeAmount).toMatch(/positive/i);
    });
});

// An action switch keeps every field in the draft, so switching back restores them, but
// a value the action does not show is neither judged nor sent: a fee typed on a Buy and
// left behind by a switch to Xfr would be refused by the server, with no field left to
// clear it from. Fee figures at a 0-, 2- and 3-place currency's places.
describe('fields the action hides after a switch', () => {
    const FEES = [['JPY', 5], ['USD', 4.95], ['KWD', 4.955]] as const;
    const buyLeftOnXfr = (fee: number): InvestmentTxnDraft => ({
        ...emptyDraft(),
        action: 'transfer',
        securityId: SECURITY,
        shares: 12.5,
        sharesDerived: true,
        price: 40,
        amount: 500,
        categoryAccountId: CATEGORY,
        transferAccountId: TRANSFER,
        feeAccountId: FEE_CAT,
        feeAmount: fee,
    });

    it.each(FEES)('are emptied by shownFieldsOnly on an Xfr (fee in %s)', (_currency, fee) => {
        expect(shownFieldsOnly(buyLeftOnXfr(fee))).toMatchObject({
            securityId: null, shares: null, sharesDerived: undefined, price: null,
            categoryAccountId: null, feeAccountId: null, feeAmount: null,
            amount: 500, transferAccountId: TRANSFER,
        });
    });

    it.each(FEES)('are kept by shownFieldsOnly on a Buy, which shows them (fee in %s)', (_currency, fee) => {
        const buy = { ...buyLeftOnXfr(fee), action: 'buy' as const };
        expect(shownFieldsOnly(buy)).toMatchObject({
            securityId: SECURITY, shares: 12.5, price: 40, amount: 500,
            feeAccountId: FEE_CAT, feeAmount: fee,
        });
    });

    it.each(FEES)('are not judged: a hidden half fee pair blocks nothing (fee in %s)', (_currency, fee) => {
        expect(validate({ ...buyLeftOnXfr(fee), feeAccountId: null })).toEqual({});
        expect(validate({ ...buyLeftOnXfr(fee), action: 'buy', feeAccountId: null }).feeAmount)
            .toBe('Pick a fee category, or clear the amount.');
    });

    it('leaves a draft with no action as it is', () => {
        const draft = { ...emptyDraft(), feeAmount: 4.95 };
        expect(shownFieldsOnly(draft)).toBe(draft);
    });
});

describe('exceedsSharePlaces: a typed count against the security\'s share decimals (ADR-0120)', () => {
    // The boundary matrix (standards 5.2.1): whole, at the limit, one past it, and the
    // production shapes, an inexact float sum and a six-place count.
    it.each([
        [10, 0, false],                // whole shares at zero places
        [10, 4, false],
        [0.5, 0, true],                // one place past zero
        [1.2345, 4, false],            // exactly at the limit
        [1.23456, 4, true],            // one past it
        [1.5, 4, false],               // trailing zeros are not places: one and a half is one place
        [0.1, 1, false],               // 0.1 is one place, not the double nearest it
        [0.1 + 0.2, 1, true],          // an inexact float sum names its own long text
        [123456.789012, 6, false],     // six places, the large fractional shape
        [123456.789012, 5, true],
        [-123456.789012, 6, false],    // a sale types its count negative
        [1e-7, 6, true],               // text with an exponent still counts its places
        [1e-12, 12, false],
        [0, 0, false],
    ])('%s at %i places: exceeds is %s', (shares, allowed, exceeds) => {
        expect(exceedsSharePlaces(shares, allowed)).toBe(exceeds);
    });

    it('limits nothing while no count is typed', () => {
        expect(exceedsSharePlaces(null, 0)).toBe(false);
    });

    it.each([[0, '0 decimal places'], [1, '1 decimal place'], [2, '2 decimal places'], [12, '12 decimal places']])(
        'names %i places with the right plural and where to change it', (allowed, words) => {
            expect(sharePlacesRefusalTail(allowed))
                .toBe(` allows ${words} in shares. Change it on the security's page.`);
        });
});

describe('payload builders: sharesDerived', () => {
    const buy = (): InvestmentTxnDraft => ({
        ...emptyDraft(), action: 'buy', securityId: SECURITY, shares: 1, price: 2, amount: -2,
    });
    const opened = { memo: '', tags: [] as string[] };

    it('is sent only when the count was derived', () => {
        for (const build of [
            (d: InvestmentTxnDraft) => draftToCreateRequest(d),
            (d: InvestmentTxnDraft) => draftToPatchRequest(d, opened),
            (d: InvestmentTxnDraft) => draftToStoredRequest(d, opened),
        ]) {
            expect(build(buy())).not.toHaveProperty('sharesDerived');
            expect(build({ ...buy(), sharesDerived: false })).not.toHaveProperty('sharesDerived');
            expect(build({ ...buy(), sharesDerived: true })).toHaveProperty('sharesDerived', true);
        }
    });
});

describe('validate — the posted date', () => {
    const buy = (postedAt: string): InvestmentTxnDraft => ({
        ...emptyDraft(), action: 'buy', securityId: SECURITY, shares: 10, price: 180, amount: 1800, postedAt,
    });

    it('accepts a date', () => {
        expect(validate(buy('2026-05-21'))).toEqual({});
    });

    it.each(['', '   '])('refuses a blank date (%j) with a required-date message', (blank) => {
        expect(validate(buy(blank))).toEqual({ postedAt: 'Date is required.' });
    });

    it('reports the date beside a missing action, the action first', () => {
        const errors = validate({ ...emptyDraft(), postedAt: '' });
        expect(Object.keys(errors)).toEqual(['action', 'postedAt']);
        expect(errors.postedAt).toBe('Date is required.');
    });

    it.each(['transfer', 'misc', 'transfer_shares'] as const)('refuses it on %s too', (action) => {
        expect(validate({ ...emptyDraft(), action, postedAt: '' }).postedAt).toBe('Date is required.');
    });
});
