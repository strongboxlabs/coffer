import { useEffect, useRef, type ReactNode } from 'react';

import { Checkbox } from '@/components/ui/Checkbox';
import { cn } from '@/lib/cn';
import { formatCurrency, formatShares, formatSignedChange } from '@/lib/money';
import type { RateUnavailable } from '@/lib/types';
import type {
    HoldingPerformanceRow, HoldingsPerformanceCombined, HoldingsPerformanceResult, ReturnsReason,
} from '@/types/report';

import { NoRate } from '../../home/Money';
import { hueColours } from '../lineColours';
import { TouchFrame } from '../phone/PhoneDataTable';
import { TOUCH_FIRST_CELL, TOUCH_FIRST_HEAD, TOUCH_ROW } from '../phone/touchTable';
import { drawableBenchmark, formatFraction, formatRate } from '../returnsModel';
import {
    formatPoints, holdingKey, holdingLabel, plottableIds, reasonTitle,
} from './holdingsPerformanceModel';
import { AT_COST_WORDS, benchmarkColumnWords, COLUMN_WORDS, NO_LINE_WORDS } from './holdingsPerformanceWords';

// The Securities page's look: its header band, its hairline row dividers and its hover.
// A header stays on one line: the figures under it are wider than its words.
// The band is translucent there; a sticky header must hide the rows scrolling under it, so each
// header cell paints the same band over the opaque surface.
const THEAD = 'border-b border-border text-[0.6875rem] uppercase tracking-wider text-text-muted';
const HEAD = 'sticky top-0 z-10 whitespace-nowrap border-b border-border bg-surface bg-linear-to-b from-surface-muted/40 to-surface-muted/40 px-2 py-1 text-right font-medium';
const CELL = 'whitespace-nowrap px-2 py-1 text-right font-mono tabular-nums text-text';
const NIL = 'whitespace-nowrap px-2 py-1 text-right font-mono tabular-nums text-text-subtle';
const TOTAL = 'whitespace-nowrap border-t border-border-strong px-2 py-1 text-right font-mono font-semibold tabular-nums text-text';
const TOTAL_NIL = 'whitespace-nowrap border-t border-border-strong px-2 py-1 text-right font-mono font-semibold tabular-nums text-text-subtle';
const NO_TICKS: ReadonlySet<string> = new Set();
const TAG = 'shrink-0 whitespace-nowrap rounded bg-surface-muted px-1 py-px text-[0.625rem] leading-[1rem] text-text-muted';

/**
 * A tag on a holding's row. Under touch the name is wrapped text in a 176px column, so a tag beside it
 * leaves the name a sliver and it breaks inside its words: the tag takes its own line under the name,
 * set in under the swatch and the gap that precede the name (a step short of them, on the spacing ramp).
 */
function tagged(touch: boolean, tag: ReactNode): ReactNode {
    return touch ? <span className="basis-full pl-3">{tag}</span> : tag;
}

/**
 * A figure the server left null: "no rate" naming the pair and day it needed when the
 * reason is a missing rate, else a dash with the reason on hover and spoken (never a
 * zero, never the figure's neighbour).
 */
function Figure({ value, reason, missing, className, nilClassName, children }: {
    value: number | null;
    reason?: ReturnsReason | null;
    missing: readonly RateUnavailable[];
    className: string;
    nilClassName: string;
    children: (v: number) => ReactNode;
}) {
    if (value !== null) return <td className={className}>{children(value)}</td>;
    if (missing.length > 0 && (reason === undefined || reason === null || reason === 'rate_unavailable')) {
        return <td className={nilClassName}><NoRate missing={missing} /></td>;
    }
    const title = reasonTitle(reason);
    return (
        <td className={nilClassName} title={title === '' ? undefined : title}>
            —
            {title === '' ? null : <span className="sr-only">{title}</span>}
        </td>
    );
}

/** The cells every row and the total share, after the name and the shares. */
function FigureCells({ row, currency, bench, total }: {
    row: HoldingPerformanceRow | HoldingsPerformanceCombined;
    currency: string;
    /** The column's header symbol; none is no column. */
    bench: boolean;
    total: boolean;
}) {
    const cell = total ? TOTAL : CELL;
    const nil = total ? TOTAL_NIL : NIL;
    const missing = row.rateUnavailable;
    // The yearly rate waits for a year: with the cumulative return in place the one reason
    // is under a year, and the cumulative has none to give.
    const cumulativeReason = row.timeWeightedCumulative === null ? row.reason : null;
    return (
        <>
            <Figure value={row.income} missing={missing} className={cell} nilClassName={nil}>
                {(v) => formatCurrency(v, currency)}
            </Figure>
            <Figure value={row.gain} missing={missing} className={cell} nilClassName={nil}>
                {(v) => formatSignedChange(v, currency)}
            </Figure>
            <Figure value={row.timeWeightedCumulative} reason={cumulativeReason} missing={missing} className={cell} nilClassName={nil}>
                {(v) => formatFraction(v)}
            </Figure>
            <Figure value={row.timeWeightedAnnualized} reason={row.reason} missing={row.timeWeightedCumulative === null ? missing : []} className={cell} nilClassName={nil}>
                {(v) => formatRate(v)}
            </Figure>
            {bench ? (
                <Figure value={row.versusBenchmark} reason={row.versusBenchmarkReason} missing={missing} className={cell} nilClassName={nil}>
                    {(v) => formatPoints(v)}
                </Figure>
            ) : null}
            {row.coveredDays === null ? (
                <td className={nil}>—</td>
            ) : (
                <td className={cell} title={`${row.coveredFrom?.slice(0, 10)} to ${row.coveredTo?.slice(0, 10)}`}>
                    {row.coveredDays} {row.coveredDays === 1 ? 'day' : 'days'}
                    <span className="sr-only">, {row.coveredFrom?.slice(0, 10)} to {row.coveredTo?.slice(0, 10)}</span>
                </td>
            )}
        </>
    );
}

/**
 * The Holdings performance report's table: a row per holding in the server's order (held
 * by value, then sold by sale date), each with its shares and value at the end, its
 * income, gain, time-weighted return over the days it was held, that return a year when
 * at least a year was covered, how far it is from the benchmark in points, and the days
 * covered; "All holdings" last, from the same chain pooled.
 *
 * Each row has a checkbox that ticks its line onto the chart. The ticks are the
 * browser's: nothing here sends them anywhere. A header checkbox ticks every holding
 * that has a line, and hovering or focusing a row lights its line when it is drawn.
 *
 * Without `onToggle` the table has no tick column (the phone's: plot ticks are desktop-only,
 * ADR-0135 D6) and no row lights a line. A holding with no line to draw then says so in words
 * under its name, as the desktop's tick says it on hover.
 *
 * `touch` is the phone's drawing (ADR-0135 D2): 44px rows, the holding's name held at the left
 * and wrapping instead of cut, the table in a sideways scroller of its own (`PhoneDataTable`).
 * `scrollClassName` is the desktop's scroll box and is not used with it.
 *
 * A sold holding reads "Sold <date>" and a dash for shares and value; one that began
 * inside the window reads "Added <date>"; one with no price at either end is marked "at
 * cost". Gain and return are plain signed text, never coloured. Every figure is the
 * server's.
 */
export function HoldingsPerformanceTable({
    result, ticked = NO_TICKS, onToggle, onToggleAll, onLit, scrollClassName, touch = false, tableLabel = 'Holdings performance',
}: {
    result: HoldingsPerformanceResult;
    ticked?: ReadonlySet<string>;
    /** Ticks a holding's line onto the chart. Absent, the table has no tick column. */
    onToggle?: (securityId: string) => void;
    onToggleAll?: () => void;
    /** Lights a holding's line while its row is pointed at or focused. Absent, no row lights one. */
    onLit?: (key: string | null) => void;
    scrollClassName?: string;
    touch?: boolean;
    /** The table's name, and its scroll region's under `touch`. */
    tableLabel?: string;
}) {
    const ticking = onToggle !== undefined;
    const currency = result.currencyCode;
    const bench = drawableBenchmark(result.benchmark) ? result.benchmark : null;
    const plottable = new Set(plottableIds(result));
    const plottedCount = result.holdings.filter((h) => ticked.has(h.securityId) && plottable.has(h.securityId)).length;
    const all = plottable.size > 0 && plottedCount === plottable.size;
    const headerBox = useRef<HTMLInputElement>(null);
    useEffect(() => {
        if (headerBox.current) headerBox.current.indeterminate = plottedCount > 0 && !all;
    }, [plottedCount, all]);

    return (
        <TouchFrame touch={touch} label={tableLabel} watch={result.holdings.length}>
        <div className={cn('relative', touch ? undefined : scrollClassName)}>
            <table aria-label={tableLabel} className="w-full border-collapse text-xs">
                <thead className={THEAD}>
                    <tr className={touch ? TOUCH_ROW : undefined}>
                        {/* The name column takes what the figures leave and gives way to them (max-w-0). */}
                        <th
                            scope="col"
                            className={cn(
                                HEAD,
                                touch ? cn('min-w-fixed-176px max-w-fixed-208px text-left', TOUCH_FIRST_HEAD) : 'w-full max-w-0 overflow-hidden text-left',
                            )}
                        >
                            <span className="inline-flex items-center gap-2">
                                {ticking ? (
                                    <Checkbox
                                        ref={headerBox}
                                        aria-label="Plot all holdings"
                                        checked={all}
                                        disabled={plottable.size === 0}
                                        onChange={onToggleAll}
                                    />
                                ) : null}
                                Holding
                            </span>
                        </th>
                        <th scope="col" className={HEAD}>Shares</th>
                        <th scope="col" className={HEAD}>Value</th>
                        <th scope="col" className={HEAD} title={COLUMN_WORDS.income}>Income</th>
                        <th scope="col" className={HEAD}>Gain</th>
                        <th scope="col" className={HEAD} title={COLUMN_WORDS.totalReturn}>Total return</th>
                        <th scope="col" className={HEAD} title={COLUMN_WORDS.aYear}>A year</th>
                        {bench ? (
                            <th scope="col" className={HEAD} title={benchmarkColumnWords(bench.symbol)}>
                                vs {bench.symbol}<span className="sr-only">, percentage points</span>
                            </th>
                        ) : null}
                        <th scope="col" className={HEAD}>Covered</th>
                    </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                    {result.holdings.map((row, rank) => {
                        const key = holdingKey(row.securityId);
                        const canPlot = plottable.has(row.securityId);
                        const on = ticked.has(row.securityId) && canPlot;
                        const label = holdingLabel(row);
                        const missing = row.rateUnavailable;
                        return (
                            <tr
                                key={row.securityId}
                                data-holding={row.securityId}
                                className={cn('transition-colors hover:bg-surface-hover', touch && 'h-control-44px')}
                                onMouseEnter={onLit === undefined ? undefined : () => onLit(key)}
                                onMouseLeave={onLit === undefined ? undefined : () => onLit(null)}
                                onFocus={onLit === undefined ? undefined : () => onLit(key)}
                                onBlur={onLit === undefined ? undefined : () => onLit(null)}
                            >
                                <th
                                    scope="row"
                                    className={cn(
                                        touch ? 'min-w-fixed-176px max-w-fixed-208px' : 'w-full max-w-0 overflow-hidden',
                                        'py-1 pl-2 pr-2 text-left font-normal text-text',
                                        touch && TOUCH_FIRST_CELL,
                                    )}
                                >
                                    <span className={cn('flex items-center gap-2', touch && 'flex-wrap py-1')}>
                                        {ticking ? (
                                            <Checkbox
                                                aria-label={`Plot ${label}`}
                                                checked={on}
                                                disabled={!canPlot}
                                                title={canPlot ? undefined : NO_LINE_WORDS}
                                                onChange={() => onToggle(row.securityId)}
                                            />
                                        ) : null}
                                        <span
                                            aria-hidden
                                            data-swatch={on ? 'on' : 'off'}
                                            className={cn('size-fixed-6px shrink-0 rounded-sm', on ? hueColours(rank).bg : 'bg-transparent')}
                                        />
                                        <span className={cn('min-w-0 flex-1', touch ? 'break-words' : 'truncate')} title={label}>
                                            {row.ticker ? <span className="mr-1.5 font-medium">{row.ticker}</span> : null}
                                            {row.name}
                                        </span>
                                        {row.soldOn !== null ? tagged(touch, <span className={TAG}>Sold {row.soldOn}</span>) : null}
                                        {row.addedOn !== null ? tagged(touch, <span className={TAG}>Added {row.addedOn}</span>) : null}
                                        {row.pricedAtCost ? (
                                            tagged(touch, <span className={TAG} title={AT_COST_WORDS}>at cost</span>)
                                        ) : null}
                                        {touch && !canPlot ? (
                                            <span className="basis-full text-[0.8125rem] leading-[1.4] text-text-muted">{NO_LINE_WORDS}.</span>
                                        ) : null}
                                    </span>
                                </th>
                                {row.endShares === null ? (
                                    <td className={NIL}>—</td>
                                ) : (
                                    <td className={CELL}>{formatShares(row.endShares)}</td>
                                )}
                                {row.endValue !== null ? (
                                    <td className={CELL}>{formatCurrency(row.endValue, currency)}</td>
                                ) : row.soldOn === null && missing.length > 0 ? (
                                    <td className={NIL}><NoRate missing={missing} /></td>
                                ) : (
                                    <td className={NIL}>—</td>
                                )}
                                <FigureCells row={row} currency={currency} bench={bench !== null} total={false} />
                            </tr>
                        );
                    })}
                    <tr className={touch ? TOUCH_ROW : undefined}>
                        <th scope="row" className={cn('whitespace-nowrap border-t border-border-strong py-1 pl-2 pr-2 text-left font-semibold text-text', touch && TOUCH_FIRST_CELL)}>All holdings</th>
                        <td className={TOTAL} />
                        {result.combined.endValue !== null ? (
                            <td className={TOTAL}>{formatCurrency(result.combined.endValue, currency)}</td>
                        ) : result.combined.rateUnavailable.length > 0 ? (
                            <td className={TOTAL_NIL}><NoRate missing={result.combined.rateUnavailable} /></td>
                        ) : (
                            <td className={TOTAL_NIL}>—</td>
                        )}
                        <FigureCells row={result.combined} currency={currency} bench={bench !== null} total />
                    </tr>
                </tbody>
            </table>
        </div>
        </TouchFrame>
    );
}
