import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight } from 'lucide-react';

import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';
import { formatCurrency, formatSignedChange } from '@/lib/money';
import type { RateUnavailable } from '@/lib/types';
import type { ReportResult, ReportSortBy, ReportSortDir, ReportSpec } from '@/types/report';

import { NoRate } from '../home/Money';
import { GroupName } from './GroupName';
import { GROUP_LABELS, fullGroupName, groupNameParts, leafOnly, type GroupNameParts } from './groupLabel';
import { currencyRules } from './reportCurrency';
import { DRILL_HINT, drillGroupOf, sameFigure, type DrillGroup, type DrillTarget, type DrillWindow } from './reportDrill';
import { TouchFrame } from './phone/PhoneDataTable';
import { TOUCH_FIGURE, TOUCH_ROW } from './phone/touchTable';
import { windowLabel } from './reportPeriods';
import type { PivotRow } from './reportPivot';
import {
    TAG_COUNT_NOTE, averageHeader, averageNote, formatChangePercent, formatShare, nextSort, parentKeys,
    rowsInSeveralCurrencies, sortRows, sortShown, sortsMoney, tableColumns, tableSortOf, totalHasShare, visibleRows,
    type TableSort,
} from './reportTableModel';

/** Indent per depth. A lookup, because Tailwind cannot see a computed class. */
const DEPTH_PAD = ['', 'pl-3', 'pl-6', 'pl-8', 'pl-10'] as const;
/**
 * The touch variant's: the first level is set in from the table's edge by the column's own padding, and each
 * level under it is one step further in. A leaf has no empty place for a fold toggle, so a top-level leaf, a
 * parent's toggle and the header all start from the same edge.
 */
const TOUCH_DEPTH_PAD = ['pl-3', 'pl-6', 'pl-fixed-36px', 'pl-12', 'pl-fixed-56px'] as const;

/**
 * The touch variant's first column, row headers and total row alike: a width of its own, since left
 * to its content the column shrinks to the longest word and a name breaks inside it (the fold toggle
 * drops above the name, a period or an account name wraps). Wide enough for the toggle and a
 * category's name; a longer name is cut at the maximum.
 */
const TOUCH_FIRST_COLUMN = 'min-w-fixed-128px max-w-fixed-176px';

function padFor(depth: number, touch: boolean): string {
    const pads = touch ? TOUCH_DEPTH_PAD : DEPTH_PAD;
    return pads[Math.min(depth, pads.length - 1)];
}

const HEAD = 'sticky top-0 z-10 border-b border-border bg-surface-muted px-2 py-1 text-right text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider';
const CELL = 'border-b border-border px-2 py-1 text-right font-mono tabular-nums text-text';
const TOTAL_CELL = 'border-t border-border-strong px-2 py-1 text-right font-mono tabular-nums text-text';
/** The column the comparison starts at is set off from the window's own figures (ADR-0104 D4). */
const SEP = 'border-l border-border';
const NOTE = 'mt-2 text-[0.6875rem] leading-[1.4] text-text-muted';
/** The phone's footnotes are 13px (PHONE_FIELD_TEXT.note). */
const TOUCH_NOTE = cn('mt-2 text-text-muted', PHONE_FIELD_TEXT.note);
/** The mark a Tag report's % of total and its footnote share. */
const TAG_MARK = '*';
/** The Total row's name, as a drill-down heads it. */
const TOTAL_NAME: GroupNameParts = { parents: [], leaf: 'Total' };

/** A figure column that opens its transactions: the window's periods, its Total, and the compared window's. */
interface FigureColumn {
    /** The period, or null for the whole range. */
    period: string | null;
    window: DrillWindow;
}

/** The sort a header click sets on the spec; both absent is the default order. */
export interface SortPatch {
    sortBy: ReportSortBy | undefined;
    sortDir: ReportSortDir | undefined;
}

/**
 * The roll-up's folds, held by the page that draws the table instead of by the table (ADR-0135 D2): the
 * phone prints Expand all and Collapse all above the table, so the fold state has to be where both can
 * reach it. `collapsed` is the keys of the rows folded shut; `onChange` is given the whole next set.
 */
export interface ReportTableFold {
    collapsed: ReadonlySet<string>;
    onChange: (collapsed: ReadonlySet<string>) => void;
}

/**
 * A report as a table: one row per group, one column per period, the group's
 * Total, and beside it its average, its share of the total or its comparison; the
 * server's totals underneath, and the notes that say what the rows do and do not
 * add up to. The table scrolls inside `scrollClassName`; the notes stay under it.
 *
 * EVERY FIGURE IS THE SERVER'S (ADR-0109 D8): a row's Total is its group total, an
 * average, a share and a change are the server's, and the Total row is the
 * server's totals. None is a sum of the cells shown.
 *
 * THE CONTROLS ARE OPT-IN, so a home tile shares the table and stays a fixed
 * answer (ADR-0104 D2): `onDrill` makes the figures open their transactions,
 * `onSort` makes the headers sort, `collapsible` gives a roll-up's parents a
 * disclosure. A sort the spec carries is applied either way; it is part of what a
 * saved report is.
 *
 * ONE TAB STOP FOR THE FIGURES. Tab reaches one figure (the last one focused, else
 * the first); the arrow keys move between figures, Home and End along a row, and
 * Enter opens one. A figure the pointer is over, or that has focus, is outlined in
 * the accent and says it opens its transactions.
 *
 * `touch` is the phone's drawing of the same table (ADR-0135 D2): every row, sort header, fold toggle
 * and figure cell is 44px tall, the table sits in a `PhoneDataTable` (a sideways scroller that holds
 * the first column and the header row, with the notes under it), and a figure says nothing on hover,
 * as there is no hover under a finger. `scrollClassName` is the desktop's scroll box and is not used
 * with `touch`. Without it the markup is the desktop's, byte for byte.
 */
export function ReportTable({
    spec, result, rows, periods, scrollClassName, onDrill, drilled = null, onSort, collapsible = false,
    groupHeader: groupHeaderLabel, totalOnly = false, groupDrill, label, openFilled = false,
    touch = false, external,
}: {
    spec: ReportSpec;
    result: ReportResult;
    /** The groups, as `pivot` orders them, with no direct rows. */
    rows: readonly PivotRow[];
    periods: readonly string[];
    scrollClassName: string;
    /** Opens a figure's transactions. Absent, the figures are plain text. */
    onDrill?: (target: DrillTarget) => void;
    /** The figure whose transactions are open, outlined while they are. */
    drilled?: DrillTarget | null;
    /**
     * The open figure is filled with the accent too, as the investment reports' open
     * figures are (ADR-0118); Income and Expenses' is outlined only.
     */
    openFilled?: boolean;
    /** Sets the spec's sort. Absent, the headers are plain text. */
    onSort?: (sort: SortPatch) => void;
    /** Gives a rolled-up parent a disclosure, and the corner Expand all and Collapse all. */
    collapsible?: boolean;
    /**
     * The first column's header, for a report whose groups are not the aggregation's
     * (Investment income's "Security", ADR-0118). Absent, the group-by's own name.
     */
    groupHeader?: string;
    /**
     * Only the periods and the Total: no Average, share or comparison column, for a
     * report that shows none (Investment income, ADR-0118 D9). Absent, the aggregation's.
     */
    totalOnly?: boolean;
    /**
     * What a row's figures open, for a report whose groups are not the aggregation's
     * (Investment income's "(no security)" group, which has no id). Absent, the
     * group-by's own rule (drillGroupOf).
     */
    groupDrill?: (row: PivotRow) => DrillGroup | null;
    /** The table's accessible name, for a page that names its table (ADR-0118's reports). Absent, none. */
    label?: string;
    /** The phone's drawing (see above). Absent, the desktop's. */
    touch?: boolean;
    /**
     * The roll-up's folds, held by the caller. Given, the table folds by them and draws no Expand all or
     * Collapse all of its own: the caller prints those where it wants them (`rollupParentKeys` says which
     * rows fold). Absent, the table keeps its own folds, with the two controls in its corner.
     */
    external?: ReportTableFold;
}) {
    // The totals combine accounts, so they are in the reporting currency; each row is in
    // its own, an account's own currency when grouped by account (ADR-0114 D7).
    const reporting = result.currencyCode;
    const periodTotals = new Map(result.periodTotals.map((t) => [t.period, t]));
    const { missing } = currencyRules(result, spec);
    const columns = totalOnly ? { average: false, percent: false, compare: false } : tableColumns(spec, result);
    const sort = tableSortOf(spec);
    const applied: TableSort | null = sortShown(sort, columns) ? sort : null;
    const hintId = useId();
    const tagNoteId = useId();
    const tableRef = useRef<HTMLTableElement>(null);

    // Roll-up off has no disclosure: a parent's row is then its own postings only,
    // and folding its children away would hide money no row shows.
    const disclosing = collapsible && spec.rollup === true && spec.groupBy === 'Category';
    const [ownCollapsed, setOwnCollapsed] = useState<ReadonlySet<string>>(() => new Set());
    const collapsed = external?.collapsed ?? ownCollapsed;
    const changeCollapsed = (next: (was: ReadonlySet<string>) => ReadonlySet<string>) => {
        if (external) external.onChange(next(external.collapsed));
        else setOwnCollapsed(next);
    };
    const sorted = sortRows(rows, applied, reporting);
    const parents = disclosing ? parentKeys(sorted) : new Set<string>();
    const shown = disclosing ? visibleRows(sorted, collapsed) : sorted;

    // A figure's own missing rates where it names them, else every one the result needed.
    const noRate = (rateUnavailable: readonly RateUnavailable[] | undefined) => (
        <NoRate missing={rateUnavailable && rateUnavailable.length > 0 ? rateUnavailable : missing} />
    );
    const figure = (
        amount: number | null, rateUnavailable: readonly RateUnavailable[] | undefined, currency: string,
    ): ReactNode => (amount === null ? noRate(rateUnavailable) : formatCurrency(amount, currency));

    // The figures that open their transactions, as a grid of rows (the groups shown,
    // then Total) by columns (periods, Total, Previous); null where a cell has no
    // figure to open ("—", a period with no postings, a group new to this window).
    const figureColumns: FigureColumn[] = [
        ...periods.map((p) => ({ period: p, window: 'current' as const })),
        { period: null, window: 'current' },
        ...(columns.compare ? [{ period: null, window: 'previous' as const }] : []),
    ];
    const target = (group: DrillGroup, name: GroupNameParts, column: FigureColumn, amount: number | null, currencyCode: string): DrillTarget =>
        ({ group, name, period: column.period, window: column.window, amount, currencyCode });
    const rowTargets = (row: PivotRow): (DrillTarget | null)[] => {
        const group = groupDrill ? groupDrill(row) : drillGroupOf(row, spec.groupBy);
        const name = groupNameParts(spec.groupBy, row.name, row.path);
        return figureColumns.map((column) => {
            if (group === null) return null;
            if (column.window === 'previous') {
                const g = row.group;
                return g && g.isNew !== true ? target(group, name, column, g.previous, row.currencyCode) : null;
            }
            if (column.period !== null) {
                return row.byPeriod.has(column.period)
                    ? target(group, name, column, row.byPeriod.get(column.period)!, row.currencyCode)
                    : null;
            }
            return row.previousOnly || row.group === undefined ? null : target(group, name, column, row.total, row.currencyCode);
        });
    };
    const totalTargets: (DrillTarget | null)[] = figureColumns.map((column) => {
        const all: DrillGroup = { by: 'total' };
        if (column.window === 'previous') {
            // As a group's: a compared total that is new has no figure there to open.
            const previous = result.previous;
            return previous && previous.isNew !== true ? target(all, TOTAL_NAME, column, previous.total, reporting) : null;
        }
        if (column.period !== null) {
            const t = periodTotals.get(column.period);
            return t === undefined ? null : target(all, TOTAL_NAME, column, t.amount, reporting);
        }
        return target(all, TOTAL_NAME, column, result.total, reporting);
    });
    const grid = onDrill ? [...shown.map(rowTargets), totalTargets] : [];

    // The figure Tab reaches: the last one focused, else the first there is.
    const [active, setActive] = useState<{ ri: number; ci: number } | null>(null);
    const firstFigure = (): { ri: number; ci: number } | null => {
        for (let ri = 0; ri < grid.length; ri++) {
            const ci = grid[ri]!.findIndex((t) => t !== null);
            if (ci >= 0) return { ri, ci };
        }
        return null;
    };
    const tabStop = active !== null && grid[active.ri]?.[active.ci] ? active : firstFigure();
    const [hovered, setHovered] = useState<string | null>(null);
    const [focused, setFocused] = useState<string | null>(null);
    const hinted = hovered ?? focused;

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

    /**
     * A cell's content: its figure, opening its transactions when it has a target.
     * `strong` is the grand total's weight.
     */
    const cell = (
        ri: number, ci: number, content: ReactNode, className: string, strong = false,
    ): ReactNode => {
        const t = onDrill ? grid[ri]?.[ci] ?? null : null;
        if (t === null) return <td key={ci} className={cn(className, strong && 'font-semibold')}>{content}</td>;
        const id = `${ri}:${ci}`;
        const isStop = tabStop !== null && tabStop.ri === ri && tabStop.ci === ci;
        const open = sameFigure(drilled, t);
        // Under a finger there is no hover to say what a figure opens, so a touch table draws no hint.
        const hint = !touch && hinted === id;
        return (
            <td key={ci} className={cn(className, 'relative p-0', strong && 'font-semibold')}>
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
                        open && 'outline-2 -outline-offset-2 outline-accent',
                        open && openFilled && 'bg-accent-soft font-semibold text-accent-soft-text',
                    )}
                    onClick={() => onDrill!(t)}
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
                        {DRILL_HINT}
                    </span>
                ) : null}
            </td>
        );
    };

    /** How the table is sorted by `column`, if it is. */
    const sortedBy = (column: ReportSortBy) => (applied?.by === column ? applied.dir : null);
    const ariaSort = (column: ReportSortBy) => {
        const on = sortedBy(column);
        return on === 'desc' ? 'descending' : on === 'asc' ? 'ascending' : undefined;
    };
    /** A header's label, a button that sorts its column when the table may sort, with an arrow while it does. */
    const sortLabel = (column: ReportSortBy, label: ReactNode, describedBy?: string): ReactNode => {
        if (!onSort) return label;
        const on = sortedBy(column);
        return (
            <button
                type="button"
                aria-describedby={describedBy}
                className={cn(
                    'inline-flex items-center gap-0.5 rounded-sm uppercase tracking-wider hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                    touch && 'min-h-control-44px',
                )}
                onClick={() => {
                    const next = nextSort(sort, column);
                    onSort({ sortBy: next?.by, sortDir: next?.dir });
                }}
            >
                {label}
                {on === 'desc' ? <ArrowDown aria-hidden className="size-icon-2xs" />
                    : on === 'asc' ? <ArrowUp aria-hidden className="size-icon-2xs" /> : null}
            </button>
        );
    };
    const sortHead = (column: ReportSortBy, label: ReactNode, describedBy?: string) => (
        <th
            key={column}
            className={cn(HEAD, sortedBy(column) !== null ? 'text-text' : 'text-text-muted')}
            aria-sort={ariaSort(column)}
        >
            {sortLabel(column, label, describedBy)}
        </th>
    );

    const groupHeader = groupHeaderLabel ?? GROUP_LABELS[spec.groupBy] ?? spec.groupBy;
    // With no periods the Total column is the window itself, so a comparison names
    // both windows; with periods, the comparison is of the row totals (ADR-0104 D4).
    const comparedWindows = columns.compare && periods.length === 0;
    const totalHeader = comparedWindows && result.fromUtc !== null && result.toUtc !== null
        ? windowLabel(result.fromUtc, result.toUtc)
        : 'Total';
    const previousHeader = comparedWindows && result.previous
        ? `Previous (${windowLabel(result.previous.fromUtc, result.previous.toUtc)})`
        : spec.compare === 'PreviousYear' ? 'Previous year' : 'Previous period';
    const tagShares = columns.percent && spec.groupBy === 'Tag';
    const note = columns.average ? averageNote(spec, result) : null;
    const noteClass = touch ? TOUCH_NOTE : NOTE;
    const sortedWithinCurrency = applied !== null && sortsMoney(applied.by) && rowsInSeveralCurrencies(rows);

    const totalIndex = figureColumns.findIndex((c) => c.period === null && c.window === 'current');
    const previousIndex = figureColumns.findIndex((c) => c.window === 'previous');

    return (
        <>
            {/* A touch table sits in the phone's sideways scroller, with its notes under it; the
                desktop's is the page's own scroll box. */}
            <TouchFrame
                touch={touch}
                label={label ?? 'Report table'}
                watch={[shown.length, periods.length, columns.average, columns.percent, columns.compare].join(':')}
            >
            <div className={touch ? undefined : scrollClassName}>
                <table ref={tableRef} aria-label={label} className="w-full border-collapse text-xs">
                    <thead>
                        <tr className={touch ? TOUCH_ROW : undefined}>
                            {/* The corner: sticky both ways, so it
                                never slides under either neighbour. */}
                            <th
                                className={cn(
                                    'sticky top-0 left-0 z-20 border-b border-border bg-surface-muted py-1 pr-2 text-left text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider',
                                    sortedBy('Group') !== null ? 'text-text' : 'text-text-muted',
                                    touch && 'pl-3',
                                )}
                                aria-sort={ariaSort('Group')}
                            >
                                {sortLabel('Group', groupHeader)}
                                {disclosing && parents.size > 0 && external === undefined ? (
                                    // Not saved with the report: which rows are open is how
                                    // it is being read, not what it is. One line, or the
                                    // corner grows a row taller than every header beside
                                    // it; a control, so off paper (ADR-0117 D8).
                                    <span data-print="hide" className="ml-3 whitespace-nowrap text-[0.6875rem] font-medium normal-case tracking-normal">
                                        <button
                                            type="button"
                                            className={cn(
                                                'rounded-sm text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                                                touch && 'min-h-control-44px',
                                            )}
                                            onClick={() => changeCollapsed(() => new Set())}
                                        >
                                            Expand all
                                        </button>
                                        <span aria-hidden className="text-text-subtle"> · </span>
                                        <button
                                            type="button"
                                            className={cn(
                                                'rounded-sm text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                                                touch && 'min-h-control-44px',
                                            )}
                                            onClick={() => changeCollapsed(() => new Set(parents))}
                                        >
                                            Collapse all
                                        </button>
                                    </span>
                                ) : null}
                            </th>
                            {/* A period on one line: a browser breaks "2026-01" at its
                                hyphen. A wide table scrolls instead. */}
                            {periods.map((p) => (
                                <th key={p} className={cn(HEAD, 'whitespace-nowrap text-text-muted')}>{p}</th>
                            ))}
                            {sortHead('Total', totalHeader)}
                            {columns.average ? sortHead('Average', averageHeader(spec.bucket)) : null}
                            {columns.percent ? sortHead(
                                'Percent',
                                tagShares ? <>% of total<span aria-hidden>{TAG_MARK}</span></> : '% of total',
                                tagShares ? tagNoteId : undefined,
                            ) : null}
                            {columns.compare ? (
                                <>
                                    <th className={cn(HEAD, SEP, 'text-text-muted')}>{previousHeader}</th>
                                    {sortHead('Change', 'Change')}
                                    <th className={cn(HEAD, 'text-text-muted')}>Change %</th>
                                </>
                            ) : null}
                        </tr>
                    </thead>
                    <tbody>
                        {shown.map((row, ri) => {
                            const g = row.group;
                            const parts = row.depth === 0
                                ? groupNameParts(spec.groupBy, row.name, row.path)
                                : leafOnly(spec.groupBy, row.name);
                            const isParent = parents.has(row.key);
                            const isCollapsed = collapsed.has(row.key);
                            const rates = g?.rateUnavailable;
                            // The previous figure names the previous window's gaps; a change needs
                            // both windows, so it names either's, as the Total row does.
                            const previousRates = g?.previousRateUnavailable;
                            const changeRates = [...(rates ?? []), ...(previousRates ?? [])];
                            const toggle = disclosing ? (
                                isParent ? (
                                    <button
                                        type="button"
                                        aria-expanded={!isCollapsed}
                                        aria-label={fullGroupName(groupNameParts(spec.groupBy, row.name, row.path))}
                                        className={cn(
                                            // A touch toggle starts at the table's edge (back over the name column's own
                                            // padding) and its 44px is the whole gap before the name.
                                            touch ? '-ml-3 inline-flex' : 'mr-1 inline-flex',
                                            touch ? 'size-control-44px shrink-0' : 'w-fixed-12px',
                                            'items-center justify-center rounded-sm align-middle text-text-subtle hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                                        )}
                                        onClick={() => changeCollapsed((c) => {
                                            const next = new Set(c);
                                            if (next.has(row.key)) next.delete(row.key); else next.add(row.key);
                                            return next;
                                        })}
                                    >
                                        {isCollapsed
                                            ? <ChevronRight aria-hidden className="size-icon-xs" />
                                            : <ChevronDown aria-hidden className="size-icon-xs" />}
                                    </button>
                                ) : touch ? null : <span aria-hidden className="mr-1 inline-block w-fixed-12px" />
                            ) : null;
                            // A touch row keeps the toggle and the name on one line; a name too long for
                            // the column is cut, and carries the whole name as its title.
                            // Indented, a row's parent is the row above it, which names it. At the top
                            // level nothing does, so a subcategory whose parent has no row here is
                            // shown under its whole path.
                            const name = touch
                                ? <span className="min-w-0 truncate"><GroupName wrap parts={parts} /></span>
                                : <GroupName wrap parts={parts} />;
                            return (
                                <tr key={row.key} className={touch ? TOUCH_ROW : undefined}>
                                    {/* The name heads its row, so a screen reader names
                                        the group with each figure it reads across it. A
                                        header cell is centred and bold by default, so
                                        it is set left and at the weight a plain cell had.
                                        Its disclosure is named by the group too, so the
                                        header carries the name once. */}
                                    <th
                                        scope="row"
                                        aria-label={isParent ? fullGroupName(parts) : undefined}
                                        className={cn(
                                            'sticky left-0 z-10 border-b border-border bg-surface-muted py-1 pr-2 text-left',
                                            padFor(row.depth, touch),
                                            // A touch table's first column has a width of its own: left to
                                            // the content it collapses to the longest word, and the fold
                                            // toggle drops above the name.
                                            touch && TOUCH_FIRST_COLUMN,
                                            row.depth === 0 ? 'font-medium text-text' : 'font-normal text-text-muted',
                                        )}
                                    >
                                        {touch ? <div className="flex items-center whitespace-nowrap">{toggle}{name}</div> : <>{toggle}{name}</>}
                                    </th>
                                    {periods.map((p, ci) => cell(
                                        ri, ci,
                                        row.byPeriod.has(p) ? figure(row.byPeriod.get(p)!, row.rateUnavailable, row.currencyCode) : '—',
                                        CELL,
                                    ))}
                                    {cell(
                                        ri, totalIndex,
                                        // A group new to the compared window's past has
                                        // no figure in this one; nor has a group the
                                        // server sent no total for.
                                        row.previousOnly || g === undefined ? '—' : figure(row.total, rates, row.currencyCode),
                                        CELL,
                                    )}
                                    {columns.average ? (
                                        <td className={CELL}>
                                            {g === undefined ? '—' : figure(g.average, rates, row.currencyCode)}
                                        </td>
                                    ) : null}
                                    {columns.percent ? (
                                        <td className={CELL}>
                                            {g?.percent != null ? formatShare(g.percent)
                                                : result.total === null ? noRate(result.rateUnavailable) : '—'}
                                        </td>
                                    ) : null}
                                    {columns.compare ? (
                                        <>
                                            {cell(
                                                ri, previousIndex,
                                                g === undefined || g.isNew === true ? '—' : figure(g.previous, previousRates, row.currencyCode),
                                                cn(CELL, SEP),
                                            )}
                                            <td className={CELL}>
                                                {g === undefined ? '—'
                                                    : g.change === null ? noRate(changeRates)
                                                        : formatSignedChange(g.change, row.currencyCode)}
                                            </td>
                                            <td className={CELL}>
                                                {g === undefined ? '—'
                                                    : g.isNew === true ? 'new'
                                                        : g.changePercent === null ? noRate(changeRates)
                                                            : formatChangePercent(g.changePercent)}
                                            </td>
                                        </>
                                    ) : null}
                                </tr>
                            );
                        })}
                        <tr className={touch ? TOUCH_ROW : undefined}>
                            <th scope="row" className={cn('sticky left-0 z-10 border-t border-border-strong bg-surface-muted py-1 pr-2 text-left font-semibold text-text', touch && 'pl-3', touch && TOUCH_FIRST_COLUMN)}>
                                {disclosing && !touch ? <span aria-hidden className="mr-1 inline-block w-fixed-12px" /> : null}
                                Total
                            </th>
                            {/* The server's per-period totals, never a sum of the
                                rows above: under roll-up those overlap, and under
                                top-N some are not listed. */}
                            {periods.map((p, ci) => {
                                const periodTotal = periodTotals.get(p);
                                return cell(
                                    shown.length, ci,
                                    periodTotal === undefined ? '' : figure(periodTotal.amount, periodTotal.rateUnavailable, reporting),
                                    TOTAL_CELL,
                                );
                            })}
                            {cell(shown.length, totalIndex, figure(result.total, result.rateUnavailable, reporting), TOTAL_CELL, true)}
                            {columns.average ? (
                                <td className={TOTAL_CELL}>{figure(result.averageTotal, result.rateUnavailable, reporting)}</td>
                            ) : null}
                            {/* The Total row reads as a group's row does for the same
                                figures: nothing at the currency's places is no share,
                                and a compared total that is new reads "—" and "new"
                                (the server's isNew), never a zero or "no rate". */}
                            {columns.percent ? (
                                <td className={TOTAL_CELL}>
                                    {result.total === null ? noRate(result.rateUnavailable)
                                        : totalHasShare(result.total, reporting) ? formatShare(100) : '—'}
                                </td>
                            ) : null}
                            {columns.compare && result.previous ? (
                                <>
                                    {cell(
                                        shown.length, previousIndex,
                                        result.previous.isNew === true ? '—'
                                            : figure(result.previous.total, result.previous.rateUnavailable, reporting),
                                        cn(TOTAL_CELL, SEP),
                                    )}
                                    <td className={TOTAL_CELL}>
                                        {result.previous.change === null
                                            ? noRate([...(result.previous.rateUnavailable ?? []), ...(result.rateUnavailable ?? [])])
                                            : formatSignedChange(result.previous.change, reporting)}
                                    </td>
                                    <td className={TOTAL_CELL}>
                                        {result.previous.isNew === true ? 'new'
                                            : result.previous.changePercent === null
                                                ? noRate([...(result.previous.rateUnavailable ?? []), ...(result.rateUnavailable ?? [])])
                                                : formatChangePercent(result.previous.changePercent)}
                                    </td>
                                </>
                            ) : null}
                        </tr>
                    </tbody>
                </table>
            </div>
            </TouchFrame>

            <div className="shrink-0">
                {note !== null ? <p className={noteClass}>{note}</p> : null}
                {spec.topN !== undefined ? (
                    <p className={noteClass}>
                        Showing the top {spec.topN} by size. The total is every row in
                        range, including the ones not listed — so these rows add up to
                        less than it.
                    </p>
                ) : null}
                {spec.rollup && spec.groupBy === 'Category' ? (
                    <p className={noteClass}>
                        Roll-up is on: a parent row already includes its children, so the rows
                        are subtotals. The total is the true sum of postings, not the sum of
                        the rows above it.
                    </p>
                ) : null}
                {spec.groupBy === 'Tag' ? (
                    <p id={tagNoteId} className={noteClass}>
                        {tagShares ? `${TAG_MARK} ` : null}
                        {TAG_COUNT_NOTE}
                    </p>
                ) : null}
                {sortedWithinCurrency ? (
                    <p className={noteClass}>
                        Sorted within each currency, {reporting} first: an account&apos;s figure is
                        never ranked against one in another currency.
                    </p>
                ) : null}
            </div>
        </>
    );
}
