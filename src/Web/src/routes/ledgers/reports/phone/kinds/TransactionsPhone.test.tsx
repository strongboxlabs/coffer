import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { POSITIONS, SHAPE_CURRENCIES, type ShapeCurrency } from '@/lib/boundaryTestFixtures';
import { formatCurrency, formatSignedAmount } from '@/lib/money';
import type { ReportLine } from '@/types/report';

import {
    ACCOUNT_A, CARD_B, DINING, RENT, SALARY, SAVINGS_C, line, page,
} from '../../reportLinesTestFixtures';
import { installFrameHarness, historyIndex } from '../frameTestKit';
import { TransactionsPhone } from './TransactionsPhone';
import { LEDGER, basisText, captureDownloads, named, readBlob, renderView, spaced } from './kindsTestKit';

installFrameHarness();

// The Transactions report on a phone (ADR-0135): the desktop's report over `useTransactionsReport` in the
// report frame, as cards. The server is mocked at `fetch`. Every name and figure is invented.

const LAST_3 = 'kind=transactions&dateMode=Sliding&windowCount=3&windowUnit=Month&windowAlign=true';
const TOTALS = { moneyIn: 14860, moneyOut: -13402.61, net: 1457.39 };

/** An expense, a transfer's two sides, an income, and a foreign pending expense. */
const LINES: ReportLine[] = [
    line({ postedAt: '2026-11-24T00:00:00Z', payee: 'Payee G', amount: -86.14, convertedAmount: -86.14, status: 'uncleared' }),
    line({
        headerId: 'hdr-xfer', legId: 'leg-xfer-out', postedAt: '2026-11-20T00:00:00Z', payee: 'Transfer', kind: 'Transfer',
        counterpartyAccountId: SAVINGS_C, counterpartyAccountName: 'Savings C', amount: -500, convertedAmount: -500,
    }),
    line({
        headerId: 'hdr-xfer', legId: 'leg-xfer-in', postedAt: '2026-11-20T00:00:00Z', payee: 'Transfer', kind: 'Transfer',
        accountId: SAVINGS_C, accountName: 'Savings C', counterpartyAccountId: ACCOUNT_A, counterpartyAccountName: 'Account A',
        amount: 500, convertedAmount: 500,
    }),
    line({
        postedAt: '2026-11-15T00:00:00Z', payee: 'Payee P', kind: 'Income', counterpartyAccountId: SALARY,
        counterpartyAccountName: 'Salary', amount: 3715, convertedAmount: 3715, memo: 'Memo A',
    }),
    line({
        postedAt: '2026-11-09T00:00:00Z', accountId: CARD_B, accountName: 'Card B', payee: 'Payee E', isPending: true, status: 'uncleared',
        amount: -54, currencyCode: 'EUR', convertedAmount: -58.32,
    }),
];
const withTotals = (lines: ReportLine[] = LINES, over = {}) => () => page(lines, { ...TOTALS, count: 312, ...over });

const cards = () => within(screen.getByRole('list', { name: 'Transactions' })).getAllByRole('listitem');
const listed = async () => screen.findByRole('list', { name: 'Transactions' });

describe('the totals', () => {
    it('are the server\'s money in, money out and net over every line, as a stat grid with its scope line', async () => {
        renderView(TransactionsPhone, LAST_3, { lines: withTotals() });
        await listed();
        const strip = screen.getByRole('group', { name: 'Totals' });
        expect(strip).toHaveTextContent('Money in$14,860.00');
        expect(strip).toHaveTextContent('Money out$13,402.61');
        expect(strip).toHaveTextContent('Net+$1,457.39');
        expect(screen.getByText('All 312 transactions, converted to USD')).toBeInTheDocument();
    });

    it('sign a net that went out, and print money out as an amount', async () => {
        renderView(TransactionsPhone, LAST_3, {
            lines: withTotals(LINES, { moneyIn: 0, moneyOut: -611.75, net: -611.75, count: 14 }),
        });
        await listed();
        const strip = screen.getByRole('group', { name: 'Totals' });
        expect(strip).toHaveTextContent('Money out$611.75');
        expect(strip).toHaveTextContent('Net-$611.75');
        expect(screen.getByText('All 14 transactions, converted to USD')).toBeInTheDocument();
    });

    it('are withheld, saying which rate is missing and linking the rates, when a line needs one', async () => {
        renderView(TransactionsPhone, LAST_3, {
            lines: withTotals(LINES, {
                moneyIn: null, moneyOut: null, net: null, count: 5,
                rateUnavailable: [{ fromCurrency: 'EUR', toCurrency: 'USD', date: '2026-11-09', reason: 'rate_unavailable' }],
            }),
        });
        await listed();
        expect(screen.getByText(/Money in, money out and net are withheld: No EUR to USD rate for Nov 9, 2026\./)).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Exchange rates →' })).toBeInTheDocument();
        // Anchored on the sentence found above: no strip, and none of the figures it would have held.
        expect(screen.queryByRole('group', { name: 'Totals' })).toBeNull();
        expect(screen.queryByText('$14,860.00')).toBeNull();
    });

    describe('over the boundary positions', () => {
        const CASES = POSITIONS.flatMap((position) => (Object.keys(SHAPE_CURRENCIES) as ShapeCurrency[]).map((currency) => ({
            position, currency, places: SHAPE_CURRENCIES[currency],
        })));

        it.each(CASES)('print $position.name in $currency to the currency\'s places, as the server sent them', async ({ position, currency, places }) => {
            const amount = Number(basisText(position, places));
            const format = (value: number) => spaced(new Intl.NumberFormat('en-US', {
                style: 'currency', currency, minimumFractionDigits: places, maximumFractionDigits: places,
            }).format(value));
            renderView(TransactionsPhone, LAST_3, {
                currency,
                lines: () => page([line({ currencyCode: currency, amount: -amount, convertedAmount: -amount })], {
                    currencyCode: currency, moneyIn: amount, moneyOut: -amount, net: 0, count: 1,
                }),
            });
            await listed();
            const strip = screen.getByRole('group', { name: 'Totals' });
            expect(spaced(strip.textContent ?? '')).toContain(`Money in${format(amount)}`);
            expect(spaced(strip.textContent ?? '')).toContain(`Money out${format(amount)}`);
            expect(spaced(formatCurrency(amount, currency))).toBe(format(amount));
            // The line's own figure, in its own currency, signed as the register signs it.
            expect(within(cards()[0]!).getAllByText(named(spaced(formatSignedAmount(-amount, currency)))).length).toBeGreaterThan(0);
        });
    });
});

describe('a line\'s card', () => {
    it('leads with its status, the payee a 44px link to the register with the row focused, then the account and the date', async () => {
        renderView(TransactionsPhone, LAST_3, { lines: withTotals() });
        await listed();
        const first = cards()[0]!;
        expect(within(first).getByRole('img', { name: 'Uncleared' })).toBeInTheDocument();
        const payee = within(first).getByRole('link', { name: 'Payee G' });
        expect(payee).toHaveClass('min-h-control-44px');
        expect(payee.getAttribute('href')).toBe(`/ledgers/${LEDGER}/accounts/${ACCOUNT_A}?focus=${LINES[0]!.headerId}`);
        expect(within(first).getByText('Account A')).toBeInTheDocument();
        expect(within(first).getByText('Nov 24, 2026')).toBeInTheDocument();
        expect(within(first).getByText('Dining')).toBeInTheDocument();
    });

    it('signs money out in red as the register does, and money in plain', async () => {
        renderView(TransactionsPhone, LAST_3, { lines: withTotals() });
        await listed();
        expect(within(cards()[0]!).getByText('-$86.14')).toHaveClass('text-state-danger');
        expect(within(cards()[3]!).getByText('$3,715.00')).not.toHaveClass('text-state-danger');
        expect(within(cards()[3]!).getByRole('img', { name: 'Cleared' })).toBeInTheDocument();
    });

    it('says a pending line is pending whatever its stored status, and a foreign one counts in the report\'s currency', async () => {
        renderView(TransactionsPhone, LAST_3, { lines: withTotals() });
        await listed();
        const foreign = cards()[4]!;
        expect(within(foreign).getByRole('img', { name: 'Pending' })).toBeInTheDocument();
        expect(within(foreign).getByText('-€54.00')).toBeInTheDocument();
        expect(within(foreign).getByText('-$58.32 counted')).toBeInTheDocument();
    });

    it('gives a memo its own line, and a tax date under the date when one was entered', async () => {
        renderView(TransactionsPhone, `${LAST_3}&dateBasis=Tax`, {
            lines: withTotals([line({ payee: 'Payee T', memo: 'Memo B', transactedAt: '2026-09-30T00:00:00Z', postedAt: '2026-10-02T00:00:00Z' })]),
        });
        await listed();
        const card = cards()[0]!;
        expect(within(card).getByText('Memo B')).toBeInTheDocument();
        expect(within(card).getByText(/tax Sep 30/)).toBeInTheDocument();
    });

    it('draws a transfer\'s two sides as one pair, each naming the account the money went to or came from', async () => {
        renderView(TransactionsPhone, LAST_3, { lines: withTotals() });
        await listed();
        expect(cards().map((c) => c.getAttribute('data-transfer-pair'))).toEqual([null, 'first', 'second', null, null]);
        expect(within(cards()[1]!).getByText('Transfer → Savings C')).toBeInTheDocument();
        expect(within(cards()[2]!).getByText('Transfer ← Account A')).toBeInTheDocument();
        expect(cards()[2]!).toHaveClass('border-dashed');
    });

    it('draws no pair where the sort puts a transfer\'s sides apart', async () => {
        const [a, out, into, ...rest] = LINES;
        renderView(TransactionsPhone, LAST_3, { lines: withTotals([out!, a!, into!, ...rest]) });
        await listed();
        // Anchored on the cards found: all five are there, and none is a pair.
        expect(cards()).toHaveLength(5);
        expect(cards().every((c) => !c.hasAttribute('data-transfer-pair'))).toBe(true);
    });

    it('names a subcategory by its whole path', async () => {
        renderView(TransactionsPhone, LAST_3, {
            lines: withTotals([line({ payee: 'Payee R', counterpartyAccountId: RENT, counterpartyAccountName: 'Housing/Rent', amount: -900, convertedAmount: -900 })]),
        });
        await listed();
        expect(within(cards()[0]!).getByTitle('Housing/Rent')).toHaveTextContent(/^Housing\/Rent$/);
    });

    it('opens the register with the row focused, taking the card\'s own history entry (no sheet to give back)', async () => {
        const user = userEvent.setup();
        renderView(TransactionsPhone, LAST_3, { lines: withTotals() });
        await listed();
        const before = historyIndex();
        await user.click(within(cards()[0]!).getByRole('link', { name: 'Payee G' }));
        expect(await screen.findByText('Register page')).toBeInTheDocument();
        expect(historyIndex()).toBe(before + 1);
    });
});

describe('a long list', () => {
    const many = (from: number, n: number) => Array.from({ length: n }, (_, i) => line({ payee: `Payee ${from + i + 1}` }));

    it('shows a hundred lines at a time, says how many of how many, and reads a hundred more on Load more', async () => {
        const user = userEvent.setup();
        const { stub } = renderView(TransactionsPhone, LAST_3, {
            lines: (call) => (call.search.get('offset') === '0'
                ? page(many(0, 100), { ...TOTALS, count: 250, hasMore: true })
                : call.search.get('offset') === '100'
                    ? page(many(100, 100), { ...TOTALS, count: 250, offset: 100, hasMore: true })
                    : page(many(200, 50), { ...TOTALS, count: 250, offset: 200, hasMore: false })),
        });
        await listed();
        expect(cards()).toHaveLength(100);
        expect(screen.getByText('Showing 100 of 250')).toBeInTheDocument();
        const more = screen.getByRole('button', { name: 'Load more' });
        expect(more).toHaveClass('h-control-44px');

        await user.click(more);
        expect(await screen.findByText('Showing 200 of 250')).toBeInTheDocument();
        expect(cards()).toHaveLength(200);
        await user.click(screen.getByRole('button', { name: 'Load more' }));
        expect(await screen.findByText('Showing all 250')).toBeInTheDocument();
        expect(cards()).toHaveLength(250);
        expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
        expect(stub.callsTo('GET', /\/reports\/lines$/).map((c) => c.search.get('offset'))).toEqual(['0', '100', '200']);
        expect(stub.callsTo('GET', /\/reports\/lines$/).every((c) => c.search.get('limit') === '100')).toBe(true);
    });
});

describe('what it found', () => {
    it('says when nothing is in range', async () => {
        renderView(TransactionsPhone, LAST_3, { lines: () => page([], { ...TOTALS, count: 0 }) });
        expect(await screen.findByText('Nothing in this range. Widen the range.')).toBeInTheDocument();
        expect(screen.queryByRole('list', { name: 'Transactions' })).toBeNull();
    });

    it('says when nothing matches the filters', async () => {
        renderView(TransactionsPhone, `${LAST_3}&kinds=Transfer`, { lines: () => page([], { ...TOTALS, count: 0 }) });
        expect(await screen.findByText('Nothing in this range matches the filters. Widen the range, or change the filters.')).toBeInTheDocument();
    });

    it('says a failure with Try again', async () => {
        const user = userEvent.setup();
        let fail = true;
        const { stub } = renderView(TransactionsPhone, LAST_3, {
            lines: () => (fail ? new Response(JSON.stringify({ detail: 'It broke.' }), { status: 500 }) : page(LINES, { ...TOTALS, count: 5 })),
        });
        await screen.findByRole('alert');
        fail = false;
        await user.click(screen.getByRole('button', { name: 'Try again' }));
        await listed();
        expect(stub.callsTo('GET', /\/reports\/lines$/).length).toBeGreaterThanOrEqual(2);
    });
});

describe('a report a figure opened', () => {
    const back = encodeURIComponent(JSON.stringify({ groupBy: 'Category', name: 'Report A' }));
    const OPENED = `kind=transactions&dateMode=Static&from=2026-07-01T00%3A00%3A00Z&to=2026-10-01T00%3A00%3A00Z`
        + `&categoryIds=${DINING}&kinds=Expense&name=${encodeURIComponent('Dining · 2026-Q3')}&back=${back}`;

    it('is named for the figure, with a 44px way back to the report it came from', async () => {
        renderView(TransactionsPhone, OPENED, { lines: withTotals() });
        await listed();
        expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Dining · 2026-Q3');
        const link = screen.getByRole('link', { name: 'Back to Report A' });
        expect(link).toHaveClass('min-h-control-44px');
        expect(link.getAttribute('href')).toContain(`/ledgers/${LEDGER}/reports/view`);
    });

    it('has no way back when it was opened from nowhere', async () => {
        renderView(TransactionsPhone, LAST_3, { lines: withTotals() });
        await listed();
        expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Transactions');
        expect(screen.queryByRole('link', { name: /^Back to/ })).toBeNull();
    });
});

describe('the export', () => {
    it('asks for every line, with no page and the report\'s own filters, and saves the server\'s file byte for byte', async () => {
        const user = userEvent.setup();
        const csv = 'Posted date,Payee,Amount\r\n2026-11-24,Payee G,-86.14\r\n';
        const saved = captureDownloads();
        const { stub } = renderView(TransactionsPhone, `${LAST_3}&kinds=Expense`, {
            lines: withTotals(),
            csv: () => new Response(csv, { status: 200, headers: { 'Content-Type': 'text/csv; charset=utf-8' } }),
        });
        await listed();
        await user.click(screen.getByRole('button', { name: 'More' }));
        const sheet = await screen.findByRole('dialog', { name: 'Transactions' });
        await user.click(await within(sheet).findByRole('button', { name: /Transactions as CSV/ }));
        await waitFor(() => expect(saved.blobs).toHaveLength(1));
        expect(await readBlob(saved.blobs[0]!)).toBe(csv);
        const asked = stub.callsTo('GET', /\/reports\/lines\.csv$/)[0]!.search;
        expect(asked.has('offset')).toBe(false);
        expect(asked.getAll('kinds')).toEqual(['Expense']);
    });
});
