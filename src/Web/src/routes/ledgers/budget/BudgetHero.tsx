import type { ReactNode } from 'react';

import { formatCurrency } from '@/lib/money';
import { cn } from '@/lib/cn';
import type { RateUnavailable } from '@/lib/types';

import { Money } from '../home/Money';
import { budgetHeroFacts } from './budgetHeroFacts';
import { PROJECTION_LEGEND, type ScheduledDays } from './cumulative';
import { SpendCurve } from './SpendCurve';

/**
 * The page hero: the whole month, always. It does NOT change to show a single
 * category: losing the overall picture at the moment you start investigating a
 * part of it is exactly backwards. A category's own
 * curve opens inside its table row instead.
 *
 * WHY A CEILING AND NOT A PACE LINE. A target is a horizontal rule, because the
 * shaded band already does the pace job and does it better than any straight
 * line: it knows rent leaves on the 1st, so it does not accuse you of
 * overspending every month between the 1st and the 5th. What the ceiling adds
 * is the one genuinely actionable fact here — not "12% over" but the DATE the
 * projection crosses it.
 *
 * THE PROJECTION READS THE SAME BAND, for the same reason. "On track for" is what
 * is spent so far plus the larger of the spend still scheduled and what the band's
 * baseline usually adds over the rest of the month, plus every credit still
 * scheduled (`projectedPath`). A payment that leaves once a month, early in it, is
 * not a daily rate: carried forward as one, it would be counted many times over
 * until late in the month.
 */

interface BudgetHeroProps {
    series: readonly number[];
    /** The baseline the band is drawn around; the projection reads the same one. */
    normal: readonly number[];
    /** Rows dated after today, per day and split by sign, each on its own date: spend
     *  is a floor under the projection, not added on top of it; a credit comes off it in full. */
    scheduled: ScheduledDays;
    /** The month's whole spend, the rows dated after today included (ADR-0109 D10);
     *  null when a rate it needs is missing. */
    actualTotal: number | null;
    /** The part of `actualTotal` dated after today; null when a rate is missing. */
    scheduledTotal: number | null;
    daysInMonth: number;
    elapsedDays: number;
    /** Sum of the table's marks, or null when nothing has usable history. */
    ceiling: number | null;
    currency: string;
    /** Every missing rate a figure of the month needed (ADR-0114 D9). With any, the
     *  totals read "no rate", and nothing is drawn, projected or dated. */
    rateUnavailable: readonly RateUnavailable[];
    /** What stands where the curve would, when a rate is missing: the line naming it. */
    missingNote?: ReactNode;
}

export function BudgetHero({
    series,
    normal,
    scheduled,
    actualTotal,
    scheduledTotal,
    daysInMonth,
    elapsedDays,
    ceiling,
    currency,
    rateUnavailable,
    missingNote,
}: BudgetHeroProps) {
    const facts = budgetHeroFacts({
        series, normal, scheduled, actualTotal, scheduledTotal, daysInMonth, elapsedDays, ceiling, currency, rateUnavailable,
    });
    // A figure that needs a missing rate is not a figure (ADR-0114 D9): the totals
    // read "no rate", and nothing is drawn, projected or dated from them.
    if (facts.kind === 'missing-rate') {
        return (
            <div className="grid gap-0 lg:grid-cols-[1fr_15rem]">
                <div className="p-4">{missingNote}</div>
                <div className="border-t border-border p-4 lg:border-l lg:border-t-0">
                    <Money amount={actualTotal} currency={currency} tone="fixed" rateUnavailable={rateUnavailable} className="block text-2xl font-bold" />
                    <div className="mt-1 text-[0.6875rem] text-text-muted">
                        {ceiling === null ? 'spent' : <>of <Money amount={ceiling} currency={currency} tone="fixed" className="font-normal" /></>}
                        {scheduledTotal !== 0 ? (
                            <>
                                {ceiling === null ? ' ' : ' · '}incl.{' '}
                                <Money amount={scheduledTotal} currency={currency} tone="fixed" rateUnavailable={rateUnavailable} className="font-normal" /> scheduled
                            </>
                        ) : null}
                    </div>
                </div>
            </div>
        );
    }

    return (
        <div className="grid gap-0 lg:grid-cols-[1fr_15rem]">
            <div className="p-4">
                <SpendCurve
                    series={series}
                    normal={normal}
                    daysInMonth={daysInMonth}
                    elapsedDays={elapsedDays}
                    ceiling={ceiling}
                    currency={currency}
                    scheduled={scheduled}
                    heightClass="h-fixed-176px"
                    ceilingLabel={facts.ceilingLabel}
                    ariaLabel={facts.summary}
                />
                <div aria-hidden className="mt-1 flex justify-between text-[0.625rem] text-text-subtle">
                    <span>1</span>
                    <span>{facts.midDay}</span>
                    <span>{daysInMonth}</span>
                </div>
                {/* Only where the curve draws a projection: a month that has not
                    started has none, so it has no circles or dashed line to explain. */}
                {facts.showLegend ? (
                    <p className="mt-1 text-[0.6875rem] text-text-muted">
                        {PROJECTION_LEGEND}
                    </p>
                ) : null}
            </div>

            <div className="flex flex-col gap-3 border-t border-border p-4 lg:border-l lg:border-t-0">
                <div>
                    <div className="font-mono text-2xl font-bold tabular-nums">
                        {formatCurrency(facts.spent, currency)}
                    </div>
                    <div className="mt-1 text-[0.6875rem] text-text-muted">
                        {facts.caption}
                    </div>
                </div>

                {/* A projection for a month that has already ended is just the
                    total again, printed twice. Suppress it. */}
                {facts.projected !== null ? (
                    <div>
                        <div
                            className={cn(
                                'font-mono text-base font-semibold tabular-nums',
                                facts.projectedOver ? 'text-state-danger' : 'text-text',
                            )}
                        >
                            {formatCurrency(facts.projected, currency)}
                        </div>
                        <div className="mt-0.5 text-[0.6875rem] text-text-muted">
                            on track for, by month end
                        </div>
                    </div>
                ) : null}

                {facts.outlook !== null ? (
                    <p
                        className={cn(
                            'border-t border-border pt-3 text-[0.6875rem] leading-relaxed',
                            facts.outlook.tone === 'danger' ? 'text-state-danger' : 'text-text-muted',
                        )}
                    >
                        {facts.outlook.text}
                    </p>
                ) : null}
            </div>
        </div>
    );
}
