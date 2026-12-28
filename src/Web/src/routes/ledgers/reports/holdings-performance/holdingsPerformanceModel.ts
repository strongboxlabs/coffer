import { rateUnavailableTitle } from '@/lib/conversion';
import { formatInvariantAmount } from '@/lib/money';
import type { RateUnavailable } from '@/lib/types/conversion';
import type {
    HoldingPerformanceRow,
    HoldingsPerformanceResult,
    ReportSpec,
    ReturnsBenchmark,
    ReturnsReason,
} from '@/types/report';

import { BENCHMARK_COLOURS, hueColours, LEDGER_COLOURS, type Colours } from '../lineColours';
import { csvOf, csvText, fractionCell, NO_RATE_CELL, quantityCell } from '../reportExport';
import type { ReportSearch } from '../reportSpec';
import {
    benchmarkLabel, benchmarkSymbol, convertedSentence, drawableBenchmark, reasonSentence, reasonShort, removedSentence,
} from '../returnsModel';

/**
 * The Holdings performance report's spec and the plain words for its figures.
 *
 * Every figure arrives from the server. This module formats and labels them; it adds,
 * chains and annualises nothing, and which holdings a chart draws is a choice the
 * browser holds and the server never hears (the saved spec carries none).
 */

function nonEmpty<T>(list: readonly T[] | undefined): T[] | undefined {
    return list !== undefined && list.length > 0 ? [...list] : undefined;
}

/**
 * Fill the gaps so the page always has a complete, runnable spec: the Returns window
 * (since inception unless the URL says a window), the interval (a month unless a
 * quarter or a year), the accounts and securities it is filtered to, and the benchmark.
 */
export function holdingsPerformanceSpecFromSearch(search: ReportSearch): ReportSpec {
    const bucket = search.bucket === 'Quarter' || search.bucket === 'Year' ? search.bucket : 'Month';
    const sliding = search.dateMode === 'Sliding';
    return {
        kind: 'holdings-performance',
        // Inert here; the type requires them.
        measure: 'Net',
        groupBy: 'Account',
        bucket,
        dateMode: search.dateMode ?? 'Static',
        windowCount: sliding ? (search.windowCount ?? 12) : undefined,
        windowUnit: sliding ? (search.windowUnit ?? 'Month') : undefined,
        windowAlign: sliding ? (search.windowAlign ?? true) : undefined,
        from: search.from,
        to: search.to,
        accountIds: nonEmpty(search.accountIds),
        securityIds: nonEmpty(search.securityIds),
        benchmark: benchmarkSymbol(search.benchmark),
        // Null = not entered: shown is computed, never stored. Only an unticked box is a value.
        showInactive: search.showInactive === false ? false : undefined,
    };
}

/** A holding as a row names it: its ticker and its name, or the name alone. */
export const holdingLabel = (row: Pick<HoldingPerformanceRow, 'ticker' | 'name'>): string =>
    (row.ticker ? `${row.ticker} ${row.name}` : row.name);

/** A holding's short name for a key and a tooltip: its ticker, else its name. */
export const holdingShortName = (row: Pick<HoldingPerformanceRow, 'ticker' | 'name'>): string => row.ticker ?? row.name;

const MINUS = '−';

/**
 * A difference of two returns as percentage points, signed, to one place ("+2.3"). A
 * fraction is one hundredth per point.
 */
export function formatPoints(f: number): string {
    const pts = Math.round(f * 1000) / 10;
    return `${pts < 0 ? MINUS : pts > 0 ? '+' : ''}${Math.abs(pts).toFixed(1)}`;
}

/** A chart axis tick: a fraction as a whole-or-tenth percent from 0% ("−10%", "0%", "25%"). */
export function formatAxisPercent(f: number): string {
    const pct = Math.round(f * 1000) / 10;
    return `${pct < 0 ? MINUS : ''}${String(Math.abs(pct))}%`;
}

/**
 * A reason as a cell's hover and spoken text. Under a year is said short, as the Returns
 * summary says it ("under a year covered"): the cumulative figure is in place and only the
 * yearly rate is held back.
 */
export function reasonTitle(reason: ReturnsReason | null | undefined): string {
    if (reason == null) return '';
    return reason === 'under_a_year_covered' ? reasonShort(reason) : holdingReasonSentence(reason);
}

/**
 * A reason as a sentence about a holding. The Returns report's sentences talk of an index and
 * of a rolling 12 months, which this report has neither of, so those three are worded here;
 * every other reason is the Returns report's own.
 */
export function holdingReasonSentence(reason: ReturnsReason | null | undefined): string {
    switch (reason) {
        case null:
        case undefined:
            return '';
        case 'no_invested_base':
            return 'Nothing was held in this range, so there is no return to measure.';
        case 'negative_cumulative_growth':
            return 'The holding was worth less than nothing, so there is no return to measure.';
        case 'under_a_year_covered':
            return 'Under a year was held, so a yearly rate would magnify a shorter stretch.';
        default:
            return reasonSentence(reason);
    }
}

/** The last value a line has, and where. Null when it never has one. */
export function lastValue(values: readonly (number | null)[]): { i: number; v: number } | null {
    for (let i = values.length - 1; i >= 0; i--) {
        const v = values[i];
        if (v !== null && v !== undefined) return { i, v };
    }
    return null;
}

/** Whether a line has any value to draw. */
export const hasLine = (values: readonly (number | null)[]): boolean => values.some((v) => v !== null);

/** A holding's line, by its security. */
export function lineOf(result: HoldingsPerformanceResult, securityId: string): (number | null)[] {
    return result.series.holdings.find((h) => h.securityId === securityId)?.values ?? [];
}

/** The holdings a chart can draw: those with a value at some period end. */
export function plottableIds(result: HoldingsPerformanceResult): string[] {
    return result.holdings.filter((h) => hasLine(lineOf(result, h.securityId))).map((h) => h.securityId);
}

/** The ticks that still name a holding the result has, in the table's order. */
export function tickedIn(result: HoldingsPerformanceResult, ticked: ReadonlySet<string>): string[] {
    const plottable = new Set(plottableIds(result));
    return result.holdings.filter((h) => ticked.has(h.securityId) && plottable.has(h.securityId)).map((h) => h.securityId);
}

/** The key the combined line, the benchmark and a holding's line carry in the chart. */
export const COMBINED_KEY = 'combined';
export const BENCHMARK_KEY = 'benchmark';
export const holdingKey = (securityId: string): string => `sec:${securityId}`;

/** One line the chart draws. */
export interface DrawnLine {
    key: string;
    /** What the key and the tooltip call it. */
    name: string;
    kind: 'combined' | 'holding' | 'benchmark';
    colours: Colours;
    /** Per period end; null breaks the line. */
    values: (number | null)[];
}

/**
 * The lines the result and the ticks draw: the combined line, each ticked holding that has
 * a value (its hue its place in the table's order, so ticking another never recolours it),
 * and the benchmark while it is the ledger's.
 */
export function drawnLines(result: HoldingsPerformanceResult, ticked: readonly string[]): DrawnLine[] {
    const lines: DrawnLine[] = [];
    if (hasLine(result.series.combined.values)) {
        lines.push({ key: COMBINED_KEY, name: 'All holdings', kind: 'combined', colours: LEDGER_COLOURS, values: result.series.combined.values });
    }
    result.holdings.forEach((row, rank) => {
        if (!ticked.includes(row.securityId)) return;
        const values = lineOf(result, row.securityId);
        if (!hasLine(values)) return;
        lines.push({ key: holdingKey(row.securityId), name: holdingShortName(row), kind: 'holding', colours: hueColours(rank), values });
    });
    const bench = result.series.benchmark;
    if (drawableBenchmark(result.benchmark) && bench && hasLine(bench.values)) {
        lines.push({
            key: BENCHMARK_KEY,
            name: benchmarkLabel(result.benchmark.name, result.benchmark.symbol),
            kind: 'benchmark',
            colours: BENCHMARK_COLOURS,
            values: bench.values,
        });
    }
    return lines;
}

/** Every rate a figure on the page needed and the ledger does not hold, each pair and day once. */
export function missingRates(result: HoldingsPerformanceResult): HoldingsPerformanceResult['combined']['rateUnavailable'] {
    const all = [
        ...result.combined.rateUnavailable,
        ...result.unattributed.rateUnavailable,
        ...result.holdings.flatMap((h) => h.rateUnavailable),
    ];
    const seen = new Set<string>();
    return all.filter((m) => {
        const key = `${m.fromCurrency}\u0000${m.toCurrency}\u0000${m.date}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}

/** Whether a period-end series has no point at all: a range that opens after today. */
export const hasNoDates = (result: HoldingsPerformanceResult): boolean => result.series.dates.length === 0;

/** The footnote's first lines: what the report measures, and how it differs from Returns. */
export const HOLDINGS_ONLY_FOOTNOTE = 'Holdings only: each holding’s price change and income, with no brokerage cash and no income or fees '
    + 'that belong to no holding. The combined line therefore differs from the Returns report’s line for the same accounts.';

export const COMPOUND_FOOTNOTE = 'Income and price both compound: income counts as reinvested at that day’s close, '
    + 'and a purchase or sale is measured at the day’s valuation price, not the price paid, '
    + 'so a row measures the holding, not the trade. A holding is measured only while it is held; '
    + 'a year’s rate is given once at least a year was covered.';

/**
 * The footnote about the benchmark: it starts from 0% on the same day as the combined
 * line, and, when its closes are in another currency, says they are converted. A symbol
 * the ledger no longer holds is said to be so (ADR-0114 D1).
 */
export function benchmarkFootnote(benchmark: ReturnsBenchmark | null, currency: string): string | null {
    if (benchmark === null) return null;
    if (!drawableBenchmark(benchmark)) return removedSentence(benchmark.symbol, 'no benchmark is drawn and there is no column').trimStart();
    const label = benchmarkLabel(benchmark.name, benchmark.symbol);
    return `The benchmark, ${label}, is a total return (the fund’s dividend-adjusted close), `
        + 'and starts from 0% on the same day as the combined line. Beside a holding it is measured over the days that holding was held.'
        + convertedSentence(benchmark, [currency]);
}

/**
 * A reason as the file's Note says it: a sentence. Under a year is said for what it holds
 * back, the yearly rate, since the return over the days held is in place.
 */
function noteReason(reason: ReturnsReason, missing: readonly RateUnavailable[]): string {
    if (reason === 'under_a_year_covered') return 'Under a year covered, so no yearly rate.';
    if (reason === 'rate_unavailable' && missing.length > 0) return rateUnavailableTitle(missing);
    return holdingReasonSentence(reason);
}

/** Why a holding's row is blank in a spreadsheet's cell, in words. */
function noteOf(row: HoldingPerformanceRow, benchmark: ReturnsBenchmark | null): string {
    const parts: string[] = [];
    if (row.soldOn !== null) parts.push(`Sold ${row.soldOn}.`);
    if (row.addedOn !== null) parts.push(`Added ${row.addedOn}.`);
    if (row.pricedAtCost) parts.push('Valued at cost where it had no price.');
    if (row.reason !== null) parts.push(noteReason(row.reason, row.rateUnavailable));
    if (benchmark !== null && row.versusBenchmark === null && row.versusBenchmarkReason !== null) {
        parts.push(reasonSentence(row.versusBenchmarkReason));
    }
    return parts.join(' ');
}

/**
 * The table as CSV: a row per holding in the table's order, then the "All holdings" row.
 * Money in plain digits at the report currency's places, returns and points at the one
 * place the table prints them, shares as the server sent them; a missing rate reads "no
 * rate", any other blank is said in the Note column. Which holdings are ticked for the
 * chart is no part of the file.
 */
export function holdingsPerformanceCsv(result: HoldingsPerformanceResult): string {
    const c = result.currencyCode;
    const bench = drawableBenchmark(result.benchmark) ? result.benchmark : null;
    const money = (amount: number | null, missing: readonly unknown[], sold = false): string =>
        (amount !== null ? formatInvariantAmount(amount, c) : sold ? '' : missing.length > 0 ? NO_RATE_CELL : '');
    const pct = (f: number | null, reason: ReturnsReason | null, missing: readonly unknown[]): string =>
        (f !== null ? fractionCell(f) : reason === 'rate_unavailable' && missing.length > 0 ? NO_RATE_CELL : '');
    const header = [
        'Holding', 'Ticker', 'Shares', 'Value', 'Income', 'Gain', 'Total return (%)', 'A year (%)',
        ...(bench ? [`vs ${bench.symbol} (points)`] : []),
        'Covered from', 'Covered to', 'Covered days', 'Note', 'Currency',
    ].map(csvText);
    const lines: string[][] = [header];
    for (const row of result.holdings) {
        lines.push([
            csvText(row.name),
            csvText(row.ticker ?? ''),
            row.endShares === null ? '' : quantityCell(row.endShares),
            money(row.endValue, row.rateUnavailable, row.soldOn !== null),
            money(row.income, row.rateUnavailable),
            money(row.gain, row.rateUnavailable),
            pct(row.timeWeightedCumulative, row.reason, row.rateUnavailable),
            pct(row.timeWeightedAnnualized, row.reason, row.rateUnavailable),
            ...(bench ? [pct(row.versusBenchmark, row.versusBenchmarkReason, row.rateUnavailable)] : []),
            row.coveredFrom?.slice(0, 10) ?? '',
            row.coveredTo?.slice(0, 10) ?? '',
            row.coveredDays === null ? '' : String(row.coveredDays),
            csvText(noteOf(row, result.benchmark)),
            csvText(c),
        ]);
    }
    const t = result.combined;
    lines.push([
        'All holdings', '', '',
        money(t.endValue, t.rateUnavailable),
        money(t.income, t.rateUnavailable),
        money(t.gain, t.rateUnavailable),
        pct(t.timeWeightedCumulative, t.reason, t.rateUnavailable),
        pct(t.timeWeightedAnnualized, t.reason, t.rateUnavailable),
        ...(bench ? [pct(t.versusBenchmark, t.versusBenchmarkReason, t.rateUnavailable)] : []),
        t.coveredFrom?.slice(0, 10) ?? '',
        t.coveredTo?.slice(0, 10) ?? '',
        t.coveredDays === null ? '' : String(t.coveredDays),
        csvText(t.reason === null ? '' : noteReason(t.reason, t.rateUnavailable)),
        csvText(c),
    ]);
    return csvOf(lines);
}
