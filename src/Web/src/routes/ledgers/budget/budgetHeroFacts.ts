import { formatCurrency } from '@/lib/money';
import type { RateUnavailable } from '@/lib/types';

import { crossingDay, hasScheduled, pastBy, projectTo, type ScheduledDays } from './cumulative';

/** What the hero reads of the month. */
export interface BudgetHeroInputs {
    series: readonly number[];
    /** The baseline the band is drawn around; the projection reads the same one. */
    normal: readonly number[];
    scheduled: ScheduledDays;
    /** The month's whole spend, null when a rate it needs is missing. */
    actualTotal: number | null;
    /** The part of `actualTotal` dated after today, null when a rate is missing. */
    scheduledTotal: number | null;
    daysInMonth: number;
    elapsedDays: number;
    /** Sum of the table's marks, or null when nothing has usable history. */
    ceiling: number | null;
    currency: string;
    /** Every missing rate a figure of the month needed (ADR-0114 D9). */
    rateUnavailable: readonly RateUnavailable[];
}

/** The sentence under the figures that says where the month is heading. */
export interface HeroOutlook {
    tone: 'danger' | 'muted';
    text: string;
}

export type BudgetHeroFacts =
    /** A figure that needs a missing rate is not a figure (ADR-0114 D9): the totals read "no rate", and nothing is drawn, projected or dated from them. */
    | { kind: 'missing-rate' }
    | {
        kind: 'figures';
        spent: number;
        ceiling: number | null;
        /** "incl. $X scheduled", or null with nothing scheduled. */
        incl: string | null;
        /** The line under the spent figure: "of $C · incl. ..." with a ceiling, "spent ..." without. */
        caption: string;
        /** What the month is on track to end at; null once it is over (a projection for a finished month is the total again) or when there is none. */
        projected: number | null;
        /** The projection prints past the ceiling, as the two figures print. */
        projectedOver: boolean;
        /** The day the projection crosses the ceiling, or null. */
        crosses: number | null;
        outlook: HeroOutlook | null;
        /** Whether the curve draws a projection, so the legend that explains its circles and dashed line applies. */
        showLegend: boolean;
        ceilingLabel: string;
        /** The chart's only route to a screen reader, so it carries the conclusion. */
        summary: string;
        /** The middle day of the axis. */
        midDay: number;
    };

/**
 * The hero's facts as one pure function of the month, so every layout draws the same
 * numbers and words: a projection reads the same band the curve draws, and the date it
 * crosses the ceiling is the one actionable fact (see BudgetHero).
 */
export function budgetHeroFacts(inputs: BudgetHeroInputs): BudgetHeroFacts {
    const {
        series, normal, scheduled, actualTotal, scheduledTotal, daysInMonth, elapsedDays, ceiling, currency, rateUnavailable,
    } = inputs;
    if (rateUnavailable.length > 0 || actualTotal === null || scheduledTotal === null) return { kind: 'missing-rate' };

    const projected = projectTo(series, elapsedDays, daysInMonth, scheduled, normal);
    const crosses = ceiling === null ? null : crossingDay(series, elapsedDays, daysInMonth, ceiling, currency, scheduled, normal);
    // As the two figures print: a projection at the ceiling is not past it.
    const overBy = ceiling === null || projected === null ? null : pastBy(projected, ceiling, currency);
    const monthIsOver = elapsedDays >= daysInMonth;
    const incl = scheduledTotal !== 0 ? `incl. ${formatCurrency(scheduledTotal, currency)} scheduled` : null;
    const shownProjection = projected !== null && !monthIsOver ? projected : null;

    let outlook: HeroOutlook | null = null;
    if (crosses !== null) {
        outlook = {
            tone: 'danger',
            text: crosses <= elapsedDays
                ? `Past the ceiling since the ${ordinal(crosses)}.`
                : `If the rest of the month goes as usual, you cross it on the ${ordinal(crosses)}.`,
        };
    } else if (ceiling !== null && (monthIsOver || projected !== null)) {
        // "Finish", not "stay": with no crossing, a month that has values to judge ends
        // inside the ceiling, though its path may pass it on the way. A month that has not
        // started has none, so it gets no outlook at all.
        outlook = { tone: 'muted', text: monthIsOver ? 'Finished inside it.' : 'On track to finish inside it.' };
    }

    return {
        kind: 'figures',
        spent: actualTotal,
        ceiling,
        incl,
        caption: ceiling === null
            ? (incl ? `spent ${incl}` : 'spent')
            : `of ${formatCurrency(ceiling, currency)}${incl ? ` · ${incl}` : ''}`,
        projected: shownProjection,
        projectedOver: shownProjection !== null && overBy !== null && overBy > 0,
        crosses,
        outlook,
        // Only where the curve draws a projection: a month that has not started has none,
        // so it has no circles or dashed line to explain.
        showLegend: hasScheduled(scheduled) && shownProjection !== null,
        ceilingLabel: `ceiling ${formatCurrency(ceiling ?? 0, currency)}`,
        summary: summary(actualTotal, incl, ceiling, shownProjection, crosses, currency),
        midDay: Math.round(daysInMonth / 2),
    };
}

function summary(
    spent: number,
    incl: string | null,
    ceiling: number | null,
    /** Null once the month is over: there is no rest of the month to project. */
    projected: number | null,
    crosses: number | null,
    currency: string,
): string {
    const parts = [`${formatCurrency(spent, currency)} spent${incl ? ` ${incl}` : ''}`];
    if (ceiling !== null) parts.push(`of ${formatCurrency(ceiling, currency)}`);
    if (projected !== null) {
        parts.push(`on track for ${formatCurrency(projected, currency)} if the rest of the month goes as usual`);
    }
    if (crosses !== null) parts.push(`crossing on the ${ordinal(crosses)}`);
    return `${parts.join(', ')}.`;
}

function ordinal(n: number): string {
    const rem100 = n % 100;
    if (rem100 >= 11 && rem100 <= 13) return `${n}th`;
    switch (n % 10) {
        case 1: return `${n}st`;
        case 2: return `${n}nd`;
        case 3: return `${n}rd`;
        default: return `${n}th`;
    }
}
