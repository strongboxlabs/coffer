// What the Bills widget shows, as data: the desktop widget and the phone's Bills panel
// both draw these groups and these row facts, so the rows, their words and their actions
// cannot drift apart. No JSX here.

import { formatLedgerDateCompact, shiftDateInputValue } from '@/lib/dates';
import { estimateTitle, isEstimating } from '@/lib/reminderEstimate';
import type { ReminderSummary, UpcomingOccurrence } from '@/lib/types';

import { HEADER_HORIZON_DAYS, overdueBySeries, willAutoPost, type OverdueSeries } from './attention';

/** One row of Bills: an overdue series (one per series), or one occurrence. */
export type BillsRow =
    | { kind: 'overdue'; series: OverdueSeries }
    | { kind: 'occurrence'; occ: UpcomingOccurrence; auto: boolean };

export interface BillsGroup {
    label: string;
    rows: BillsRow[];
}

export interface BillsModel {
    /** The groups that still have a row after the limit, in order. */
    shown: BillsGroup[];
    /** Rows before the limit. */
    total: number;
    /** Rows the limit left out. */
    hidden: number;
    /** The last day of the horizon, `YYYY-MM-DD`. */
    last: string;
    /** An overdue series' amount: the earliest occurrence's, else the series' own, else 0. */
    amountOf: (s: OverdueSeries) => number;
}

/**
 * The groups of Bills: overdue (one row per series), today, the next seven days, and later
 * to the horizon, cut at `rowLimit` rows across the groups in order, so overdue is never the
 * part cut.
 */
export function buildBillsModel(input: {
    agenda: readonly UpcomingOccurrence[];
    reminders: readonly ReminderSummary[];
    today: string;
    autoPostEnabled: boolean;
    horizonDays: number;
    rowLimit: number;
    includeIncome: boolean;
    showPosted: boolean;
}): BillsModel {
    const { agenda, reminders, today, autoPostEnabled, horizonDays, rowLimit, includeIncome, showPosted } = input;
    const keep = (amount: number) => includeIncome || amount <= 0;
    const amountOf = (s: OverdueSeries) =>
        s.earliest?.amount ?? reminders.find((r) => r.id === s.reminderId)?.amount ?? 0;

    const overdue = overdueBySeries(agenda, reminders, today).filter((s) => keep(amountOf(s)));
    const last = shiftDateInputValue(today, horizonDays);
    const weekEnd = shiftDateInputValue(today, HEADER_HORIZON_DAYS);
    const ahead = agenda
        .filter((o) => o.date >= today && o.date <= last && keep(o.amount))
        .filter((o) => o.kind === 'reminder' || showPosted)
        .sort((a, b) => a.date.localeCompare(b.date) || (a.payee ?? '').localeCompare(b.payee ?? ''));

    const toRow = (occ: UpcomingOccurrence): BillsRow =>
        ({ kind: 'occurrence', occ, auto: willAutoPost(occ, today, autoPostEnabled) });
    const groups: BillsGroup[] = [
        { label: 'Overdue', rows: overdue.map((series) => ({ kind: 'overdue' as const, series })) },
        { label: 'Today', rows: ahead.filter((o) => o.date === today).map(toRow) },
        { label: `Next ${HEADER_HORIZON_DAYS} days`, rows: ahead.filter((o) => o.date > today && o.date <= weekEnd).map(toRow) },
        {
            label: `Later · to ${formatLedgerDateCompact(last)}`,
            rows: ahead.filter((o) => o.date > weekEnd).map(toRow),
        },
    ];

    // The row limit runs across the groups in order, so overdue is never the part cut.
    let budget = rowLimit;
    const shown = groups.map((g) => {
        const rows = g.rows.slice(0, Math.max(0, budget));
        budget -= rows.length;
        return { ...g, rows };
    }).filter((g) => g.rows.length > 0);
    const total = groups.reduce((n, g) => n + g.rows.length, 0);
    const hidden = total - shown.reduce((n, g) => n + g.rows.length, 0);
    return { shown, total, hidden, last, amountOf };
}

/**
 * A row's key: one per overdue series, one per occurrence. A posted occurrence
 * is its own row; a skip and its undo keep the row, whose Post or skip… and
 * Undo take each other's place.
 */
export function billsRowKey(row: BillsRow): string {
    return row.kind === 'overdue'
        ? row.series.reminderId
        : `${row.occ.reminderId}_${row.occ.date}_${row.occ.kind === 'scheduled' ? 'posted' : 'due'}`;
}

/** What an item of a Bills row's menu does: the desktop's context menu and the phone's actions sheet share them. */
export interface BillsRowItem {
    id: string;
    label: string;
    onSelect: () => void;
}

/** What the controls of a row do, handed in by the page that draws it. */
export interface BillsRowHandlers {
    canEdit: boolean;
    onAct: (occ: UpcomingOccurrence) => void;
    onEdit: (reminderId: string) => void;
    onOpenReminders: () => void;
}

export interface OverdueRowFacts {
    name: string;
    /** The earliest overdue occurrence in the window; null for a series overdue only before it. */
    earliest: UpcomingOccurrence | null;
    /** The series' source account's currency: the earliest occurrence's or, for a series overdue
     *  past the agenda's window, the series' own. None for a series with no single source: its
     *  amount is then a dash, never dollars. */
    currency: string | null;
    /** The estimate's title when the amount is an estimate, else null. */
    estimate: string | null;
    /** The series' next-due date when it is older than the look-back. */
    since: string | null;
}

export function overdueRowFacts(series: OverdueSeries, reminders: readonly ReminderSummary[]): OverdueRowFacts {
    const earliest = series.earliest;
    const summary = reminders.find((r) => r.id === series.reminderId);
    const currency = earliest?.currencyCode ?? summary?.currencyCode ?? null;
    // The amount is the earliest occurrence's, else the series' own (amountOf), so
    // whether it is an estimate is read from the same one.
    const estimateSource = earliest ?? summary;
    const estimate = currency !== null && isEstimating(estimateSource) ? estimateTitle(estimateSource.estimate) : null;
    return {
        name: series.payee ?? 'Untitled reminder',
        earliest,
        currency,
        estimate,
        since: series.overdueSince,
    };
}

/** The items of an overdue row's menu, in the desktop's words and order. */
export function overdueRowItems(
    series: OverdueSeries,
    reminders: readonly ReminderSummary[],
    h: BillsRowHandlers,
): BillsRowItem[] {
    const earliest = series.earliest;
    return [
        ...(h.canEdit && earliest ? [{ id: 'act', label: 'Post or skip…', onSelect: () => h.onAct(earliest) }] : []),
        ...(h.canEdit && series.latest && series.count > 1
            ? [{ id: 'latest', label: `Post the latest (skips ${series.count - 1} earlier)…`, onSelect: () => h.onAct(series.latest!) }]
            : []),
        ...(h.canEdit && reminders.some((r) => r.id === series.reminderId)
            ? [{ id: 'edit', label: 'Edit series…', onSelect: () => h.onEdit(series.reminderId) }]
            : []),
        { id: 'open', label: 'Open in Reminders', onSelect: h.onOpenReminders },
    ];
}

export interface OccurrenceRowFacts {
    name: string;
    /** The series' source account's currency; none for a series with no single source. */
    currency: string | null;
    estimate: string | null;
    /** A person's to post: a reminder the auto-post job will not post. */
    manual: boolean;
}

export function occurrenceRowFacts(occ: UpcomingOccurrence, auto: boolean): OccurrenceRowFacts {
    const currency = occ.currencyCode ?? null;
    return {
        name: occ.payee ?? 'Untitled reminder',
        currency,
        estimate: currency !== null && isEstimating(occ) ? estimateTitle(occ.estimate) : null,
        manual: occ.kind === 'reminder' && !auto,
    };
}

/** The items of an occurrence row's menu, in the desktop's words and order. */
export function occurrenceRowItems(occ: UpcomingOccurrence, manual: boolean, h: BillsRowHandlers): BillsRowItem[] {
    return [
        ...(h.canEdit && manual ? [{ id: 'act', label: 'Post or skip…', onSelect: () => h.onAct(occ) }] : []),
        ...(h.canEdit ? [{ id: 'edit', label: 'Edit series…', onSelect: () => h.onEdit(occ.reminderId) }] : []),
        { id: 'open', label: 'Open in Reminders', onSelect: h.onOpenReminders },
    ];
}
