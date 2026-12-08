import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { formatCurrency } from '@/lib/money';
import type { InvestmentIncomeLinesResult, ReportResult } from '@/types/report';

import { widgetDomId } from '../../home/homeContext';
import { homeStub, layoutWithTiles, renderHome } from '../../home/homeTestFixtures';
import { account, renderReportView } from '../netWorth/viewTestHarness';
import { incomeKindWord, incomeTableCsv, periodsNote } from './incomeModel';
import {
    BROKERAGE,
    dividendsQ3Lines,
    DIVIDENDS,
    incomeByCategoryQuarterly,
    incomeBySecurityQ3,
    INTEREST,
    RETIREMENT,
} from './incomeTestFixtures';

// The Investment income report (ADR-0118 D9) through the real view, the server mocked
// at fetch with the server's wire shapes. Every name and figure is invented. Today is
// 2026-11-28.

let saved: { name: string }[] = [];
beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 10, 28, 15, 0, 0));
    saved = [];
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: () => 'blob:1' });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: () => undefined });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
        saved.push({ name: this.download });
    });
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    cleanup();
});

const usd = (n: number) => formatCurrency(n, 'USD');
const YTD = 'dateMode=Sliding&windowCount=1&windowUnit=Year&windowAlign=true';
/** What the catalog's Investment income card opens (ADR-0118 D1). */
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
    const { stub } = renderReportView(search, ACCOUNTS);
    stub.on('GET', /\/securities$/, []);
    stub.on('GET', /\/reports\/investment-income$/, answer);
    stub.on('GET', /\/reports\/investment-income\/lines$/, lines);
    stub.on('GET', /\/reports\/investment-income\/lines\.csv$/, () => new Response('Date\r\n', { headers: { 'Content-Type': 'text/csv' } }));
    return stub;
}

const table = () => screen.findByRole('table', { name: 'Investment income' });
const rowTexts = (t: HTMLElement) => within(t).getAllByRole('row').slice(1).map((r) => r.textContent);
const rowOf = (t: HTMLElement, name: RegExp) => within(t).getByRole('row', { name });

describe('Investment income', () => {
    it('keeps its notes directly under the table, whose box does not stretch to the page foot', async () => {
        open();
        const box = (await table()).closest('.overflow-auto')!;
        expect(box).not.toBeNull();
        expect(box).not.toHaveClass('flex-1');
    });

    it('asks for the range, the grouping and the period by name, and says what it is', async () => {
        const stub = open();
        await table();
        const asked = stub.callsTo('GET', /\/reports\/investment-income$/).at(-1)!.search;
        expect(asked.get('grouping')).toBe('Category');
        expect(asked.get('bucket')).toBe('Quarter');
        expect(asked.get('dateMode')).toBe('Sliding');
        expect(asked.get('today')).toBe('2026-11-28');
        expect(asked.has('measure')).toBe(false);
        expect(await screen.findByText('Investment income · by category · quarterly · year to date')).toBeInTheDocument();
        expect(screen.getByLabelText('Group by')).toHaveValue('Category');
        expect(screen.getByLabelText('Period')).toHaveValue('Quarter');
        expect(screen.getByRole('button', { name: 'Table' })).toHaveAttribute('aria-pressed', 'true');
        // No Stacked | Grouped (ADR-0118 D9).
        expect(screen.queryByRole('button', { name: 'Grouped' })).toBeNull();
    });

    it('lists each category by its total with a column per quarter and the total, and says which quarter is to date', async () => {
        open();
        const t = await table();
        expect(within(t).getAllByRole('columnheader').map((h) => h.textContent))
            .toEqual(['Category', '2026-Q1', '2026-Q2', '2026-Q3', '2026-Q4', 'Total']);
        expect(rowTexts(t)).toEqual([
            `Dividends${usd(312.4)}${usd(335.1)}${usd(340.85)}${usd(228.3)}${usd(1_216.65)}`,
            `Capital gain distributions———${usd(412.75)}${usd(412.75)}`,
            `Interest${usd(98.15)}${usd(101.62)}${usd(104.3)}${usd(69.4)}${usd(373.47)}`,
            `Total${usd(410.55)}${usd(436.72)}${usd(445.15)}${usd(710.45)}${usd(2_002.87)}`,
        ]);
        expect(screen.getByText('2026-Q4 is to date.')).toBeInTheDocument();
    });

    it('heads the first column with the grouping, and names a payment with no security "(no security)"', async () => {
        open(Q3_BY_SECURITY, incomeBySecurityQ3());
        const t = await table();
        expect(within(t).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Security', 'Total']);
        expect(within(t).getByRole('row', { name: /^\(no security\)/ })).toBeInTheDocument();
        expect(screen.queryByText(/is to date/)).toBeNull();
    });
});

describe('Investment income, the lines behind a figure', () => {
    it('opens Dividends in 2026-Q3: its five lines, reinvested dividends included, adding to the figure', async () => {
        const stub = open();
        const t = await table();
        const user = userEvent.setup();
        await user.click(within(rowOf(t, /^Dividends/)).getByRole('button', { name: usd(340.85) }));

        const panel = await screen.findByRole('complementary', { name: 'Dividends · 2026-Q3' });
        const asked = stub.callsTo('GET', /\/reports\/investment-income\/lines$/).at(-1)!.search;
        expect(asked.get('drillGroupId')).toBe(DIVIDENDS);
        expect(asked.get('drillPeriod')).toBe('2026-Q3');
        expect(asked.has('drillNoGroup')).toBe(false);
        expect(asked.get('grouping')).toBe('Category');
        expect(asked.get('offset')).toBe('0');
        expect(asked.get('limit')).toBe('100');
        expect(asked.get('today')).toBe('2026-11-28');

        expect(await within(panel).findByText(`5 lines · ${usd(340.85)}`)).toBeInTheDocument();
        const lines = within(panel).getByRole('table', { name: 'Lines' });
        expect(within(lines).getAllByRole('columnheader').map((h) => h.textContent))
            .toEqual(['Date', 'Account', 'Security', 'Kind', 'Amount']);
        expect(rowTexts(lines)).toEqual([
            `2026-09-30BrokerageUS Total Market IndexDividend${usd(62.1)}`,
            `2026-09-30Retirement AccountUS Total Market IndexReinvested dividend${usd(112.35)}`,
            `2026-09-25BrokerageLarge-Cap Stock BDividend${usd(18.9)}`,
            `2026-09-15BrokerageInternational IndexDividend${usd(41.2)}`,
            `2026-07-31Retirement AccountBond IndexReinvested dividend${usd(106.3)}`,
            `Total${usd(340.85)}`,
        ]);
        expect(within(panel).getByRole('status')).toHaveTextContent('Showing all 5');
        expect(within(panel).getByRole('button', { name: 'Export CSV' })).toBeInTheDocument();
        // ADR-0118 D4: no Transactions filter names a security or the income role.
        expect(within(panel).queryByRole('link')).toBeNull();
        expect(within(panel).queryByText(/Open as/)).toBeNull();
        expect(within(rowOf(t, /^Dividends/)).getByRole('button', { name: usd(340.85) })).toHaveAttribute('aria-current', 'true');
    });

    it('fills the open figure with the accent, as the other investment reports do; the panel\'s security wraps, never cut short', async () => {
        open();
        const t = await table();
        const figure = within(rowOf(t, /^Dividends/)).getByRole('button', { name: usd(340.85) });
        expect(figure).not.toHaveClass('bg-accent-soft');
        await userEvent.setup().click(figure);
        const panel = await screen.findByRole('complementary', { name: 'Dividends · 2026-Q3' });
        expect(figure).toHaveClass('bg-accent-soft', 'text-accent-soft-text', 'font-semibold');
        const lines = await within(panel).findByRole('table', { name: 'Lines' });
        const security = within(lines).getAllByText('US Total Market Index')[0]!;
        expect(security).not.toHaveClass('truncate');
        expect(security).toHaveClass('break-words');
    });

    it('opens a group\'s whole range from its Total, and the Total row\'s period from the Total row', async () => {
        const stub = open();
        const t = await table();
        const user = userEvent.setup();
        await user.click(within(rowOf(t, /^Interest/)).getByRole('button', { name: usd(373.47) }));
        await screen.findByRole('complementary', { name: 'Interest · Year to date' });
        let asked = stub.callsTo('GET', /\/reports\/investment-income\/lines$/).at(-1)!.search;
        expect(asked.get('drillGroupId')).toBe(INTEREST);
        expect(asked.has('drillPeriod')).toBe(false);

        await user.click(within(rowOf(t, /^Total/)).getByRole('button', { name: usd(436.72) }));
        await screen.findByRole('complementary', { name: 'Total · 2026-Q2' });
        asked = stub.callsTo('GET', /\/reports\/investment-income\/lines$/).at(-1)!.search;
        expect(asked.has('drillGroupId')).toBe(false);
        expect(asked.has('drillNoGroup')).toBe(false);
        expect(asked.get('drillPeriod')).toBe('2026-Q2');
    });

    it('asks for the payments with no security by drillNoGroup', async () => {
        const stub = open(Q3_BY_SECURITY, incomeBySecurityQ3());
        const t = await table();
        await userEvent.setup().click(within(rowOf(t, /^\(no security\)/)).getByRole('button', { name: usd(104.3) }));
        await screen.findByRole('complementary', { name: /^\(no security\) · / });
        const asked = stub.callsTo('GET', /\/reports\/investment-income\/lines$/).at(-1)!.search;
        expect(asked.get('drillNoGroup')).toBe('true');
        expect(asked.has('drillGroupId')).toBe(false);
    });

    it('reads more lines a page at a time', async () => {
        const first = dividendsQ3Lines({ count: 7, hasMore: true, limit: 5 });
        const stub = open(CATALOG_INCOME, incomeByCategoryQuarterly(), first);
        const t = await table();
        const user = userEvent.setup();
        await user.click(within(rowOf(t, /^Dividends/)).getByRole('button', { name: usd(340.85) }));
        const panel = await screen.findByRole('complementary', { name: 'Dividends · 2026-Q3' });
        expect(await within(panel).findByRole('status')).toHaveTextContent('Showing 5 of 7');
        stub.on('GET', /\/reports\/investment-income\/lines$/, dividendsQ3Lines({ count: 7, offset: 5, limit: 5, lines: dividendsQ3Lines().lines.slice(0, 2) }));
        await user.click(within(panel).getByRole('button', { name: 'Load more' }));
        await waitFor(() => expect(within(panel).getByRole('status')).toHaveTextContent('Showing all 7'));
        expect(stub.callsTo('GET', /\/reports\/investment-income\/lines$/).at(-1)!.search.get('offset')).toBe('5');
    });

    it('exports the figure\'s lines as the server\'s file, with the drill', async () => {
        const stub = open();
        const t = await table();
        const user = userEvent.setup();
        await user.click(within(rowOf(t, /^Dividends/)).getByRole('button', { name: usd(340.85) }));
        const panel = await screen.findByRole('complementary', { name: 'Dividends · 2026-Q3' });
        await within(panel).findByText(`5 lines · ${usd(340.85)}`);
        await user.click(within(panel).getByRole('button', { name: 'Export CSV' }));
        await waitFor(() => expect(saved).toHaveLength(1));
        const asked = stub.callsTo('GET', /\/reports\/investment-income\/lines\.csv$/).at(-1)!.search;
        expect(asked.get('drillGroupId')).toBe(DIVIDENDS);
        expect(asked.get('drillPeriod')).toBe('2026-Q3');
        expect(asked.get('filename')).toBe(saved[0]!.name);
        expect(saved[0]!.name).toMatch(/^Investment income Dividends 2026-Q3 transactions\.csv$/);
    });

    it('opens a segment\'s lines from the chart', async () => {
        const stub = open(`${CATALOG_INCOME}&view=chart`);
        const segment = await screen.findByRole('button', { name: `Dividends · 2026-Q3 · ${usd(340.85)}` });
        await userEvent.setup().click(segment);
        await screen.findByRole('complementary', { name: 'Dividends · 2026-Q3' });
        const asked = stub.callsTo('GET', /\/reports\/investment-income\/lines$/).at(-1)!.search;
        expect(asked.get('drillGroupId')).toBe(DIVIDENDS);
        expect(asked.get('drillPeriod')).toBe('2026-Q3');
    });

    it('closes with Esc, focus back on the figure', async () => {
        open();
        const t = await table();
        const user = userEvent.setup();
        const figure = within(rowOf(t, /^Interest/)).getByRole('button', { name: usd(98.15) });
        await user.click(figure);
        await screen.findByRole('complementary', { name: 'Interest · 2026-Q1' });
        await user.keyboard('{Escape}');
        await waitFor(() => expect(screen.queryByRole('complementary')).toBeNull());
        expect(figure).toHaveFocus();
    });
});

describe('Investment income, the chart and the files', () => {
    it('draws stacked bars over the quarters, a series per category', async () => {
        open(`${CATALOG_INCOME}&view=chart`);
        const chart = await screen.findByRole('group', { name: /series/ });
        const legend = within(chart.closest('figure')!.querySelector('figcaption')!);
        for (const name of ['Dividends', 'Capital gain distributions', 'Interest']) expect(legend.getByText(name)).toBeInTheDocument();
        expect(screen.queryByRole('table', { name: 'Investment income' })).toBeNull();
    });

    it('offers every income line of the report as "Transactions as CSV", built by the server', async () => {
        const stub = open();
        await table();
        const user = userEvent.setup();
        await user.click(screen.getByRole('button', { name: /^Export/ }));
        await user.click(await screen.findByRole('menuitem', { name: /Transactions as CSV/ }));
        await waitFor(() => expect(saved).toHaveLength(1));
        const asked = stub.callsTo('GET', /\/reports\/investment-income\/lines\.csv$/).at(-1)!.search;
        expect(asked.has('drillGroupId')).toBe(false);
        expect(asked.has('drillPeriod')).toBe(false);
        expect(asked.get('grouping')).toBe('Category');
        expect(saved[0]!.name).toBe('Investment income Year to date transactions.csv');
    });

    it('writes the table as CSV: each group by its total, a column per period, the total last', () => {
        const lines = incomeTableCsv(incomeByCategoryQuarterly(), 'Category', ['2026-Q1', '2026-Q2', '2026-Q3', '2026-Q4'])
            .trimEnd().split('\r\n');
        expect(lines).toEqual([
            'Category,2026-Q1,2026-Q2,2026-Q3,2026-Q4,Total (USD)',
            'Dividends,312.40,335.10,340.85,228.30,1216.65',
            'Capital gain distributions,,,,412.75,412.75',
            'Interest,98.15,101.62,104.30,69.40,373.47',
            'Total,410.55,436.72,445.15,710.45,2002.87',
        ]);
    });

    it('names each line\'s investment action as the panel\'s Kind column says it', () => {
        expect(incomeKindWord('dividend_cash')).toBe('Dividend');
        expect(incomeKindWord('dividend_reinvest')).toBe('Reinvested dividend');
        expect(incomeKindWord('divx')).toBe('Dividend, transferred out');
        expect(incomeKindWord('misc')).toBe('Miscellaneous income');
        expect(incomeKindWord(null)).toBe('');
    });

    it('says which end periods the range cuts short', () => {
        const spec = { bucket: 'Quarter' as const, dateMode: 'Sliding' as const, windowComplete: false };
        expect(periodsNote(spec, { fromUtc: YTD_START, toUtc: '2026-11-29T00:00:00Z' })).toBe('2026-Q4 is to date.');
        expect(periodsNote({ ...spec, bucket: 'None' }, { fromUtc: YTD_START, toUtc: '2026-11-29T00:00:00Z' })).toBeNull();
        expect(periodsNote({ ...spec, dateMode: 'Static' }, { fromUtc: '2026-02-15T00:00:00Z', toUtc: '2026-11-29T00:00:00Z' }))
            .toBe('2026-Q1 and 2026-Q4 are partial.');
    });
});

const YTD_START = '2026-01-01T00:00:00Z';

describe('the Investment income tile', () => {
    const ID = 'report:catalog:investment-income';

    it('draws its chart, fitted to the tile, and opens nothing', async () => {
        const s = homeStub({ prefs: layoutWithTiles([{ id: ID }]) });
        s.on('GET', /\/reports\/investment-income$/, incomeByCategoryQuarterly());
        renderHome();

        const panel = await waitFor(() => {
            const frame = document.getElementById(widgetDomId(ID));
            expect(frame).not.toBeNull();
            return frame!;
        });
        expect(await within(panel).findByRole('heading', { level: 2, name: 'Investment income · year to date' })).toBeInTheDocument();
        // Nothing in it opens, so the chart is a picture, not a group of controls.
        expect(await within(panel).findByRole('img', { name: /^3 series\. Largest: Dividends/ })).toBeInTheDocument();
        expect(within(panel).queryByRole('button', { name: /Dividends · 2026-Q3/ })).toBeNull();
        expect(within(panel).getAllByRole('link').map((l) => l.textContent)).toEqual(['Open report →']);
        expect(s.callsTo('GET', /\/reports\/investment-income$/).at(-1)!.search.get('bucket')).toBe('Quarter');
    });
});
