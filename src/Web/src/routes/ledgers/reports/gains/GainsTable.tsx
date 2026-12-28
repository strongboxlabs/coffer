import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

import { cn } from '@/lib/cn';
import { formatCurrency, formatSignedChange } from '@/lib/money';
import type { RateUnavailable } from '@/lib/types';
import type { GainsResult, ReportGrouping } from '@/types/report';

import { NoRate } from '../../home/Money';
import { TouchFrame } from '../phone/PhoneDataTable';
import { TOUCH_FIGURE, TOUCH_FIRST_CELL, TOUCH_FIRST_HEAD, TOUCH_ROW } from '../phone/touchTable';
import {
    GAINS_COLUMN_LABELS, GAINS_COLUMNS, gainsGroupHeader, gainsTableRows, isGainColumn, sameGainsFigure,
    type GainsColumn, type GainsFigureTarget, type GainsTableRow,
} from './gainsModel';

// A header stays on one line: the figures under it are wider than its words.
const HEAD = 'sticky top-0 z-10 whitespace-nowrap border-b border-border bg-surface-muted px-2 py-1 text-right text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted';
const CELL = 'whitespace-nowrap border-b border-border px-2 py-1 text-right font-mono tabular-nums text-text';
const TOTAL = 'whitespace-nowrap border-t border-border-strong px-2 py-1 text-right font-mono tabular-nums text-text';

/**
 * The touch variant's first column, header, period rows, group rows and Total alike: a width of its own, since left
 * to the figures' columns the held column shrinks to its widest word and a period label ("2026-Q1") breaks
 * at its hyphen. The same width the other report tables hold their first column at.
 */
const TOUCH_FIRST_COLUMN = 'min-w-fixed-128px max-w-fixed-176px';

/** What a figure opens, said beside it while pointed at or focused. */
export const SALES_HINT = 'Click for sales';

/**
 * The Capital gains report's table (ADR-0118 D8): a row per group with its proceeds, cost,
 * short-term and long-term gain and total gain; with a period, a block per period (its
 * row the period's totals, then its groups); the server's Total last.
 *
 * GAINS AND LOSSES ARE PLAIN TEXT. A gain is signed both ways and takes no colour: the
 * app's money tones say which way spending went, and would read backwards here.
 *
 * ANY FIGURE OF A ROW OPENS ITS SALES (ADR-0118 D4): a group's in the
 * block's period (or the whole range), a period's row every sale in that period, the
 * Total every sale. A period with no sales opens nothing. One tab stop for the
 * figures: the arrow keys move between them, Home and End along a row, Enter opens.
 *
 * `touch` is the phone's drawing (ADR-0135 D2): 44px rows, the first column held at the left at a width of its own, the table
 * in a sideways scroller of its own (`PhoneDataTable`) and no hover hint. `scrollClassName` is the
 * desktop's scroll box and is not used with it.
 */
export function GainsTable({ result, grouping, label, drilled, onOpen, scrollClassName, touch = false }: {
    result: GainsResult;
    grouping: ReportGrouping;
    label: string;
    drilled: GainsFigureTarget | null;
    /** Opens a figure's sales. Absent, the figures are plain text (a tile). */
    onOpen?: (target: GainsFigureTarget) => void;
    scrollClassName?: string;
    touch?: boolean;
}) {
    const rows = gainsTableRows(result);
    const resultMissing = result.rateUnavailable ?? [];
    const hintId = useId();
    const tableRef = useRef<HTMLTableElement>(null);
    const [active, setActive] = useState<{ ri: number; ci: number } | null>(null);
    const [hovered, setHovered] = useState<string | null>(null);
    const [focused, setFocused] = useState<string | null>(null);
    const hinted = hovered ?? focused;

    // A grid of what each figure opens: null where it opens nothing.
    const grid: (GainsFigureTarget | null)[][] = onOpen
        ? rows.map((r) => GAINS_COLUMNS.map((column) => (r.drill === null ? null
            : { drill: r.drill, column, name: r.drillName, rowKey: r.key })))
        : [];
    const firstFigure = (): { ri: number; ci: number } | null => {
        for (let ri = 0; ri < grid.length; ri++) {
            const ci = grid[ri]!.findIndex((t) => t !== null);
            if (ci >= 0) return { ri, ci };
        }
        return null;
    };
    const tabStop = active !== null && grid[active.ri]?.[active.ci] ? active : firstFigure();

    const step = (key: string, ri: number, ci: number): { ri: number; ci: number } | null | undefined => {
        const row = grid[ri]!;
        const along = (from: number, by: number) => {
            for (let c = from; c >= 0 && c < row.length; c += by) if (row[c]) return { ri, ci: c };
            return null;
        };
        const across = (by: number) => {
            for (let r = ri + by; r >= 0 && r < grid.length; r += by) if (grid[r]![ci]) return { ri: r, ci };
            return null;
        };
        switch (key) {
            case 'ArrowRight': return along(ci + 1, 1);
            case 'ArrowLeft': return along(ci - 1, -1);
            case 'ArrowDown': return across(1);
            case 'ArrowUp': return across(-1);
            case 'Home': return along(0, 1);
            case 'End': return along(row.length - 1, -1);
            default: return undefined;
        }
    };
    const onFigureKey = (e: KeyboardEvent<HTMLButtonElement>, ri: number, ci: number) => {
        const next = step(e.key, ri, ci);
        if (next === undefined) return;
        // Every arrow is the table's while a figure has focus: none scrolls the page.
        e.preventDefault();
        if (next === null) return;
        setActive(next);
        tableRef.current?.querySelector<HTMLButtonElement>(`[data-figure="${next.ri}:${next.ci}"]`)?.focus();
    };

    const figureText = (row: GainsTableRow, column: GainsColumn): ReactNode => {
        const amount = row.figures[column];
        const missing: readonly RateUnavailable[] = row.rateUnavailable.length > 0 ? row.rateUnavailable : resultMissing;
        if (amount === null) return <NoRate missing={missing} />;
        return isGainColumn(column) ? formatSignedChange(amount, row.currencyCode) : formatCurrency(amount, row.currencyCode);
    };

    const cell = (row: GainsTableRow, ri: number, ci: number, base: string): ReactNode => {
        const column = GAINS_COLUMNS[ci]!;
        const t = grid[ri]?.[ci] ?? null;
        const content = figureText(row, column);
        if (t === null) return <td key={column} className={base}>{content}</td>;
        const id = `${ri}:${ci}`;
        const isStop = tabStop !== null && tabStop.ri === ri && tabStop.ci === ci;
        const open = sameGainsFigure(drilled, t);
        // Under a finger there is no hover to say what a figure opens, so a touch table draws no hint.
        const hint = !touch && hinted === id;
        return (
            <td key={column} className={cn(base, 'relative p-0')}>
                <button
                    type="button"
                    data-figure={id}
                    tabIndex={isStop ? 0 : -1}
                    aria-describedby={hint ? hintId : undefined}
                    aria-current={open ? 'true' : undefined}
                    className={cn(
                        touch ? TOUCH_FIGURE : 'block w-full rounded-sm px-2 py-1 text-right',
                        'hover:outline-2 hover:-outline-offset-2 hover:outline-accent',
                        'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent',
                        open && 'bg-accent-soft font-semibold text-accent-soft-text outline-2 -outline-offset-2 outline-accent',
                    )}
                    onClick={() => onOpen!(t)}
                    onKeyDown={(e) => onFigureKey(e, ri, ci)}
                    onFocus={() => { setActive({ ri, ci }); setFocused(id); }}
                    onBlur={() => setFocused((f) => (f === id ? null : f))}
                    onMouseEnter={() => setHovered(id)}
                    onMouseLeave={() => setHovered((h) => (h === id ? null : h))}
                >
                    {content}
                </button>
                {hint ? (
                    <span
                        id={hintId}
                        role="tooltip"
                        className="pointer-events-none absolute top-full right-0 z-30 mt-1 whitespace-nowrap rounded border border-border bg-surface px-1.5 py-0.5 text-left font-sans text-[0.6875rem] font-normal leading-[1rem] text-text shadow-sm"
                    >
                        {SALES_HINT}
                    </span>
                ) : null}
            </td>
        );
    };

    const bucketed = result.periodTotals.length > 0;
    return (
        <TouchFrame touch={touch} label={label} watch={rows.length}>
        <div className={cn('relative', touch ? undefined : scrollClassName)}>
            <table ref={tableRef} aria-label={label} className="w-full border-collapse text-xs">
                <thead>
                    <tr className={touch ? TOUCH_ROW : undefined}>
                        <th scope="col" className={cn(HEAD, 'w-full text-left', touch && cn(TOUCH_FIRST_HEAD, TOUCH_FIRST_COLUMN))}>{gainsGroupHeader(grouping)}</th>
                        {GAINS_COLUMNS.map((c) => <th key={c} scope="col" className={HEAD}>{GAINS_COLUMN_LABELS[c]}</th>)}
                    </tr>
                </thead>
                <tbody>
                    {rows.map((row, ri) => {
                        const total = row.kind === 'total';
                        const period = row.kind === 'period';
                        const base = total ? TOTAL : cn(CELL, period && 'font-semibold');
                        return (
                            <tr key={row.key} className={touch ? TOUCH_ROW : undefined}>
                                <th
                                    scope="row"
                                    className={cn(
                                        'py-1 pr-2 text-left text-text',
                                        total ? 'border-t border-border-strong font-semibold' : 'border-b border-border',
                                        period ? 'font-semibold' : !total && 'font-normal',
                                        touch && cn(TOUCH_FIRST_CELL, TOUCH_FIRST_COLUMN),
                                        bucketed && row.kind === 'group' && 'pl-4',
                                    )}
                                >
                                    {row.name}
                                </th>
                                {GAINS_COLUMNS.map((_, ci) => cell(row, ri, ci, cn(base, total && ci === GAINS_COLUMNS.length - 1 && 'font-semibold')))}
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </div>
        </TouchFrame>
    );
}
