import { describe, expect, it } from 'vitest';

import { NO_NOTES } from '@/lib/annotations/rowNotesFixture';
import {
    POSITIONS,
    SHAPE_CURRENCIES,
    TRANSFER_SHAPES,
    type ShapeCurrency,
} from '@/lib/boundaryTestFixtures';
import { formatCurrency, formatPrice, formatShares, formatSignedAmount } from '@/lib/money';
import type { InvestmentRow } from '@/lib/types';

import {
    accountFacts,
    actionFact,
    amountFact,
    formatInvestmentAction,
    investmentRowFacts,
    readOnlyBadgeFact,
    securityFact,
    securityLabel,
    taxDateFact,
} from './investmentRowFacts';

/**
 * What an investment register row says, apart from the markup: the Action's word, the
 * shares line and its gate, the fee-or-settled line, the chips and their colours, the
 * balance. Money and quantity cases run over the boundary matrix (engineering standards
 * 5.2.1): every position (an inexact product, a 12-place count, a six-place price) in every
 * currency of the money dimension. Every name and figure is synthetic.
 */

const CURRENCIES = Object.keys(SHAPE_CURRENCIES) as ShapeCurrency[];
const MATRIX = POSITIONS.flatMap((p) => CURRENCIES.map((c) => [`${p.name} in ${c}`, p, c] as const));

function row(over: Partial<InvestmentRow> = {}): InvestmentRow {
    return {
        ...NO_NOTES,
        kind: 'investment', version: 1, id: 'leg-1', accountId: 'brokerage', payee: null, amount: 0,
        postedAt: '2026-05-15T00:00:00Z', transactedAt: null, status: 'uncleared', isHidden: false,
        balanceAfter: 0, origin: 'manual', isPending: false, investmentAction: null, externalId: null,
        currencyCode: 'USD', balanceCurrencyCode: 'USD',
        checkNumber: null, counterpartyId: 'cp', txnGroupId: null, legIndex: 0, counterpartyAccountId: null,
        counterpartyAccountName: null, counterpartyAccountType: null, headerId: 'h', clearedAt: null,
        clearedByUserId: null, createdAt: '2026-05-15T00:00:00Z', onlineMatchFitid: null, onlineMatchFiId: null,
        needsReview: false, securityId: null, securityTicker: null, securityName: null, quantity: null,
        unitPrice: null, postingRole: null, ingestActionHint: null, ingestSecurityId: null,
        ingestShares: null, ingestUnitPrice: null, ingestFee: null, ingestAmount: null,
        ingestSecurityTickerHint: null, categoryAccountId: null, categoryAccountName: null,
        categoryAccountType: null, transferAccountId: null, transferAccountName: null,
        transferAccountType: null, feeAmount: null, feeCategoryId: null, feeCategoryName: null,
        providerRawPayload: null, headerAccountNetAmount: null, providerKey: null, isMergeWinner: false,
        importSource: null, derivedAction: null, accountPostingsOnHeader: 1, headerTotalPostings: 2,
        ...over,
    };
}

const NONE: ReadonlySet<string> = new Set();

describe('the action', () => {
    it('words an action as the register does, and a derived one as itself', () => {
        expect(formatInvestmentAction('Xfr')).toBe('Xfr');
        expect(actionFact(row({ investmentAction: 'Buy', derivedAction: 'Buy' })))
            .toEqual({ kind: 'action', word: formatInvestmentAction('Buy') });
    });

    it('reads the derived action first: a target row has only the derived Xfr', () => {
        expect(actionFact(row({ investmentAction: null, derivedAction: 'Xfr' })))
            .toEqual({ kind: 'action', word: 'Xfr' });
    });

    it('offers sync\'s hint, in the action\'s word, only where there is no action', () => {
        const word = formatInvestmentAction('Buy');

        expect(actionFact(row({ ingestActionHint: 'Buy' })))
            .toEqual({ kind: 'hint', word, detectedText: `Detected ${word} from sync` });
        expect(actionFact(row({ ingestActionHint: 'Buy', investmentAction: 'Sell' })).kind).toBe('action');
    });

    it('is unset with neither', () => {
        expect(actionFact(row())).toEqual({ kind: 'unset' });
    });
});

describe('the dates', () => {
    it('shows a tax date only when one was entered', () => {
        expect(taxDateFact(row())).toBeNull();
        expect(taxDateFact(row({ transactedAt: '2026-05-10T00:00:00Z' }))).toMatch(/^tax \S/);
    });
});

describe('the security cell', () => {
    it('names a security by ticker and name, or by name alone, and an Xfr by nothing', () => {
        expect(securityLabel(row({ securityTicker: 'IDX', securityName: 'Index Fund' }))).toBe('IDX · Index Fund');
        expect(securityLabel(row({ securityTicker: null, securityName: 'Index Fund' }))).toBe('Index Fund');
        expect(securityLabel(row({ securityTicker: 'IDX', securityName: null }))).toBe('IDX ·');
        expect(securityFact(row(), 'USD')).toBeNull();
    });

    it.each(MATRIX)('prints the count as stored, unsigned, at the price in the register\'s currency: %s', (_, p, currency) => {
        const quantity = Number(p.quantity);
        const unitPrice = Number(p.buyPrice);
        const base = { securityTicker: 'IDX', securityName: 'Index Fund', unitPrice };

        const bought = securityFact(row({ ...base, quantity }), currency);
        const sold = securityFact(row({ ...base, quantity: -quantity }), currency);

        expect(bought).toEqual({
            label: 'IDX · Index Fund',
            sharesAtPrice: `${formatShares(quantity)} sh @ ${formatPrice(unitPrice, currency)}`,
        });
        expect(sold).toEqual(bought);
        // The exact count, not one rounded to four places.
        expect(bought!.sharesAtPrice!.split(' sh @ ')[0]!.replaceAll(',', '')).toBe(p.quantity);
    });

    it.each(TRANSFER_SHAPES.map((s) => [s.name, s] as const))('prints the count %s moves as stored', (_, s) => {
        const fact = securityFact(
            row({ securityTicker: 'IDX', securityName: 'Index Fund', quantity: -Number(s.shares), unitPrice: s.lots[0]!.unitCost }),
            'USD',
        );

        expect(fact!.sharesAtPrice!.split(' sh @ ')[0]!.replaceAll(',', '')).toBe(s.shares);
    });

    it.each([
        ['no quantity', null, 8.1],
        ['a zero quantity', 0, 8.1],
        ['no price', 10, null],
        ['a zero price', 10, 0],
    ])('prints no shares line with %s', (_, quantity, unitPrice) => {
        const fact = securityFact(row({ securityTicker: 'IDX', securityName: 'Index Fund', quantity, unitPrice }), 'USD');

        expect(fact).toEqual({ label: 'IDX · Index Fund', sharesAtPrice: null });
    });
});

describe('the amount and the line under it', () => {
    it.each(MATRIX)('prints the Amount signed in the row\'s currency, a debit negative: %s', (_, p, currency) => {
        const amount = Number(p.quantity) * Number(p.buyPrice);

        const credit = amountFact(row({ amount, currencyCode: currency }), 'USD');
        const debit = amountFact(row({ amount: -amount, currencyCode: currency }), 'USD');

        expect(credit).toMatchObject({ text: formatSignedAmount(amount, currency), negative: false });
        expect(debit).toMatchObject({ text: formatSignedAmount(-amount, currency), negative: true });
    });

    it.each(MATRIX)('puts the fee under the Amount, in the register\'s currency, and the fee wins over a settled figure: %s', (_, p, currency) => {
        const fee = Number(p.quantity) * Number(p.buyPrice) / 1000;
        const settled = Number(p.quantity) * Number(p.buyPrice);

        // Exactly zero with a settled figure: the fee still wins.
        expect(amountFact(row({ amount: 0, feeAmount: fee, settledAmount: settled }), currency).subtitle)
            .toEqual({ kind: 'fee', text: `fee ${formatCurrency(fee, currency)}` });
        // A real net with a fee: the fee.
        expect(amountFact(row({ amount: -settled, feeAmount: fee }), currency).subtitle)
            .toEqual({ kind: 'fee', text: `fee ${formatCurrency(fee, currency)}` });
    });

    it.each(MATRIX)('puts the settled figure under an Amount of exactly zero and no fee: %s', (_, p, currency) => {
        const settled = Number(p.quantity) * Number(p.buyPrice);

        expect(amountFact(row({ amount: 0, settledAmount: settled }), currency).subtitle)
            .toEqual({ kind: 'settled', text: `settled ${formatCurrency(settled, currency)}` });
        // A real net is the answer: no second figure beneath it.
        expect(amountFact(row({ amount: -settled, settledAmount: settled }), currency).subtitle).toBeNull();
        // A tenth of a cent is not zero, however it prints.
        expect(amountFact(row({ amount: 0.001, settledAmount: settled }), currency).subtitle).toBeNull();
    });

    it('prints nothing under the Amount when there is neither, or the settled figure is zero or absent', () => {
        expect(amountFact(row({ amount: 0 }), 'USD').subtitle).toBeNull();
        expect(amountFact(row({ amount: 0, settledAmount: 0 }), 'USD').subtitle).toBeNull();
        expect(amountFact(row({ amount: 0, settledAmount: null }), 'USD').subtitle).toBeNull();
    });
});

describe('the category, transfer and fee chips', () => {
    it('has nothing to draw with no account chip and no tags', () => {
        expect(accountFacts(row(), undefined, NONE)).toBeNull();
    });

    it('draws tags alone: a tagged plain buy has no chip', () => {
        expect(accountFacts(row({ tags: ['long-term'] }), undefined, NONE))
            .toEqual({ category: null, transfer: null, fee: null, hasTags: true });
    });

    it('names each chip by the account\'s path where the register knows one', () => {
        const paths = new Map([
            ['cat-1', 'Income/Dividends'],
            ['acct-2', 'Assets/Savings'],
            ['fee-1', 'Expenses/Investment Fees'],
        ]);
        const facts = accountFacts(row({
            categoryAccountId: 'cat-1', categoryAccountName: 'Dividends', categoryAccountType: 'category',
            transferAccountId: 'acct-2', transferAccountName: 'Savings', transferAccountType: 'bank',
            feeCategoryId: 'fee-1', feeCategoryName: 'Investment Fees',
        }), paths, NONE);

        expect(facts!.category!.label).toBe('Income/Dividends');
        expect(facts!.transfer!.label).toBe('Assets/Savings');
        expect(facts!.transfer!.variant).toBe('xfer');
        expect(facts!.fee!.label).toBe('Expenses/Investment Fees');
        expect(facts!.hasTags).toBe(false);
    });

    it('keeps the bare name where the register has no path for the account', () => {
        const facts = accountFacts(row({
            categoryAccountId: 'cat-1', categoryAccountName: 'Dividends', categoryAccountType: 'category',
        }), new Map(), NONE);

        expect(facts!.category!.label).toBe('Dividends');
    });

    it('draws a system category neutral', () => {
        const facts = accountFacts(row({
            categoryAccountId: 'sys-1', categoryAccountName: 'Uncategorized', categoryAccountType: 'category',
        }), undefined, new Set(['sys-1']));

        expect(facts!.category!.variant).toBe('default');
    });

    it.each(MATRIX)('prints the transfer account\'s own figure and the way the money moved: %s', (_, p, currency) => {
        const other = Number(p.quantity) * Number(p.buyPrice);
        const transfer = (over: Partial<InvestmentRow>) => accountFacts(row({
            transferAccountId: 'acct-2', transferAccountName: 'Savings', transferAccountType: 'bank',
            transferCurrencyCode: currency, ...over,
        }), undefined, NONE)!.transfer!.otherLeg;

        expect(transfer({ amount: -other, transferAmount: other })).toEqual({
            figure: formatCurrency(other, currency),
            title: `Received in Savings: ${formatCurrency(other, currency)}`,
        });
        expect(transfer({ amount: other, transferAmount: -other })).toEqual({
            figure: formatCurrency(-other, currency),
            title: `Sent from Savings: ${formatCurrency(-other, currency)}`,
        });
        // A transfer that mirrors has no figure of its own.
        expect(transfer({ transferAmount: null })).toBeNull();
    });
});

describe('the read-only badge', () => {
    it('names where a read-only row is edited, and is absent on an editable one', () => {
        expect(readOnlyBadgeFact('eventOpposite', true)?.text).toBe('↗ Investment');
        expect(readOnlyBadgeFact('splitOpposite', true)?.text).toBe('↗ Split');
        expect(readOnlyBadgeFact('eventOpposite', false)).toBeNull();
        expect(readOnlyBadgeFact('onePosting', true)).toBeNull();
    });
});

describe('the whole row', () => {
    const ctx = (currency: string, today = new Date(2026, 4, 15)) => ({
        currency, accountPaths: undefined, systemCategoryIds: NONE, today,
    });

    it.each(MATRIX)('prints each figure in its own currency: %s', (_, p, currency) => {
        const value = Number(p.quantity) * Number(p.buyPrice);
        const facts = investmentRowFacts(row({
            amount: -value, currencyCode: currency, balanceAfter: value, balanceCurrencyCode: currency,
            investmentAction: 'Buy', securityTicker: 'IDX', securityName: 'Index Fund',
            quantity: Number(p.quantity), unitPrice: Number(p.buyPrice), feeAmount: value / 1000,
        }), ctx(currency));

        expect(facts.amount).toEqual({
            text: formatSignedAmount(-value, currency),
            negative: true,
            subtitle: { kind: 'fee', text: `fee ${formatCurrency(value / 1000, currency)}` },
        });
        expect(facts.balance).toEqual({ kind: 'text', text: formatCurrency(value, currency) });
        expect(facts.security!.sharesAtPrice).toBe(
            `${formatShares(Number(p.quantity))} sh @ ${formatPrice(Number(p.buyPrice), currency)}`,
        );
    });

    it('says where the row came from, and whose an inherited memo and tags are', () => {
        const paths = new Map([['acct-1', 'Assets/Brokerage']]);
        const facts = investmentRowFacts(row({
            origin: 'online_import', providerKey: 'simplefin', isMergeWinner: true,
            payee: 'Payer One', memo: 'A note', memoInherited: true, tags: ['one'], tagsInherited: true,
            inheritFromAccountId: 'acct-1', checkNumber: 'Auto', needsReview: true,
        }), { ...ctx('USD'), accountPaths: paths });

        expect(facts.provenance).toBe('Online import · SimpleFIN · merged ←');
        expect(facts.payee).toBe('Payer One');
        expect(facts.memo).toEqual({ text: 'A note', inherited: true, from: 'Assets/Brokerage' });
        expect(facts.tags).toEqual({ tags: ['one'], inherited: true, from: 'Assets/Brokerage' });
        expect(facts.checkMarker).toBe('Auto');
        expect(facts.needsReview).toBe(true);
    });

    it('has no memo for a row that shows none', () => {
        expect(investmentRowFacts(row(), ctx('USD')).memo).toBeNull();
    });

    it('marks a row dated after today as scheduled, and one dated today as not', () => {
        expect(investmentRowFacts(row({ postedAt: '2026-05-16T00:00:00Z' }), ctx('USD')).scheduled).toBe(true);
        expect(investmentRowFacts(row({ postedAt: '2026-05-15T00:00:00Z' }), ctx('USD')).scheduled).toBe(false);
    });

    it('says no rate for a balance that needs one, and carries the badge of a read-only row', () => {
        const missing = [{ fromCurrency: 'EUR', toCurrency: 'USD', date: '2026-05-15', reason: 'rate_unavailable' as const }];
        const facts = investmentRowFacts(row({
            balanceAfter: null, balanceRateUnavailable: missing, notesKind: 'eventOpposite', isReadOnly: true,
        }), ctx('USD'));

        expect(facts.balance).toEqual({ kind: 'noRate', missing });
        expect(facts.readOnlyBadge?.text).toBe('↗ Investment');
    });
});
