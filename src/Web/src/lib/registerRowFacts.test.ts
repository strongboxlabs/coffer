import { describe, expect, it } from 'vitest';

import { POSITIONS, SHAPE_CURRENCIES, type ShapeCurrency } from './boundaryTestFixtures';
import { formatCurrency, formatSignedAmount } from './money';
import {
    balanceFact,
    hintDetectedText,
    inheritedFromName,
    inheritedLabel,
    otherLegFact,
    otherLegTitle,
    otherLegWords,
    provenanceBaseLabel,
    provenanceLabel,
    providerLabel,
    readOnlyBadgeWords,
    rowAmountText,
} from './registerRowFacts';

/** What a register row says about itself, apart from the markup that draws it. */

describe('provenance', () => {
    it.each([
        ['simplefin', 'SimpleFIN'],
        ['mdplus', 'MD+'],
        ['ofx', 'OFX'],
        ['qif', 'QIF'],
        ['csv', 'CSV'],
        ['csv-generic', 'CSV'],
        ['csv-fidelity', 'Fidelity CSV'],
        ['some-new-reader', 'some-new-reader'],
    ])('names the provider %s as %s', (key, label) => {
        expect(providerLabel(key)).toBe(label);
    });

    it('says where an online import came from, with the provider when it names one', () => {
        expect(provenanceBaseLabel('online_import', 'simplefin')).toBe('Online import · SimpleFIN');
        expect(provenanceBaseLabel('online_import', null)).toBe('Online import');
    });

    it('says where a file import came from, with the provider when it names one', () => {
        expect(provenanceBaseLabel('file_import', 'csv-fidelity')).toBe('File import · Fidelity CSV');
        expect(provenanceBaseLabel('file_import', null)).toBe('File import');
    });

    it('reads a manual row, and any origin it does not know, as manual entry', () => {
        expect(provenanceBaseLabel('manual', null)).toBe('Manual entry');
        expect(provenanceBaseLabel('manual', 'simplefin')).toBe('Manual entry');
        expect(provenanceBaseLabel('something_else', 'ofx')).toBe('Manual entry');
    });

    it('adds the merge note to a row other rows were merged into', () => {
        expect(provenanceLabel('online_import', 'simplefin', true)).toBe('Online import · SimpleFIN · merged ←');
        expect(provenanceLabel('manual', null, true)).toBe('Manual entry · merged ←');
        expect(provenanceLabel('online_import', 'simplefin', false)).toBe('Online import · SimpleFIN');
    });
});

const CURRENCIES = Object.keys(SHAPE_CURRENCIES) as ShapeCurrency[];

describe('read-only rows', () => {
    it('words the investment counterpart and the split line', () => {
        expect(readOnlyBadgeWords('investment')).toEqual({
            text: '↗ Investment',
            sentence: 'Part of an investment transaction in another account · view + edit it there',
        });
        expect(readOnlyBadgeWords('split')).toEqual({
            text: '↗ Split',
            sentence: 'One line of a split transaction · edit it in the split’s own register',
        });
    });
});

describe('the other leg of a transfer', () => {
    it('reads positive money as received in the other account and negative as sent from it', () => {
        expect(otherLegWords(1840, -1840)).toBe('Received in');
        expect(otherLegWords(-1840, 1840)).toBe('Sent from');
    });

    it('takes a zero\'s direction from this side\'s amount, which it opposes', () => {
        expect(otherLegWords(0, -5)).toBe('Received in');
        expect(otherLegWords(0, 0)).toBe('Received in');
        expect(otherLegWords(0, 5)).toBe('Sent from');
    });

    // Every position (an inexact product, 12-place shares, a six-place price) in every
    // currency of the money dimension, both signs (engineering standards 5.2.1).
    const LEG_MATRIX = POSITIONS.flatMap((p) => CURRENCIES.map((c) => [`${p.name} in ${c}`, p, c] as const));

    it.each(LEG_MATRIX)('prints the figure it is given, with its direction: %s', (_, p, currency) => {
        const other = Number(p.quantity) * Number(p.buyPrice);

        expect(otherLegTitle(-other, other, 'Euro Savings', formatCurrency(-other, currency)))
            .toBe(`Sent from Euro Savings: ${formatCurrency(-other, currency)}`);
        expect(otherLegTitle(other, -other, 'Euro Savings', formatCurrency(other, currency)))
            .toBe(`Received in Euro Savings: ${formatCurrency(other, currency)}`);
    });

    it.each(LEG_MATRIX)('builds the figure itself in the other leg\'s currency: %s', (_, p, currency) => {
        const other = Number(p.quantity) * Number(p.buyPrice);

        expect(otherLegFact(other, currency, -other, 'Euro Savings')).toEqual({
            figure: formatCurrency(other, currency),
            title: `Received in Euro Savings: ${formatCurrency(other, currency)}`,
        });
        expect(otherLegFact(-other, currency, other, 'Euro Savings')).toEqual({
            figure: formatCurrency(-other, currency),
            title: `Sent from Euro Savings: ${formatCurrency(-other, currency)}`,
        });
    });

    it('has no other leg when the transfer mirrors', () => {
        expect(otherLegFact(null, 'USD', -5, 'Savings')).toBeNull();
        expect(otherLegFact(undefined, 'USD', -5, 'Savings')).toBeNull();
        expect(otherLegFact(5, null, -5, 'Savings')).toBeNull();
        expect(otherLegFact(5, undefined, -5, 'Savings')).toBeNull();
    });

    it('leaves the account blank rather than print "null"', () => {
        expect(otherLegTitle(1, -1, null, '1')).toBe('Received in : 1');
        expect(otherLegTitle(1, -1, undefined, '1')).toBe('Received in : 1');
    });
});

describe('sync hints and inherited values', () => {
    it('says what sync detected, in the action\'s own word', () => {
        expect(hintDetectedText('Buy')).toBe('Detected Buy from sync');
        expect(hintDetectedText('ReinvDiv')).toBe('Detected ReinvDiv from sync');
    });

    it('says which account an inherited value is from, or the other side when none is named', () => {
        expect(inheritedLabel('Brokerage')).toBe('From Brokerage');
        expect(inheritedLabel(null)).toBe('From the other side');
        expect(inheritedLabel(undefined)).toBe('From the other side');
        expect(inheritedLabel('')).toBe('From the other side');
    });

    it('names the account an inherited value is from by its path, or by nothing', () => {
        const paths = new Map([['acct-1', 'Assets/Brokerage']]);

        expect(inheritedFromName({ inheritFromAccountId: 'acct-1' }, paths)).toBe('Assets/Brokerage');
        expect(inheritedFromName({ inheritFromAccountId: 'acct-1' }, undefined)).toBeNull();
        expect(inheritedFromName({ inheritFromAccountId: null }, paths)).toBeNull();
    });
});

describe('a row\'s two figures', () => {
    const MATRIX = POSITIONS.flatMap((p) => CURRENCIES.map((c) => [`${p.name} in ${c}`, p, c] as const));

    it.each(MATRIX)('prints the Amount signed, in the currency it was posted in: %s', (_, p, currency) => {
        const amount = Number(p.quantity) * Number(p.buyPrice);

        expect(rowAmountText({ amount, currencyCode: currency })).toBe(formatSignedAmount(amount, currency));
        expect(rowAmountText({ amount: -amount, currencyCode: currency })).toBe(formatSignedAmount(-amount, currency));
        expect(rowAmountText({ amount: -amount, currencyCode: currency })).toMatch(/^[-\u2212]/);
    });

    it.each(MATRIX)('prints the Balance in its own currency: %s', (_, p, currency) => {
        const balanceAfter = Number(p.quantity) * Number(p.buyPrice);

        expect(balanceFact({ balanceAfter, balanceCurrencyCode: currency })).toEqual({
            kind: 'text',
            text: formatCurrency(balanceAfter, currency),
        });
    });

    it('says no rate with the missing pairs, and nothing for any other null balance', () => {
        const missing = [{ fromCurrency: 'EUR', toCurrency: 'USD', date: '2026-05-15', reason: 'rate_unavailable' as const }];

        expect(balanceFact({ balanceAfter: null, balanceCurrencyCode: 'USD', balanceRateUnavailable: missing }))
            .toEqual({ kind: 'noRate', missing });
        expect(balanceFact({ balanceAfter: null, balanceCurrencyCode: 'USD', balanceRateUnavailable: [] }))
            .toEqual({ kind: 'none' });
        expect(balanceFact({ balanceAfter: null, balanceCurrencyCode: 'USD' })).toEqual({ kind: 'none' });
    });
});
