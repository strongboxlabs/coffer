import { formatCurrency } from '@/lib/money';
import type { NetWorthHistory, NetWorthHistoryPoint } from '@/lib/types';
import type { BalancesResult, ReportTimeBucket } from '@/types/report';

import { balancesTableCsv } from '../balances/balancesModel';
import { csvOf, moneyCell } from '../reportExport';

/**
 * The Net worth report's words and files (ADR-0118 D5). Every figure is
 * the server's (ADR-0109 D8): assets, liabilities, net worth and each change come
 * with the points, the first change against the server's `previous` point, and the
 * browser adds nothing up.
 */

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const SHORT = MONTHS.map((m) => m.slice(0, 3));

/** A point's day, `yyyy-MM-dd`: the date of the instant it values (the end of that day). */
export const pointDay = (p: NetWorthHistoryPoint): string => p.asOf.slice(0, 10);

const parts = (day: string) => ({ y: Number(day.slice(0, 4)), m: Number(day.slice(5, 7)), d: Number(day.slice(8, 10)) });
const lastDayOfMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** Whether a day ends a period of the bucket: a point that does not is a period to date. */
function endsPeriod(day: string, bucket: ReportTimeBucket): boolean {
    const { y, m, d } = parts(day);
    const monthEnd = d === lastDayOfMonth(y, m);
    switch (bucket) {
        case 'Month': return monthEnd;
        case 'Quarter': return monthEnd && m % 3 === 0;
        case 'Year': return m === 12 && d === 31;
        default: return true;
    }
}

/**
 * Each point's label under the chart: a month by its name ("Jan"), a quarter ("Q1"),
 * a year ("2026"), a day ("Nov 3"); a period still running (today's point) by its
 * day ("Nov 28"). Months and quarters carry the year ("Jan '26") when the points
 * span more than one.
 */
export function pointLabels(days: readonly string[], bucket: ReportTimeBucket): string[] {
    const years = new Set(days.map((d) => d.slice(0, 4)));
    const yearMark = (day: string) => (years.size > 1 ? ` '${day.slice(2, 4)}` : '');
    return days.map((day) => {
        const { m, d } = parts(day);
        if (!endsPeriod(day, bucket) || bucket === 'Day' || bucket === 'None') return `${SHORT[m - 1]} ${d}`;
        if (bucket === 'Year') return day.slice(0, 4);
        if (bucket === 'Quarter') return `Q${m / 3}${yearMark(day)}`;
        return `${SHORT[m - 1]}${yearMark(day)}`;
    });
}

/**
 * What the oldest point's change is against (ADR-0118 D5): "January's change is against
 * 2025-12-31, when net worth was <the previous point's figure>." for a monthly report, "The first change
 * is against …" for any other period. Null when the server has no figure to say: no
 * point before the first, one before the ledger began, or one with no rate.
 */
export function firstChangeNote(history: NetWorthHistory, bucket: ReportTimeBucket): string | null {
    const first = history.points[0];
    const before = history.previous;
    if (first === undefined || before === null || before.noHistory || before.netWorth === null || first.change === null) {
        return null;
    }
    const subject = bucket === 'Month' ? `${MONTHS[parts(pointDay(first)).m - 1]}'s change` : 'The first change';
    return `${subject} is against ${pointDay(before)}, when net worth was ${formatCurrency(before.netWorth, history.currencyCode)}.`;
}

/**
 * The table as CSV, as the table shows it: newest first, each figure as the server
 * sent it in the reporting currency the headers name; "no rate" where a figure needed
 * a missing rate, and empty cells for a point before the ledger began and a change
 * the server could not give.
 */
export function netWorthTableCsv(history: NetWorthHistory): string {
    const c = history.currencyCode;
    const lines: string[][] = [['Date', `Assets (${c})`, `Liabilities (${c})`, `Net worth (${c})`, `Change (${c})`]];
    for (const p of [...history.points].reverse()) {
        if (p.noHistory) {
            lines.push([pointDay(p), '', '', '', '']);
            continue;
        }
        lines.push([
            pointDay(p), moneyCell(p.assets, c), moneyCell(p.liabilities, c), moneyCell(p.netWorth, c),
            p.change === null ? '' : moneyCell(p.change, c),
        ]);
    }
    return csvOf(lines);
}

/** The balances panel's rows as CSV: the Account balances report's file. */
export const netWorthBalancesCsv = (result: BalancesResult): string => balancesTableCsv(result);
