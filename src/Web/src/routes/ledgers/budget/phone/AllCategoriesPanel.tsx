import { ExchangeRatesLink, MissingRateNote } from '@/components/ConversionNote';
import { RatesFetchedThrough } from '@/components/RatesFetchedThrough';
import { Panel, PanelBody, PanelHead } from '@/components/ui/Panel';
import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';
import { formatCurrency } from '@/lib/money';
import type { BudgetProgress, RateUnavailable } from '@/lib/types';

import { NoRateButton } from '../../register/investment/phone/NoRate';
import { Money } from '../../home/Money';
import { budgetHeroFacts } from '../budgetHeroFacts';
import { PROJECTION_LEGEND } from '../cumulative';
import { SpendCurve } from '../SpendCurve';
import { bandLabel, type UsualSpan } from '../usualSpan';
import type { BudgetMonth } from '../useBudgetMonth';

const NOTE = cn('text-text-muted', PHONE_FIELD_TEXT.note);

/**
 * The "All categories" panel of the phone Budget (ADR-0135): the whole month, always, FIGURES FIRST
 * and then the chart (the desktop puts the chart first below its wide breakpoint; a phone reads the
 * number before the picture). The words and numbers are the desktop hero's, from one pure function of
 * the month (`budgetHeroFacts`); only the order and the sizes are the phone's.
 *
 * The five figure states survive unchanged: normal, month over (no projection), month not started
 * (no projection, crossing or legend), no ceiling, and a missing rate (no chart: Spent reads "no
 * rate" as a 44px button that opens the sheet naming the pair and day, and the line that names it
 * stands where the chart would).
 */
export function AllCategoriesPanel({
    ledgerId,
    data,
    chart,
    span,
    onNoRate,
}: {
    ledgerId: string;
    data: BudgetProgress;
    chart: NonNullable<BudgetMonth['chart']>;
    span: UsualSpan;
    /** A "no rate" figure was tapped: the host opens the sheet that names what is missing. */
    onNoRate: (missing: readonly RateUnavailable[]) => void;
}) {
    const currency = data.currencyCode;
    const facts = budgetHeroFacts({
        series: chart.series,
        normal: chart.normal,
        scheduled: chart.scheduled,
        actualTotal: data.actualTotal,
        scheduledTotal: data.scheduledTotal,
        daysInMonth: data.daysInMonth,
        elapsedDays: data.elapsedDays,
        ceiling: chart.ceiling,
        currency,
        rateUnavailable: chart.missing,
    });
    // The band caption is hidden with a missing rate or no history, as on the desktop.
    const caption = chart.missing.length > 0 ? null : bandLabel(span);

    return (
        <Panel>
            <PanelHead className="flex-col items-start justify-start gap-0.5">
                <h2 className="font-medium">All categories</h2>
                {caption !== null ? <p className={NOTE}>{caption}</p> : null}
            </PanelHead>
            {facts.kind === 'missing-rate' ? (
                <PanelBody className="space-y-2">
                    <NoRateButton missing={chart.missing} onOpen={onNoRate} className="text-2xl font-bold" />
                    <p className={NOTE}>
                        {chart.ceiling === null ? 'spent' : <>of <Money amount={chart.ceiling} currency={currency} tone="fixed" className="font-normal" /></>}
                        {data.scheduledTotal !== 0 ? (
                            <>
                                {chart.ceiling === null ? ' ' : ' · '}incl.{' '}
                                <Money amount={data.scheduledTotal} currency={currency} tone="fixed" rateUnavailable={chart.missing} className="font-normal" /> scheduled
                            </>
                        ) : null}
                    </p>
                    <MissingRateNote
                        missing={chart.missing}
                        ratesLink={<ExchangeRatesLink ledgerId={ledgerId} />}
                        className={PHONE_FIELD_TEXT.note}
                    >
                        <RatesFetchedThrough ledgerId={ledgerId} missing={chart.missing} />
                    </MissingRateNote>
                </PanelBody>
            ) : (
                <PanelBody className="space-y-3">
                    <div>
                        <div className="font-mono text-2xl font-bold tabular-nums">
                            {formatCurrency(facts.spent, currency)}
                        </div>
                        <p className={cn('mt-1', NOTE)}>{facts.caption}</p>
                    </div>

                    {/* A projection for a month that has already ended is just the total again,
                        printed twice. It is suppressed. */}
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
                            <p className={cn('mt-0.5', NOTE)}>on track for, by month end</p>
                        </div>
                    ) : null}

                    {facts.outlook !== null ? (
                        <p
                            className={cn(
                                'border-t border-border pt-3 leading-relaxed',
                                PHONE_FIELD_TEXT.note,
                                facts.outlook.tone === 'danger' ? 'text-state-danger' : 'text-text-muted',
                            )}
                        >
                            {facts.outlook.text}
                        </p>
                    ) : null}

                    <div>
                        <SpendCurve
                            series={chart.series}
                            normal={chart.normal}
                            daysInMonth={data.daysInMonth}
                            elapsedDays={data.elapsedDays}
                            ceiling={chart.ceiling}
                            currency={currency}
                            scheduled={chart.scheduled}
                            heightClass="h-fixed-176px"
                            ceilingLabel={facts.ceilingLabel}
                            ariaLabel={facts.summary}
                        />
                        <div aria-hidden className="mt-1 flex justify-between text-[0.625rem] text-text-subtle">
                            <span>1</span>
                            <span>{facts.midDay}</span>
                            <span>{data.daysInMonth}</span>
                        </div>
                        {/* Only where the curve draws a projection: a month that has not started has
                            none, so it has no circles or dashed line to explain. */}
                        {facts.showLegend ? <p className={cn('mt-1', NOTE)}>{PROJECTION_LEGEND}</p> : null}
                    </div>
                </PanelBody>
            )}
        </Panel>
    );
}
