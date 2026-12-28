import { formatCurrency, formatSignedChange } from '@/lib/money';
import type { ReturnsResult } from '@/lib/types/portfolio';

import { NoRate } from '../home/Money';
import { formatFraction, formatRate, reasonSentence, reasonShort, summaryEndDay, summaryStartDay } from './returnsModel';
import type { SummaryCell } from './SummaryStrip';

/**
 * The summary of the Returns report's range (ADR-0118 D10): the value at the
 * start, the money put in and taken out, the gain, the value at the end, the
 * money-weighted return a year, the total return over the range (time-weighted, not
 * annualized), and the time-weighted return a year, all for the combined line.
 *
 * Every figure is the server's (`summary`, what `/reports/returns` computes for the
 * same scope and window); the browser formats them. A figure that needed an exchange
 * rate the ledger does not hold reads "no rate", naming the pair and day on hover
 * (ADR-0114 D9); a rate the server could not solve reads a dash with its reason. The
 * figures open nothing (ADR-0118, call 13).
 *
 * The cells are written once: the desktop's strip (`ReturnsSummary`) and the phone's figure grid both draw them.
 */
export function returnsSummaryCells(summary: ReturnsResult, sinceInception: boolean): SummaryCell[] {
    const ccy = summary.currencyCode;
    const missing = summary.rateUnavailable;
    const money = (amount: number | null, signed = false) => (amount === null
        ? (missing.length > 0 ? <NoRate missing={missing} /> : '—')
        : signed ? formatSignedChange(amount, ccy) : formatCurrency(amount, ccy));
    /**
     * A return a year. As the home Investments tile says it: a rate over a figure that
     * needs a missing exchange rate is no rate at all, whatever reason the server gave.
     */
    const unavailable = (label: string, reason: string | null): SummaryCell => {
        if (missing.length > 0) return { label, value: <NoRate missing={missing} /> };
        return {
            label,
            value: <span title={reasonSentence(reason) || undefined}>—</span>,
            note: reason === null ? undefined : reasonShort(reason),
        };
    };
    const rate = (label: string, value: number | null, reason: string | null): SummaryCell => (
        value !== null ? { label, value: formatRate(value), suffix: 'a year' } : unavailable(label, reason));
    /**
     * The time-weighted growth over the whole range, not a year's rate: the same chain
     * as the time-weighted rate, so it is unavailable exactly when that is. It has no
     * minimum window, since nothing is extrapolated.
     */
    const totalReturn = (): SummaryCell => {
        const days = summary.timeWeightedCoveredDays;
        if (summary.timeWeightedCumulative === null) return unavailable('Total return', summary.timeWeightedUnavailableReason);
        return {
            label: 'Total return',
            value: formatFraction(summary.timeWeightedCumulative),
            note: days === null ? undefined
                : days === 0 ? 'under a day invested'
                    : `over ${days} ${days === 1 ? 'day' : 'days'} invested`,
        };
    };
    const contributions = summary.contributionsIn === null && summary.contributionsOut === null ? undefined : (
        <>
            in <span className="font-mono tabular-nums">{money(summary.contributionsIn, true)}</span>
            {' · '}out <span className="font-mono tabular-nums">{money(summary.contributionsOut, true)}</span>
        </>
    );
    const cells: SummaryCell[] = [
        { label: 'Start value', value: money(summary.startValue), note: `on ${summaryStartDay(summary, sinceInception)}` },
        { label: 'Net contributions', value: money(summary.netContributions, true), note: contributions, weight: 1.35 },
        { label: 'Gain', value: money(summary.gain, true) },
        { label: 'End value', value: money(summary.endValue), note: `on ${summaryEndDay(summary)}` },
        rate('Money-weighted', summary.moneyWeightedReturn, summary.moneyWeightedUnavailableReason),
        totalReturn(),
        rate('Time-weighted', summary.timeWeightedReturn, summary.timeWeightedUnavailableReason),
    ];
    return cells;
}
