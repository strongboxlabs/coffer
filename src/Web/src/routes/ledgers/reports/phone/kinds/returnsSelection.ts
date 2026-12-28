import { formatCurrency } from '@/lib/money';
import type { ReturnsBenchmark, ReturnsSeries, ReturnsShow } from '@/types/report';

import {
    benchmarkAnchor, benchmarkLabel, drawableBenchmark, formatIndex, isCombined, seriesName, valueOf,
} from '../../returnsModel';

/**
 * A piece of the selection line: a name with the " · " that sets it off (plain text) or a figure (the period
 * end's date, a line's value), which is drawn bold mono. The parts' text read in order is the sentence.
 */
export interface SelectionPart {
    text: string;
    figure: boolean;
}

/**
 * What a selected period end of the Returns chart says (ADR-0135): the period end's date as the desktop's
 * tooltip prints it, then each line that has a value there as its name and its value, in the legend's order
 * (the combined line, the accounts, the benchmark last and on Index only) and in the legend's formats: an
 * index as the table prints it, a gain in its line's own currency. A line with no value at the period end is
 * left out, as the chart draws it broken there.
 */
export function returnsSelectionParts({ series, show, benchmark, periodEnd }: {
    series: readonly ReturnsSeries[];
    show: ReturnsShow;
    benchmark: ReturnsBenchmark | null;
    /** The selected period end, as the chart keys it. */
    periodEnd: string;
}): SelectionPart[] {
    const accounts = series.filter((s) => s.scope === 'account');
    const combined = series.find(isCombined);
    const text = (value: number, currencyCode: string) => (show === 'index' ? formatIndex(value) : formatCurrency(value, currencyCode));
    const parts: SelectionPart[] = [{ text: periodEnd.slice(0, 10), figure: true }];
    // A line's name and its value are two parts, so the value alone is the bold mono figure.
    const line = (name: string, value: string) => parts.push({ text: ` · ${name} `, figure: false }, { text: value, figure: true });
    for (const s of [...(combined ? [combined] : []), ...accounts]) {
        const point = s.points.find((p) => p.periodEnd === periodEnd);
        const value = point === undefined ? null : valueOf(point, show);
        if (value !== null) line(seriesName(s), text(value, s.currencyCode));
    }
    const anchor = benchmarkAnchor(series);
    if (show === 'index' && drawableBenchmark(benchmark) && anchor !== undefined) {
        const value = anchor.points.find((p) => p.periodEnd === periodEnd)?.benchmark ?? null;
        if (value !== null) line(`Benchmark: ${benchmarkLabel(benchmark.name, benchmark.symbol)}`, formatIndex(value));
    }
    return parts;
}
