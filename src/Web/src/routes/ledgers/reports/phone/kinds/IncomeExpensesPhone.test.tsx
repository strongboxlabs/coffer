import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { POSITIONS, SHAPE_CURRENCIES, type ShapeCurrency } from '@/lib/boundaryTestFixtures';

import { DINING, HOUSING } from '../../reportLinesTestFixtures';
import { groupTotal } from '../../reportTestFixtures';
import { installFrameHarness } from '../frameTestKit';
import { IncomeExpensesPhone } from './IncomeExpensesPhone';
import {
    CLEAR, LEDGER, QUARTERLY, YTD_CHARTED as CHARTED, YTD_SUMMARY as SUMMARY, basisText, cell, figure, named, renderView, rowOf, spaced,
    summaryOf,
} from './kindsTestKit';

installFrameHarness();

// Income and Expenses on a phone (ADR-0135): the desktop's report over `useAggregationReport` in the report
// frame, as the table (default) and as the chart whose taps select. The server is mocked at `fetch`.

const summary = (call: { search: URLSearchParams }) => (call.search.has('topN') ? CHARTED : SUMMARY);
const CHART_VIEW = `${QUARTERLY}&view=chart`;


describe('as a table', () => {
    it('draws the desktop table for a thumb: a "Tap" hint, and figures that are 44px buttons', async () => {
        renderView(IncomeExpensesPhone, QUARTERLY, { summary });
        await screen.findByRole('table');

        expect(screen.getByText('Tap for transactions')).toBeInTheDocument();
        expect(screen.queryByText(/Click/)).toBeNull();
        const dining = figure('Dining', '$61.75');
        expect(dining).toHaveClass('h-control-44px');
        for (const row of screen.getAllByRole('row')) expect(row).toHaveClass('h-control-44px');
        // The desktop's columns, as the desktop reads them.
        expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(
            expect.arrayContaining(['2026-Q2', '2026-Q3']),
        );
    });

    it('opens the figure\'s transactions in a sheet named for it, over the request that drew it', async () => {
        const user = userEvent.setup();
        const { stub } = renderView(IncomeExpensesPhone, QUARTERLY, { summary });
        await screen.findByRole('table');

        await user.click(figure('Dining', '$61.75'));
        const sheet = await screen.findByRole('dialog', { name: 'Dining · 2026-Q3' });
        expect(within(sheet).getByRole('heading', { level: 2 })).toHaveTextContent('Dining · 2026-Q3');
        const asked = stub.callsTo('GET', /\/reports\/lines$/).at(-1)!.search;
        expect(asked.get('drillGroupId')).toBe(DINING);
        expect(asked.get('drillPeriod')).toBe('2026-Q3');
        expect(asked.get('rollup')).toBe('true');
    });

    it('folds the roll-up with Expand all and Collapse all above the table, 44px, and no corner of its own', async () => {
        const user = userEvent.setup();
        renderView(IncomeExpensesPhone, QUARTERLY, { summary });
        await screen.findByRole('table');
        expect(screen.getByRole('rowheader', { name: /Rent/ })).toBeInTheDocument();

        const collapse = screen.getByRole('button', { name: 'Collapse all' });
        const expand = screen.getByRole('button', { name: 'Expand all' });
        expect(collapse).toHaveClass('min-h-control-44px');
        expect(expand).toHaveClass('min-h-control-44px');
        // Above the table, not in its header corner.
        expect(screen.getByRole('table')).not.toContainElement(collapse);

        await user.click(collapse);
        expect(screen.queryByRole('rowheader', { name: /Rent/ })).toBeNull();
        expect(screen.getByRole('rowheader', { name: /Housing/ })).toBeInTheDocument();
        await user.click(expand);
        expect(screen.getByRole('rowheader', { name: /Rent/ })).toBeInTheDocument();
    });

    it('offers no fold where nothing rolls up', async () => {
        renderView(IncomeExpensesPhone, QUARTERLY.replace('&rollup=true', ''), { summary });
        await screen.findByRole('table');
        expect(screen.queryByRole('button', { name: 'Collapse all' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Expand all' })).toBeNull();
    });

    it('colours no figure: a refund prints its minus sign and nothing else, as the desktop does', async () => {
        renderView(IncomeExpensesPhone, QUARTERLY, {
            summary: () => summaryOf({
                rows: [cell('2026-Q3', DINING, ['Dining'], -12.34)],
                total: -12.34,
                periodTotals: [{ period: '2026-Q3', amount: -12.34 }],
                groupTotals: [groupTotal({ groupId: DINING, groupName: 'Dining', amount: -12.34, average: -12.34, percent: 100 })],
            }),
        });
        await screen.findByRole('table');
        const refund = figure('Dining', '-$12.34');
        expect(refund).toBeInTheDocument();
        // Anchored on the figure itself, found above: no cell or button of the table is red.
        const table = screen.getByRole('table');
        expect(table.querySelectorAll('[class*="text-state-danger"]')).toHaveLength(0);
    });

    it('says what it found: running, a failure with Try again, and nothing', async () => {
        const user = userEvent.setup();
        let fail = true;
        const { stub } = renderView(IncomeExpensesPhone, QUARTERLY, {
            summary: () => (fail ? new Response(JSON.stringify({ detail: 'It broke.' }), { status: 500 }) : summaryOf({ rows: [] })),
        });
        await screen.findByRole('alert');
        expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
        fail = false;
        await user.click(screen.getByRole('button', { name: 'Try again' }));
        expect(await screen.findByText('Nothing in this range. Widen the range, or change the measure.')).toBeInTheDocument();
        expect(stub.callsTo('GET', /\/reports\/summary$/).length).toBeGreaterThanOrEqual(2);
    });
});


describe('every figure over the boundary positions', () => {
    const CASES = POSITIONS.flatMap((position) => (Object.keys(SHAPE_CURRENCIES) as ShapeCurrency[]).map((currency) => ({
        position, currency, places: SHAPE_CURRENCIES[currency],
    })));

    it.each(CASES)('prints $position.name in $currency to the currency\'s places', async ({ position, currency, places }) => {
        const amount = Number(basisText(position, places));
        const expected = spaced(new Intl.NumberFormat('en-US', {
            style: 'currency', currency, minimumFractionDigits: places, maximumFractionDigits: places,
        }).format(amount));
        renderView(IncomeExpensesPhone, CLEAR, {
            currency,
            summary: () => summaryOf({
                rows: [cell(null, DINING, ['Dining'], amount, { currencyCode: currency })],
                total: amount, currencyCode: currency,
                groupTotals: [groupTotal({ groupId: DINING, groupName: 'Dining', amount, currencyCode: currency, percent: 100 })],
            }),
        });
        await screen.findByRole('table');
        const row = rowOf('Dining');
        expect(within(row).getAllByRole('button', { name: named(expected) }).length).toBeGreaterThan(0);
        // The total row says the same figure: the server's, never a sum made here.
        expect(within(screen.getByRole('table')).getAllByRole('button', { name: named(expected) }).length).toBeGreaterThan(1);
    });
});

describe('accounts in several currencies', () => {
    const SAVINGS_E = 'acct-0000-e';
    const SAVINGS_F = 'acct-0000-f';
    const BY_ACCOUNT = 'measure=Spending&groupBy=Account&bucket=None&dateMode=Sliding&windowCount=1&windowUnit=Year&windowAlign=true';
    const MIXED = summaryOf({
        rows: [
            cell(null, SAVINGS_E, ['Savings E'], 123.45, { currencyCode: 'EUR' }),
            cell(null, SAVINGS_F, ['Savings F'], 12_345, { currencyCode: 'JPY' }),
        ],
        total: 234.56, currencyCode: 'USD',
        groupTotals: [
            groupTotal({ groupId: SAVINGS_E, groupName: 'Savings E', amount: 123.45, currencyCode: 'EUR', percent: 60 }),
            groupTotal({ groupId: SAVINGS_F, groupName: 'Savings F', amount: 12_345, currencyCode: 'JPY', percent: 40 }),
        ],
    });

    it('keeps each account in its own currency, says how it is sorted, and adds nothing across them', async () => {
        renderView(IncomeExpensesPhone, `${BY_ACCOUNT}&sortBy=Total&sortDir=desc`, { summary: () => MIXED });
        await screen.findByRole('table');

        expect(within(rowOf('Savings E')).getAllByRole('button', { name: '€123.45' }).length).toBeGreaterThan(0);
        expect(within(rowOf('Savings F')).getAllByRole('button', { name: '¥12,345' }).length).toBeGreaterThan(0);
        expect(screen.getByText(/Sorted within each currency, USD first/)).toBeInTheDocument();
        // The one USD figure is the server's total; a figure that adds the two rows' amounts is nowhere.
        expect(screen.getAllByRole('button', { name: '$234.56' }).length).toBeGreaterThan(0);
        expect(screen.queryByText(/12,468\.45/)).toBeNull();
    });

    it('draws no chart of them: it says why, in the desktop\'s words, and offers no bars to tap', async () => {
        renderView(IncomeExpensesPhone, `${BY_ACCOUNT}&view=chart`, { summary: () => MIXED });
        const text = await screen.findByText(/^No chart: each account here is in its own currency/);
        expect(text).toHaveTextContent('so a chart would draw EUR, JPY and USD on one scale');
        expect(screen.queryByText('Tap a bar to select it.')).toBeNull();
    });
});

describe('as a chart', () => {
    it('selects a bar on a tap and says it under the chart, without opening anything', async () => {
        const user = userEvent.setup();
        const { stub } = renderView(IncomeExpensesPhone, CHART_VIEW, { summary });
        const bar = await screen.findByRole('button', { name: 'Dining · 2026-Q3 · $61.75' });
        expect(screen.getByText('Tap a bar to select it.')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Show transactions →' })).toBeNull();

        await user.click(bar);
        expect(await screen.findByText('Dining · 2026-Q3 · $61.75', { selector: 'p' })).toBeInTheDocument();
        const showButton = screen.getByRole('button', { name: 'Show transactions →' });
        expect(showButton).toBeInTheDocument();
        // The line sits between the plot and the legend, inside the chart's own figure.
        const legend = showButton.closest('figure')!.querySelector('[data-legend-series], [data-legend-total]')!;
        expect(showButton.compareDocumentPosition(legend) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(screen.queryByText('Tap a bar to select it.')).toBeNull();
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(stub.callsTo('GET', /\/reports\/lines$/)).toHaveLength(0);
    });

    it('opens the selection\'s transactions from "Show transactions →"', async () => {
        const user = userEvent.setup();
        const { stub } = renderView(IncomeExpensesPhone, CHART_VIEW, { summary });
        await user.click(await screen.findByRole('button', { name: 'Dining · 2026-Q3 · $61.75' }));
        await user.click(screen.getByRole('button', { name: 'Show transactions →' }));

        expect(await screen.findByRole('dialog', { name: 'Dining · 2026-Q3' })).toBeInTheDocument();
        const asked = stub.callsTo('GET', /\/reports\/lines$/).at(-1)!.search;
        expect(asked.get('drillGroupId')).toBe(DINING);
        expect(asked.get('drillPeriod')).toBe('2026-Q3');
        // A chart's cut is what Other means: the request carries it.
        expect(asked.has('topN')).toBe(true);
    });

    it('opens the transactions on a second tap of the selected bar', async () => {
        const user = userEvent.setup();
        renderView(IncomeExpensesPhone, CHART_VIEW, { summary });
        const bar = await screen.findByRole('button', { name: 'Dining · 2026-Q3 · $61.75' });
        await user.click(bar);
        expect(screen.queryByRole('dialog')).toBeNull();
        await user.click(bar);
        expect(await screen.findByRole('dialog', { name: 'Dining · 2026-Q3' })).toBeInTheDocument();
    });

    it('moves the selection to another bar, and says Other by what it folds', async () => {
        const user = userEvent.setup();
        renderView(IncomeExpensesPhone, CHART_VIEW, { summary });
        await user.click(await screen.findByRole('button', { name: 'Dining · 2026-Q2 · $50.00' }));
        await user.click(screen.getByRole('button', { name: 'Other (2) · 2026-Q3 · $300.00' }));
        expect(screen.getByText('Other (2) · 2026-Q3 · $300.00', { selector: 'p' })).toBeInTheDocument();
        expect(screen.queryByText('Dining · 2026-Q2 · $50.00', { selector: 'p' })).toBeNull();
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('says nothing on hover: the tooltip is for a pointer', async () => {
        const user = userEvent.setup();
        renderView(IncomeExpensesPhone, CHART_VIEW, { summary });
        const bar = await screen.findByRole('button', { name: 'Dining · 2026-Q3 · $61.75' });
        await user.hover(bar);
        expect(screen.queryByRole('tooltip')).toBeNull();
        expect(screen.queryByText(/Click for/)).toBeNull();
    });

    it('lists its key as whole rows, a name and its figure, at the phone\'s note size', async () => {
        renderView(IncomeExpensesPhone, CHART_VIEW, { summary });
        await screen.findByRole('button', { name: 'Dining · 2026-Q3 · $61.75' });
        const entries = document.querySelectorAll('[data-legend-entry]');
        expect(entries.length).toBeGreaterThan(0);
        for (const e of entries) expect(e).toHaveClass('w-full');
        expect(document.querySelector('figcaption')).toHaveClass('text-[0.8125rem]');
    });

    it('selects a ranked row on a tap, then opens it, with the row as tall as a finger', async () => {
        const user = userEvent.setup();
        renderView(IncomeExpensesPhone, `${CLEAR}&view=chart`, {
            summary: () => summaryOf({
                rows: [cell(null, DINING, ['Dining'], 111.75, { drawn: true }), cell(null, HOUSING, ['Housing'], 300, { drawn: true })],
                total: 411.75,
                groupTotals: [
                    groupTotal({ groupId: DINING, groupName: 'Dining', amount: 111.75, percent: 27.1 }),
                    groupTotal({ groupId: HOUSING, groupName: 'Housing', amount: 300, percent: 72.9 }),
                ],
                rest: { count: 0, total: 0, byPeriod: [], only: null },
            }),
        });
        const dining = await screen.findByRole('button', { name: /Dining/ });
        expect(dining).toHaveClass('min-h-control-44px');
        await user.click(dining);
        expect(screen.getByText('Dining · $111.75', { selector: 'p' })).toBeInTheDocument();
        expect(screen.queryByRole('dialog')).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Show transactions →' }));
        expect(await screen.findByRole('dialog', { name: /^Dining · / })).toBeInTheDocument();
    });

    it('lets go of the selection when the request changes', async () => {
        const user = userEvent.setup();
        const { router } = renderView(IncomeExpensesPhone, CHART_VIEW, { summary });
        await user.click(await screen.findByRole('button', { name: 'Dining · 2026-Q3 · $61.75' }));
        expect(screen.getByRole('button', { name: 'Show transactions →' })).toBeInTheDocument();

        await router.navigate({
            to: '/ledgers/$ledgerId/reports/view', params: { ledgerId: LEDGER },
            search: (prev: Record<string, unknown>) => ({ ...prev, groupBy: 'Payee' }), replace: true,
        } as never);
        await waitFor(() => expect(screen.queryByRole('button', { name: 'Show transactions →' })).toBeNull());
        expect(await screen.findByText('Tap a bar to select it.')).toBeInTheDocument();
    });
});
