import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';

import { ReturnsChart } from './ReturnsChart';
import { GAPPED, LEDGER_SERIES, STEADY } from './returnsTestFixtures';

// The Returns chart's selection by touch (ADR-0135): a tap of a touch pointer on the plot selects the period end
// nearest it, and the hover probe the desktop draws stays what it was. Every name and figure is invented.

afterEach(cleanup);

const END = (day: string) => `${day}T00:00:00Z`;
const BOX = { left: 0, top: 0, width: 600, height: 200, right: 600, bottom: 200, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;

/** The chart with jsdom given a plot width: six columns over 600px, column i centred at 100i + 50. */
function draw(props: Partial<Parameters<typeof ReturnsChart>[0]> = {}) {
    const view = render(
        <ReturnsChart series={[LEDGER_SERIES, GAPPED, STEADY]} show="index" interval="month" {...props} />,
    );
    const chart = view.getByRole('img');
    vi.spyOn(chart, 'getBoundingClientRect').mockReturnValue(BOX);
    const svg = chart.tagName.toLowerCase() === 'svg' ? chart : chart.querySelector('svg')!;
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue(BOX);
    return { view, chart, figure: chart.closest('figure')!, layer: () => view.container.querySelector('[data-touch-select]') };
}

const TOUCH = { isPrimary: true, pointerType: 'touch' } as const;

describe('ReturnsChart, selected by touch', () => {
    it('reports the period end nearest a tap of a touch pointer', () => {
        const onSelect = vi.fn();
        const { layer } = draw({ onSelect });
        fireEvent.pointerUp(layer()!, { ...TOUCH, clientX: 560 });
        expect(onSelect).toHaveBeenLastCalledWith(END('2026-06-30'));
        fireEvent.pointerUp(layer()!, { ...TOUCH, clientX: 240 });
        expect(onSelect).toHaveBeenLastCalledWith(END('2026-03-31'));
    });

    it('snaps to a period end some line has a value at, never one every line lacks', () => {
        const onSelect = vi.fn();
        const { layer } = draw({ series: [LEDGER_SERIES], onSelect });
        // The only line has no value in the first period: a tap there selects the next one.
        fireEvent.pointerUp(layer()!, { ...TOUCH, clientX: 10 });
        expect(onSelect).toHaveBeenLastCalledWith(END('2026-02-28'));
    });

    it('reaches a period end a line is broken at when another line has a value there', () => {
        const onSelect = vi.fn();
        const { layer } = draw({ series: [GAPPED, STEADY], onSelect });
        // The first account has no value in the third period; the second has.
        fireEvent.pointerUp(layer()!, { ...TOUCH, clientX: 250 });
        expect(onSelect).toHaveBeenLastCalledWith(END('2026-03-31'));
    });

    it('clears the selection when the tap lands on the period end already selected', () => {
        const onSelect = vi.fn();
        const { layer } = draw({ onSelect, selectedKey: END('2026-06-30') });
        fireEvent.pointerUp(layer()!, { ...TOUCH, clientX: 560 });
        expect(onSelect).toHaveBeenLastCalledWith(null);
    });

    it('hears a click of a mouse or a tap of a pen too: with no hover to light, the plot still selects', () => {
        const onSelect = vi.fn();
        const { layer } = draw({ onSelect });
        fireEvent.pointerUp(layer()!, { isPrimary: true, pointerType: 'mouse', clientX: 560 });
        expect(onSelect).toHaveBeenLastCalledWith(END('2026-06-30'));
        fireEvent.pointerUp(layer()!, { isPrimary: true, pointerType: 'pen', clientX: 560 });
        expect(onSelect).toHaveBeenCalledTimes(2);
    });

    it('draws a rule through the selected period end and a dot on each line that has a value there', () => {
        const { figure } = draw({ onSelect: () => undefined, selectedKey: END('2026-04-30') });
        const rule = figure.querySelector('[data-selected-rule]')!;
        expect(rule).toHaveAttribute('data-selected-rule', END('2026-04-30'));
        // The ledger and the second account have a value in April; the first account is broken there.
        expect(figure.querySelectorAll('[data-point="selected"]')).toHaveLength(2);
    });

    it('draws no rule and no dot while nothing is selected', () => {
        const { figure } = draw({ onSelect: () => undefined });
        expect(figure.querySelector('[data-selected-rule]')).toBeNull();
        expect(figure.querySelectorAll('[data-point="selected"]')).toHaveLength(0);
    });

    it('draws no hover probe when taps select: a hover finds nothing to light', () => {
        const { figure } = draw({ onSelect: () => undefined });
        const hit = figure.querySelector('polyline[data-hit="ledger"]')!;
        fireEvent.mouseOver(hit, { clientX: 560 });
        fireEvent.mouseMove(hit, { clientX: 560 });
        expect(figure.querySelector('[role="tooltip"]')).toBeNull();
        expect(figure.querySelector('[data-lit-copy]')).toBeNull();
    });
});

describe('ReturnsChart, its card when taps select', () => {
    it('is one bordered card around the plot, the selection line and the key', () => {
        const { figure } = draw({ onSelect: () => undefined, afterPlot: <p>selection</p> });

        expect(figure).toHaveClass('rounded', 'border', 'border-border', 'bg-surface', 'p-3');
        expect(figure).toContainElement(figure.querySelector('[data-returns-legend]') as HTMLElement);
    });

    it('draws no card of its own without a selection: the desktop\'s figure is the desktop\'s', () => {
        const { figure } = draw();

        for (const cls of ['rounded', 'border', 'p-3', 'bg-surface']) expect(figure).not.toHaveClass(cls);
    });
});

describe('ReturnsChart, its key when taps select', () => {
    const legend = (figure: HTMLElement) => figure.querySelector<HTMLElement>('[data-returns-legend]')!;

    it('is a column of whole-width 36px rows, the name at the left and its figure at the right', () => {
        const { figure } = draw({ onSelect: () => undefined });

        expect(legend(figure)).toHaveClass('flex-col', 'text-[0.8125rem]');
        expect(legend(figure)).not.toHaveClass('flex-wrap');
        const entries = Array.from(legend(figure).querySelectorAll<HTMLElement>('[data-legend-entry]'));
        expect(entries).toHaveLength(3);
        for (const entry of entries) {
            expect(entry).toHaveClass('w-full', 'min-h-control-36px', 'flex-nowrap', 'justify-between', 'border-b', 'last:border-b-0');
            expect(entry).not.toHaveClass('min-h-control-44px');
            expect(entry.querySelector('[data-legend-chip]')).not.toBeNull();
            expect(entry.querySelector('[data-legend-value]')).not.toBeNull();
        }
    });

    it('prints the combined line\'s row, the first, in bold, and the accounts\' rows as they were', () => {
        const { figure } = draw({ onSelect: () => undefined });

        const [first, ...others] = Array.from(legend(figure).querySelectorAll<HTMLElement>('[data-legend-entry]'));
        expect(first!.querySelector('[title]')).toHaveClass('font-semibold', 'text-text');
        expect(first!.querySelector('[data-legend-value]')).toHaveClass('font-semibold', 'text-text');
        for (const entry of others) {
            expect(entry.querySelector('[title]')).not.toHaveClass('font-semibold');
            expect(entry.querySelector('[data-legend-value]')).toHaveClass('text-text-subtle');
            expect(entry.querySelector('[data-legend-value]')).not.toHaveClass('font-semibold');
        }
    });

    it('wraps a long name rather than cutting it, as a touch has no hover to read the rest', () => {
        const { figure } = draw({ onSelect: () => undefined });

        for (const entry of Array.from(legend(figure).querySelectorAll<HTMLElement>('[data-swatch] > span[title]'))) {
            expect(entry).toHaveClass('break-words');
            expect(entry).not.toHaveClass('truncate');
        }
    });

    it('is the desktop\'s wrapping line of entries without a selection', () => {
        const { figure } = draw();

        expect(legend(figure)).toHaveClass('flex-wrap', 'text-[0.6875rem]');
        expect(legend(figure)).not.toHaveClass('flex-col');
        for (const entry of Array.from(legend(figure).querySelectorAll<HTMLElement>('[data-legend-entry]'))) {
            expect(entry).not.toHaveClass('w-full', 'min-h-control-36px');
        }
        expect(legend(figure).querySelector('[data-swatch] > span[title]')).toHaveClass('truncate');
    });
});

describe('ReturnsChart, as the desktop draws it', () => {
    it('keeps its hover probe: a line under the pointer lights and names the nearest period end', () => {
        const { figure } = draw();
        const hit = figure.querySelector('polyline[data-hit="ledger"]')!;
        fireEvent.mouseOver(hit, { clientX: 560 });
        fireEvent.mouseMove(hit, { clientX: 560 });
        expect(figure.querySelector('[role="tooltip"]')).toHaveTextContent('All accounts (ledger) · 2026-06-30 · 112.4');
        expect(figure.querySelector('[data-lit-copy="ledger"]')).not.toBeNull();
    });

    it('draws no tap layer, no selection rule and no selection dots by default', () => {
        const { figure, layer } = draw();
        expect(layer()).toBeNull();
        expect(figure.querySelector('[data-selected-rule]')).toBeNull();
        expect(figure.querySelector('rect.fill-transparent')).toBeNull();
        expect(figure.querySelectorAll('[data-point="selected"]')).toHaveLength(0);
    });
});
