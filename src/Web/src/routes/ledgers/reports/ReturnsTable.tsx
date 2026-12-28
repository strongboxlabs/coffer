import { useEffect, useLayoutEffect, useRef, useState, type ComponentPropsWithoutRef, type ReactNode } from 'react';
import { TableVirtuoso } from 'react-virtuoso';

import { cn } from '@/lib/cn';
import { formatCurrency } from '@/lib/money';
import type { RateUnavailable } from '@/lib/types';
import type { ReturnsBenchmark, ReturnsReason, ReturnsSeries } from '@/types/report';

import { NoRate } from '../home/Money';
import { TouchFrame } from './phone/PhoneDataTable';
import { useReportScroller } from './phone/reportScroller';
import { TOUCH_FIRST_CELL, TOUCH_FIRST_HEAD, TOUCH_ROW } from './phone/touchTable';
import {
    benchmarkLabel, drawableBenchmark, formatFraction, formatIndex, formatRate,
    reasonSentence, reasonShort, returnsNote, seriesName,
} from './returnsModel';

/**
 * A touch row of figures and a series' heading row: none opens anything, so they are as tall as the drawing
 * gives them (30px) and the header row keeps the 44px of a sort header; only a target takes 44px.
 */
const TOUCH_READ_ROW = 'h-control-30px';

const TH = 'sticky top-0 z-10 border-b border-border bg-surface-muted px-2 py-1 text-right text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted';
const TD = 'whitespace-nowrap border-b border-border px-2 py-1 text-right font-mono tabular-nums text-text';
const NIL = 'whitespace-nowrap border-b border-border px-2 py-1 text-right font-mono tabular-nums text-text-subtle';

/**
 * Returns as a table: the verifiable counterpart of the chart. One block per
 * series, a row per period end.
 *
 * Every figure is the server's. The period return is derived there from the
 * index, the money-weighted rate of the 12 months ending at each row is solved
 * there, and this table adds, chains and annualises nothing. A figure the server could not give is a dash,
 * and the reason is said in words beside it: in the money-weighted cell when
 * that is the one missing, in the Note column otherwise. A figure that needs a
 * missing exchange rate reads "no rate", naming the pair and day on hover
 * (ADR-0114 D9).
 *
 * With a benchmark that is the ledger's, a column beside Index carries each
 * block's own benchmark, rebased by the server to that block's first invested
 * point (ADR-0114 D3).
 *
 * `touch` is the phone's drawing (ADR-0135 D2): a 44px header row and 30px rows (nothing here is pressed), the Period end column held at the left, the
 * table in a sideways scroller of its own (`PhoneDataTable`, named `label`). `scrollClassName` is the
 * desktop's scroll box and is not used with it.
 *
 * Inside a report frame's page scroller (`useReportScroller`) the `touch` table is windowed: every series
 * is flattened into one run of rows (its heading, then its period ends, in the order they are drawn
 * otherwise) and `TableVirtuoso` keeps in the page only the rows in view and a margin beyond them, so a
 * weekly series since inception costs what a screenful costs. The Period end column stays held, and the
 * table is still the one sideways scroller. The header row is held by `HeldHeader`: the sideways scroller
 * is the scrollport its own sticky cells stick to, and it never scrolls vertically, so a header that only
 * sticks there leaves with the first rows. Without a frame (a table drawn alone) it draws every row, as it
 * always has. A row's own cells are the same code either way.
 */
export function ReturnsTable({ series, benchmark = null, sinceInception, scrollClassName, touch = false, label = 'Returns' }: {
    series: readonly ReturnsSeries[];
    /** The result's benchmark; a column only while it is the ledger's. */
    benchmark?: ReturnsBenchmark | null;
    /** Whether the range starts at inception, where the first valued row is the first
     *  invested point; a range of dates starts wherever it opens. */
    sinceInception: boolean;
    scrollClassName: string;
    touch?: boolean;
    /** The scroll region's name under `touch`. */
    label?: string;
}) {
    const bench = drawableBenchmark(benchmark) ? benchmark : null;
    const scroller = useReportScroller();
    const table = (
        <TouchFrame touch={touch} label={label} watch={series.reduce((n, s) => n + s.points.length, 0)}>
        {/* Relative, so the screen-reader text in the cells (absolutely placed) is
            contained by this scroll box. Unpositioned, its containing block is the page's
            scroll area, where each sits as far down as its row and stretches the page: a
            second scrollbar beside the table's own. */}
        <div className={cn('relative', touch ? undefined : scrollClassName)}>
            {touch && scroller !== undefined ? (
                <WindowedRows series={series} benchmark={bench} sinceInception={sinceInception} scroller={scroller} />
            ) : (
                <table className="w-full border-collapse text-xs">
                    <thead>
                        <HeadRow benchmark={bench} touch={touch} />
                    </thead>
                    {series.map((s) => (
                        <SeriesRows
                            key={seriesKey(s)}
                            series={s}
                            heading={series.length > 1}
                            benchmark={bench}
                            sinceInception={sinceInception}
                            touch={touch}
                        />
                    ))}
                </table>
            )}
        </div>
        </TouchFrame>
    );
    return touch && scroller ? <HeldHeader scroller={scroller} benchmark={bench}>{table}</HeldHeader> : table;
}

/**
 * A figure the server left null: "no rate" when it needed a missing exchange rate and
 * the server named it, else a dash, with the reason on hover and spoken when `speak`.
 */
function NullCell({ reason, missing, speak }: {
    reason: ReturnsReason | null;
    missing: readonly RateUnavailable[];
    /** Off where the Note column already says why. */
    speak: boolean;
}) {
    if (reason === 'rate_unavailable' && missing.length > 0) {
        return <td className={NIL}><NoRate missing={missing} /></td>;
    }
    const sentence = speak ? reasonSentence(reason) : '';
    return (
        <td className={NIL} title={sentence === '' ? undefined : sentence}>
            —
            {sentence === '' ? null : <span className="sr-only">{sentence}</span>}
        </td>
    );
}

const seriesKey = (s: ReturnsSeries) => (s.scope === 'account' ? s.accountId : s.scope);

/** The header row, held at the top of the table. */
function HeadRow({ benchmark, touch }: { benchmark: ReturnsBenchmark | null; touch: boolean }) {
    return (
        <tr className={touch ? TOUCH_ROW : undefined}>
            <th className={cn(TH, 'text-left', touch && TOUCH_FIRST_HEAD)}>Period end</th>
            <th className={TH}>Index</th>
            {benchmark ? (
                <th
                    className={cn(TH, 'whitespace-nowrap')}
                    title={`${benchmarkLabel(benchmark.name, benchmark.symbol)}: total return, set to 100 at this block’s first invested point`}
                >
                    {benchmark.symbol} index<span className="sr-only">, benchmark, total return</span>
                </th>
            ) : null}
            <th className={TH}>Period return</th>
            <th className={TH}>Days covered</th>
            <th className={TH}>Gain</th>
            <th className={TH} title="Money-weighted return over the 12 months ending at this period end">
                Money-weighted, 12 mo
            </th>
            <th className={cn(TH, 'w-full text-left')}>Note</th>
        </tr>
    );
}

/**
 * The cell that names a series over its rows. `scope` is "rowgroup" where the series has a row group of its
 * own (the desktop drawing); a windowed table has one body for every series, so there it heads its own row.
 */
function SeriesHeadingCell({ series, benchmark, scope }: {
    series: ReturnsSeries;
    benchmark: ReturnsBenchmark | null;
    scope: 'rowgroup' | 'row';
}) {
    return (
        <th scope={scope} colSpan={benchmark ? 8 : 7} className="border-b border-border bg-surface-muted px-2 py-1 text-left text-[0.6875rem] font-semibold text-text-muted">
            {seriesName(series)}
            {/* The currency is spoken in its own words, with its separator: the
                margin that sets it off on screen is no break in the name a screen
                reader reads, which would join the two, and a separator at the edge
                of an element is trimmed from that name. */}
            {series.scope === 'account' ? (
                <>
                    <span aria-hidden="true" className="ml-2 font-normal text-text-subtle">{series.currencyCode}</span>
                    <span className="sr-only">, {series.currencyCode}</span>
                </>
            ) : null}
        </th>
    );
}

/**
 * The cells of one period end of a series: the one place a row's figures are drawn, for the desktop's
 * table and the phone's windowed one alike. `speakSeries` adds the series' name to the period end for a
 * screen reader, where the heading row that says it may be outside the rows drawn.
 */
function PointCells({ series, i, benchmark, sinceInception, touch, speakSeries }: {
    series: ReturnsSeries;
    i: number;
    benchmark: ReturnsBenchmark | null;
    sinceInception: boolean;
    touch: boolean;
    speakSeries: boolean;
}) {
    const p = series.points[i]!;
    return (
        <>
            {/* The period end heads its row, so each figure is read with its
                date. At the weight a plain cell had: a header cell is bold. */}
            <th scope="row" className={cn('whitespace-nowrap border-b border-border px-2 py-1 text-left font-mono font-normal tabular-nums text-text', touch && TOUCH_FIRST_CELL)}>
                {p.periodEnd.slice(0, 10)}
                {speakSeries ? <span className="sr-only">, {seriesName(series)}</span> : null}
            </th>
            {p.index === null
                ? <NullCell reason={p.indexUnavailableReason} missing={p.rateUnavailable} speak={false} />
                : <td className={TD}>{formatIndex(p.index)}</td>}
            {benchmark === null ? null : p.benchmark === null ? (
                // The Note says why: the index's own reason, or the benchmark's.
                <NullCell reason={p.benchmarkUnavailableReason} missing={p.benchmarkRateUnavailable} speak={false} />
            ) : (
                <td className={TD}>{formatIndex(p.benchmark)}</td>
            )}
            <td className={p.periodReturn === null ? NIL : TD}>
                {p.periodReturn === null ? '—' : formatFraction(p.periodReturn)}
            </td>
            <td className={p.index === null ? NIL : TD}>{p.index === null ? '—' : p.coveredDays}</td>
            {p.gain === null ? (
                <NullCell reason={p.gainUnavailableReason} missing={p.rateUnavailable} speak />
            ) : (
                <td className={TD}>{formatCurrency(p.gain, series.currencyCode)}</td>
            )}
            {p.mwrTrailingYear === null ? (
                <td className="whitespace-nowrap border-b border-border px-2 py-1 text-right text-[0.6875rem] text-text-muted" title={reasonSentence(p.mwrUnavailableReason)}>
                    {p.mwrUnavailableReason === null ? '—' : reasonShort(p.mwrUnavailableReason)}
                </td>
            ) : (
                <td className={TD}>{formatRate(p.mwrTrailingYear)}</td>
            )}
            <td className="border-b border-border px-2 py-1 text-left text-[0.6875rem] text-text-muted">
                {returnsNote(series.points, i, benchmark, sinceInception)}
            </td>
        </>
    );
}

function SeriesRows({ series, heading, benchmark, sinceInception, touch }: {
    series: ReturnsSeries;
    heading: boolean;
    benchmark: ReturnsBenchmark | null;
    sinceInception: boolean;
    touch: boolean;
}) {
    return (
        <tbody>
            {heading ? (
                // The series heads its own row group, so a screen reader says it with each
                // of the rows under it: every series lists the same period ends, and the
                // period end alone cannot tell the ledger's row from an account's. A column
                // group scope would head nothing, as the table has no column groups.
                <tr data-series-heading className={touch ? TOUCH_READ_ROW : undefined}>
                    <SeriesHeadingCell series={series} benchmark={benchmark} scope="rowgroup" />
                </tr>
            ) : null}
            {series.points.map((p, i) => (
                <tr key={p.periodEnd} className={touch ? TOUCH_READ_ROW : undefined}>
                    <PointCells series={series} i={i} benchmark={benchmark} sinceInception={sinceInception} touch={touch} speakSeries={false} />
                </tr>
            ))}
        </tbody>
    );
}

/**
 * The windowed table's header row, held at the top of the report page while its rows scroll (ADR-0135 D2).
 *
 * A header cell that is `sticky` sticks to its nearest scroll container, and in this table that is the
 * sideways scroller (`PhoneDataTable`): it scrolls across, never down, so the header would scroll off with the
 * first rows and a long table would lose its column names after one screen. So the held header is drawn
 * here, outside every scroller: a strip stuck to the top of the page's scroller, shown only while the table's
 * own header row is above that top and the table's end is still below it. It is a copy for the eye (hidden
 * from assistive technology, never a touch target): the table's own header row stays the one that is read.
 * Its columns take the widths of the table's own header cells, which the windowed rows set as they pass, and
 * it follows the table's sideways scroll, its first cell held at the left as the table's is.
 */
function HeldHeader({ scroller, benchmark, children }: {
    scroller: HTMLElement;
    benchmark: ReturnsBenchmark | null;
    children: ReactNode;
}) {
    const box = useRef<HTMLDivElement>(null);
    const strip = useRef<HTMLDivElement>(null);
    const left = useRef(0);
    const [shown, setShown] = useState(false);
    const [widths, setWidths] = useState<readonly number[]>([]);

    useEffect(() => {
        const root = box.current;
        if (root === null) return undefined;
        const head = () => Array.from(root.querySelectorAll('thead')).find((t) => t.closest('[data-held-header]') === null);
        const sync = () => {
            const h = head();
            if (h === undefined) {
                setShown(false);
                return;
            }
            const top = scroller.getBoundingClientRect().top;
            const row = h.getBoundingClientRect();
            setShown(row.top < top && root.getBoundingClientRect().bottom > top + row.height);
            const next = Array.from(h.rows[0]?.cells ?? [], (c) => c.getBoundingClientRect().width);
            setWidths((prev) => (prev.length === next.length && prev.every((w, i) => w === next[i]) ? prev : next));
        };
        // A scroll does not bubble, so the table's sideways scroller is heard from above, in the capture phase.
        const sideways = (e: Event) => {
            const el = e.target;
            const h = head();
            if (!(el instanceof HTMLElement) || h === undefined || !el.contains(h)) return;
            left.current = el.scrollLeft;
            if (strip.current !== null) strip.current.scrollLeft = el.scrollLeft;
        };
        sync();
        scroller.addEventListener('scroll', sync, { passive: true });
        root.addEventListener('scroll', sideways, true);
        const resized = new ResizeObserver(sync);
        resized.observe(root);
        return () => {
            scroller.removeEventListener('scroll', sync);
            root.removeEventListener('scroll', sideways, true);
            resized.disconnect();
        };
    }, [scroller]);

    // The strip is drawn when the header leaves the page, so it starts where the table is scrolled to.
    useLayoutEffect(() => {
        if (strip.current !== null) strip.current.scrollLeft = left.current;
    }, [shown, widths]);

    return (
        <div ref={box}>
            <div className="sticky top-0 z-30 h-0">
                {shown && widths.length > 0 ? (
                    <div
                        ref={strip}
                        aria-hidden
                        data-held-header=""
                        className="pointer-events-none absolute inset-x-px top-0 overflow-hidden bg-surface-muted"
                    >
                        <table className="border-collapse text-xs" style={{ tableLayout: 'fixed', width: widths.reduce((n, w) => n + w, 0) }}>
                            <colgroup>{widths.map((w, i) => <col key={i} style={{ width: w }} />)}</colgroup>
                            <thead><HeadRow benchmark={benchmark} touch /></thead>
                        </table>
                    </div>
                ) : null}
            </div>
            {children}
        </div>
    );
}

/** One row of the windowed table: a series' heading, or one of its period ends. */
type WindowRow =
    | { kind: 'heading'; key: string; series: ReturnsSeries }
    | { kind: 'point'; key: string; series: ReturnsSeries; i: number };

/** How far past each edge of the page's viewport rows stay drawn, in pixels (the windowed lists' margin). */
const OVERSCAN_PX = 400;

/** Every series as one run of rows, in the order the table draws them: its heading when there are several, then its period ends. */
function flattenSeries(series: readonly ReturnsSeries[]): WindowRow[] {
    const rows: WindowRow[] = [];
    for (const s of series) {
        const key = seriesKey(s);
        if (series.length > 1) rows.push({ kind: 'heading', key: `${key}|heading`, series: s });
        s.points.forEach((p, i) => rows.push({ kind: 'point', key: `${key}|${p.periodEnd}`, series: s, i }));
    }
    return rows;
}

/** The table's element: the desktop's classes on the one `<table>` the library lays its rows in. */
function WindowTable(props: ComponentPropsWithoutRef<'table'>) {
    return <table {...props} className="w-full border-collapse text-xs" />;
}

/** A row's element: the period-end row, or the series' heading row; both are 30px. */
function WindowRowElement({ item, ...props }: ComponentPropsWithoutRef<'tr'> & { item: WindowRow }) {
    return item.kind === 'heading'
        ? <tr {...props} data-series-heading="" className={TOUCH_READ_ROW} />
        : <tr {...props} className={TOUCH_READ_ROW} />;
}

/**
 * The phone's table drawn through `TableVirtuoso` against the page's scroller: the rows of every series
 * windowed as one run, the header row held above them (`HeldHeader`). `scroller` is null until the frame's scroller exists; the header
 * draws, the rows wait for it.
 */
function WindowedRows({ series, benchmark, sinceInception, scroller }: {
    series: readonly ReturnsSeries[];
    benchmark: ReturnsBenchmark | null;
    sinceInception: boolean;
    scroller: HTMLElement | null;
}) {
    const rows = flattenSeries(series);
    const several = series.length > 1;
    if (scroller === null) {
        return (
            <table className="w-full border-collapse text-xs">
                <thead><HeadRow benchmark={benchmark} touch /></thead>
            </table>
        );
    }
    return (
        <TableVirtuoso<WindowRow>
            customScrollParent={scroller}
            data={rows}
            computeItemKey={(_, row) => row.key}
            increaseViewportBy={{ top: OVERSCAN_PX, bottom: OVERSCAN_PX }}
            components={{ Table: WindowTable, TableRow: WindowRowElement }}
            fixedHeaderContent={() => <HeadRow benchmark={benchmark} touch />}
            itemContent={(_, row) => row.kind === 'heading'
                ? <SeriesHeadingCell series={row.series} benchmark={benchmark} scope="row" />
                : <PointCells series={row.series} i={row.i} benchmark={benchmark} sinceInception={sinceInception} touch speakSeries={several} />}
        />
    );
}
