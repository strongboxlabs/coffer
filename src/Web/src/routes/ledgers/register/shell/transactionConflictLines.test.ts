import { describe, expect, it } from 'vitest';

import { NO_NOTES } from '@/lib/annotations/rowNotesFixture';
import { LARGE_FRACTIONAL, SHAPE_CURRENCIES, TYPICAL, type ShapeCurrency } from '@/lib/boundaryTestFixtures';
import { formatPrice } from '@/lib/money';
import type { InvestmentRow, RegisterEntry } from '@/lib/types';

import { investmentEditLines, type ConflictLabels } from './transactionConflictLines';

/**
 * The lines a save conflict lists for an investment edit print a share count and a price
 * as the register prints them: a count grouped with every place it carries, a price at up
 * to six places. Two figures that differ never read the same (ADR-0119 D14, ADR-0114 D15).
 */

const LABELS: ConflictLabels = { accountName: (id) => id ?? '(none)', securityName: (id) => id ?? '(none)' };

function row(over: Partial<InvestmentRow>): RegisterEntry {
    const txn: InvestmentRow = {
        ...NO_NOTES,
        kind: 'investment', id: 'leg-1', accountId: 'acct', amount: -500, payee: 'Payee One', memo: null,
        postedAt: '2026-05-15T00:00:00Z', transactedAt: null, status: 'uncleared',
        isHidden: false, balanceAfter: null, origin: 'manual', isPending: false,
        currencyCode: 'USD', balanceCurrencyCode: 'USD',
        investmentAction: 'buy', externalId: null, checkNumber: null, counterpartyId: 'cp',
        txnGroupId: null, legIndex: 0, counterpartyAccountId: null, counterpartyAccountName: null,
        counterpartyAccountType: null, tags: [], headerId: 'hdr', clearedAt: null,
        clearedByUserId: null, createdAt: '2026-05-15T00:00:00Z', onlineMatchFitid: null,
        onlineMatchFiId: null, needsReview: false, securityId: 'sec', securityTicker: 'FNDA',
        securityName: 'Fund A', quantity: null, unitPrice: null, postingRole: null,
        ingestActionHint: null, ingestSecurityId: null, ingestShares: null, ingestUnitPrice: null,
        ingestFee: null, ingestAmount: null, ingestSecurityTickerHint: null,
        categoryAccountId: null, categoryAccountName: null, categoryAccountType: null,
        transferAccountId: null, transferAccountName: null, transferAccountType: null,
        feeAmount: null, feeCategoryId: null, feeCategoryName: null, providerRawPayload: null,
        headerAccountNetAmount: null, providerKey: null, isMergeWinner: false, importSource: null,
        version: 1,
        derivedAction: null, accountPostingsOnHeader: 1, headerTotalPostings: 2,
        ...over,
    };
    return { kind: 'txn', txn, groupId: null, legs: null };
}

const lineOf = (label: string, lines: ReturnType<typeof investmentEditLines>) =>
    lines.find((l) => l.label === label);

describe('a conflict line for shares', () => {
    it('groups a whole count', () => {
        const lines = investmentEditLines({ shares: Number(TYPICAL.quantity) * 1000 }, [row({ quantity: 12000 })], LABELS);
        expect(lineOf('Shares', lines)).toEqual({ label: 'Shares', mine: '10,000', current: '12,000' });
    });

    it('prints every place a fractional count carries', () => {
        const lines = investmentEditLines(
            { shares: Number(LARGE_FRACTIONAL.quantity) }, [row({ quantity: 123456.78 })], LABELS);
        expect(lineOf('Shares', lines)).toEqual({ label: 'Shares', mine: '123,456.789012', current: '123,456.78' });
    });
});

describe('a conflict line for a price', () => {
    it('prints a price past the currency\'s places, so it does not read as the one stored', () => {
        const lines = investmentEditLines({ price: 45.254 }, [row({ unitPrice: 45.25 })], LABELS);
        expect(lineOf('Price', lines)).toEqual({ label: 'Price', mine: '$45.254', current: '$45.25' });
    });

    it.each(Object.keys(SHAPE_CURRENCIES) as ShapeCurrency[])(
        'prints two prices that differ in their fourth place differently in %s', (currency) => {
            const lines = investmentEditLines(
                { price: 8.1234 }, [row({ unitPrice: 8.1235, currencyCode: currency })], LABELS);
            const line = lineOf('Price', lines)!;
            expect(line.mine).toBe(formatPrice(8.1234, currency));
            expect(line.current).toBe(formatPrice(8.1235, currency));
            expect(line.mine).not.toBe(line.current);
        },
    );
});
