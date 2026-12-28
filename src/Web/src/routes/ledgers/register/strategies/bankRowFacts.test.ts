import { describe, expect, it } from 'vitest';

import { POSITIONS, SHAPE_CURRENCIES, type ShapeCurrency } from '@/lib/boundaryTestFixtures';
import { formatCurrency, formatSignedAmount } from '@/lib/money';
import type { BankRow } from '@/lib/types';

import { CATEGORY_A, CHECKING_A, bankRow } from '../bank/bankRegisterFixtures';
import {
    bankAmountFact,
    bankReadOnlyBadgeFact,
    bankRowFacts,
    counterpartyFact,
    isInvestmentOwnedRow,
    rollupOwnPathFact,
    splitParentIsMixed,
    taxDateFact,
    taxDateSubLabel,
} from './bankRowFacts';

/**
 * What a bank register row says, apart from the markup: the tax date's line, the read-only
 * badge's words, the chips and their colours, the other leg of a transfer between
 * currencies, the Amount and the Balance, and when a split has no net. Money cases run over
 * the boundary matrix (engineering standards 5.2.1): every position (an inexact product) in
 * every currency of the money dimension, and the rounding shapes a register meets (a figure
 * finer than its currency's places). Every name and figure is synthetic.
 */

const TODAY = new Date(2026, 4, 15, 12, 0, 0);
const NONE: ReadonlySet<string> = new Set();
const CURRENCIES = Object.keys(SHAPE_CURRENCIES) as ShapeCurrency[];
const MATRIX = POSITIONS.flatMap((p) => CURRENCIES.map((c) => [`${p.name} in ${c}`, p, c] as const));

const ctx = (over: Partial<Parameters<typeof bankRowFacts>[1]> = {}) => ({
    accountPaths: undefined, systemCategoryIds: NONE, rollupRootId: null, today: TODAY, canEdit: true, ...over,
});

/** The digits and the point of a printed figure: the symbol, the grouping and the sign are the locale's. */
const digits = (printed: string) => printed.replace(/[^0-9.]/g, '');

/**
 * round(units / 10^scale) at `places`, half away from zero, as text at those places: the oracle for a
 * decimal product, worked out on BigInt and independent of the formatter under test.
 */
function roundedText(units: bigint, scale: number, places: number): string {
    const negative = units < 0n;
    const abs = negative ? -units : units;
    const divisor = 10n ** BigInt(scale - places);
    const rounded = (abs * 2n + divisor) / (divisor * 2n);
    const text = rounded.toString().padStart(places + 1, '0');
    const whole = places === 0 ? text : text.slice(0, -places);
    return places === 0 ? whole : `${whole}.${text.slice(-places)}`;
}

/** `text` as units at `scale` decimals; the cases below hold at most that many. */
function units(text: string, scale: number): bigint {
    const [whole = '0', fraction = ''] = text.split('.');
    return BigInt(whole + fraction.padEnd(scale, '0'));
}

describe('the dates, the check number and who owns the row', () => {
    it('shows a tax date only when one was entered, a value on the posted day included', () => {
        expect(taxDateSubLabel({ transactedAt: null })).toBeNull();
        expect(taxDateFact({})).toBeNull();
        expect(taxDateFact({ transactedAt: '2026-05-10T00:00:00Z' })).toMatch(/^tax \S/);
        expect(taxDateFact(bankRow({ postedAt: '2026-05-10T00:00:00Z', transactedAt: '2026-05-10T00:00:00Z' })))
            .toMatch(/^tax \S/);
    });

    it('owns a row by its investment header: a derived Xfr and no action are not investment-owned', () => {
        expect(isInvestmentOwnedRow({ derivedAction: 'buy' })).toBe(true);
        expect(isInvestmentOwnedRow({ derivedAction: 'Xfr' })).toBe(false);
        expect(isInvestmentOwnedRow({ derivedAction: null })).toBe(false);
    });
});

describe('the read-only badge', () => {
    it('words an investment event\'s counterpart for this side, and a split line as the shared wording does', () => {
        expect(bankReadOnlyBadgeFact('eventCounterpartOne', true)).toEqual({
            text: '↗ Investment',
            sentence: 'Row owned by an investment transaction · view + edit in the brokerage register',
        });
        expect(bankReadOnlyBadgeFact('eventOpposite', true)?.text).toBe('↗ Investment');
        expect(bankReadOnlyBadgeFact('splitOpposite', true)).toEqual({
            text: '↗ Split',
            sentence: 'One line of a split transaction · edit it in the split’s own register',
        });
    });

    it('is absent on a row that is editable here, whatever its kind', () => {
        expect(bankReadOnlyBadgeFact('onePosting', false)).toBeNull();
        expect(bankReadOnlyBadgeFact('splitOpposite', false)).toBeNull();
        expect(bankReadOnlyBadgeFact('onePosting', true)).toBeNull();
    });
});

describe('the counterparty chip', () => {
    const PATHS = new Map([[CATEGORY_A, 'Category A/Sub A']]);

    it('names the counterparty by its full path where the register knows one, else by its name', () => {
        expect(counterpartyFact(bankRow(), PATHS, NONE)?.label).toBe('Category A/Sub A');
        expect(counterpartyFact(bankRow(), undefined, NONE)?.label).toBe('Category A');
    });

    it('is absent when the row names no counterparty', () => {
        expect(counterpartyFact(bankRow({ counterpartyAccountName: null, counterpartyAccountId: null }), PATHS, NONE))
            .toBeNull();
    });

    it('colours a transfer as a transfer, and the ledger\'s system category as nothing at all', () => {
        const transfer = bankRow({ counterpartyAccountType: 'bank', counterpartyAccountName: 'Savings A', counterpartyAccountId: 'acct-b' });
        const system = bankRow({ counterpartyAccountName: 'Uncategorized', counterpartyAccountId: 'sys-1' });

        expect(counterpartyFact(transfer, undefined, NONE)?.variant).toBe('xfer');
        expect(counterpartyFact(system, undefined, new Set(['sys-1']))?.variant).toBe('default');
        // The same name on a user category is coloured by the rule that colours a category.
        expect(counterpartyFact(system, undefined, NONE)?.variant).not.toBe('xfer');
    });

    it('prints no other figure on a transfer that mirrors, a category or one in a single currency', () => {
        expect(counterpartyFact(bankRow(), PATHS, NONE)?.otherLeg).toBeNull();
        expect(counterpartyFact(bankRow({ counterpartyAmount: null, counterpartyCurrencyCode: null }), PATHS, NONE)?.otherLeg)
            .toBeNull();
        expect(counterpartyFact(bankRow({ counterpartyAmount: 5, counterpartyCurrencyCode: null }), PATHS, NONE)?.otherLeg)
            .toBeNull();
    });

    it.each(MATRIX)('prints the other leg in its own currency and says which way the money moved: %s', (_, p, currency) => {
        const other = Number(p.quantity) * Number(p.buyPrice);
        const sent = bankRow({ amount: -10, counterpartyAmount: other, counterpartyCurrencyCode: currency });
        const received = bankRow({ amount: 10, counterpartyAmount: -other, counterpartyCurrencyCode: currency });

        const fromSent = counterpartyFact(sent, undefined, NONE)!.otherLeg!;
        const fromReceived = counterpartyFact(received, undefined, NONE)!.otherLeg!;

        expect(fromSent.figure).toBe(formatCurrency(other, currency));
        expect(fromSent.title).toBe(`Received in Category A: ${fromSent.figure}`);
        expect(fromReceived.title).toBe(`Sent from Category A: ${fromReceived.figure}`);
    });

    it('takes the direction of a zero other leg from this side, which it opposes', () => {
        const spent = counterpartyFact(bankRow({ amount: -1, counterpartyAmount: 0, counterpartyCurrencyCode: 'JPY' }), undefined, NONE);
        const earned = counterpartyFact(bankRow({ amount: 1, counterpartyAmount: 0, counterpartyCurrencyCode: 'JPY' }), undefined, NONE);

        expect(spent!.otherLeg!.title).toMatch(/^Received in /);
        expect(earned!.otherLeg!.title).toMatch(/^Sent from /);
    });
});

describe('a rollup\'s own category', () => {
    const PATHS = new Map([['acct-leaf', 'Food/Groceries'], [CATEGORY_A, 'Food']]);

    it('names the row\'s own category by its full path when it is not the rollup\'s root', () => {
        expect(rollupOwnPathFact({ accountId: 'acct-leaf' }, PATHS, CATEGORY_A, NONE))
            .toMatchObject({ label: 'Food/Groceries' });
    });

    it('is absent on the root\'s own rows, with no rollup, and for a row whose account has no path', () => {
        expect(rollupOwnPathFact({ accountId: CATEGORY_A }, PATHS, CATEGORY_A, NONE)).toBeNull();
        expect(rollupOwnPathFact({ accountId: 'acct-leaf' }, PATHS, null, NONE)).toBeNull();
        expect(rollupOwnPathFact({ accountId: 'acct-leaf' }, PATHS, undefined, NONE)).toBeNull();
        expect(rollupOwnPathFact({ accountId: 'acct-unknown' }, PATHS, CATEGORY_A, NONE)).toBeNull();
    });

    it('colours the system category neutral', () => {
        expect(rollupOwnPathFact({ accountId: 'acct-leaf' }, PATHS, CATEGORY_A, new Set(['acct-leaf']))?.variant)
            .toBe('default');
    });
});

describe('the Amount', () => {
    it.each(MATRIX)('prints a signed amount at the currency\'s places, half away from zero: %s', (_, p, currency) => {
        // The decimal product the double stands for: it does not add exactly.
        const product = Number(p.quantity) * Number(p.buyPrice);
        const places = SHAPE_CURRENCIES[currency];
        const expected = roundedText(units(p.quantity, 6) * units(p.buyPrice, 2), 8, places);

        const debit = bankAmountFact(bankRow({ amount: -product, currencyCode: currency }));
        const credit = bankAmountFact(bankRow({ amount: product, currencyCode: currency }));

        expect(digits(debit.text)).toBe(expected);
        expect(digits(credit.text)).toBe(expected);
        expect(debit.negative).toBe(true);
        expect(credit.negative).toBe(false);
        expect(debit.text).toBe(formatSignedAmount(-product, currency));
    });

    it.each([
        ['12.345', 'USD', '12.35'],
        ['1234.5', 'JPY', '1235'],
        ['1.2345', 'KWD', '1.235'],
    ])('rounds the shapes a register meets: %s %s -> %s', (figure, currency, printed) => {
        expect(digits(bankAmountFact(bankRow({ amount: Number(figure), currencyCode: currency })).text)).toBe(printed);
        expect(digits(bankAmountFact(bankRow({ amount: -Number(figure), currencyCode: currency })).text)).toBe(printed);
    });

    it('prints each row in the currency the row names, as a category register mixes them', () => {
        expect(bankAmountFact(bankRow({ amount: -5, currencyCode: 'USD' })).text)
            .not.toBe(bankAmountFact(bankRow({ amount: -5, currencyCode: 'JPY' })).text);
    });

    it('does not call a zero a debit', () => {
        expect(bankAmountFact(bankRow({ amount: 0 })).negative).toBe(false);
    });
});

describe('the Balance', () => {
    it('prints the running balance in its own currency', () => {
        expect(bankRowFacts(bankRow({ balanceAfter: 1234.5, balanceCurrencyCode: 'JPY' }), ctx()).balance)
            .toEqual({ kind: 'text', text: formatCurrency(1234.5, 'JPY') });
    });

    it('says "no rate" with the missing pairs when a category balance needs a rate the ledger lacks', () => {
        const missing = [{ from: 'JPY', to: 'USD', on: '2026-05-10' }] as unknown as BankRow['balanceRateUnavailable'];

        expect(bankRowFacts(bankRow({ balanceAfter: null, balanceRateUnavailable: missing }), ctx()).balance)
            .toEqual({ kind: 'noRate', missing });
    });

    it('prints nothing for a null balance with no missing rate', () => {
        expect(bankRowFacts(bankRow({ balanceAfter: null }), ctx()).balance).toEqual({ kind: 'none' });
    });
});

describe('a split parent', () => {
    const lineIn = (currencyCode: string) => bankRow({ currencyCode });

    it('has a net when its lines are in one currency, and none (the mixed marker) in two', () => {
        expect(splitParentIsMixed([lineIn('USD'), lineIn('USD')])).toBe(false);
        expect(splitParentIsMixed([lineIn('USD'), lineIn('JPY')])).toBe(true);
    });

    it('is not mixed when it has no lines to read (a plain row)', () => {
        expect(splitParentIsMixed(undefined)).toBe(false);
    });
});

describe('the whole row', () => {
    it('says what the desktop row and a phone card both print', () => {
        const facts = bankRowFacts(bankRow({
            payee: 'Payee 2', checkNumber: '1042', transactedAt: '2026-05-08T00:00:00Z', memo: 'a note',
            origin: 'online_import', providerKey: 'simplefin', needsReview: true, tags: ['t1'],
        }), ctx());

        expect(facts.payee).toBe('Payee 2');
        expect(facts.checkNumber).toBe('1042');
        expect(facts.taxDate).toMatch(/^tax /);
        expect(facts.provenance).toBe('Online import · SimpleFIN');
        expect(facts.memo).toEqual({ text: 'a note', inherited: false, from: null });
        expect(facts.tags).toEqual({ tags: ['t1'], inherited: false, from: null });
        expect(facts.needsReview).toBe(true);
        expect(facts.counterparty?.label).toBe('Category A');
        expect(facts.readOnlyBadge).toBeNull();
    });

    it('names where an inherited memo and tag set are from, by the account\'s path', () => {
        const paths = new Map([['acct-other', 'Savings A']]);
        const facts = bankRowFacts(bankRow({
            memo: 'from the other side', memoInherited: true, tags: ['t1'], tagsInherited: true,
            inheritFromAccountId: 'acct-other',
        }), ctx({ accountPaths: paths }));

        expect(facts.memo).toEqual({ text: 'from the other side', inherited: true, from: 'Savings A' });
        expect(facts.tags).toEqual({ tags: ['t1'], inherited: true, from: 'Savings A' });
    });

    it('has no memo when the row shows none, and no check number', () => {
        const facts = bankRowFacts(bankRow(), ctx());

        expect(facts.memo).toBeNull();
        expect(facts.checkNumber).toBeNull();
        expect(facts.taxDate).toBeNull();
    });

    it('resolves the status, and freezes the glyph when scheduled, pending or the reader is a viewer', () => {
        expect(bankRowFacts(bankRow(), ctx())).toMatchObject({ status: 'uncleared', scheduled: false, statusStatic: false });
        expect(bankRowFacts(bankRow({ postedAt: '2026-06-01T00:00:00Z' }), ctx()))
            .toMatchObject({ status: 'scheduled', scheduled: true, statusStatic: true });
        expect(bankRowFacts(bankRow({ isPending: true }), ctx())).toMatchObject({ status: 'pending', statusStatic: true });
        expect(bankRowFacts(bankRow({ status: 'cleared' }), ctx({ canEdit: false })))
            .toMatchObject({ status: 'cleared', statusStatic: true });
    });

    it('carries the badge of a read-only row, and the rollup\'s own category', () => {
        const paths = new Map([['acct-leaf', 'Food/Groceries']]);
        const facts = bankRowFacts(
            bankRow({ accountId: 'acct-leaf', isReadOnly: true, notesKind: 'eventOpposite', amount: -3 }),
            ctx({ accountPaths: paths, rollupRootId: CATEGORY_A }),
        );

        expect(facts.readOnly).toBe(true);
        expect(facts.readOnlyBadge?.text).toBe('↗ Investment');
        expect(facts.ownPath?.label).toBe('Food/Groceries');
        // A row of the account the register is for does not rollup.
        expect(bankRowFacts(bankRow({ accountId: CHECKING_A }), ctx({ rollupRootId: CHECKING_A })).ownPath).toBeNull();
    });
});
