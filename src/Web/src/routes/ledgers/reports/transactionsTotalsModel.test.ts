import { describe, expect, it } from 'vitest';

import { POSITIONS } from '@/lib/boundaryTestFixtures';
import { rateUnavailableTitle } from '@/lib/conversion';
import type { ReportLine } from '@/types/report';

import { line, page } from './reportLinesTestFixtures';
import { transactionsTotals, transferPairs } from './transactionsTotalsModel';

// The Transactions report's totals strip and transfer pairs as data, so the desktop table and the
// phone's line cards draw the same words and the same pairs. Pure: no figure is added, rounded or
// converted here (the server's totals are shown as it sent them). Every name and figure is invented.

const transfer = (over: Partial<ReportLine>): ReportLine => line({
    kind: 'Transfer', status: 'cleared', ...over,
});

describe('transactionsTotals', () => {
    it('shows money in, money out as an amount, and the net, with the scope in words', () => {
        const totals = transactionsTotals(page([line()], { count: 1042, moneyIn: 3000, moneyOut: -1250.5, net: 1749.5 }));

        expect(totals).toEqual({
            withheld: false, currency: 'USD', moneyIn: 3000, moneyOut: 1250.5, net: 1749.5,
            scope: 'All 1,042 transactions, converted to USD',
        });
    });

    it('says one transaction in the singular', () => {
        const totals = transactionsTotals(page([line()], { count: 1, moneyIn: 10, moneyOut: 0, net: 10 }));

        expect(totals.withheld).toBe(false);
        expect(totals.withheld === false && totals.scope).toBe('1 transaction, converted to USD');
    });

    it.each(POSITIONS)('passes the server\'s figures through untouched: $name position', (position) => {
        // An inexact float product, as a converted sum can be: nothing here rounds it.
        const moneyIn = Number(position.buyPrice) * Number(position.quantity);
        const moneyOut = -(Number(position.quantity) * 0.1 + 0.2);
        const totals = transactionsTotals(page([line()], { count: 2, moneyIn, moneyOut, net: moneyIn + moneyOut }));

        expect(totals.withheld).toBe(false);
        if (totals.withheld) return;
        expect(totals.moneyIn).toBe(moneyIn);
        expect(totals.moneyOut).toBe(Math.abs(moneyOut));
        expect(totals.net).toBe(moneyIn + moneyOut);
    });

    it.each([12.345, 1.005, 1234.5, 1.2345])('does not round %s: the figure is the server\'s', (figure) => {
        const totals = transactionsTotals(page([line()], { count: 1, moneyIn: figure, moneyOut: -figure, net: 0 }));

        expect(totals.withheld === false && totals.moneyIn).toBe(figure);
        expect(totals.withheld === false && totals.moneyOut).toBe(figure);
    });

    it('withholds all three, saying which rate is missing, when any of them needs one', () => {
        const missing = [{ fromCurrency: 'EUR', toCurrency: 'USD', date: '2026-09-27', reason: 'rate_unavailable' as const }];
        const totals = transactionsTotals(page([line()], { count: 3, moneyIn: null, moneyOut: -5, net: null, rateUnavailable: missing }));

        expect(totals).toEqual({
            withheld: true,
            text: `Money in, money out and net are withheld: ${rateUnavailableTitle(missing)}`,
        });
    });

    it('withholds with a plain sentence when no rate is named', () => {
        const totals = transactionsTotals(page([line()], { count: 3, moneyIn: 1, moneyOut: null, net: 1 }));

        expect(totals).toEqual({
            withheld: true,
            text: 'Money in, money out and net are withheld: a rate they need is missing.',
        });
    });
});

describe('transferPairs', () => {
    const out = transfer({
        headerId: 'h-1', accountId: 'acct-a', counterpartyAccountId: 'acct-b', amount: -50,
    });
    const into = transfer({
        headerId: 'h-1', accountId: 'acct-b', counterpartyAccountId: 'acct-a', amount: 50,
    });

    it('draws the two sides of one transfer, side by side, as a pair', () => {
        expect(transferPairs([line(), out, into, line()])).toEqual([null, 'first', 'second', null]);
    });

    it('draws lines a sort put apart alone', () => {
        expect(transferPairs([out, line(), into])).toEqual([null, null, null]);
    });

    it('is no pair when the two lines are not each other\'s other side, or move money the same way', () => {
        const other = transfer({ headerId: 'h-1', accountId: 'acct-c', counterpartyAccountId: 'acct-a', amount: 50 });
        const sameWay = transfer({ headerId: 'h-1', accountId: 'acct-b', counterpartyAccountId: 'acct-a', amount: -50 });
        const otherTransaction = transfer({ headerId: 'h-2', accountId: 'acct-b', counterpartyAccountId: 'acct-a', amount: 50 });

        expect(transferPairs([out, other])).toEqual([null, null]);
        expect(transferPairs([out, sameWay])).toEqual([null, null]);
        expect(transferPairs([out, otherTransaction])).toEqual([null, null]);
    });

    it('never pairs a line that is no transfer, a brokerage\'s buy or sell among them', () => {
        const buy = line({ headerId: 'h-1', accountId: 'acct-a', counterpartyAccountId: 'acct-b', amount: -50, kind: 'Expense' });
        expect(transferPairs([buy, into])).toEqual([null, null]);
    });

    it('pairs each transfer in a run of them from the front, a middle line only once', () => {
        const out2 = transfer({ headerId: 'h-2', accountId: 'acct-a', counterpartyAccountId: 'acct-b', amount: -7 });
        const into2 = transfer({ headerId: 'h-2', accountId: 'acct-b', counterpartyAccountId: 'acct-a', amount: 7 });

        expect(transferPairs([out, into, out2, into2])).toEqual(['first', 'second', 'first', 'second']);
        expect(transferPairs([])).toEqual([]);
    });
});
