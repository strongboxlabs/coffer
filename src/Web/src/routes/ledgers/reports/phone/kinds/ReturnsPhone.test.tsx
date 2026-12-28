import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { formatCurrency } from '@/lib/money';
import type { ReturnsResult } from '@/lib/types/portfolio';
import type { ReturnsSeries, ReturnsSeriesResult } from '@/types/report';

import { account } from '../../netWorth/viewTestHarness';
import { ReturnsTable } from '../../ReturnsTable';
import { formatFraction, formatIndex, SUMMARY_FOOTNOTE } from '../../returnsModel';
import { GAPPED, LEDGER_SERIES, STEADY, returnsResultOf, seriesOf } from '../../returnsTestFixtures';
import { figuresOf, MATRIX } from './boundaryKindFixtures';
import { installKindHarness, renderKind } from './investmentTestKit';
import { ReturnsPhone } from './ReturnsPhone';

installKindHarness();

const ACCOUNTS = [
    account({ id: 'acct-a', name: 'Brokerage A', accountType: 'investment' }),
    account({ id: 'acct-b', name: 'Brokerage B', accountType: 'investment', currencyCode: 'EUR' }),
];
const SUMMARY: ReturnsResult = {
    scope: 'ledger', startDate: '2026-01-01', endDate: '2026-06-30', startValue: 10_000, endValue: 11_240, netContributions: 0,
    gain: 1_240, moneyWeightedReturn: 0.071, moneyWeightedUnavailableReason: null, timeWeightedReturn: 0.07,
    timeWeightedCumulative: 0.124, timeWeightedUnavailableReason: null, timeWeightedCoveredYears: 0.5, timeWeightedCoveredDays: 180,
    contributionsIn: null, contributionsOut: null, currencyCode: 'USD', rateUnavailable: [],
};
const BOX = { left: 0, top: 0, width: 600, height: 200, right: 600, bottom: 200, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
const TOUCH = { isPrimary: true, pointerType: 'touch' } as const;

function open(view: 'chart' | 'table', answer: ReturnsSeriesResult = { ...returnsResultOf([LEDGER_SERIES, GAPPED, STEADY]), summary: SUMMARY }) {
    return renderKind(ReturnsPhone, `kind=returns&view=${view}`, (stub) => {
        stub.on('GET', /\/reports\/returns-series$/, answer);
    }, { accounts: ACCOUNTS });
}

/** The chart with jsdom given a plot width: six columns over 600px, column i centred at 100i + 50. */
async function chart() {
    const img = await screen.findByRole('img', { name: /Ledger time-weighted return index/ });
    vi.spyOn(img, 'getBoundingClientRect').mockReturnValue(BOX);
    const svg = img.tagName.toLowerCase() === 'svg' ? img : img.querySelector('svg')!;
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue(BOX);
    return img.closest('figure')!;
}
const tap = (figure: HTMLElement, clientX: number) =>
    fireEvent.pointerUp(figure.querySelector('[data-touch-select]')!, { ...TOUCH, clientX });
const selection = () => document.querySelector('p[aria-live="polite"]');

describe('ReturnsPhone, the chart', () => {
    it('draws the summary as a framed grid over the chart, with no hint sentence the design does not fix', async () => {
        open('chart');
        const group = await screen.findByRole('group', { name: 'Summary of the range' });
        expect(within(group).getByText('Start value')).toBeInTheDocument();
        expect(within(group).getByText(formatFraction(0.124))).toBeInTheDocument();
        expect(screen.queryByText(/Tap the chart/)).toBeNull();
        expect(screen.getByText(SUMMARY_FOOTNOTE)).toBeInTheDocument();
    });

    it('says nothing under the chart until a period end is selected', async () => {
        open('chart');
        await chart();
        expect(selection()).toBeNull();
    });

    it('selects the period end a tap lands near, saying every line\'s value there', async () => {
        open('chart');
        const figure = await chart();
        tap(figure, 560);

        expect(selection()).toHaveTextContent(
            `2026-06-30 · All accounts (ledger) ${formatIndex(112.4)} · Brokerage A ${formatIndex(107)} · Brokerage B ${formatIndex(106)}`,
        );
        expect(figure.querySelector('[data-selected-rule]')).not.toBeNull();
    });

    it('prints the period end as the full date the desktop\'s tooltip prints, and every figure in bold mono', async () => {
        open('chart');
        const figure = await chart();
        tap(figure, 560);

        const bold = Array.from(selection()!.querySelectorAll('span.font-mono')).map((s) => s.textContent);
        expect(bold).toEqual(['2026-06-30', formatIndex(112.4), formatIndex(107), formatIndex(106)]);
        for (const s of Array.from(selection()!.querySelectorAll('span.font-mono'))) expect(s).toHaveClass('font-semibold');
        // The names stay plain text between them.
        expect(selection()!.textContent).toContain(' · All accounts (ledger) ');
    });

    it('draws the chart, the selection line and the key in one bordered card, the combined line\'s key row in bold', async () => {
        open('chart');
        const figure = await chart();
        tap(figure, 560);

        expect(figure).toHaveClass('rounded', 'border', 'border-border', 'bg-surface', 'p-3');
        const [first, ...others] = Array.from(figure.querySelectorAll<HTMLElement>('[data-legend-entry]'));
        expect(first!.querySelector('[title]')).toHaveClass('font-semibold');
        expect(first!.querySelector('[data-legend-value]')).toHaveClass('font-semibold', 'text-text');
        for (const entry of others) {
            expect(entry.querySelector('[title]')).not.toHaveClass('font-semibold');
            expect(entry.querySelector('[data-legend-value]')).not.toHaveClass('font-semibold');
        }
    });

    it('leaves out a line that is broken at the selected period end', async () => {
        open('chart');
        const figure = await chart();
        tap(figure, 350);
        expect(selection()).toHaveTextContent(`2026-04-30 · All accounts (ledger) ${formatIndex(108)} · Brokerage B ${formatIndex(102)}`);
        expect(selection()).not.toHaveTextContent('Brokerage A');
    });

    it('clears the selection on a second tap at the same period end', async () => {
        open('chart');
        const figure = await chart();
        tap(figure, 560);
        tap(figure, 540);
        expect(selection()).toBeNull();
        expect(figure.querySelector('[data-selected-rule]')).toBeNull();
    });

    it('draws no hover tooltip: the selection line is where a period is read', async () => {
        open('chart');
        const figure = await chart();
        fireEvent.mouseMove(figure.querySelector('polyline[data-hit="ledger"]')!, { clientX: 560 });
        expect(screen.getByRole('figure')).toBe(figure);
        expect(screen.queryByRole('tooltip')).toBeNull();
    });

    it('keeps the legend with each line\'s latest value', async () => {
        open('chart');
        const figure = await chart();
        expect(figure.querySelector('figcaption')).toHaveTextContent(formatIndex(112.4));
    });
});

describe('ReturnsPhone, the table and the states', () => {
    it('draws the desktop table in its touch drawing, with the footnotes at 13px', async () => {
        open('table');
        const t = await screen.findByRole('table');
        // The header row is a sort header's 44px; a row of figures and a series' heading row are read, not
        // pressed, so they are 30px.
        const [head, ...body] = within(t).getAllByRole('row');
        expect(head).toHaveClass('h-control-44px');
        expect(body.length).toBeGreaterThan(1);
        for (const row of body) expect(row).toHaveClass('h-control-30px');
        expect(t.querySelector('.h-control-44px')).toBe(head);
        expect(screen.getByText(SUMMARY_FOOTNOTE)).toHaveClass('text-[0.8125rem]');
        expect(t.querySelector('.text-state-danger')).toBeNull();
    });

    it('says a range with no period end in the desktop\'s words', async () => {
        const empty: ReturnsSeries = { ...LEDGER_SERIES, points: [] };
        open('chart', returnsResultOf([empty]));
        expect(await screen.findByText('Nothing in this range. Widen the range.')).toBeInTheDocument();
    });

    it('says no invested balance in the desktop\'s words', async () => {
        const none = seriesOf('ledger', null, null, 'USD', [{ index: null }, { index: null }]);
        open('chart', returnsResultOf([none]));
        expect(await screen.findByRole('heading', { name: 'No invested balance in this window' })).toBeInTheDocument();
        expect(screen.getByText(/Returns need money held in an investment account/)).toBeInTheDocument();
    });

    it('says a failed report with Try again', async () => {
        renderKind(ReturnsPhone, 'kind=returns&view=chart', (stub) => {
            stub.on('GET', /\/reports\/returns-series$/, () => { throw new Error('refused'); });
        }, { accounts: ACCOUNTS });
        expect(await screen.findByRole('button', { name: 'Try again' })).toHaveClass('h-control-48px');
    });
});

/** The boundary matrix (engineering standards 5.2.1): every position and production shape in each currency's places. */
describe('the Returns table over the boundary matrix', () => {
    const seriesFor = (gain: number, code: string): ReturnsSeries => seriesOf('account', 'Brokerage A', 'acct-a', code, [
        { index: 100, gain: 0 },
        { index: 112.3456, gain },
    ]);
    const cellsOfLast = (container: HTMLElement) => {
        const rows = within(container).getAllByRole('table')[0]!.querySelectorAll('tbody tr');
        return Array.from((rows[rows.length - 1] as HTMLTableRowElement).cells).map((c) => c.textContent);
    };
    const drawn = (touch: boolean, series: ReturnsSeries) => {
        const view = render(<ReturnsTable series={[series]} sinceInception={false} touch={touch} scrollClassName="" label="Returns" />);
        return { view, cells: cellsOfLast(view.container) };
    };

    it.each(MATRIX)('prints the gain on $position.name in $code as the figure says, and as the desktop prints it', ({ position, code }) => {
        const f = figuresOf(position);
        const phone = drawn(true, seriesFor(f.gain, code));
        expect(phone.cells[4]).toBe(formatCurrency(f.gain, code));
        expect(phone.cells[1]).toBe(formatIndex(112.3456));
        phone.view.unmount();
        expect(drawn(false, seriesFor(f.gain, code)).cells).toEqual(phone.cells);
    });
});

it('keeps a tap on the chart inside the plot: the page\'s own controls stay reachable', async () => {
    open('chart');
    await chart();
    expect(screen.getByRole('button', { name: 'Settings' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(await screen.findByRole('dialog', { name: 'Settings' })).toBeInTheDocument();
});
