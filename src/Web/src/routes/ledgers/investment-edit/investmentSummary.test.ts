import { describe, expect, it } from 'vitest';

import { LARGE_FRACTIONAL, TYPICAL, type BoundaryPosition, type ShapeCurrency } from '@/lib/boundaryTestFixtures';
import type { SecondAmountSide } from '@/lib/secondAmount';
import type { InvestmentMergeCandidate } from '@/lib/types';
import {
    foldSummary, investmentSummary, securityTickerOrName, type InvestmentSummaryContext,
} from './investmentSummary';
import { mergeCandidateParts } from './mergeCandidateParts';
import type { InvestmentTxnDraft } from './validation';

/**
 * The footer summary line: what it says for each action, partial drafts, hidden fields,
 * and its figures over the boundary matrix (a position in a 0-, 2- and 3-place currency).
 * The expected text is written out for the en-US formats the suite runs in; a no-break
 * space the currency formatter puts after a code is compared as a plain one.
 */

const plain = (s: string | null) => s?.replace(/\u00a0/g, ' ') ?? null;

const PATHS: Record<string, string> = {
    savings: 'Savings', ira: 'IRA', 'income-div': 'Income/Dividends', 'expense-fees': 'Expense/Account fees',
    'fee-cat': 'Expense/Brokerage fees',
};

const ctx = (over: Partial<InvestmentSummaryContext> = {}): InvestmentSummaryContext => ({
    currency: 'USD',
    securityLabel: (id) => (id === 'sec' ? 'AAA' : null),
    accountPath: (id) => PATHS[id] ?? null,
    transferSide: null,
    basisCarried: null,
    ...over,
});

const BASE: InvestmentTxnDraft = {
    brokerageAccountId: 'brokerage', postedAt: '2026-05-03', transactedAt: '', action: 'buy', payee: '',
    memo: '', checkNumber: '', securityId: 'sec', shares: null, price: null, amount: null,
    categoryAccountId: null, transferAccountId: null, feeAccountId: null, feeAmount: null, tags: [],
};

const draft = (over: Partial<InvestmentTxnDraft>): InvestmentTxnDraft => ({ ...BASE, ...over });

describe('a trade, over the boundary matrix', () => {
    // [position, currency, shares text, price text, amount text]
    const CASES: ReadonlyArray<[BoundaryPosition, ShapeCurrency, number, string, string, string]> = [
        [TYPICAL, 'JPY', 1800, '10', '¥180', '¥1,800'],
        [TYPICAL, 'USD', 1800, '10', '$180.00', '$1,800.00'],
        [TYPICAL, 'KWD', 1800, '10', 'KWD 180.000', 'KWD 1,800.000'],
        [LARGE_FRACTIONAL, 'JPY', 1000000, '123,456.789012', '¥8.1', '¥1,000,000'],
        [LARGE_FRACTIONAL, 'USD', 999999.99, '123,456.789012', '$8.10', '$999,999.99'],
        [LARGE_FRACTIONAL, 'KWD', 999999.991, '123,456.789012', 'KWD 8.100', 'KWD 999,999.991'],
    ];

    it.each(CASES)('%o in %s prints its shares, price and amount', (p, currency, amount, shares, price, figure) => {
        const out = investmentSummary(
            draft({ shares: Number(p.quantity), price: Number(p.buyPrice), amount }), ctx({ currency }));
        expect(out?.headline).toBe('Buy · AAA');
        expect(plain(out?.detail ?? null)).toBe(`${shares} sh @ ${price}`);
        expect(out?.figureLabel).toBe('Amount');
        expect(plain(out?.figure ?? null)).toBe(figure);
    });

    it.each(CASES)('%o in %s prints a sale\'s negative count as a magnitude', (p, currency, amount, shares) => {
        const out = investmentSummary(
            draft({ action: 'sell', shares: -Number(p.quantity), price: Number(p.buyPrice), amount }),
            ctx({ currency }));
        expect(out?.headline).toBe('Sell · AAA');
        expect(out?.detail.startsWith(`${shares} sh @ `)).toBe(true);
        expect(out?.detail).not.toContain('-');
    });

    it('prints a twelve-place count in full', () => {
        const out = investmentSummary(draft({ shares: 92.345678901234, price: 30.12, amount: 2781.5 }), ctx());
        expect(out?.detail).toBe('92.345678901234 sh @ $30.12');
    });

    it('prints a derived price to six places and a plain one to the currency\'s', () => {
        expect(investmentSummary(draft({ shares: 30, price: 46.666667, amount: 1400 }), ctx())?.detail)
            .toBe('30 sh @ $46.666667');
        expect(investmentSummary(draft({ shares: 12.5, price: 45.254, amount: 565.68 }), ctx())?.detail)
            .toBe('12.5 sh @ $45.254');
    });
});

describe('a partial draft prints what there is', () => {
    it('is null until an action is picked', () => {
        expect(investmentSummary(draft({ action: null, shares: 5 }), ctx())).toBeNull();
    });

    it('names the action alone with no security, and says so for an action that needs one', () => {
        const out = investmentSummary(draft({ securityId: null }), ctx());
        expect(out?.headline).toBe('Buy');
        expect(out?.detail).toBe('No security');
    });

    it('prints the shares until a price makes it "shares @ price"', () => {
        expect(investmentSummary(draft({ shares: 12.5 }), ctx())).toMatchObject({
            headline: 'Buy · AAA', detail: '12.5 sh', figure: null,
        });
        expect(investmentSummary(draft({ shares: 12.5, price: 40 }), ctx())?.detail).toBe('12.5 sh @ $40.00');
    });

    it('prints no figure while there is no amount, or the currency is not known', () => {
        expect(investmentSummary(draft({ shares: 1 }), ctx())?.figure).toBeNull();
        expect(investmentSummary(draft({ shares: 1, price: 2, amount: 2 }), ctx({ currency: null }))).toMatchObject({
            detail: '1 sh', figure: null,
        });
    });

    it('names a security the picker has no name for as none', () => {
        expect(investmentSummary(draft({ securityId: 'gone' }), ctx())?.headline).toBe('Buy');
    });
});

describe('the fee', () => {
    it('follows the trade as "fee <amount>", and the figure stays the trade amount', () => {
        const out = investmentSummary(
            draft({ shares: 12.5, price: 40, amount: 500, feeAccountId: 'fee-cat', feeAmount: 4.95 }), ctx());
        expect(out?.detail).toBe('12.5 sh @ $40.00 · fee $4.95');
        expect(out?.figure).toBe('$500.00');
    });

    it.each<[ShapeCurrency, string]>([['JPY', 'fee ¥5'], ['USD', 'fee $4.95'], ['KWD', 'fee KWD 4.950']])(
        'prints a fee in %s at its places', (currency, text) => {
            const out = investmentSummary(
                draft({ shares: 1, feeAccountId: 'fee-cat', feeAmount: currency === 'JPY' ? 5 : 4.95 }),
                ctx({ currency }));
            expect(plain(out?.detail ?? null)).toBe(`1 sh · ${text}`);
        },
    );

    it('never prints a fee its action does not show', () => {
        // A fee typed on a buy stays in the draft when the action becomes a transfer.
        const out = investmentSummary(
            draft({ action: 'transfer', securityId: null, amount: -250, transferAccountId: 'savings',
                feeAccountId: 'fee-cat', feeAmount: 4.95 }), ctx());
        expect(out?.detail).not.toContain('fee');
    });
});

describe('by action', () => {
    it('BuyXfr names where the cash comes from', () => {
        const out = investmentSummary(
            draft({ action: 'buyx', shares: 10, price: 68, amount: 680, transferAccountId: 'savings' }), ctx());
        expect(out).toMatchObject({ headline: 'BuyXfr · AAA', detail: '10 sh @ $68.00 from Savings', figure: '$680.00' });
    });

    it('SellXfr names where the proceeds go, and no price', () => {
        const out = investmentSummary(
            draft({ action: 'sellx', shares: -45, price: 45.254, amount: 2036.43, transferAccountId: 'savings' }),
            ctx());
        expect(out).toMatchObject({ headline: 'SellXfr · AAA', detail: '45 sh to Savings', figure: '$2,036.43' });
    });

    it('a transfer of shares carries the lots\' basis, which the lot plan supplies', () => {
        const held = draft({ action: 'transfer_shares', shares: 1240.5, transferAccountId: 'ira' });
        expect(investmentSummary(held, ctx({ basisCarried: null }))).toMatchObject({
            headline: 'Transfer shares · AAA', detail: '1,240.5 sh to IRA',
            figureLabel: 'Total basis carried', figure: null,
        });
        expect(investmentSummary(held, ctx({ basisCarried: 28900 }))?.figure).toBe('$28,900.00');
    });

    it('a transfer of shares prints the amount a stale draft holds as nothing', () => {
        const out = investmentSummary(
            draft({ action: 'transfer_shares', shares: 5, amount: 999, transferAccountId: 'ira' }), ctx());
        expect(out?.figure).toBeNull();
    });

    it('a cash dividend names its category and a signed amount', () => {
        const out = investmentSummary(
            draft({ action: 'dividend_cash', amount: 18.4, categoryAccountId: 'income-div' }), ctx());
        expect(out).toMatchObject({ headline: 'Dividend · AAA', detail: 'Income/Dividends', figure: '$18.40' });
        expect(investmentSummary(
            draft({ action: 'dividend_cash', amount: -18.4, categoryAccountId: 'income-div' }), ctx())?.figure)
            .toBe('-$18.40');
    });

    it('with no security, "No security" stands where the category would', () => {
        const out = investmentSummary(
            draft({ action: 'dividend_cash', securityId: null, amount: 120, categoryAccountId: 'income-div' }),
            ctx());
        expect(out).toMatchObject({ headline: 'Dividend', detail: 'No security', figure: '$120.00' });
    });

    it('DividendXfr names its destination before its category', () => {
        const out = investmentSummary(
            draft({ action: 'divx', amount: 100, categoryAccountId: 'income-div', transferAccountId: 'savings' }),
            ctx());
        expect(out?.detail).toBe('to Savings · Income/Dividends');
    });

    it('a reinvestment reads like a trade with a category', () => {
        const out = investmentSummary(
            draft({ action: 'dividend_reinvest', shares: 2.5, price: 40, amount: 100, categoryAccountId: 'income-div' }),
            ctx());
        expect(out).toMatchObject({ headline: 'Reinvest · AAA', detail: '2.5 sh @ $40.00 · Income/Dividends' });
    });

    it('a cash transfer is named by the account, a second amount by its caption', () => {
        const side: SecondAmountSide = { accountId: 'cad', accountName: 'Savings', currency: 'CAD', direction: 'received' };
        const base = draft({ action: 'transfer', securityId: null, amount: -250, transferAccountId: 'savings' });
        expect(investmentSummary(base, ctx())).toMatchObject({ headline: 'Xfr · Savings', detail: '', figure: '-$250.00' });
        const out = investmentSummary({ ...base, transferAmount: 340 }, ctx({ transferSide: side }));
        expect(plain(out?.detail ?? null)).toBe('Received CA$340.00');
        const sent = investmentSummary(
            { ...base, transferAmount: 340 }, ctx({ transferSide: { ...side, direction: 'sent' } }));
        expect(plain(sent?.detail ?? null)).toBe('Sent CA$340.00');
    });

    it('a cash transfer with no destination yet is the action alone', () => {
        expect(investmentSummary(draft({ action: 'transfer', securityId: null, amount: 5 }), ctx())?.headline)
            .toBe('Xfr');
    });

    it('Misc names its security only when one is picked, never "No security"', () => {
        const misc = draft({ action: 'misc', securityId: null, amount: -18.4, categoryAccountId: 'expense-fees' });
        expect(investmentSummary(misc, ctx())).toMatchObject({
            headline: 'Misc', detail: 'Expense/Account fees', figure: '-$18.40',
        });
        expect(investmentSummary({ ...misc, securityId: 'sec' }, ctx())?.headline).toBe('Misc · AAA');
    });
});

describe('hidden fields', () => {
    it('reads the draft as its action shows it', () => {
        // Shares, price and a security typed on a buy, then the action switched to Misc.
        const out = investmentSummary(
            draft({ action: 'misc', shares: 12.5, price: 40, amount: 5, securityId: null,
                categoryAccountId: 'expense-fees' }), ctx());
        expect(out?.detail).toBe('Expense/Account fees');
    });
});

describe('foldSummary and securityTickerOrName', () => {
    const candidate: InvestmentMergeCandidate = {
        headerId: 'h', version: 1, postedAt: '2026-12-18T00:00:00Z', dayDelta: 0, action: 'dividend_cash',
        derivedAction: null, securityTicker: 'CCC', shares: null, unitPrice: null, amount: 120,
        payee: 'Stock C dividend', counterpartyAccountId: null, counterpartyAccountName: null, origin: 'manual',
    };

    it('replaces the summary with the fold: its date, action and payee, and its amount', () => {
        const out = foldSummary(mergeCandidateParts(candidate, new Map(), 'USD'));
        expect(out).toEqual({
            headline: 'Fold into 2026-12-18', detail: 'Dividend · Stock C dividend',
            figureLabel: 'Amount', figure: '$120.00',
        });
    });

    it('names a security by its ticker, else its name', () => {
        expect(securityTickerOrName({ ticker: 'AAA', name: 'Fund A' })).toBe('AAA');
        expect(securityTickerOrName({ ticker: null, name: 'Fund A' })).toBe('Fund A');
        expect(securityTickerOrName({ ticker: '', name: 'Fund A' })).toBe('Fund A');
    });
});
