import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { formatCurrency } from '@/lib/money';
import type { InvestmentIncomeLinesResult, ReportResult } from '@/types/report';

import {
    BROKERAGE, DIVIDENDS, RETIREMENT, dividendsQ3Lines, incomeByCategoryQuarterly, incomeBySecurityQ3,
} from '../../income/incomeTestFixtures';
import { account } from '../../netWorth/viewTestHarness';
import { crossCurrencyChartText } from '../../reportCurrency';
import { DRILL_HINT } from '../../reportDrill';
import { tapHint } from '../tapHint';
import { InvestmentIncomePhone } from './InvestmentIncomePhone';
import { captureDownloads, installKindHarness, renderKind } from './investmentTestKit';

installKindHarness();

const usd = (n: number) => formatCurrency(n, 'USD');
const YTD = 'dateMode=Sliding&windowCount=1&windowUnit=Year&windowAlign=true';
const CATALOG_INCOME = `kind=investment-income&grouping=Category&bucket=Quarter&${YTD}`;
const Q3_BY_SECURITY = 'kind=investment-income&grouping=Security&bucket=None&dateMode=Static&from=2026-07-01&to=2026-10-01';
const ACCOUNTS = [
    account({ id: BROKERAGE, name: 'Brokerage', accountType: 'investment' }),
    account({ id: RETIREMENT, name: 'Retirement Account', accountType: 'investment' }),
];

function open(
    search = CATALOG_INCOME,
    answer: ReportResult = incomeByCategoryQuarterly(),
    lines: InvestmentIncomeLinesResult = dividendsQ3Lines(),
) {
    return renderKind(InvestmentIncomePhone, search, (stub) => {
        stub.on('GET', /\/reports\/investment-income$/, answer);
        stub.on('GET', /\/reports\/investment-income\/lines$/, lines);
        stub.on('GET', /\/reports\/investment-income\/lines\.csv$/, () => new Response('Date\r\n', { headers: { 'Content-Type': 'text/csv' } }));
    }, { accounts: ACCOUNTS });
}

const table = () => screen.findByRole('table', { name: 'Investment income' });
const rowOf = (t: HTMLElement, name: RegExp) => within(t).getByRole('row', { name });
const segmentName = `Dividends · 2026-Q3 · ${usd(340.85)}`;

describe('InvestmentIncomePhone, the chart', () => {
    it('says what a tap does, and draws no selection line until a bar is selected', async () => {
        open(`${CATALOG_INCOME}&view=chart`);
        await screen.findByRole('button', { name: segmentName });
        expect(screen.getByText('Tap a bar to select it.')).toBeInTheDocument();
        expect(screen.queryByText('Show transactions →')).toBeNull();
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('draws the chart and its legend in one bordered card, with the hint under the card', async () => {
        open(`${CATALOG_INCOME}&view=chart`);
        const bar = await screen.findByRole('button', { name: segmentName });

        const card = bar.closest('div.rounded')!;
        expect(card).toHaveClass('border', 'border-border', 'bg-surface');
        const hint = screen.getByText('Tap a bar to select it.');
        // After the card, not inside it, and not above the chart.
        expect(card.contains(hint)).toBe(false);
        expect(card.compareDocumentPosition(hint) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('selects a bar on its first tap, saying its label, period and amount, and opens nothing', async () => {
        const { stub } = open(`${CATALOG_INCOME}&view=chart`);
        await userEvent.click(await screen.findByRole('button', { name: segmentName }));

        expect(await screen.findByText(segmentName)).toHaveAttribute('aria-live', 'polite');
        expect(screen.getByText(tapHint(DRILL_HINT))).toBeInTheDocument();
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(stub.callsTo('GET', /\/reports\/investment-income\/lines$/)).toHaveLength(0);
    });

    it('opens the payments behind the bar on a second tap on it', async () => {
        const { stub } = open(`${CATALOG_INCOME}&view=chart`);
        const bar = await screen.findByRole('button', { name: segmentName });
        await userEvent.click(bar);
        await userEvent.click(bar);

        const sheet = await screen.findByRole('dialog', { name: 'Dividends · 2026-Q3' });
        const asked = stub.callsTo('GET', /\/reports\/investment-income\/lines$/).at(-1)!.search;
        expect(asked.get('drillGroupId')).toBe(DIVIDENDS);
        expect(asked.get('drillPeriod')).toBe('2026-Q3');
        expect(await within(sheet).findByText('Showing all 5')).toBeInTheDocument();
    });

    it('opens the payments from the selection line\'s link', async () => {
        open(`${CATALOG_INCOME}&view=chart`);
        await userEvent.click(await screen.findByRole('button', { name: segmentName }));
        await userEvent.click(await screen.findByRole('button', { name: 'Show transactions →' }));
        expect(await screen.findByRole('dialog', { name: 'Dividends · 2026-Q3' })).toBeInTheDocument();
    });

    it('moves the selection to another bar on a tap on it', async () => {
        open(`${CATALOG_INCOME}&view=chart`);
        await userEvent.click(await screen.findByRole('button', { name: segmentName }));
        const other = (await screen.findAllByRole('button', { name: /^Interest · 2026-Q1 · / }))[0]!;
        await userEvent.click(other);
        expect(await screen.findByText(/^Interest · 2026-Q1 · /, { selector: '[aria-live]' })).toBeInTheDocument();
        expect(screen.queryByText(segmentName, { selector: '[aria-live]' })).toBeNull();
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('says the chart is withheld where rows are in several currencies, in the desktop\'s words', async () => {
        const answer = incomeByCategoryQuarterly();
        answer.rows = answer.rows.map((r, i) => (i === 0 ? { ...r, currencyCode: 'EUR' } : r));
        open(`${CATALOG_INCOME}&view=chart`, answer);
        expect(await screen.findByText(crossCurrencyChartText(['EUR', 'USD'], 'USD'))).toBeInTheDocument();
        expect(screen.queryByRole('group', { name: /series/ })).toBeNull();
    });
});

describe('InvestmentIncomePhone, the table', () => {
    it('draws the aggregation\'s table in its touch drawing with the tap hint, and opens a figure on one tap', async () => {
        const { stub } = open();
        const t = await table();
        for (const row of within(t).getAllByRole('row')) expect(row).toHaveClass('h-control-44px');
        expect(screen.getByText('Tap for transactions')).toBeInTheDocument();
        await userEvent.click(within(rowOf(t, /^Dividends/)).getByRole('button', { name: usd(340.85) }));

        expect(await screen.findByRole('dialog', { name: 'Dividends · 2026-Q3' })).toBeInTheDocument();
        expect(stub.callsTo('GET', /\/reports\/investment-income\/lines$/).at(-1)!.search.get('drillPeriod')).toBe('2026-Q3');
    });

    it('lists securities with "(no security)" in the Security column, as the desktop does', async () => {
        open(Q3_BY_SECURITY, incomeBySecurityQ3());
        const t = await table();
        expect(within(t).getAllByRole('columnheader')[0]).toHaveTextContent('Security');
        expect(within(rowOf(t, /^\(no security\)/)).getByRole('button', { name: usd(104.3) })).toBeInTheDocument();
    });

    it('says which period is to date, in a 13px note', async () => {
        open();
        const note = await screen.findByText('2026-Q4 is to date.');
        expect(note).toHaveClass('text-[0.8125rem]');
    });

    it('lists no Open as Transactions link in the sheet and loads the next page of payments in the footer', async () => {
        const { stub } = open(CATALOG_INCOME, incomeByCategoryQuarterly(), dividendsQ3Lines({ count: 7, hasMore: true, limit: 5 }));
        const t = await table();
        await userEvent.click(within(rowOf(t, /^Dividends/)).getByRole('button', { name: usd(340.85) }));
        const sheet = await screen.findByRole('dialog', { name: 'Dividends · 2026-Q3' });
        await within(sheet).findByText('Showing 5 of 7');
        expect(within(sheet).queryByText(/Open as/)).toBeNull();

        stub.on('GET', /\/reports\/investment-income\/lines$/, dividendsQ3Lines({ count: 7, offset: 5, limit: 5, lines: dividendsQ3Lines().lines.slice(0, 2) }));
        await userEvent.click(within(sheet).getByRole('button', { name: 'Load more' }));
        await within(sheet).findByText('Showing all 7');
        expect(stub.callsTo('GET', /\/reports\/investment-income\/lines$/).at(-1)!.search.get('offset')).toBe('5');
    });

    it('saves every payment as the server\'s file, under the sheet\'s name', async () => {
        const saved = captureDownloads();
        const { stub } = open();
        const t = await table();
        await userEvent.click(within(rowOf(t, /^Dividends/)).getByRole('button', { name: usd(340.85) }));
        const sheet = await screen.findByRole('dialog', { name: 'Dividends · 2026-Q3' });
        await userEvent.click(await within(sheet).findByRole('button', { name: 'Export CSV' }));

        await waitFor(() => expect(saved.names).toHaveLength(1));
        expect(saved.names[0]).toMatch(/^Investment income Dividends 2026-Q3 transactions\.csv$/);
        const asked = stub.callsTo('GET', /\/reports\/investment-income\/lines\.csv$/).at(-1)!.search;
        expect(asked.get('drillPeriod')).toBe('2026-Q3');
    });

    it('says a failed read of the payments, and a range with no income, in the desktop\'s words', async () => {
        const { stub } = open();
        stub.on('GET', /\/reports\/investment-income\/lines$/, () => { throw new Error('refused'); });
        const t = await table();
        await userEvent.click(within(rowOf(t, /^Dividends/)).getByRole('button', { name: usd(340.85) }));
        expect(await within(await screen.findByRole('dialog')).findByRole('alert')).toBeInTheDocument();
    });

    it('says a range with no income in the desktop\'s words', async () => {
        open(CATALOG_INCOME, { ...incomeByCategoryQuarterly(), rows: [] });
        expect(await screen.findByText('No investment income in this range. Widen the range.')).toBeInTheDocument();
    });
});
