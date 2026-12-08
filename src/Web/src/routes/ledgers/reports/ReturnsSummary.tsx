import { formatCurrency, formatSignedChange } from '@/lib/money';
import type { ReturnsResult } from '@/lib/types/portfolio';

import { NoRate } from '../home/Money';
import { formatRate, reasonSentence, reasonShort, summaryEndDay, summaryStartDay } from './returnsModel';
import { SummaryStrip, type SummaryCell } from './SummaryStrip';

/**
 * The summary of the Returns report's range (ADR-0118 D10): the value at the
 * start, the money put in and taken out, the gain, the value at the end, and the
 * money-weighted and time-weighted returns a year, all for the combined line.
 *
 * Every figure is the server's (`summary`, what `/reports/returns` computes for the
 * same scope and window); the browser formats them. A figure that needed an exchange
 * rate the ledger does not hold reads "no rate", naming the pair and day on hover
 * (ADR-0114 D9); a rate the server could not solve reads a dash with its reason. The
 * figures open nothing (ADR-0118, call 13).
 */
export function ReturnsSummary({ summary, sinceInception }: { summary: ReturnsResult; sinceInception: boolean }) {
    const ccy = summary.currencyCode;
    const missing = summary.rateUnavailable;
    const money = (amount: number | null, signed = false) => (amount === null
        ? (missing.length > 0 ? <NoRate missing={missing} /> : '—')
        : signed ? formatSignedChange(amount, ccy) : formatCurrency(amount, ccy));
    /**
     * A return a year. As the home Investments tile says it: a rate over a figure that
     * needs a missing exchange rate is no rate at all, whatever reason the server gave.
     */
    const rate = (label: string, value: number | null, reason: string | null): SummaryCell => {
        if (value !== null) return { label, value: formatRate(value), suffix: 'a year' };
        if (missing.length > 0) return { label, value: <NoRate missing={missing} /> };
        return {
            label,
            value: <span title={reasonSentence(reason) || undefined}>—</span>,
            note: reason === null ? undefined : reasonShort(reason),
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
        rate('Time-weighted', summary.timeWeightedReturn, summary.timeWeightedUnavailableReason),
    ];
    return <SummaryStrip label="Summary of the range" cells={cells} />;
}
