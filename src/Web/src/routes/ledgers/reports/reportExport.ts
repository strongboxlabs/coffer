import { safeFileName } from '@/lib/download';
import { formatInvariantAmount } from '@/lib/money';
import type { ReportResult, ReportSpec, ReturnsBenchmark, ReturnsSeries } from '@/types/report';

import { GROUP_LABELS, fullGroupName, groupNameParts } from './groupLabel';
import { describeRange } from './RangePicker';
import { windowLabel } from './reportPeriods';
import type { PivotRow } from './reportPivot';
import { sortRows, sortShown, tableColumns, tableSortOf, totalHasShare } from './reportTableModel';
import {
    benchmarkLabel, drawableBenchmark, reasonShort, returnsNote, seriesName,
} from './returnsModel';

/**
 * A report's table as a CSV file the browser builds (ADR-0117 D7): the
 * table as shown, from the server's figures and nothing else (ADR-0109 D8). Every
 * row, the ones a roll-up has folded away included, in the order the table sorts
 * them. The transactions behind a report are a different file, which the server
 * builds (`/reports/lines.csv`): only it reads memo and tags as the register shows them.
 *
 * A FIGURE IS WHAT THE SERVER SENT: a number in plain digits at its currency's
 * places (formatInvariantAmount), "no rate" where it needed a rate the ledger does
 * not hold, and nothing where the server sent no figure (a period a group had no
 * postings in). A share or a change in percent is a number to one place, as the
 * server rounded it; "new" where the compared figure is nothing at the currency's
 * places (the server's `isNew`), a group's and the Total's alike.
 *
 * A text cell a spreadsheet would run as a formula (one starting with = + - @, a tab
 * or a carriage return) is written with a leading ' , as the server's file does.
 */

/** What a figure the server could not convert reads in a file, as on screen. */
export const NO_RATE_CELL = 'no rate';

/** A spreadsheet runs a cell starting with one of these as a formula. */
const FORMULA_LEAD = /^[=+\-@\t\r]/;

/** A text cell: guarded against formulas, then quoted when it holds a separator, a quote or a line break. */
export function csvText(value: string): string {
    const safe = FORMULA_LEAD.test(value) ? `'${value}` : value;
    return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

// csvOf, percentCell and moneyCell are shared with each report's own CSV builder
// (Net worth, Account balances, Portfolio, …: ADR-0118), so every file is written alike.

/** The file's lines, each of cells already written, ended the way RFC 4180 ends them. */
export function csvOf(lines: readonly (readonly string[])[]): string {
    return lines.map((cells) => cells.join(',')).join('\r\n') + '\r\n';
}

/** A share or a change in percent, to the one place the server rounded it to. */
export const percentCell = (p: number): string => (p === 0 ? 0 : p).toFixed(1);

/** A money figure, or "no rate" where it is null. */
export const moneyCell = (amount: number | null, currency: string): string =>
    (amount === null ? NO_RATE_CELL : formatInvariantAmount(amount, currency));

/**
 * A quantity or a price as the server sent it, in plain digits: `String` writes a number
 * under a millionth (a fraction of a share, a coin at eight places) or of 21 digits in
 * exponent form, which is no longer plain digits as every money cell is. The digits are
 * the number's shortest form, only the point moved.
 */
export function quantityCell(q: number): string {
    const text = String(q === 0 ? 0 : q);
    const m = /^(-?)(\d+)(?:\.(\d+))?e([+-]\d+)$/.exec(text);
    if (m === null) return text;
    const [, sign, whole, fraction = '', exponent] = m;
    const digits = whole! + fraction;
    const point = whole!.length + Number(exponent);
    if (point <= 0) return `${sign}0.${'0'.repeat(-point)}${digits}`;
    if (point >= digits.length) return `${sign}${digits}${'0'.repeat(point - digits.length)}`;
    return `${sign}${digits.slice(0, point)}.${digits.slice(point)}`;
}

/**
 * The aggregation's table as CSV: a header row ("Category, 2026-01, …, Total (USD),
 * Average, % of total", and with a comparison "Previous …, Change, Change %"), a
 * row per group under its whole name ("Parent/Child", since a file has no indent to
 * say what a row is under), and the server's Total row last.
 *
 * The columns are the table's (tableColumns), so a comparison drops Average and %
 * as the table does. When every row is in the result's currency the Total header
 * names it; when a row is in another (an account in its own currency) a Currency
 * column says each row's, and no header names one currency for figures in several.
 */
export function tableCsv(
    spec: ReportSpec,
    result: ReportResult,
    rows: readonly PivotRow[],
    periods: readonly string[],
): string {
    const reporting = result.currencyCode;
    const columns = tableColumns(spec, result);
    const sort = tableSortOf(spec);
    const ordered = sortRows(rows, sortShown(sort, columns) ? sort : null, reporting);
    const severalCurrencies = rows.some((r) => r.currencyCode !== reporting);

    // The table's own headers for the comparison (ReportTable): with no periods the
    // Total column is the window itself and Previous names the compared one.
    const comparedWindows = columns.compare && periods.length === 0;
    const totalName = comparedWindows && result.fromUtc !== null && result.toUtc !== null
        ? windowLabel(result.fromUtc, result.toUtc)
        : 'Total';
    const previousName = comparedWindows && result.previous
        ? `Previous (${windowLabel(result.previous.fromUtc, result.previous.toUtc)})`
        : spec.compare === 'PreviousYear' ? 'Previous year' : 'Previous period';

    const header = [
        GROUP_LABELS[spec.groupBy] ?? spec.groupBy,
        ...(severalCurrencies ? ['Currency'] : []),
        ...periods,
        severalCurrencies ? totalName : `${totalName} (${reporting})`,
        ...(columns.average ? ['Average'] : []),
        ...(columns.percent ? ['% of total'] : []),
        ...(columns.compare ? [previousName, 'Change', 'Change %'] : []),
    ].map(csvText);

    const lines: string[][] = [header];
    for (const row of ordered) {
        const g = row.group;
        const cur = row.currencyCode;
        const name = fullGroupName(groupNameParts(spec.groupBy, row.name, row.path));
        lines.push([
            csvText(name),
            ...(severalCurrencies ? [csvText(cur)] : []),
            ...periods.map((p) => (row.byPeriod.has(p) ? moneyCell(row.byPeriod.get(p)!, cur) : '')),
            g === undefined ? '' : moneyCell(row.total, cur),
            ...(columns.average ? [g === undefined ? '' : moneyCell(g.average, cur)] : []),
            ...(columns.percent
                ? [g?.percent != null ? percentCell(g.percent) : result.total === null ? NO_RATE_CELL : '']
                : []),
            ...(columns.compare ? [
                g === undefined ? '' : moneyCell(g.previous, cur),
                g === undefined ? '' : moneyCell(g.change, cur),
                g === undefined ? '' : g.isNew === true ? 'new'
                    : g.changePercent === null ? NO_RATE_CELL : percentCell(g.changePercent),
            ] : []),
        ]);
    }

    // Written as a group's line is for the same figures (the table's Total row does
    // the same): no share of a total that is nothing at the currency's places, and
    // "new" for a compared total the server marks new.
    const periodTotals = new Map(result.periodTotals.map((t) => [t.period, t.amount]));
    const previous = result.previous;
    lines.push([
        'Total',
        ...(severalCurrencies ? [csvText(reporting)] : []),
        ...periods.map((p) => (periodTotals.has(p) ? moneyCell(periodTotals.get(p)!, reporting) : '')),
        moneyCell(result.total, reporting),
        ...(columns.average ? [moneyCell(result.averageTotal, reporting)] : []),
        ...(columns.percent
            ? [result.total === null ? NO_RATE_CELL : totalHasShare(result.total, reporting) ? percentCell(100) : '']
            : []),
        ...(columns.compare && previous ? [
            moneyCell(previous.total, reporting),
            moneyCell(previous.change, reporting),
            previous.isNew === true ? 'new'
                : previous.changePercent === null ? NO_RATE_CELL : percentCell(previous.changePercent),
        ] : []),
    ]);
    return csvOf(lines);
}

/** A fraction (one hundredth is 1%) as the percent the Returns table prints, to one place. */
export const fractionCell = (f: number): string => percentCell(Math.round(f * 1000) / 10);

/**
 * The Returns report's table as CSV: a row per period end of each series, with the
 * series and its currency on every row (a file has no heading rows), the index, the
 * benchmark's index when the table shows one, the period return, the days covered,
 * the gain, the money-weighted return of the 12 months to that period end, and the
 * Note. Indexes and percentages at the one place the table prints them; a null
 * figure is blank and the Note says why, as on screen, except a missing rate,
 * which reads "no rate", and a money-weighted return's own reason.
 */
export function returnsTableCsv(
    series: readonly ReturnsSeries[],
    benchmark: ReturnsBenchmark | null,
    sinceInception: boolean,
): string {
    const bench = drawableBenchmark(benchmark) ? benchmark : null;
    const header = [
        'Series', 'Currency', 'Period end', 'Index',
        ...(bench ? [`${benchmarkLabel(bench.name, bench.symbol)} index`] : []),
        'Period return (%)', 'Days covered', 'Gain', 'Money-weighted, 12 mo (%)', 'Note',
    ].map(csvText);
    const lines: string[][] = [header];
    for (const s of series) {
        s.points.forEach((p, i) => {
            const missing = (reason: string | null) => (reason === 'rate_unavailable' ? NO_RATE_CELL : '');
            lines.push([
                csvText(seriesName(s)),
                csvText(s.currencyCode),
                p.periodEnd.slice(0, 10),
                p.index === null ? missing(p.indexUnavailableReason) : p.index.toFixed(1),
                ...(bench ? [p.benchmark === null ? missing(p.benchmarkUnavailableReason) : p.benchmark.toFixed(1)] : []),
                p.periodReturn === null ? '' : fractionCell(p.periodReturn),
                p.index === null ? '' : String(p.coveredDays),
                p.gain === null ? missing(p.gainUnavailableReason) : formatInvariantAmount(p.gain, s.currencyCode),
                p.mwrTrailingYear === null ? csvText(reasonShort(p.mwrUnavailableReason)) : fractionCell(p.mwrTrailingYear),
                csvText(returnsNote(s.points, i, bench, sinceInception)),
            ]);
        });
    }
    return csvOf(lines);
}

/**
 * A CSV file's name: the report's name, its range as the report says it, and what
 * the file holds after them ("Household spending Year to date transactions.csv",
 * ADR-0117 D7), made safe to save (safeFileName). A range's arrow reads "to".
 */
export function exportFileName(reportName: string, range: string, what?: string): string {
    const stem = [reportName, range.replace(/\s*→\s*/g, ' to '), what].filter((p) => p !== undefined && p !== '').join(' ');
    return safeFileName(stem, 'csv');
}

/** The range words a report's file names carry: the Range control's. */
export const fileRange = (spec: ReportSpec): string => describeRange(spec);

/** A CSV's text as a file: UTF-8 with a byte-order mark, so a spreadsheet reads its accents. */
export function csvBlob(text: string): Blob {
    return new Blob(['﻿', text], { type: 'text/csv;charset=utf-8' });
}
