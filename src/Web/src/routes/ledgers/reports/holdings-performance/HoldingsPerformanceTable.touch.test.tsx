import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';

import { formatCurrency, formatShares } from '@/lib/money';

import { holdingsPerformanceCsv, plottableIds } from './holdingsPerformanceModel';
import { HoldingsPerformanceTable } from './HoldingsPerformanceTable';
import { NO_LINE_WORDS } from './holdingsPerformanceWords';
import { ALPHA, GAMMA, holdingsResult, withBenchmark } from './holdingsPerformanceTestFixtures';

// The Holdings performance table drawn for a phone (ADR-0135 D2, D6): 44px rows, the holding's name held and
// wrapping, no tick column, and the words a tick's hover would have said. Without `touch` and with `onToggle` it
// is the desktop's. Every name and figure is invented.

afterEach(cleanup);

const drawn = (touch: boolean, ticking: boolean, result = withBenchmark(holdingsResult())) => render(
    <HoldingsPerformanceTable
        result={result}
        touch={touch}
        {...(ticking ? { ticked: new Set<string>(), onToggle: () => undefined, onToggleAll: () => undefined, onLit: () => undefined } : {})}
        scrollClassName="overflow-auto"
    />,
);

describe('HoldingsPerformanceTable, under touch with no tick handler', () => {
    it('draws no tick column: no checkbox in the header or a row, and one column fewer than the desktop\'s', () => {
        const phone = drawn(true, false);
        expect(within(phone.container).queryAllByRole('checkbox')).toHaveLength(0);
        phone.unmount();
        const desktop = drawn(false, true);
        // The header's box and one per holding.
        expect(within(desktop.container).getAllByRole('checkbox')).toHaveLength(holdingsResult().holdings.length + 1);
    });

    it('makes every row 44px and holds the holding\'s name at the left, wrapping instead of cut', () => {
        const { container } = drawn(true, false);
        for (const row of container.querySelectorAll('tbody tr, thead tr')) expect(row).toHaveClass('h-control-44px');
        const name = container.querySelector('[data-holding] th')!;
        expect(name.className).toContain('sticky');
        expect(name.className).toContain('min-w-fixed-176px');
        expect(container.querySelector('[data-holding] span[title]')).toHaveClass('break-words');
        expect(container.querySelector('[data-holding] span[title]')).not.toHaveClass('truncate');
    });

    it('puts a holding\'s Added, Sold and at-cost tags on their own line under the name, not beside it', () => {
        const { container } = drawn(true, false);
        const tags = Array.from(container.querySelectorAll<HTMLElement>('[data-holding] th span.rounded'));
        // The fixture holds one added, one at cost and one sold.
        expect(tags.map((t) => t.textContent)).toEqual(expect.arrayContaining([expect.stringMatching(/^Added /), 'at cost', expect.stringMatching(/^Sold /)]));
        for (const tag of tags) {
            // A line of its own, set in by the swatch and its gap, so the name keeps the row's width.
            expect(tag.parentElement).toHaveClass('basis-full', 'pl-3');
        }
    });

    it('says in words under a holding\'s name that it has no line to plot, as the tick\'s hover does', () => {
        const result = withBenchmark(holdingsResult());
        // A holding with no value in any period has no line to plot.
        result.series = { ...result.series, holdings: result.series.holdings.map((l) => (l.securityId === GAMMA ? { ...l, values: l.values.map(() => null) } : l)) };
        const plottable = new Set(plottableIds(result));
        const unplottable = result.holdings.filter((h) => !plottable.has(h.securityId));
        expect(unplottable.length).toBeGreaterThan(0);
        const { container } = drawn(true, false, result);
        expect(screen.getAllByText(`${NO_LINE_WORDS}.`)).toHaveLength(unplottable.length);
        for (const h of unplottable) {
            expect(within(container.querySelector<HTMLElement>(`[data-holding="${h.securityId}"]`)!).getByText(`${NO_LINE_WORDS}.`)).toBeInTheDocument();
        }
    });

    it('lights no line from a row: a row has no pointer or focus handler', () => {
        const { container } = drawn(true, false);
        const row = container.querySelector<HTMLElement>(`[data-holding="${ALPHA}"]`)!;
        // React hangs no handler on the element when none was given; focus and mouse events find nothing.
        expect(Object.keys(row).some((k) => k.startsWith('__reactProps'))).toBe(true);
        const props = (row as unknown as Record<string, Record<string, unknown>>)[Object.keys(row).find((k) => k.startsWith('__reactProps'))!]!;
        for (const handler of ['onMouseEnter', 'onMouseLeave', 'onFocus', 'onBlur']) expect(props[handler]).toBeUndefined();
    });

    it('prints the same figures as the desktop table', () => {
        const result = withBenchmark(holdingsResult());
        const figuresOf = (c: HTMLElement) => Array.from(c.querySelectorAll('[data-holding]'))
            .map((r) => Array.from((r as HTMLTableRowElement).cells).slice(1).map((cell) => cell.textContent));
        const phone = drawn(true, false, result);
        const phoneFigures = figuresOf(phone.container);
        phone.unmount();
        expect(figuresOf(drawn(false, true, result).container)).toEqual(phoneFigures);
        expect(formatShares(120.5)).toBe(phoneFigures[0]![0]);
        expect(formatCurrency(15_000.25, 'USD')).toBe(phoneFigures[0]![1]);
    });
});

describe('HoldingsPerformanceTable, as the desktop draws it', () => {
    it('keeps its tick column, its 40px-less rows and no words under a name', () => {
        const { container } = drawn(false, true);
        expect(within(container).getAllByRole('checkbox').length).toBeGreaterThan(1);
        expect(container.querySelector('tbody tr')).not.toHaveClass('h-control-44px');
        expect(screen.queryByText(`${NO_LINE_WORDS}.`)).toBeNull();
        expect(container.querySelector('[data-holding] th')!.className).not.toContain('sticky');
    });

    it('keeps a holding\'s tags beside its name', () => {
        const { container } = drawn(false, true);
        const tags = Array.from(container.querySelectorAll<HTMLElement>('[data-holding] th span.rounded'));
        expect(tags.length).toBeGreaterThan(0);
        for (const tag of tags) expect(tag.parentElement).not.toHaveClass('basis-full');
    });

    it('is the same table with no handler and no touch as before the phone: no tick column either', () => {
        const { container } = drawn(false, false);
        expect(within(container).queryAllByRole('checkbox')).toHaveLength(0);
        expect(holdingsPerformanceCsv(holdingsResult())).toContain('Alpha Index Fund');
    });
});
