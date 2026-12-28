import { useId, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';

import { Bar } from '@/components/chart/Series';
import { AxisLabels, ChartFrame, ValueAxis, VIEWBOX, ZeroRule } from '@/components/chart/ChartFrame';
import { band, extent, ticks, vertical } from '@/components/chart/scale';
import { currencySymbol, formatCurrency } from '@/lib/money';
import { cn } from '@/lib/cn';
import { NO_RATE_LABEL } from '@/lib/conversion';
import type { RateUnavailable } from '@/lib/types';
import type { ReportChartStack, ReportGroupBy, ReportPeriodTotal, ReportRest } from '@/types/report';

import { NoRate } from '../home/Money';
import { OTHER_FILL, RANKED_BG, assignHues, hueFill, otherLabel, shadesOf } from './chartSeries';
import { GroupName } from './GroupName';
import { fullGroupName, groupNameParts, type GroupNameParts } from './groupLabel';
import { DRILL_HINT, drillGroupOf, sameFigure, type DrillGroup, type DrillTarget } from './reportDrill';
import type { ChartRow as PivotRow } from './reportPivot';

/**
 * The report's Chart view (ADR-0104 D4, FU-008 #1).
 *
 * THE SPEC PICKS THE SHAPE. A report with no time bucket is one number per
 * group, which is a ranking; a bucketed one is a group x period matrix, which
 * is a comparison over time. The only genuine choice inside that is stacked vs
 * grouped on the time axis, and that is the only control offered.
 *
 * NEVER A PIE. Every measure here can go negative -- a refund on an expense
 * category, a Net total -- and a share of a whole cannot. A proportional chart
 * over a set containing a negative is not a worse chart, it is a false one.
 * Allocation is the report where a donut IS honest, and it has its own surface.
 *
 * COLOUR ONLY OVER TIME. A bucketed chart needs a key, so each series has a hue
 * of its own (chartSeries.ts) and the legend shows it. A ranking names every
 * bar beside it, so its bars share one neutral fill.
 *
 * THE COLOUR COUNT DOES NOT DECIDE HOW MANY SERIES. "All" draws every group:
 * past nine, a series takes a deeper shade of a hue already used, and past
 * those the colours repeat. A repeat is told apart by naming it: hovering a
 * segment (its tooltip), or hovering or focusing a legend entry, lights that
 * series and dims the rest.
 * Other exists only when the report's own cap folded groups away, with the
 * server's `rest` for its figures. A fold whose figures need a missing rate
 * (ADR-0114 D9) has none, so Other is named, reads "no rate" and is drawn
 * nowhere; the report views withhold the whole chart first in that case.
 *
 * THE TOTALS ARE THE SERVER'S. Each period's total sits above its column (or its
 * cluster), and the range's heads the legend: `periodTotals` and `total`, never
 * the drawn segments added up (ADR-0109 D8).
 *
 * A SEGMENT OPENS ITS TRANSACTIONS when the page passes `onDrill` (a home tile
 * does not): the group in that period, or for Other everything the cut did not
 * draw, which the server works out. The chart is then one stop for the keyboard:
 * Left and Right move between periods, Up and Down between the series in one,
 * Enter opens it. Pointing at or focusing a segment names it, its period and its
 * figure, and says it opens its transactions.
 */

const { width: VB_W, height: VB_H } = VIEWBOX;

/**
 * Below this a bar is a line, so the series is drawn without being readable.
 * Geometry, not data: it falls out of the viewBox and the slot count, and it
 * would be the same figure on any ledger.
 */
const MIN_BAR_PX = 3;

/** One drawn series: a group, or Other. */
interface Series {
    key: string;
    /**
     * The name as drawn: a subcategory under its whole path. A chart is flat and
     * its parents are never drawn beside it, so nothing else names them.
     */
    parts: GroupNameParts;
    /** The whole name as one string, for a tooltip and the accessible text. */
    label: string;
    byPeriod: ReadonlyMap<string, number>;
    /**
     * Null for an Other with no figures: one of them needs a missing rate
     * (ADR-0114 D9), so it gets no bar and its figure reads "no rate".
     */
    total: number | null;
    /** The missing rates a null `total` needed, named on its hover. */
    rateUnavailable?: readonly RateUnavailable[];
    /** The fill class over time. A ranking draws every bar in one neutral. */
    fill: string;
    /** What its segments open: the group, or Other's rest. Null for a group no drill can name. */
    drill: DrillGroup | null;
}

type FiguredSeries = Series & { total: number };

const hasFigure = (s: Series): s is FiguredSeries => s.total !== null;

/** Other's key. Group keys are ids or prefixed names, so none can collide. */
const OTHER_KEY = 'rest:';

/**
 * Axis labels, short. `formatCurrency` is right for a row and wrong for an
 * axis: four gridlines of five-figure amounts with cents are more digits than chart.
 *
 * Abbreviation is chosen from the STEP, not from each value. Rounding every
 * value to the nearest thousand on its own printed two ticks half a thousand
 * apart as the same abbreviated label — an axis with two rules carrying the same number, which is worse than
 * a long label because it reads as correct. The unit may only hide digits the
 * step does not use, so two ticks can never collapse onto one label.
 *
 * The symbol is the ledger's currency's, as the table's figures are.
 */
export function axisMoneyFor(tickValues: readonly number[], currency: string): (v: number) => string {
    const symbol = currencySymbol(currency);
    const step = tickValues.length > 1
        ? Math.abs(tickValues[1]! - tickValues[0]!)
        : 1;
    const largest = Math.max(...tickValues.map(Math.abs), 0);

    // ONE unit for the whole axis, picked from its largest value. Choosing per
    // value would put a whole-dollar label next to a k label, which reads as two scales.
    let unit = largest >= 1_000_000 ? 1_000_000 : largest >= 1_000 ? 1_000 : 1;
    // ...then dropped until the step fits in one decimal of it. `ticks` only
    // ever steps by 1, 2 or 5 times a power of ten, so at a tenth of the unit
    // or coarser every tick lands exactly on a tenth — no tick is rounded into
    // its neighbour, and none needs a second decimal to escape one.
    while (unit > 1 && step < unit / 10) unit /= 1_000;

    const suffix = unit === 1_000_000 ? 'M' : unit === 1_000 ? 'k' : '';
    const decimals = step / unit >= 1 ? 0 : 1;

    return (v) => {
        // Zero takes no suffix: a zero followed by k is a unit on a value that has none.
        if (v === 0) return `${symbol}0`;
        const scaled = Math.abs(v) / unit;
        const text = decimals === 0
            ? String(Math.round(scaled))
            // Trailing ".0" is noise once the neighbours are distinct anyway.
            : scaled.toFixed(1).replace(/\.0$/, '');
        return `${v < 0 ? '-' : ''}${symbol}${text}${suffix}`;
    };
}

/**
 * Only the rows a reader would compare. A roll-up parent and its own children
 * are the same money counted twice, and drawing both makes the parent look
 * like a peer at twice its true share.
 */
function leavesOf(rows: readonly PivotRow[]): PivotRow[] {
    const parents = new Set(rows.map((r) => r.parentId).filter((p): p is string => p !== null));
    return rows.filter((r) => !parents.has(r.key));
}

const byMagnitude = (a: PivotRow, b: PivotRow) => Math.abs(b.total) - Math.abs(a.total);

/**
 * The rows drawn, largest first. When the request carried `topN` the server
 * says which. Without that mark, the leaves.
 */
function drawnOf(rows: readonly PivotRow[]): PivotRow[] {
    const marked = rows.some((r) => r.drawn !== undefined);
    const drawn = marked ? rows.filter((r) => r.drawn === true) : leavesOf(rows);
    return drawn.sort(byMagnitude);
}

function seriesOf(
    rows: readonly PivotRow[],
    groupBy: ReportGroupBy,
    rest: ReportRest | null,
    systemIds: ReadonlySet<string>,
    groupDrill?: (row: PivotRow) => DrillGroup | null,
): Series[] {
    const drawn = drawnOf(rows);
    const identities = drawn.map((r) => ({
        key: r.key,
        groupId: r.groupId,
        name: r.name,
        isSystemCategory: r.groupId !== null && systemIds.has(r.groupId),
    }));
    const hues = assignHues(identities, groupBy);
    const shades = shadesOf(identities, hues);
    // Labelled as the table names the group; the colour rule above reads the
    // stored name, which is what a chip's name pattern matches.
    const series: Series[] = drawn.map((r) => {
        const parts = groupNameParts(groupBy, r.name, r.path);
        return {
            key: r.key,
            parts,
            label: fullGroupName(parts),
            byPeriod: r.byPeriod,
            total: r.total,
            fill: hueFill(hues.get(r.key)!, shades.get(r.key)),
            drill: groupDrill ? groupDrill(r) : drillGroupOf(r, groupBy),
        };
    });

    // The fold, as the server figured it. Its amounts are never the browser's
    // sum of rows: top-N did not send the rows it cut.
    if (rest && rest.count > 0) {
        const parts = otherLabel(rest, groupBy);
        series.push({
            key: OTHER_KEY,
            parts,
            label: fullGroupName(parts),
            ...restFigures(rest),
            fill: OTHER_FILL,
            drill: { by: 'rest' },
        });
    }
    return series;
}

/** A segment's, or a ranked bar's, figure as the drill opens it. */
function targetOf(s: Series, period: string | null, amount: number, currency: string): DrillTarget {
    return { group: s.drill!, name: s.parts, period, window: 'current', amount, currencyCode: currency };
}

/**
 * Hides a period's total while its column is narrower than the figure and a
 * character's gap: `ch` in a container query is the column's own font's, which is
 * the totals' (the axis labels thin the same way, axisLabels.ts). Written out in
 * full because Tailwind reads class names off the source; past the last, the last.
 */
const HIDE_TOTAL_BELOW = [
    '@max-[3ch]/total:hidden', '@max-[4ch]/total:hidden', '@max-[5ch]/total:hidden', '@max-[6ch]/total:hidden',
    '@max-[7ch]/total:hidden', '@max-[8ch]/total:hidden', '@max-[9ch]/total:hidden', '@max-[10ch]/total:hidden',
    '@max-[11ch]/total:hidden', '@max-[12ch]/total:hidden', '@max-[13ch]/total:hidden', '@max-[14ch]/total:hidden',
    '@max-[15ch]/total:hidden', '@max-[16ch]/total:hidden', '@max-[17ch]/total:hidden', '@max-[18ch]/total:hidden',
    '@max-[19ch]/total:hidden', '@max-[20ch]/total:hidden', '@max-[21ch]/total:hidden',
] as const;

/** The class that hides a total of `length` characters, as HIDE_TOTAL_BELOW. */
function hideTotalBelow(length: number): string {
    return HIDE_TOTAL_BELOW[Math.min(Math.max(length - 2, 0), HIDE_TOTAL_BELOW.length - 1)]!;
}

/**
 * The rest's figures, or none when one of them needs a missing rate: its bar is
 * then not drawn, as a partial sum is no figure (ADR-0114 D9).
 */
function restFigures(rest: ReportRest): Pick<Series, 'byPeriod' | 'total' | 'rateUnavailable'> {
    const byPeriod = rest.byPeriod ?? [];
    if (rest.total === null || byPeriod.some((p) => p.amount === null)) {
        return {
            byPeriod: new Map(),
            total: null,
            rateUnavailable: [...(rest.rateUnavailable ?? []), ...byPeriod.flatMap((p) => p.rateUnavailable ?? [])],
        };
    }
    return { byPeriod: new Map(byPeriod.map((p) => [p.period, p.amount!])), total: rest.total };
}

const NO_SYSTEM_IDS: ReadonlySet<string> = new Set();

export function ReportChart({
    rows, periods, bucketed, stack = 'stacked', currency, groupBy,
    rest = null, systemCategoryIds = NO_SYSTEM_IDS, fit = false,
    periodTotals, total, onDrill, drilled = null, groupDrill, selectedKey, onSelect, afterPlot, legendRuled = false,
}: {
    rows: readonly PivotRow[];
    periods: readonly string[];
    /** True when the spec carries a time bucket. */
    bucketed: boolean;
    stack?: ReportChartStack;
    currency: string;
    /** Category charts colour each category as its chip; the rest by rank. */
    groupBy: ReportGroupBy;
    /** What top-N did not keep. Present only when the request carried `topN`. */
    rest?: ReportRest | null;
    /** The ledger's Uncategorized, whose own colour is the neutral one. */
    systemCategoryIds?: ReadonlySet<string>;
    /**
     * Draw inside a box of fixed height (a home report tile) rather than at the
     * chart's own minimum: the plot takes what the axis and the legend leave, and
     * the legend scrolls past two lines, so chart and legend share the height.
     */
    fit?: boolean;
    /** The server's total of each period, drawn above its column or cluster. */
    periodTotals?: readonly ReportPeriodTotal[];
    /** The server's total for the range, heading the legend. */
    total?: number | null;
    /** Opens a segment's transactions. Absent, the segments are marks only. */
    onDrill?: (target: DrillTarget) => void;
    /** The figure whose transactions are open, outlined while they are. */
    drilled?: DrillTarget | null;
    /**
     * What a series' segments open, for a report whose groups are not the
     * aggregation's (Investment income's "(no security)" group, which has no id,
     * ADR-0118). Absent, the group-by's own rule (drillGroupOf).
     */
    groupDrill?: (row: PivotRow) => DrillGroup | null;
    /**
     * Selection by touch (ADR-0135): the segment selected, by its key (an over-time bar's
     * `${period}_${series.key}`, a ranked row's series key). Both this and `onSelect` absent,
     * the chart is exactly the pointer's: hover lights and hints, a press opens.
     */
    selectedKey?: string | null;
    /**
     * Present, a press SELECTS the segment (`onSelect(key, target)`) and a press on the one
     * already selected opens it (`onDrill`). Hover no longer lights, hints or dims: a touch
     * has no hover to take its place, the selection is what reads as lit.
     */
    onSelect?: (key: string | null, target: DrillTarget | null) => void;
    /**
     * Phone: what is drawn between the plot with its axis labels and the legend (the selection line, ADR-0135);
     * a ranked list has no legend, so it is drawn after the list. Absent, the chart is the desktop's.
     */
    afterPlot?: ReactNode;
    /**
     * Phone, with `onSelect`: the key as ruled rows, the Total the first of them and a rule under each row.
     * Absent, the key is the plain column of rows under a Total line. Ignored without `onSelect`.
     */
    legendRuled?: boolean;
}) {
    if (rows.length === 0) return null;
    const series = seriesOf(rows, groupBy, rest, systemCategoryIds, groupDrill);
    const touch: TouchSelection | undefined = onSelect === undefined
        ? undefined
        : { selectedKey: selectedKey ?? null, onSelect, legendRuled };
    return bucketed && periods.length > 0
        ? (
            <OverTime
                series={series} periods={periods} stack={stack} currency={currency} fit={fit}
                periodTotals={periodTotals} total={total} onDrill={onDrill} drilled={drilled} touch={touch}
                afterPlot={afterPlot}
            />
        )
        : (
            <>
                <Ranked series={series} currency={currency} onDrill={onDrill} drilled={drilled} touch={touch} />
                {afterPlot}
            </>
        );
}

/** The chart's selection by touch: what is selected, and the way to select. */
interface TouchSelection {
    selectedKey: string | null;
    onSelect: (key: string | null, target: DrillTarget | null) => void;
    /** The key is drawn as ruled rows. */
    legendRuled: boolean;
}

/**
 * What a press on a segment does: with a touch selection, select it, or open it when it is
 * the one selected; without, open it.
 */
function pressOf(
    touch: TouchSelection | undefined,
    onDrill: ((target: DrillTarget) => void) | undefined,
    key: string,
    target: DrillTarget,
): () => void {
    return () => {
        if (touch === undefined) onDrill!(target);
        else if (touch.selectedKey === key && onDrill !== undefined) onDrill(target);
        else touch.onSelect(key, target);
    };
}

/**
 * One row per group, largest first -- HTML, not SVG, and deliberately.
 *
 * A ranked list is a table with a magnitude column; it has no coordinate space
 * worth having. Drawn in the shared viewBox the category NAMES would be
 * stretched by `preserveAspectRatio="none"`, which is exactly why the kit's
 * labels and rules are HTML overlays already. As rows, each name sits beside
 * its own bar and the legend disappears -- and a legend of a dozen colour
 * swatches to match up is the same unreadable forest as a dozen hairline bars,
 * moved below the chart.
 *
 * It also matches the TABLE, which lists groups down the left. The vertical
 * version claimed to do that and had it backwards.
 *
 * ONE FILL. With the name beside each bar a colour carries nothing, and a
 * ranking in nine hues reads as nine kinds of thing. Other is the last row;
 * one with no figures has no bar, and its figure reads "no rate".
 *
 * With `onDrill` each row with a figure opens its transactions over the whole
 * range: one stop for the keyboard, Up and Down between rows, Enter to open.
 */
function Ranked({
    series: ranked, currency, onDrill, drilled, touch,
}: {
    series: readonly Series[];
    currency: string;
    onDrill?: (target: DrillTarget) => void;
    drilled: DrillTarget | null;
    touch?: TouchSelection;
}) {
    const hintId = useId();
    const listRef = useRef<HTMLDivElement>(null);
    const [active, setActive] = useState<number | null>(null);
    const [hovered, setHovered] = useState<number | null>(null);
    const [focused, setFocused] = useState<number | null>(null);
    const hinted = touch === undefined ? hovered ?? focused : null;
    const opens = (r: Series): r is FiguredSeries =>
        (onDrill !== undefined || touch !== undefined) && hasFigure(r) && r.drill !== null;
    const openable = ranked.flatMap((r, i) => (opens(r) ? [i] : []));
    const stop = active !== null && openable.includes(active) ? active : openable[0] ?? null;
    const onRowKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
        const at = openable.indexOf(i);
        const next = e.key === 'ArrowDown' ? openable[at + 1]
            : e.key === 'ArrowUp' ? openable[at - 1]
                : e.key === 'Home' ? openable[0]
                    : e.key === 'End' ? openable[openable.length - 1]
                        : null;
        if (next === null) return;
        e.preventDefault();
        if (next === undefined) return;
        setActive(next);
        listRef.current?.querySelector<HTMLButtonElement>(`[data-ranked-index="${next}"]`)?.focus();
    };

    const figured = ranked.filter(hasFigure);
    const widest = Math.max(...figured.map((r) => Math.abs(r.total)), 1);
    const anyNegative = figured.some((r) => r.total < 0);

    // With negatives the track splits at the middle so bars run both ways;
    // without, the whole track is positive and nothing is spent on an empty
    // left half.
    const half = anyNegative ? 50 : 100;
    const widthPct = (v: number) => (Math.abs(v) / widest) * half;

    // The figures are monospace, so their widest is a count of characters: every
    // row's figure column is that wide, aligned, and never cut. At a narrow width
    // the NAME gives way (it truncates, its full text in the title) and the bar
    // keeps a floor, so no bar is squeezed to nothing and no figure is clipped.
    const figureText = (r: Series) => (hasFigure(r) ? formatCurrency(r.total, currency) : NO_RATE_LABEL);
    const figureChars = Math.max(...ranked.map((r) => figureText(r).length), 1);

    return (
        <div
            ref={listRef}
            className="flex h-full min-h-0 flex-col gap-1 overflow-y-auto pr-2"
            role="list"
            aria-label={summarize(figured, currency)}
        >
            {ranked.map((r, i) => {
                const track = hasFigure(r) ? (
                    <span
                        className={cn(
                            'relative h-control-20px min-w-fixed-48px rounded bg-surface-muted',
                            touch !== undefined ? 'w-full' : 'flex-1',
                        )}
                        data-ranked-track
                    >
                        {anyNegative ? (
                            <span
                                aria-hidden
                                className="absolute inset-y-0 left-1/2 w-px bg-border-strong"
                            />
                        ) : null}
                        <span
                            aria-hidden
                            className={cn('absolute inset-y-0.5 rounded-sm', RANKED_BG)}
                            style={r.total < 0
                                ? { right: '50%', width: `${widthPct(r.total)}%` }
                                : { left: anyNegative ? '50%' : '0', width: `${widthPct(r.total)}%` }}
                        />
                    </span>
                ) : null;
                // A touch row is two lines: the name and its figure, then the bar the row's whole
                // width, so neither a long name nor a long figure squeezes the other.
                const row = touch !== undefined ? (
                    <span className="flex min-w-0 flex-1 flex-col justify-center gap-1 py-1.5">
                        <span className="flex min-w-0 items-baseline justify-between gap-3">
                            <span className="flex min-w-0 text-text" data-ranked-name>
                                <GroupName parts={r.parts} />
                            </span>
                            <span className="shrink-0 whitespace-nowrap text-right font-mono tabular-nums text-text-muted" data-ranked-figure>
                                {hasFigure(r)
                                    ? formatCurrency(r.total, currency)
                                    : <NoRate missing={r.rateUnavailable ?? []} />}
                            </span>
                        </span>
                        {track}
                    </span>
                ) : (
                    <>
                        <span className="flex min-w-0 shrink basis-fixed-160px text-text" data-ranked-name>
                            <GroupName parts={r.parts} />
                        </span>
                        {track !== null ? track : (
                            // No track either: an empty one reads as a bar of zero.
                            <span aria-hidden className="h-control-20px min-w-fixed-48px flex-1" />
                        )}
                        <span
                            className="shrink-0 whitespace-nowrap text-right font-mono tabular-nums text-text-muted"
                            style={{ width: `${figureChars}ch` }}
                            data-ranked-figure
                        >
                            {hasFigure(r)
                                ? formatCurrency(r.total, currency)
                                : <NoRate missing={r.rateUnavailable ?? []} />}
                        </span>
                    </>
                );
                const text = touch !== undefined ? 'text-base' : 'text-xs';
                if (!opens(r)) {
                    return <div key={r.key} role="listitem" className={cn('flex min-w-0 items-center gap-3', text)}>{row}</div>;
                }
                const t = targetOf(r, null, r.total, currency);
                const picked = touch !== undefined && touch.selectedKey === r.key;
                return (
                    <div key={r.key} role="listitem" className={cn('relative flex min-w-0', text)}>
                        <button
                            type="button"
                            data-ranked-index={i}
                            tabIndex={stop === i ? 0 : -1}
                            aria-describedby={hinted === i ? hintId : undefined}
                            aria-current={sameFigure(drilled, t) ? 'true' : undefined}
                            className={cn(
                                'flex min-w-0 flex-1 items-center gap-3 rounded-sm text-left',
                                'hover:outline-2 hover:-outline-offset-2 hover:outline-accent',
                                'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent',
                                (sameFigure(drilled, t) || picked) && 'outline-2 -outline-offset-2 outline-accent',
                                touch !== undefined && 'min-h-control-44px px-2',
                            )}
                            aria-pressed={touch !== undefined ? picked : undefined}
                            onClick={pressOf(touch, onDrill, r.key, t)}
                            onKeyDown={(e) => onRowKey(e, i)}
                            onFocus={() => { setActive(i); setFocused(i); }}
                            onBlur={() => setFocused((f) => (f === i ? null : f))}
                            onMouseEnter={touch === undefined ? () => setHovered(i) : undefined}
                            onMouseLeave={touch === undefined ? () => setHovered((h) => (h === i ? null : h)) : undefined}
                        >
                            {row}
                        </button>
                        {hinted === i ? <DrillHint id={hintId} className="top-full right-0 mt-0.5" /> : null}
                    </div>
                );
            })}
        </div>
    );
}

/**
 * The hint a figure that opens its transactions shows while pointed at or focused:
 * what it is, when that is not beside it, and that it opens its transactions.
 */
function DrillHint({
    id, className, style, children,
}: { id: string; className?: string; style?: CSSProperties; children?: ReactNode }) {
    return (
        <span
            id={id}
            role="tooltip"
            className={cn(
                'pointer-events-none absolute z-30 whitespace-nowrap rounded border border-border bg-surface px-1.5 py-0.5 text-[0.6875rem] leading-[1rem] shadow-sm',
                className,
            )}
            style={style}
        >
            {children}
            <span className="block text-text-muted">{DRILL_HINT}</span>
        </span>
    );
}

/**
 * One cluster per period. Stacked by default, grouped on request.
 *
 * STACKING IS SIGN-SEPARATED: positives accumulate upward from zero, negatives
 * downward. "One negative value in a stack puts a segment below the segment it
 * is meant to sit on" is true of a single running total and false of two: each
 * column reads as gross one way above the line and gross the other below, which
 * is what a cash-flow column means anyway.
 *
 * Stacked is the default because it is what this shape is usually asked -- what
 * did this period come to, and of what -- and because it carries far more
 * series legibly: twelve columns against a hundred and forty-four hairlines.
 * Grouped answers a different question, how one series moved, and is clearer
 * at two or three, which is why it stays available rather than being decided
 * for the reader.
 */
/** One drawn segment: a series in a period, where it is drawn. */
interface Segment {
    /** `period index:series index`, its `data-segment`. */
    id: string;
    pi: number;
    si: number;
    series: FiguredSeries;
    period: string;
    value: number;
    x: number;
    width: number;
    /** The segment's two ends, in viewBox units. */
    y0: number;
    y1: number;
}

function OverTime({
    // Largest first, Other last: on top of each stack, and the first a grouped
    // cluster drops when it runs out of width.
    series: ranked, periods, stack, currency, fit, periodTotals, total, onDrill, drilled, touch, afterPlot,
}: {
    series: readonly Series[];
    periods: readonly string[];
    stack: ReportChartStack;
    currency: string;
    fit: boolean;
    periodTotals?: readonly ReportPeriodTotal[];
    total?: number | null;
    onDrill?: (target: DrillTarget) => void;
    drilled: DrillTarget | null;
    touch?: TouchSelection;
    afterPlot?: ReactNode;
}) {
    const valueAt = (r: Series, p: string) => r.byPeriod.get(p) ?? 0;

    // The series under the pointer, from a segment or a legend entry, or the one
    // whose legend entry has focus. The rest dim, so a colour another series
    // shares stops being ambiguous.
    const [lit, setLit] = useState<string | null>(null);
    // With a touch selection the SELECTED segment is outlined (its control's `selected`) and the
    // others keep their full colour: a series' hue is what the key beside the chart names, and a
    // fade would hide it on every segment but one.
    const picked = touch?.selectedKey ?? null;
    const fillOf = (r: Series) => (touch === undefined
        ? cn(r.fill, lit !== null && lit !== r.key && 'opacity-25')
        : r.fill);
    const titleOf = (r: Series, p: string) => `${r.label} · ${p} · ${formatCurrency(valueAt(r, p), currency)}`;
    // The segment under the pointer and the one with focus, which the hint names;
    // and the one the keyboard reaches the chart on.
    const [pointed, setPointed] = useState<string | null>(null);
    const [focused, setFocused] = useState<string | null>(null);
    const [active, setActive] = useState<string | null>(null);

    // An Other with no figures draws nothing; the legend still names it.
    const figured = ranked.filter(hasFigure);
    const unfigured = ranked.filter((r) => !hasFigure(r));

    // Grouped has to fit every series into one period's slot; stacked needs
    // only one column per period, so the legibility cap applies to grouped
    // alone.
    const perPeriod = VB_W / Math.max(periods.length, 1);
    const visible = stack === 'grouped'
        ? figured.slice(0, Math.max(1, Math.floor(perPeriod / MIN_BAR_PX)))
        : figured;

    // The domain differs by mode: grouped needs the largest SINGLE value,
    // stacked the largest COLUMN -- and a column's two halves accumulate
    // separately, so a period with both reaches further each way.
    const domainValues = stack === 'grouped'
        ? visible.flatMap((r) => periods.map((p) => valueAt(r, p)))
        : periods.flatMap((p) => {
            let up = 0;
            let down = 0;
            for (const r of visible) {
                const v = valueAt(r, p);
                if (v >= 0) up += v; else down += v;
            }
            return [up, down];
        });

    const domain = extent(domainValues);
    const y = vertical(domain, VB_H);
    const zero = y(0);

    const clusters = band(periods.length, VB_W);
    const inner = band(Math.max(visible.length, 1), clusters.width * 0.8);

    const tickValues = ticks(domain, 4);

    // Every segment, placed. Grouped: a bar per series per period, each from zero.
    // Stacked: two running totals, so a refund grows the column DOWNWARD instead
    // of eating into the segment above it; a zero takes no room in a stack.
    const segments: Segment[] = [];
    periods.forEach((p, pi) => {
        if (stack === 'grouped') {
            const left = clusters.center(pi) - clusters.width * 0.4;
            visible.forEach((r, si) => segments.push({
                id: `${pi}:${si}`, pi, si, series: r, period: p, value: valueAt(r, p),
                x: left + inner.center(si) - inner.width * 0.4, width: inner.width * 0.8,
                y0: zero, y1: y(valueAt(r, p)),
            }));
            return;
        }
        let up = 0;
        let down = 0;
        const width = clusters.width * 0.7;
        const x = clusters.center(pi) - width / 2;
        visible.forEach((r, si) => {
            const v = valueAt(r, p);
            if (v === 0) return;
            const from = v >= 0 ? up : down;
            const to = from + v;
            if (v >= 0) up = to; else down = to;
            segments.push({ id: `${pi}:${si}`, pi, si, series: r, period: p, value: v, x, width, y0: y(from), y1: y(to) });
        });
    });

    // The segments that open their transactions, and the one Tab reaches. A
    // grouped hairline where a series has no figure in a period has none to open.
    const opens = (s: Segment) =>
        (onDrill !== undefined || touch !== undefined) && s.series.drill !== null && s.series.byPeriod.has(s.period);
    const openable = segments.filter(opens);
    const stop = openable.find((s) => s.id === active)?.id ?? openable[0]?.id ?? null;
    const onSegmentKey = (from: Segment, e: KeyboardEvent<SVGRectElement>) => {
        const nearest = (candidates: Segment[], by: (s: Segment) => number) =>
            candidates.sort((a, b) => by(a) - by(b))[0];
        const series = openable.filter((s) => s.si === from.si);
        const column = openable.filter((s) => s.pi === from.pi);
        let next: Segment | undefined;
        switch (e.key) {
            case 'ArrowRight': next = nearest(series.filter((s) => s.pi > from.pi), (s) => s.pi); break;
            case 'ArrowLeft': next = nearest(series.filter((s) => s.pi < from.pi), (s) => -s.pi); break;
            case 'ArrowUp': next = nearest(column.filter((s) => s.si > from.si), (s) => s.si); break;
            case 'ArrowDown': next = nearest(column.filter((s) => s.si < from.si), (s) => -s.si); break;
            case 'Home': next = nearest(series, (s) => s.pi); break;
            case 'End': next = nearest(series, (s) => -s.pi); break;
            default: return;
        }
        // Every arrow is the chart's while a segment has focus: none scrolls the page.
        e.preventDefault();
        if (next === undefined) return;
        setActive(next.id);
        e.currentTarget.ownerSVGElement?.querySelector<SVGRectElement>(`[data-segment="${next.id}"]`)?.focus();
    };
    const targetAt = (s: Segment) => targetOf(s.series, s.period, s.value, currency);

    // Where each column's total sits: above its highest segment, or on zero when
    // nothing in it rises above the line.
    const tops = periods.map((_, pi) => Math.min(zero, ...segments.filter((s) => s.pi === pi).map((s) => Math.min(s.y0, s.y1))));
    const totalOf = new Map((periodTotals ?? []).map((t) => [t.period, t.amount]));

    // The hint, beside the segment pointed at or focused, on the side with room.
    const hinted = onDrill && touch === undefined ? segments.find((s) => s.id === (pointed ?? focused)) : undefined;
    const hintId = useId();
    const hint = hinted ? (() => {
        const right = ((hinted.x + hinted.width) / VB_W) * 100;
        const left = (hinted.x / VB_W) * 100;
        const top = `${(Math.min(hinted.y0, hinted.y1) / VB_H) * 100}%`;
        return (
            <DrillHint
                id={hintId}
                // Past three quarters of the width it would run off the plot, so it
                // sits on the segment's left instead.
                style={right > 75
                    ? { right: `calc(${100 - left}% + 4px)`, top }
                    : { left: `calc(${right}% + 4px)`, top }}
            >
                <span className="block text-text">
                    {hinted.series.label} · {hinted.period} · <span className="font-mono tabular-nums">{formatCurrency(hinted.value, currency)}</span>
                </span>
            </DrillHint>
        );
    })() : null;

    return (
        <figure className="m-0 flex h-full min-h-0 flex-col">
            <ChartFrame
                // In a tile the plot takes what the axis and the legend leave,
                // and never less than a readable floor; the legend gives way
                // below that (Legend).
                heightClass={fit ? 'min-h-fixed-64px flex-1' : 'min-h-fixed-176px flex-1'}
                ariaLabel={summarize(visible, currency)}
                gutter
                interactive={openable.length > 0}
                // The gridlines beneath the bars, which cover them; zero over
                // them, the line a sign is read against.
                underlay={
                    <ValueAxis
                        tickValues={tickValues}
                        toPercent={(v) => (y(v) / VB_H) * 100}
                        format={axisMoneyFor(tickValues, currency)}
                        zeroRule={false}
                    />
                }
                overlay={
                    <>
                        <ZeroRule atPercent={(zero / VB_H) * 100} />
                        {periodTotals ? (
                            // One column per period, the plot's own bands, so a total
                            // sits over its column at any width; each column is a
                            // container, and a total wider than its column is not drawn.
                            <div
                                aria-hidden
                                data-period-totals
                                className="pointer-events-none absolute inset-0 grid"
                                style={{ gridTemplateColumns: `repeat(${periods.length}, minmax(0, 1fr))` }}
                            >
                                {periods.map((p, pi) => {
                                    const amount = totalOf.get(p);
                                    if (amount === undefined || amount === null) return <span key={p} />;
                                    const text = formatCurrency(amount, currency);
                                    return (
                                        <span key={p} className="@container/total relative font-mono text-[0.6875rem]">
                                            <span
                                                data-period-total={p}
                                                className={cn(
                                                    'absolute left-1/2 -translate-x-1/2 -translate-y-full whitespace-nowrap pb-0.5 leading-[1rem] tabular-nums text-text',
                                                    hideTotalBelow(text.length),
                                                )}
                                                style={{ top: `${(tops[pi]! / VB_H) * 100}%` }}
                                            >
                                                {text}
                                            </span>
                                        </span>
                                    );
                                })}
                            </div>
                        ) : null}
                        {hint}
                    </>
                }
            >
                {segments.map((s) => (
                    <Bar
                        key={`${s.period}_${s.series.key}`}
                        x={s.x}
                        width={s.width}
                        baselineY={s.y0}
                        valueY={s.y1}
                        className={fillOf(s.series)}
                        title={titleOf(s.series, s.period)}
                        onHover={touch === undefined ? (over) => {
                            setLit(over ? s.series.key : null);
                            setPointed(over ? s.id : null);
                        } : undefined}
                        control={opens(s) ? {
                            label: titleOf(s.series, s.period),
                            onSelect: pressOf(touch, onDrill, `${s.period}_${s.series.key}`, targetAt(s)),
                            tabIndex: s.id === stop ? 0 : -1,
                            selected: sameFigure(drilled, targetAt(s)) || picked === `${s.period}_${s.series.key}`,
                            onFocusChange: (on) => {
                                if (touch === undefined) {
                                    setLit(on ? s.series.key : null);
                                    setFocused(on ? s.id : null);
                                }
                                if (on) setActive(s.id);
                            },
                            onKeyDown: (e) => onSegmentKey(s, e),
                            segment: s.id,
                        } : undefined}
                    />
                ))}
            </ChartFrame>
            <AxisLabels labels={periods} gutter />
            {afterPlot}
            <Legend
                rows={visible}
                unfigured={unfigured}
                dropped={figured.length - visible.length}
                currency={currency}
                fit={fit}
                lit={lit}
                onLit={touch === undefined ? setLit : undefined}
                total={total}
                touch={touch !== undefined}
                ruled={touch?.legendRuled === true}
            />
        </figure>
    );
}

/**
 * The key, and the honest note about anything not drawn. A cap that is not
 * stated reads as "this is everything", which is the one thing a report must
 * never imply. An Other with no figures is listed with no swatch, because no
 * bar carries its colour, and its figure reads "no rate".
 *
 * TWO PARTS. The series, which may scroll; and what is not drawn one by one
 * (Other, a fold with no figures, the series too narrow to draw), on a line of
 * its own that never scrolls out of sight. In a tile (`fit`) the series take
 * their whole lines and the plot gives way, down to its floor; only past that
 * do they scroll, inside their own box.
 */
function Legend({
    rows, unfigured, dropped, currency, fit, lit, onLit, total, touch = false, ruled = false,
}: {
    rows: readonly FiguredSeries[];
    unfigured: readonly Series[];
    dropped: number;
    currency: string;
    fit: boolean;
    /** The series lit by the pointer or by focus, if any, and the way to light one. */
    lit: string | null;
    onLit?: (key: string | null) => void;
    /** The server's total for the range, on a line of its own above the series. */
    total?: number | null;
    /** A touch chart: its key is read, not pointed at, so it lights nothing and is set at 13px. */
    touch?: boolean;
    /** A touch key drawn as ruled rows: the Total the first, a rule under each row (`legendRuled`). */
    ruled?: boolean;
}) {
    const entry = (r: FiguredSeries) => (
        <LegendEntry
            key={r.key}
            dim={lit !== null && lit !== r.key}
            onLit={onLit ? (on) => onLit(on ? r.key : null) : undefined}
            className={touch ? cn('w-full flex-nowrap justify-between', ruled && RULED_ROW) : undefined}
        >
            <span className="inline-flex min-w-0 max-w-full items-center gap-1">
                <LegendChip fill={r.fill} />
                <GroupName parts={r.parts} />
            </span>
            <span className="font-mono tabular-nums text-text-subtle">
                {formatCurrency(r.total, currency)}
            </span>
        </LegendEntry>
    );
    const drawn = rows.filter((r) => r.key !== OTHER_KEY);
    const other = rows.filter((r) => r.key === OTHER_KEY);
    const folded = other.length > 0 || unfigured.length > 0 || dropped > 0;
    const series = drawn.length > 0 ? (
        <div
            data-legend-series
            className={cn(
                touch
                    // A touch key is a column of whole-width rows, the name at the left and its figure at the right:
                    // 32px apart, or ruled rows that are each their own height.
                    ? cn('flex flex-col', ruled ? '[&>*:last-child]:border-b-0' : 'gap-y-4')
                    : cn('flex flex-wrap items-center gap-x-3 gap-y-1 overflow-y-auto', fit ? LEGEND_FIT_HEIGHT : LEGEND_CAPPED_HEIGHT),
            )}
        >
            {drawn.map(entry)}
        </div>
    ) : null;
    return (
        <figcaption className={cn(
            'mt-2 flex flex-col gap-y-1 text-text-muted',
            touch ? 'text-[0.8125rem]' : 'text-[0.6875rem]',
            // A touch key's Total stands apart from the rows under it; a ruled one is rows all the way down.
            touch && (ruled ? 'gap-y-0 border-t border-border/50' : 'gap-y-6'),
            LEGEND_LINE,
            fit && 'min-h-0',
        )}>
            {total !== undefined && total !== null ? (
                ruled ? (
                    // The first ruled row: the name's column (past the swatch) and the figure at the right, both bold.
                    <div data-legend-total className={cn('flex shrink-0 items-center justify-between gap-3 pl-3 font-semibold text-text', RULED_ROW)}>
                        <span>Total</span>
                        <span className="font-mono tabular-nums">{formatCurrency(total, currency)}</span>
                    </div>
                ) : (
                    <div data-legend-total className="flex shrink-0 items-baseline gap-1.5 px-1">
                        <span className="font-semibold text-text">Total</span>
                        <span className="font-mono tabular-nums text-text">{formatCurrency(total, currency)}</span>
                    </div>
                )
            ) : null}
            {/* In a tile the series are laid out in the room the figure leaves them
                (min-h-0), and drawn in the whole lines that room holds. */}
            {fit && series ? <div data-legend-room className="min-h-0">{series}</div> : series}
            {folded ? (
                <div data-legend-fold className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1">
                    {other.map(entry)}
                    {unfigured.map((r) => (
                        <LegendEntry key={r.key}>
                            <span className="inline-flex min-w-0 max-w-full items-center gap-1">
                                <GroupName parts={r.parts} />
                                <span aria-hidden>·</span>
                            </span>
                            <NoRate missing={r.rateUnavailable ?? []} />
                        </LegendEntry>
                    ))}
                    {dropped > 0 ? (
                        <span className="text-text-subtle">
                            +{dropped} more not shown, too narrow to read. Switch to stacked, cap
                            the report with Show, or widen the period.
                        </span>
                    ) : null}
                </div>
            ) : null}
        </figcaption>
    );
}

/**
 * Every legend line is one rem high and the lines are `gap-y-1` (one `--spacing`)
 * apart, so a box of whole lines is a whole number of (1rem + gap) less one gap.
 * The line height is the text's own, which density does not move; the gap is
 * space, which it does.
 */
const LEGEND_LINE = 'leading-[1rem]';
/** A ruled touch key's row: 36px with a rule under it, the Total's and each entry's alike. */
const RULED_ROW = 'min-h-fixed-36px border-b border-border/50';
/*
 * A box of whole lines: the tallest whole number of lines a space holds, as
 * `round(down, space + gap, line + gap) - gap`. The half pixel keeps a space that
 * is exactly whole lines from rounding down a line on a sum that lands a hair under
 * its exact value. Written out in full, twice, because Tailwind reads class names
 * off the source and would never see one assembled at run time.
 */
/**
 * In a tile the series take their whole lines and the plot gives way, down to its
 * floor; past that their box is the whole lines its room holds, so a list that fits
 * never scrolls and one that does not shows no line cut through. Room the box
 * cannot fill with a whole line is left under it, less than a line.
 */
const LEGEND_FIT_HEIGHT = 'max-h-[calc(round(down,100%_+_var(--spacing)_+_0.5px,1rem_+_var(--spacing))_-_var(--spacing))]';
/** On Reports' own page the series box is capped, at the whole lines 96px holds. */
const LEGEND_CAPPED_HEIGHT = 'max-h-[calc(round(down,96px_+_var(--spacing)_+_0.5px,1rem_+_var(--spacing))_-_var(--spacing))]';

/** A series' swatch in a legend: the one shape every report's key uses. */
export function LegendChip({ fill }: { fill: string }) {
    return (
        <svg aria-hidden data-legend-chip width="8" height="8" viewBox="0 0 8 8" className="shrink-0">
            <rect width="8" height="8" rx="1" className={fill} />
        </svg>
    );
}

/**
 * One key entry: its name (with its swatch), and its figure. The two share a line
 * while they fit, and the figure goes to a line of its own when they do not, so an
 * entry never runs past its box: the name truncates only when it does not fit a
 * line by itself. The lines are the legend's, a gap apart. Every report's chart keys
 * its series with it, and lights one by hovering it.
 *
 * AN ENTRY THAT LIGHTS TAKES FOCUS. The pointer is not the only way to tell a
 * repeated colour apart, so an entry with `onLit` is a tab stop, and focusing it
 * lights its series as hovering does; leaving it lets go. An entry that lights
 * nothing is no tab stop, as there is nothing for focus to do there. The ring is
 * inset, as the chart kit's point buttons draw theirs, because the legend scrolls
 * and would clip one drawn outside an entry on its edge.
 */
export function LegendEntry({
    children, dim = false, onLit, className,
}: {
    children: ReactNode;
    /** Classes of the layout the entry sits in (a touch key's whole-width rows). */
    className?: string;
    /** Another series is lit, so this one steps back. */
    dim?: boolean;
    onLit?: (on: boolean) => void;
}) {
    return (
        <span
            data-legend-entry
            className={cn(
                'inline-flex min-w-0 max-w-full flex-wrap items-center gap-x-1 gap-y-1',
                // The padding keeps the inset ring off the swatch and the last digit.
                onLit && 'rounded-sm px-1 py-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent',
                dim && 'opacity-40',
                className,
            )}
            {...(onLit ? {
                tabIndex: 0,
                onMouseEnter: () => onLit(true),
                onMouseLeave: () => onLit(false),
                onFocus: () => onLit(true),
                onBlur: () => onLit(false),
            } : {})}
        >
            {children}
        </span>
    );
}

/** The accessible name: what the picture SHOWS, not what it is. */
function summarize(rows: readonly FiguredSeries[], currency: string): string {
    if (rows.length === 0) return 'No data in this range.';
    const top = rows[0]!;
    return `${rows.length} series. Largest: ${top.label} at ${formatCurrency(top.total, currency)}.`;
}
