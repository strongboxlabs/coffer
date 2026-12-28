import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';

import { HoldingsPerformanceChart } from './HoldingsPerformanceChart';
import { ALPHA, BETA, DATES, GAMMA, holdingsResult, withBenchmark } from './holdingsPerformanceTestFixtures';

// The Holdings performance chart's selection by touch (ADR-0135): a tap of a touch pointer on the plot selects the
// period end nearest it, and the hover probe the desktop draws stays what it was. Every name and figure is invented.

afterEach(cleanup);

const BOX = { left: 0, top: 0, width: 600, height: 200, right: 600, bottom: 200, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
const TOUCH = { isPrimary: true, pointerType: 'touch' } as const;

/** The chart with jsdom given a plot width: six columns over 600px, column i centred at 100i + 50. */
function draw(props: Partial<Parameters<typeof HoldingsPerformanceChart>[0]> = {}) {
    const view = render(
        <HoldingsPerformanceChart
            result={withBenchmark(holdingsResult())} ticked={[]} lit={null} onLit={() => undefined} {...props}
        />,
    );
    const chart = view.getByRole('img');
    vi.spyOn(chart, 'getBoundingClientRect').mockReturnValue(BOX);
    const svg = chart.tagName.toLowerCase() === 'svg' ? chart : chart.querySelector('svg')!;
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue(BOX);
    return { view, chart, figure: chart.closest('figure')!, layer: () => view.container.querySelector('[data-touch-select]') };
}

describe('HoldingsPerformanceChart, its card and key when taps select', () => {
    it('is one bordered card around the plot, what is drawn after it and the key, in that order', () => {
        const { figure } = draw({ onSelect: () => undefined, afterPlot: <p data-after>selection</p> });
        for (const cls of ['rounded', 'border', 'border-border', 'bg-surface', 'p-3']) expect(figure).toHaveClass(cls);
        const after = figure.querySelector('[data-after]')!;
        const legend = figure.querySelector('[data-holdings-legend]')!;
        expect(after.compareDocumentPosition(legend) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('keys the lines as whole-width 36px rows, the name at the left, its figure at the right, the combined line\'s in bold', () => {
        const { figure } = draw({ onSelect: () => undefined });
        const legend = figure.querySelector<HTMLElement>('[data-holdings-legend]')!;
        expect(legend).toHaveClass('flex-col', 'text-[0.8125rem]');
        expect(legend).not.toHaveClass('flex-wrap');
        const [first, ...others] = Array.from(legend.querySelectorAll<HTMLElement>('[data-legend-entry]'));
        expect(others.length).toBeGreaterThan(0);
        for (const entry of [first!, ...others]) {
            expect(entry).toHaveClass('w-full', 'min-h-control-36px', 'flex-nowrap', 'justify-between', 'border-b', 'last:border-b-0');
            expect(entry).not.toHaveClass('min-h-control-44px');
        }
        expect(first!.querySelector('[data-swatch]')).toHaveAttribute('data-swatch', 'combined');
        expect(first!.querySelector('[title]')).toHaveClass('font-semibold', 'text-text');
        expect(first!.querySelector('[data-legend-value]')).toHaveClass('font-semibold', 'text-text');
        for (const entry of others) {
            expect(entry.querySelector('[title]')).not.toHaveClass('font-semibold');
            expect(entry.querySelector('[data-legend-value]')).toHaveClass('text-text-subtle');
        }
    });

    it('wraps a long name rather than cutting it, as a touch has no hover to read the rest', () => {
        const { figure } = draw({ onSelect: () => undefined });
        for (const name of Array.from(figure.querySelectorAll<HTMLElement>('[data-swatch] > span[title]'))) {
            expect(name).toHaveClass('break-words');
            expect(name).not.toHaveClass('truncate');
        }
    });
});

describe('HoldingsPerformanceChart, selected by touch', () => {
    it('reports the period end nearest a tap of a touch pointer', () => {
        const onSelect = vi.fn();
        const { layer } = draw({ onSelect });
        fireEvent.pointerUp(layer()!, { ...TOUCH, clientX: 560 });
        expect(onSelect).toHaveBeenLastCalledWith(DATES[5]);
        fireEvent.pointerUp(layer()!, { ...TOUCH, clientX: 240 });
        expect(onSelect).toHaveBeenLastCalledWith(DATES[2]);
    });

    it('snaps past a period end no drawn line has a value at', () => {
        const onSelect = vi.fn();
        const result = holdingsResult();
        // The combined line has no value in the first two periods; with no holding ticked it is the only line.
        result.series = { ...result.series, combined: { values: [null, null, 0.05, 0.07, 0.085, 0.098], reasons: [null, null, null, null, null, null] } };
        const { layer } = draw({ result, onSelect });
        fireEvent.pointerUp(layer()!, { ...TOUCH, clientX: 20 });
        expect(onSelect).toHaveBeenLastCalledWith(DATES[2]);
    });

    it('counts a ticked holding\'s line when it picks the period end', () => {
        const onSelect = vi.fn();
        const result = holdingsResult();
        result.series = { ...result.series, combined: { values: [null, null, 0.05, 0.07, 0.085, 0.098], reasons: [null, null, null, null, null, null] } };
        // The ticked holding has a value in the first period: a tap there reaches it.
        const { layer } = draw({ result, ticked: [GAMMA], onSelect });
        fireEvent.pointerUp(layer()!, { ...TOUCH, clientX: 20 });
        expect(onSelect).toHaveBeenLastCalledWith(DATES[0]);
    });

    it('clears the selection when the tap lands on the period end already selected', () => {
        const onSelect = vi.fn();
        const { layer } = draw({ onSelect, selectedKey: DATES[5] });
        fireEvent.pointerUp(layer()!, { ...TOUCH, clientX: 560 });
        expect(onSelect).toHaveBeenLastCalledWith(null);
    });

    it('hears a click of a mouse or a tap of a pen too: with no hover to light, the plot still selects', () => {
        const onSelect = vi.fn();
        const { layer } = draw({ onSelect });
        fireEvent.pointerUp(layer()!, { isPrimary: true, pointerType: 'mouse', clientX: 560 });
        expect(onSelect).toHaveBeenLastCalledWith(DATES[5]);
        fireEvent.pointerUp(layer()!, { isPrimary: true, pointerType: 'pen', clientX: 560 });
        expect(onSelect).toHaveBeenCalledTimes(2);
    });

    it('draws a rule through the selected period end and a dot on each drawn line that has a value there', () => {
        const { figure } = draw({ onSelect: () => undefined, selectedKey: DATES[3], ticked: [ALPHA, BETA, GAMMA] });
        expect(figure.querySelector('[data-selected-rule]')).toHaveAttribute('data-selected-rule', DATES[3]);
        // The combined line, the benchmark, and two holdings with a value in the fourth period; the third's line stops after the first.
        expect(figure.querySelectorAll('[data-point="selected"]')).toHaveLength(4);
    });

    it('draws no rule and no dot while nothing is selected', () => {
        const { figure } = draw({ onSelect: () => undefined });
        expect(figure.querySelector('[data-selected-rule]')).toBeNull();
        expect(figure.querySelectorAll('[data-point="selected"]')).toHaveLength(0);
    });

    it('draws no hover probe when taps select: a hover finds nothing to name', () => {
        const { figure } = draw({ onSelect: () => undefined });
        const hit = figure.querySelector('polyline[data-hit="combined"]')!;
        fireEvent.mouseOver(hit, { clientX: 560 });
        fireEvent.mouseMove(hit, { clientX: 560 });
        expect(figure.querySelector('[data-holdings-tooltip]')).toBeNull();
    });
});

describe('HoldingsPerformanceChart, as the desktop draws it', () => {
    it('keeps its hover probe: a line under the pointer names the nearest period end and its value', () => {
        const { figure } = draw();
        const hit = figure.querySelector('polyline[data-hit="combined"]')!;
        fireEvent.mouseOver(hit, { clientX: 560 });
        fireEvent.mouseMove(hit, { clientX: 560 });
        expect(figure.querySelector('[data-holdings-tooltip]')).toHaveTextContent(`All holdings · ${DATES[5].slice(0, 10)} · `);
    });

    it('draws no card, and the desktop\'s wrapping key, by default', () => {
        const { figure } = draw();
        for (const cls of ['rounded', 'border', 'p-3', 'bg-surface']) expect(figure).not.toHaveClass(cls);
        const legend = figure.querySelector<HTMLElement>('[data-holdings-legend]')!;
        expect(legend).toHaveClass('flex-wrap', 'text-[0.6875rem]');
        expect(legend).not.toHaveClass('flex-col');
        for (const entry of Array.from(legend.querySelectorAll<HTMLElement>('[data-legend-entry]'))) {
            expect(entry).not.toHaveClass('w-full', 'min-h-control-36px');
        }
    });

    it('draws no tap layer, no selection rule and no selection dots by default', () => {
        const { figure, layer } = draw();
        expect(layer()).toBeNull();
        expect(figure.querySelector('[data-selected-rule]')).toBeNull();
        expect(figure.querySelector('rect.fill-transparent')).toBeNull();
        expect(figure.querySelectorAll('[data-point="selected"]')).toHaveLength(0);
    });
});
