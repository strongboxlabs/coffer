import { useId, useRef, useState, type KeyboardEvent } from 'react';

import { AxisLabels, ChartFrame, ValueAxis, VIEWBOX, ZeroRule } from '@/components/chart/ChartFrame';
import { Bar } from '@/components/chart/Series';
import { band, extent, ticks, vertical } from '@/components/chart/scale';
import { cn } from '@/lib/cn';
import { NO_RATE_LABEL } from '@/lib/conversion';
import { formatCurrency } from '@/lib/money';
import type { NetWorthHistoryPoint } from '@/lib/types';
import type { ReportTimeBucket } from '@/types/report';

import { axisMoneyFor, LegendChip } from '../ReportChart';
import { pointDay, pointLabels } from './netWorthModel';
import { BALANCES_HINT } from './NetWorthTable';

const { width: VB_W, height: VB_H } = VIEWBOX;
const ASSETS_FILL = 'fill-accent/55';
const LIABILITIES_FILL = 'fill-mark-danger/35';

/**
 * Net worth at each point as bars, as the home tile draws it (ADR-0118 D5): each
 * point's assets above zero and its liabilities below, with a tick and dot at its
 * net worth; today's point, a period still running, hatched. A point before the
 * ledger began draws nothing; a figure with no rate draws no bar or marker.
 *
 * With `onOpen` each point is a control laid over its column: pointing at it or
 * focusing it says its three figures, and a click (Enter, Space) opens the balances
 * behind it. The point pointed at, and the one whose balances are open, keep their
 * colours: a band behind the column and an accent outline round the bar mark them,
 * never a wash over the bars. A tile passes none: a tile opens nothing (ADR-0117 D1).
 *
 * The marker is HTML over the plot, not SVG: the plot's viewBox stretches unevenly
 * with its box, which would draw a dot as an ellipse.
 */
export function NetWorthChart({ points, currency, today, bucket, drilled = null, onOpen, fit = false, touch = false }: {
    points: readonly NetWorthHistoryPoint[];
    currency: string;
    /** The user's today, `yyyy-MM-dd`: its point is to date, hatched. */
    today: string;
    bucket: ReportTimeBucket;
    /** The day whose balances are open. */
    drilled?: string | null;
    onOpen?: (day: string) => void;
    /** In a tile: the plot takes what the labels and the legend leave. */
    fit?: boolean;
    /**
     * A touch chart (ADR-0135): a press on a column is the whole interaction, so nothing hovers: no
     * hint is drawn over the plot (the page says the selected point), the column `drilled` names is
     * the one marked, and the key is set at the phone's 13px.
     */
    touch?: boolean;
}) {
    const hintId = useId();
    const [hinted, setHinted] = useState<number | null>(null);
    const [active, setActive] = useState<number | null>(null);
    const buttons = useRef<(HTMLButtonElement | null)[]>([]);

    const days = points.map(pointDay);
    const values = points.flatMap((p) => (p.noHistory ? [] : [p.assets, p.liabilities, p.netWorth]))
        .filter((v): v is number => v !== null);
    const domain = extent(values);
    const y = vertical(domain, VB_H);
    const zero = y(0);
    const b = band(points.length, VB_W);
    const barWidth = b.width * 0.6;
    const toDate = (i: number) => days[i] === today;
    const anyToDate = days.some((d) => d === today);
    const pct = (v: number, of: number) => `${(v / of) * 100}%`;

    const money = (n: number | null) => (n === null ? NO_RATE_LABEL : formatCurrency(n, currency));
    const describe = (p: NetWorthHistoryPoint) =>
        `${pointDay(p)} · Assets ${money(p.assets)} · Liabilities ${money(p.liabilities)} · Net worth ${money(p.netWorth)}`;

    const figured = points.filter((p) => !p.noHistory && p.netWorth !== null);
    const first = figured[0];
    const last = figured.at(-1);
    const ariaLabel = first === undefined || last === undefined
        ? `Net worth at ${points.length} points, none with a figure`
        : `Net worth at ${points.length} points, ${last.netWorth! >= first.netWorth! ? 'higher' : 'lower'} at ${pointDay(last)} than at ${pointDay(first)}`;

    const openable = (i: number) => onOpen !== undefined && !points[i]!.noHistory;
    const lastOpenable = () => {
        for (let j = points.length - 1; j >= 0; j--) if (openable(j)) return j;
        return -1;
    };
    // The one point Tab reaches: the last focused, else the newest.
    const stop = active !== null && openable(active) ? active : lastOpenable();
    const onKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
        const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
        let next: number | undefined;
        if (step !== 0) {
            for (let j = i + step; j >= 0 && j < points.length; j += step) if (openable(j)) { next = j; break; }
        } else if (e.key === 'Home') next = points.findIndex((_, j) => openable(j));
        else if (e.key === 'End') next = lastOpenable();
        else return;
        e.preventDefault();
        if (next === undefined || next < 0) return;
        setActive(next);
        buttons.current[next]?.focus();
    };

    const hintedPoint = hinted === null || touch ? undefined : points[hinted];
    const hint = hintedPoint !== undefined && hinted !== null ? (() => {
        const left = (b.center(hinted) - b.width / 2) / VB_W * 100;
        const right = (b.center(hinted) + b.width / 2) / VB_W * 100;
        const top = pct(Math.min(zero, hintedPoint.assets === null ? zero : y(hintedPoint.assets)), VB_H);
        return (
            <span
                id={hintId}
                role="tooltip"
                className="pointer-events-none absolute z-30 whitespace-nowrap rounded border border-border bg-surface px-1.5 py-0.5 text-[0.6875rem] leading-[1rem] shadow-sm"
                // Past the middle it would run off the plot, so it sits on the column's left.
                style={right > 60 ? { right: `calc(${100 - left}% + 4px)`, top } : { left: `calc(${right}% + 4px)`, top }}
            >
                <span className="block text-text">
                    {pointDay(hintedPoint)} · Assets <span className="font-mono tabular-nums">{money(hintedPoint.assets)}</span>
                    {' · '}Liabilities <span className="font-mono tabular-nums">{money(hintedPoint.liabilities)}</span>
                    {' · '}Net worth <span className="font-mono font-semibold tabular-nums">{money(hintedPoint.netWorth)}</span>
                </span>
                <span className="block text-text-muted">{BALANCES_HINT}</span>
            </span>
        );
    })() : null;

    // The marked columns: the one pointed at (or focused) and the one whose balances are open.
    const drilledIndex = drilled === null ? -1 : days.indexOf(drilled);
    const marked = [...new Set([touch ? null : hinted, drilledIndex])]
        .filter((i): i is number => i !== null && i >= 0 && openable(i));
    const columnStyle = (i: number) => ({ left: pct(i * b.width, VB_W), width: pct(b.width, VB_W) });
    // Round the bar, assets' top to liabilities' foot, 2px proud of it; a point with
    // neither figure (no rate) is outlined round its column.
    const outlineStyle = (p: NetWorthHistoryPoint, i: number) => {
        const tops = [p.assets, p.liabilities, 0].filter((v): v is number => v !== null).map(y);
        if (p.assets === null && p.liabilities === null) return { ...columnStyle(i), top: 0, bottom: 0 };
        return {
            left: `calc(${pct(b.center(i) - barWidth / 2, VB_W)} - 2px)`,
            width: `calc(${pct(barWidth, VB_W)} + 4px)`,
            top: `calc(${pct(Math.min(...tops), VB_H)} - 2px)`,
            height: `calc(${pct(Math.max(...tops) - Math.min(...tops), VB_H)} + 4px)`,
        };
    };

    const tickValues = ticks(domain, 4);
    return (
        <figure className="m-0 flex h-full min-h-0 flex-col">
            <ChartFrame
                heightClass={fit ? 'min-h-fixed-64px flex-1' : 'min-h-fixed-176px flex-1'}
                ariaLabel={ariaLabel}
                gutter
                // The gridlines beneath the bars; zero over them, the line a sign is read against.
                underlay={
                    <>
                        {marked.map((i) => (
                            <span
                                key={`band-${i}`}
                                aria-hidden
                                data-point-band={days[i]}
                                className="pointer-events-none absolute inset-y-0 bg-surface-hover/55"
                                style={columnStyle(i)}
                            />
                        ))}
                        <ValueAxis
                            tickValues={tickValues}
                            toPercent={(v) => (y(v) / VB_H) * 100}
                            format={axisMoneyFor(tickValues, currency)}
                            zeroRule={false}
                        />
                    </>
                }
                overlay={
                    <>
                        <ZeroRule atPercent={(zero / VB_H) * 100} />
                        {points.map((p, i) => (p.noHistory || p.netWorth === null ? null : (
                            <span key={p.asOf} aria-hidden data-net-worth-marker className="pointer-events-none absolute inset-0">
                                <span
                                    className="absolute h-fixed-2px -translate-x-1/2 -translate-y-1/2 rounded-full bg-text"
                                    style={{ left: pct(b.center(i), VB_W), top: pct(y(p.netWorth), VB_H), width: pct(barWidth * 0.7, VB_W) }}
                                />
                                <span
                                    className="absolute size-fixed-6px -translate-x-1/2 -translate-y-1/2 rounded-full bg-text"
                                    style={{ left: pct(b.center(i), VB_W), top: pct(y(p.netWorth), VB_H) }}
                                />
                            </span>
                        )))}
                        {marked.map((i) => (
                            <span
                                key={`outline-${i}`}
                                aria-hidden
                                data-point-outline={days[i]}
                                className="pointer-events-none absolute border-2 border-accent"
                                style={outlineStyle(points[i]!, i)}
                            />
                        ))}
                        {onOpen !== undefined ? (
                            <div role="group" aria-label="Net worth points" className="absolute inset-0">
                                {points.map((p, i) => (openable(i) ? (
                                    <button
                                        key={p.asOf}
                                        ref={(el) => { buttons.current[i] = el; }}
                                        type="button"
                                        aria-label={describe(p)}
                                        aria-describedby={hinted === i ? hintId : undefined}
                                        aria-current={drilled === days[i] ? 'true' : undefined}
                                        tabIndex={i === stop ? 0 : -1}
                                        onClick={() => onOpen(days[i]!)}
                                        onKeyDown={(e) => onKey(e, i)}
                                        onFocus={() => { setActive(i); if (!touch) setHinted(i); }}
                                        onBlur={() => setHinted((h) => (h === i ? null : h))}
                                        onMouseEnter={touch ? undefined : () => setHinted(i)}
                                        onMouseLeave={touch ? undefined : () => setHinted((h) => (h === i ? null : h))}
                                        // Transparent: the band and the outline mark it (above),
                                        // so the bars keep their colours under the pointer.
                                        className="absolute inset-y-0 focus-visible:outline-none"
                                        style={columnStyle(i)}
                                    />
                                ) : null))}
                            </div>
                        ) : null}
                        {hint}
                    </>
                }
            >
                {points.flatMap((p, i) => {
                    if (p.noHistory) return [];
                    const x = b.center(i) - barWidth / 2;
                    return [
                        p.assets === null ? null : (
                            <Bar key={`a-${p.asOf}`} x={x} width={barWidth} baselineY={zero} valueY={y(p.assets)}
                                className={ASSETS_FILL} hatched={toDate(i)} />
                        ),
                        p.liabilities === null ? null : (
                            <Bar key={`l-${p.asOf}`} x={x} width={barWidth} baselineY={zero} valueY={y(p.liabilities)}
                                className={LIABILITIES_FILL} hatched={toDate(i)} />
                        ),
                    ];
                })}
            </ChartFrame>
            <AxisLabels labels={pointLabels(days, bucket)} gutter />
            <ul aria-label="Legend" className={cn(
                'flex flex-wrap items-center gap-x-3 gap-y-1 text-text-muted',
                touch ? 'text-[0.8125rem]' : 'text-[0.6875rem]',
                fit ? 'mt-1' : 'mt-2 ml-fixed-40px',
            )}>
                <li className="inline-flex items-center gap-1"><LegendChip fill={ASSETS_FILL} />Assets</li>
                <li className="inline-flex items-center gap-1"><LegendChip fill={LIABILITIES_FILL} />Liabilities</li>
                <li className="inline-flex items-center gap-1">
                    <svg aria-hidden width="14" height="8" viewBox="0 0 14 8" className="shrink-0">
                        <line x1="1" x2="13" y1="4" y2="4" strokeWidth="2" strokeLinecap="round" className="stroke-text" />
                        <circle cx="7" cy="4" r="2.5" className="fill-text" />
                    </svg>
                    Net worth
                </li>
                {anyToDate ? (
                    <li className="inline-flex items-center gap-1">
                        <svg aria-hidden width="8" height="8" viewBox="0 0 8 8" className="shrink-0">
                            <rect width="8" height="8" rx="1" className={cn(ASSETS_FILL, 'opacity-30')} />
                            <rect x="0" width="3" height="8" className={ASSETS_FILL} />
                            <rect x="5" width="3" height="8" className={ASSETS_FILL} />
                        </svg>
                        Today, to date
                    </li>
                ) : null}
            </ul>
        </figure>
    );
}
