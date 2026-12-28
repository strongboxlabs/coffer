import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';

import { formatCurrency, formatShares } from '@/lib/money';
import type { HoldingsPerformanceResult } from '@/types/report';

import { COMPOUND_FOOTNOTE, HOLDINGS_ONLY_FOOTNOTE } from '../../holdings-performance/holdingsPerformanceModel';
import { HoldingsPerformanceTable } from '../../holdings-performance/HoldingsPerformanceTable';
import {
    AT_COST_WORDS, COLUMN_WORDS, NO_LINE_WORDS, benchmarkColumnWords,
} from '../../holdings-performance/holdingsPerformanceWords';
import {
    ALPHA, BROKERAGE, DATES, GAMMA, RETIREMENT, holdingsResult, withBenchmark,
} from '../../holdings-performance/holdingsPerformanceTestFixtures';
import { account } from '../../netWorth/viewTestHarness';
import { formatFraction } from '../../returnsModel';
import { figuresOf, MATRIX } from './boundaryKindFixtures';
import { HoldingsPerformancePhone } from './HoldingsPerformancePhone';
import { installKindHarness, renderKind } from './investmentTestKit';

installKindHarness();

const ACCOUNTS = [
    account({ id: BROKERAGE, name: 'Brokerage', accountType: 'investment' }),
    account({ id: RETIREMENT, name: 'Retirement Account', accountType: 'investment' }),
];
const BOX = { left: 0, top: 0, width: 600, height: 200, right: 600, bottom: 200, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
const TOUCH = { isPrimary: true, pointerType: 'touch' } as const;

function open(answer: HoldingsPerformanceResult = withBenchmark(holdingsResult())) {
    return renderKind(HoldingsPerformancePhone, 'kind=holdings-performance', (stub) => {
        stub.on('GET', /\/reports\/holdings-performance$/, answer);
    }, { accounts: ACCOUNTS });
}

const table = () => screen.findByRole('table', { name: 'Holdings performance' });
/** The chart with jsdom given a plot width: six columns over 600px, column i centred at 100i + 50. */
async function chart() {
    const img = await screen.findByRole('img');
    vi.spyOn(img, 'getBoundingClientRect').mockReturnValue(BOX);
    const svg = img.tagName.toLowerCase() === 'svg' ? img : img.querySelector('svg')!;
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue(BOX);
    return img.closest('figure')!;
}
const selection = () => document.querySelector('p[aria-live="polite"]');

describe('HoldingsPerformancePhone', () => {
    it('draws the summary as a framed grid, the chart, and the table in its touch drawing', async () => {
        open();
        const t = await table();
        expect(await screen.findByRole('group', { name: 'Summary of the range' })).toBeInTheDocument();
        for (const row of within(t).getAllByRole('row')) expect(row).toHaveClass('h-control-44px');
        expect(await screen.findByRole('img')).toBeInTheDocument();
    });

    it('offers no tick control and no plotted chip, and says where holdings are chosen', async () => {
        open();
        await table();
        expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
        expect(screen.queryByTestId('plotted-chip')).toBeNull();
        // Its own footnote, with no other sentence in it.
        expect(screen.getByText('Choose holdings to plot on the desktop layout.')).toBeInTheDocument();
    });

    it('draws the default set: the combined line and the benchmark, no holding', async () => {
        open();
        const figure = await chart();
        expect(figure.querySelector('[data-hit="combined"]')).not.toBeNull();
        expect(figure.querySelector('[data-hit="benchmark"]')).not.toBeNull();
        expect(figure.querySelector(`[data-hit="sec:${ALPHA}"]`)).toBeNull();
    });

    it('selects the period end a tap lands near and says each drawn line\'s value there', async () => {
        open();
        const figure = await chart();
        fireEvent.pointerUp(figure.querySelector('[data-touch-select]')!, { ...TOUCH, clientX: 560 });

        expect(selection()).toHaveTextContent(
            `${DATES[5].slice(0, 10)} · All holdings ${formatFraction(0.098)} · Benchmark: Total World Fund (VT) ${formatFraction(0.086)}`,
        );
        fireEvent.pointerUp(figure.querySelector('[data-touch-select]')!, { ...TOUCH, clientX: 540 });
        expect(selection()).toBeNull();
    });

    it('draws the selection as the Returns chart does: a bordered box inside the chart\'s card, between the plot and the key, its figures in bold mono', async () => {
        open();
        const figure = await chart();
        fireEvent.pointerUp(figure.querySelector('[data-touch-select]')!, { ...TOUCH, clientX: 560 });

        const box = selection()!;
        expect(box).toHaveClass('rounded', 'border', 'border-border', 'p-3', 'text-[0.8125rem]');
        expect(figure).toContainElement(box as HTMLElement);
        expect(box.compareDocumentPosition(figure.querySelector('[data-holdings-legend]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(Array.from(box.querySelectorAll('span.font-mono')).map((s) => s.textContent))
            .toEqual([DATES[5].slice(0, 10), formatFraction(0.098), formatFraction(0.086)]);
        expect(figure).toHaveClass('rounded', 'border', 'p-3');
    });

    it('explains the columns a hover would have explained, in the table\'s own words', async () => {
        open();
        await table();
        const list = screen.getByText('Income:').closest('dl')!;
        expect(list).toHaveTextContent(`Income: ${COLUMN_WORDS.income}`);
        expect(list).toHaveTextContent(`Total return: ${COLUMN_WORDS.totalReturn}`);
        expect(list).toHaveTextContent(`A year: ${COLUMN_WORDS.aYear}`);
        expect(list).toHaveTextContent(`vs VT: ${benchmarkColumnWords('VT')}`);
        expect(list).toHaveTextContent(`at cost: ${AT_COST_WORDS}`);
    });

    it('says the footnotes at 13px, as the desktop says them at 11', async () => {
        open();
        await table();
        for (const words of [HOLDINGS_ONLY_FOOTNOTE, COMPOUND_FOOTNOTE]) {
            expect(screen.getByText(words)).toHaveClass('text-[0.8125rem]');
        }
    });

    it('says the benchmark column only with a benchmark', async () => {
        open(holdingsResult());
        await table();
        expect(screen.getByText('Income:')).toBeInTheDocument();
        expect(screen.queryByText(/^vs VT:/)).toBeNull();
        expect(screen.queryByRole('columnheader', { name: /vs VT/ })).toBeNull();
    });

    it('says what is not attributed to a holding, when something is', async () => {
        open({ ...holdingsResult(), unattributed: { income: 12.5, fees: 3, rateUnavailable: [] } });
        await table();
        expect(await screen.findByText(/Not attributed to a holding/)).toHaveTextContent(
            `income ${formatCurrency(12.5, 'USD')}, fees ${formatCurrency(3, 'USD')}.`,
        );
    });

    it('says a range with no period end, and a window with no holding, in the desktop\'s words', async () => {
        const none = holdingsResult();
        none.series = { ...none.series, dates: [] };
        open(none);
        expect(await screen.findByText('Nothing in this range. Widen the range.')).toBeInTheDocument();
    });

    it('says a window with no holding in the desktop\'s words', async () => {
        open(holdingsResult({ holdings: [] }));
        expect(await screen.findByRole('heading', { name: 'No holdings in this window' })).toBeInTheDocument();
    });

    it('draws a holding with no line with the words that say so', async () => {
        const result = withBenchmark(holdingsResult());
        result.series = { ...result.series, holdings: result.series.holdings.map((l) => (l.securityId === GAMMA ? { ...l, values: l.values.map(() => null) } : l)) };
        open(result);
        await table();
        expect(screen.getAllByText(`${NO_LINE_WORDS}.`)).toHaveLength(1);
    });
});

/** The boundary matrix (engineering standards 5.2.1): every position and production shape in each currency's places. */
describe('the Holdings performance table over the boundary matrix', () => {
    const resultFor = (position: Parameters<typeof figuresOf>[0], code: string): HoldingsPerformanceResult => {
        const f = figuresOf(position);
        const base = holdingsResult();
        return {
            ...base,
            currencyCode: code,
            holdings: [{ ...base.holdings[0]!, endShares: f.quantity, endValue: f.value, gain: f.gain, income: f.value / 7 }],
            series: { ...base.series, holdings: [base.series.holdings[0]!] },
        };
    };
    const rowCells = (touch: boolean, result: HoldingsPerformanceResult) => {
        const view = render(<HoldingsPerformanceTable result={result} touch={touch} scrollClassName="" />);
        const cells = Array.from((view.container.querySelector('[data-holding]') as HTMLTableRowElement).cells).map((c) => c.textContent);
        view.unmount();
        return cells;
    };

    it.each(MATRIX)('prints $position.name in $code as the figures say, and as the desktop prints it', ({ position, code }) => {
        const result = resultFor(position, code);
        const f = figuresOf(position);
        const phone = rowCells(true, result);
        expect(phone[1]).toBe(formatShares(f.quantity));
        expect(phone[2]).toBe(formatCurrency(f.value, code));
        expect(phone).toEqual(rowCells(false, result));
    });
});
