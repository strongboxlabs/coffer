import { formatCurrency, formatSignedChange } from '@/lib/money';
import type { HoldingsPerformanceResult, ReturnsReason } from '@/types/report';

import { NoRate } from '../../home/Money';
import { formatFraction, formatRate, reasonShort } from '../returnsModel';
import type { SummaryCell } from '../SummaryStrip';

import { holdingReasonSentence } from './holdingsPerformanceModel';

/**
 * The summary of the Holdings performance range: the holdings' value at the start, the
 * net bought, the income, the gain, the value at the end, the total return over the whole
 * range (time-weighted, not annualized) and the same as a yearly rate, all for the
 * combined line of the holdings together.
 *
 * Every figure is the server's (`combined`); the browser formats them. A figure that
 * needed an exchange rate the ledger does not hold reads "no rate", naming the pair and
 * day on hover (ADR-0114 D9); a rate the server did not give reads a dash with its reason.
 *
 * The cells are written once: the desktop's strip (`HoldingsPerformanceSummary`) and the phone's figure grid both draw them.
 */
export function holdingsPerformanceSummaryCells(result: HoldingsPerformanceResult): SummaryCell[] {
    const c = result.combined;
    const ccy = result.currencyCode;
    const missing = c.rateUnavailable;
    const money = (amount: number | null, signed = false) => (amount === null
        ? (missing.length > 0 ? <NoRate missing={missing} /> : '—')
        : signed ? formatSignedChange(amount, ccy) : formatCurrency(amount, ccy));
    const unavailable = (label: string, reason: ReturnsReason | null): SummaryCell => {
        if (missing.length > 0) return { label, value: <NoRate missing={missing} /> };
        return {
            label,
            value: <span title={holdingReasonSentence(reason) || undefined}>—</span>,
            note: reason === null ? undefined : reasonShort(reason),
        };
    };
    const totalReturn = (): SummaryCell => {
        const days = c.coveredDays;
        if (c.timeWeightedCumulative === null) return unavailable('Total return', c.reason);
        return {
            label: 'Total return',
            value: formatFraction(c.timeWeightedCumulative),
            note: days === null ? undefined
                : days === 0 ? 'under a day invested'
                    : `over ${days} ${days === 1 ? 'day' : 'days'} invested`,
        };
    };
    const yearly = (): SummaryCell => (c.timeWeightedAnnualized !== null
        ? { label: 'Time-weighted', value: formatRate(c.timeWeightedAnnualized), suffix: 'a year' }
        : unavailable('Time-weighted', c.reason));
    const cells: SummaryCell[] = [
        { label: 'Start value', value: money(c.startValue) },
        { label: 'Net bought', value: money(c.netBought, true) },
        { label: 'Income', value: money(c.income) },
        { label: 'Gain', value: money(c.gain, true) },
        { label: 'End value', value: money(c.endValue), note: `on ${result.to.slice(0, 10)}` },
        totalReturn(),
        yearly(),
    ];
    return cells;
}
