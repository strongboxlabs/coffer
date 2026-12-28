import { CHART_HUES, type ChartHue } from './chartSeries';

/**
 * The colours a report's line chart gives its lines (Returns, Holdings performance):
 * the accent for the combined line, the categorical hues for the rest, in the order
 * given, and the neutral slate for the benchmark.
 *
 * Written out, because Tailwind reads class names off the source text and could not
 * see one assembled from a hue at run time.
 */

const STROKE: Readonly<Record<ChartHue, string>> = {
    groc: 'stroke-cat-groc-chart', din: 'stroke-cat-din-chart', house: 'stroke-cat-house-chart',
    util: 'stroke-cat-util-chart', sub: 'stroke-cat-sub-chart', tran: 'stroke-cat-tran-chart',
    sal: 'stroke-cat-sal-chart', phone: 'stroke-cat-phone-chart', rec: 'stroke-cat-rec-chart',
};
const FILL: Readonly<Record<ChartHue, string>> = {
    groc: 'fill-cat-groc-chart', din: 'fill-cat-din-chart', house: 'fill-cat-house-chart',
    util: 'fill-cat-util-chart', sub: 'fill-cat-sub-chart', tran: 'fill-cat-tran-chart',
    sal: 'fill-cat-sal-chart', phone: 'fill-cat-phone-chart', rec: 'fill-cat-rec-chart',
};
const BG: Readonly<Record<ChartHue, string>> = {
    groc: 'bg-cat-groc-chart', din: 'bg-cat-din-chart', house: 'bg-cat-house-chart',
    util: 'bg-cat-util-chart', sub: 'bg-cat-sub-chart', tran: 'bg-cat-tran-chart',
    sal: 'bg-cat-sal-chart', phone: 'bg-cat-phone-chart', rec: 'bg-cat-rec-chart',
};
const BORDER: Readonly<Record<ChartHue, string>> = {
    groc: 'border-cat-groc-chart', din: 'border-cat-din-chart', house: 'border-cat-house-chart',
    util: 'border-cat-util-chart', sub: 'border-cat-sub-chart', tran: 'border-cat-tran-chart',
    sal: 'border-cat-sal-chart', phone: 'border-cat-phone-chart', rec: 'border-cat-rec-chart',
};

export interface Colours { stroke: string; fill: string; bg: string; border: string }

export const LEDGER_COLOURS: Colours = {
    stroke: 'stroke-accent', fill: 'fill-accent', bg: 'bg-accent', border: 'border-accent',
};

/**
 * The benchmark's slate: the one neutral no series takes (chartSeries.ts keeps it
 * out of the nine hues), in the -text shade, which holds its contrast as a line.
 */
export const BENCHMARK_COLOURS: Colours = {
    stroke: 'stroke-cat-xfer-text', fill: 'fill-cat-xfer-text', bg: 'bg-cat-xfer-text', border: 'border-cat-xfer-text',
};

/** The categorical hue a line of this rank takes; the hues repeat past nine. */
export function hueColours(rank: number): Colours {
    const hue = CHART_HUES[rank % CHART_HUES.length]!;
    return { stroke: STROKE[hue], fill: FILL[hue], bg: BG[hue], border: BORDER[hue] };
}

/** The unbroken runs of a series, as index ranges, and the gaps between them. */
export function runsOf(values: readonly (number | null)[]): { start: number; end: number }[] {
    const runs: { start: number; end: number }[] = [];
    let start = -1;
    values.forEach((v, i) => {
        if (v === null) {
            if (start >= 0) runs.push({ start, end: i - 1 });
            start = -1;
        } else if (start < 0) {
            start = i;
        }
    });
    if (start >= 0) runs.push({ start, end: values.length - 1 });
    return runs;
}
