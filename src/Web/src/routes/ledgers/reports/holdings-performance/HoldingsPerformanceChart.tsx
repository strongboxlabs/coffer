import { useState, type MouseEvent, type ReactNode } from 'react';

import { AxisLabels, ChartFrame, ValueAxis, VIEWBOX, ZeroRule } from '@/components/chart/ChartFrame';
import { Line, pointsAttr, type Point } from '@/components/chart/Series';
import { band, extent, ticks, vertical } from '@/components/chart/scale';
import { cn } from '@/lib/cn';
import type { HoldingsPerformanceResult } from '@/types/report';

import { nearestEligible, TouchSelectLayer } from '../chartTouchSelect';
import { runsOf } from '../lineColours';
import { LegendChip, LegendEntry } from '../ReportChart';
import { axisLabelsFor, formatFraction } from '../returnsModel';
import {
    drawnLines, formatAxisPercent, lastValue, type DrawnLine,
} from './holdingsPerformanceModel';

/**
 * The Holdings performance report's chart: cumulative return as a percent from 0%
 * (not a base-100 index), the combined line thick in the accent, the benchmark one
 * dashed slate line, and a thin hued line for each holding the reader ticked in the
 * table, on the chart kit.
 *
 * WHICH HOLDINGS ARE DRAWN IS THE READER'S, in this browser: the server returns every
 * holding's line on every request and `ticked` only chooses among them. Nothing is
 * ticked by default, so the combined line (and the benchmark) is the first thing seen.
 * A holding keeps its hue whether or not the others are ticked, because its hue is its
 * place in the table's order.
 *
 * A NULL POINT IS A BREAK, never a zero and never carried flat: a line stops at the last
 * valued period end and starts again at the next, an open dot marking both ends of an
 * interior gap, a filled dot the end of the line.
 *
 * ONE KEY: each drawn line has a square swatch, its name and its latest value; hovering
 * or focusing an entry (or hovering a line, or its row in the table) lights that line and
 * dims the rest, and over a line a tooltip names it, the period end nearest the pointer
 * and its value there. Every value is the server's.
 */

const { width: VB_W, height: VB_H } = VIEWBOX;

type Drawn = DrawnLine;

/** The accessible name: what the picture shows, not what it is. */
function finding(drawn: readonly Drawn[], periods: number, interval: string): string {
    const span = `over ${periods} ${interval}${periods === 1 ? '' : 's'}`;
    const end = (d: Drawn) => formatFraction(lastValue(d.values)!.v);
    const combined = drawn.find((d) => d.kind === 'combined');
    const bench = drawn.find((d) => d.kind === 'benchmark');
    const holdings = drawn.filter((d) => d.kind === 'holding').length;
    const withText = [
        holdings > 0 ? `${holdings} holding line${holdings === 1 ? '' : 's'}` : '',
        bench ? `the benchmark, ${bench.name}, at ${end(bench)}` : '',
    ].filter((s) => s !== '');
    const tail = withText.length > 0 ? `, with ${withText.join(' and ')}` : '';
    return combined
        ? `All holdings cumulative return ended at ${end(combined)} ${span}${tail}.`
        : `Cumulative return ${span}${tail}.`;
}

export function HoldingsPerformanceChart({
    result, ticked, lit, onLit, fit = false, selectedKey = null, onSelect, afterPlot,
}: {
    result: HoldingsPerformanceResult;
    /** The securities whose lines are drawn, in the table's order. */
    ticked: readonly string[];
    /** The line lit by the pointer or by a focused key entry, or by a table row. */
    lit: string | null;
    onLit: (key: string | null) => void;
    /** Fill a box of fixed height (a home tile) rather than the chart's own height. */
    fit?: boolean;
    /**
     * The period end a tap selected, as its date text (ADR-0135): a rule through it and a dot on each
     * line that has a value there. The chart draws the selection and says nothing of it.
     */
    selectedKey?: string | null;
    /**
     * A tap or a click anywhere on the plot selects the period end nearest it that some line has
     * a value at (the one the hover probe would have lit), or clears the selection when it is the one
     * already selected. Given, the chart draws no hover probe: under a finger it would only ever be the
     * leftover of a tap, and a mouse selects by click. Absent, the chart is the desktop's.
     */
    onSelect?: (key: string | null) => void;
    /** Phone: what is drawn between the plot with its axis labels and the legend (the selection line, ADR-0135). */
    afterPlot?: ReactNode;
}) {
    // Over the plot, the period end nearest the pointer, for the tooltip.
    const [probe, setProbe] = useState<{ key: string; i: number } | null>(null);

    const drawn = drawnLines(result, ticked);
    if (drawn.length === 0) return null;

    const periodEnds = result.series.dates;
    const labels = axisLabelsFor(periodEnds, result.interval);
    const n = periodEnds.length;
    const columns = band(n, VB_W);

    // A return reads against zero, which `extent` always includes.
    const all = drawn.flatMap((d) => d.values).filter((v): v is number => v !== null);
    const domain = extent(all);
    const y = vertical(domain, VB_H);
    const tickValues = ticks(domain, 4);

    const xPct = (i: number) => (columns.center(i) / VB_W) * 100;
    const yPct = (v: number) => (y(v) / VB_H) * 100;

    const ends = drawn.map((d) => {
        const last = lastValue(d.values)!;
        return { d, i: last.i, v: last.v };
    });
    // The first period any line has a value; a line that starts later says so.
    const firstAny = Math.min(...drawn.map((d) => d.values.findIndex((v) => v !== null)));

    // The benchmark first, under everything; holdings next; the combined line last so its
    // thick line is on top. The order never changes with the pointer: re-sorting would
    // remount the band under it, and the band would never hear the pointer leave. A lit
    // line is drawn once more over all of them instead, as a copy the pointer passes through.
    const LAYER = { benchmark: 0, holding: 1, combined: 2 } as const;
    const paintOrder = [...drawn].sort((a, b) => LAYER[a.kind] - LAYER[b.kind]);
    // A lit key no longer drawn (an unticked holding's row hovered) lights nothing.
    const litLine = drawn.find((d) => d.key === lit) ?? null;
    const dim = (d: Drawn) => litLine !== null && litLine.key !== d.key;
    const pointsOf = (d: Drawn, r: { start: number; end: number }): Point[] => {
        const points: Point[] = [];
        for (let i = r.start; i <= r.end; i++) points.push({ x: columns.center(i), y: y(d.values[i]!) });
        return points;
    };
    const strokeOf = (d: Drawn, points: Point[], key: string) => (
        <Line
            key={key}
            points={points}
            className={d.colours.stroke}
            // The benchmark's width is in screen pixels (non-scaling), the others' in
            // viewBox units.
            width={d.kind === 'combined' ? 2.6 : d.kind === 'benchmark' ? 1.5 : 1.4}
            dashed={d.kind === 'benchmark'}
            nonScaling={d.kind === 'benchmark'}
        />
    );

    // The valued period end nearest the pointer, along the line it is over.
    const nearest = (d: Drawn, e: MouseEvent<SVGElement>): number | null => {
        const box = e.currentTarget.ownerSVGElement?.getBoundingClientRect();
        if (!box || box.width === 0) return null;
        const at = ((e.clientX - box.left) / box.width) * VB_W;
        let best: number | null = null;
        d.values.forEach((v, i) => {
            if (v === null) return;
            if (best === null || Math.abs(columns.center(i) - at) < Math.abs(columns.center(best) - at)) best = i;
        });
        return best;
    };
    const leave = () => {
        onLit(null);
        setProbe(null);
    };

    const dot = (key: string, i: number, v: number, d: Drawn, kind: 'gap-edge' | 'late-start' | 'end' | 'probe' | 'selected') => (
        <span
            key={key}
            aria-hidden
            data-point={kind}
            data-series={d.key}
            className={cn(
                'pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full',
                d.colours.border,
                // An open marker: an 8px dot with a 2px ring in the line's colour on the surface.
                kind === 'end' ? cn('size-fixed-6px border', d.colours.bg)
                    : kind === 'probe' || kind === 'selected' ? cn('size-icon-2xs border-2', d.colours.bg)
                        : 'size-icon-2xs border-2 bg-surface',
                dim(d) && 'opacity-25',
            )}
            style={{ left: `${xPct(i)}%`, top: `${yPct(v)}%` }}
        />
    );

    // A tap's period end: the nearest one any line has a value at; the one already selected clears.
    const selectedAt = selectedKey === null ? -1 : periodEnds.indexOf(selectedKey);
    const tap = (at: number) => {
        const i = nearestEligible(at, n, columns.center, (k) => drawn.some((d) => d.values[k] != null));
        if (i === null) return;
        onSelect!(periodEnds[i] === selectedKey ? null : periodEnds[i]!);
    };
    // The lines, wrapped in the tap layer only where taps select; else as the desktop draws them.
    const withTouchSelect = (marks: ReactNode) => (
        onSelect ? <TouchSelectLayer onTap={tap}>{marks}</TouchSelectLayer> : marks
    );

    const probed = probe ? drawn.find((d) => d.key === probe.key) : undefined;
    const probedValue = probed && probe ? probed.values[probe.i] : null;

    return (
        // Where taps select, the plot, the selection line and the key are one bordered card.
        <figure className={cn('m-0 flex min-h-0 flex-col', fit ? 'h-full' : 'shrink-0', onSelect && 'rounded border border-border bg-surface p-3')}>
            {/* Leaving the plot lets go of any line, whatever a band heard. */}
            <div
                className={cn('relative', fit ? 'min-h-fixed-64px flex-1' : 'h-fixed-384px')}
                data-chart-fit={fit ? '' : undefined}
                onMouseLeave={leave}
            >
                <ChartFrame
                    heightClass="h-full"
                    ariaLabel={finding(drawn, n, result.interval)}
                    gutter
                    underlay={
                        <ValueAxis
                            tickValues={tickValues}
                            toPercent={yPct}
                            format={formatAxisPercent}
                            zeroRule={false}
                        />
                    }
                    overlay={
                        <>
                            <ZeroRule atPercent={yPct(0)} />
                            {drawn.flatMap((d) => {
                                const runs = runsOf(d.values);
                                // Interior gaps only: the last point of a run that is followed
                                // by another, and the first point of a run that follows one.
                                return runs.flatMap((r, k) => [
                                    ...(k > 0 ? [dot(`${d.key}:s${k}`, r.start, d.values[r.start]!, d, 'gap-edge')] : []),
                                    ...(k === 0 && r.start > firstAny ? [dot(`${d.key}:late`, r.start, d.values[r.start]!, d, 'late-start')] : []),
                                    ...(k < runs.length - 1 ? [dot(`${d.key}:e${k}`, r.end, d.values[r.end]!, d, 'gap-edge')] : []),
                                ]);
                            })}
                            {ends.map((e) => dot(`${e.d.key}:end`, e.i, e.v, e.d, 'end'))}
                            {probed && probe && probedValue != null ? (
                                <>
                                    {dot(`${probed.key}:probe`, probe.i, probedValue, probed, 'probe')}
                                    <span
                                        role="tooltip"
                                        data-holdings-tooltip
                                        className={cn(
                                            'pointer-events-none absolute z-10 -mt-2 -translate-y-full whitespace-nowrap rounded border border-border bg-surface px-1.5 py-0.5 text-[0.6875rem] leading-[1rem] text-text shadow-sm',
                                            // Kept inside the plot: right of the point near the left edge,
                                            // left of it near the right edge, centred between.
                                            xPct(probe.i) < 25 ? '' : xPct(probe.i) > 75 ? '-translate-x-full' : '-translate-x-1/2',
                                        )}
                                        style={{ left: `${xPct(probe.i)}%`, top: `${yPct(probedValue)}%` }}
                                    >
                                        {probed.kind === 'benchmark' ? `Benchmark: ${probed.name}` : probed.name}
                                        {' · '}
                                        {periodEnds[probe.i]!.slice(0, 10)}
                                        {' · '}
                                        <span className="font-mono tabular-nums">{formatFraction(probedValue)}</span>
                                    </span>
                                </>
                            ) : null}
                            {selectedAt >= 0 ? (
                                <>
                                    <span
                                        aria-hidden
                                        data-selected-rule={periodEnds[selectedAt]}
                                        className="pointer-events-none absolute inset-y-0 border-l border-text-muted"
                                        style={{ left: `${xPct(selectedAt)}%` }}
                                    />
                                    {drawn.flatMap((d) => (d.values[selectedAt] == null ? []
                                        : [dot(`${d.key}:selected`, selectedAt, d.values[selectedAt]!, d, 'selected')]))}
                                </>
                            ) : null}
                        </>
                    }
                >
                    {withTouchSelect(<>
                    {paintOrder.flatMap((d) => runsOf(d.values).map((r) => {
                        const points = pointsOf(d, r);
                        return (
                            <g key={`${d.key}:${r.start}`} data-line={d.key} className={cn(dim(d) && 'opacity-25')}>
                                {strokeOf(d, points, 'stroke')}
                                {/* What the pointer finds: a band a few pixels either side
                                    of the line, at every width, drawn but not seen. */}
                                <polyline
                                    data-hit={d.key}
                                    points={pointsAttr(points)}
                                    className="fill-none stroke-transparent"
                                    strokeWidth={10}
                                    vectorEffect="non-scaling-stroke"
                                    pointerEvents="stroke"
                                    {...(onSelect ? {} : {
                                        onMouseEnter: () => onLit(d.key),
                                        onMouseMove: (e: MouseEvent<SVGElement>) => {
                                            const i = nearest(d, e);
                                            setProbe(i === null ? null : { key: d.key, i });
                                        },
                                        onMouseLeave: leave,
                                    })}
                                />
                            </g>
                        );
                    }))}
                    {litLine ? (
                        <g data-lit-copy={litLine.key} pointerEvents="none">
                            {runsOf(litLine.values).map((r) => strokeOf(litLine, pointsOf(litLine, r), `lit:${r.start}`))}
                        </g>
                    ) : null}
                    </>)}
                </ChartFrame>
            </div>
            <AxisLabels labels={labels} gutter />
            {afterPlot}
            <figcaption
                data-holdings-legend
                className={cn(
                    'mt-2 flex text-text-muted',
                    // A touch chart's key is a column of whole-width rows (swatch and name at the left, the
                    // figure at the right), as the Returns key is; the desktop's runs its entries along a
                    // wrapping line. A key row is read, not pressed, so it is as tall as its text needs and no
                    // taller (36px).
                    onSelect
                        ? 'flex-col text-[0.8125rem] leading-[1rem]'
                        : 'flex-wrap items-center gap-x-3 gap-y-1 text-[0.6875rem] leading-[1rem]',
                    // In a tile the legend gives way to the plot's floor and scrolls, rather
                    // than running out of the tile's fixed height.
                    fit && 'min-h-0 shrink overflow-y-auto',
                )}
            >
                {drawn.map((d) => {
                    const name = d.kind === 'benchmark' ? `Benchmark: ${d.name}` : d.name;
                    const end = ends.find((e) => e.d.key === d.key)!;
                    return (
                        <LegendEntry
                            key={d.key}
                            dim={dim(d)}
                            onLit={(on) => onLit(on ? d.key : null)}
                            className={onSelect
                                ? 'min-h-control-36px w-full flex-nowrap justify-between gap-x-3 border-b border-border last:border-b-0'
                                : undefined}
                        >
                            <span className="inline-flex min-w-0 max-w-full items-center gap-1" data-swatch={d.kind}>
                                <LegendChip fill={d.colours.fill} />
                                <span
                                    className={cn('min-w-0', onSelect ? 'break-words' : 'truncate', onSelect && d.kind === 'combined' && 'font-semibold text-text')}
                                    title={name}
                                >
                                    {name}
                                </span>
                            </span>
                            {/* On a touch key the combined line's row, the first, is the one in bold. */}
                            <span
                                className={cn('font-mono tabular-nums', onSelect && d.kind === 'combined' ? 'font-semibold text-text' : 'text-text-subtle')}
                                data-legend-value
                            >
                                {formatFraction(end.v)}
                            </span>
                        </LegendEntry>
                    );
                })}
            </figcaption>
        </figure>
    );
}
