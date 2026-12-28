import { useState } from 'react';

import { ExchangeRatesLink, MissingRateNote } from '@/components/ConversionNote';
import { LedgerConversionNote } from '@/components/LedgerConversionNote';
import { NO_RATE_LABEL } from '@/lib/conversion';
import { formatCurrency } from '@/lib/money';

import { INCOME_REPORT_NAME } from '../../catalog';
import { GROUPING_LABELS } from '../../describeSpec';
import { fullGroupName } from '../../groupLabel';
import { incomeGroupDrill } from '../../income/incomeModel';
import { useIncomeReport } from '../../income/useIncomeReport';
import { ReportChart } from '../../ReportChart';
import { crossCurrencyChartText } from '../../reportCurrency';
import { DRILL_HINT, type DrillTarget } from '../../reportDrill';
import { ReportTable } from '../../ReportTable';
import { NO_SYSTEM_IDS } from '../../useChartSystemIds';
import { ChartSelectionLine } from '../ChartSelectionLine';
import { CONVERSION_NOTE_CLASS } from '../conversionNoteClass';
import { IncomeLinesDrillSheet } from '../IncomeLinesDrillSheet';
import { ReportFramePhone } from '../ReportFramePhone';
import { Footnote, KindBody, KindStates, TapHint, type KindPhoneProps } from './kindPhoneParts';

/** What a selected segment says, in the desktop's bar-title form: `label · period · amount`. */
function selectionText(target: DrillTarget): string {
    const amount = target.amount === null ? NO_RATE_LABEL : formatCurrency(target.amount, target.currencyCode);
    return [fullGroupName(target.name), target.period, amount].filter((part) => part !== null).join(' · ');
}

/**
 * The Investment income report on a phone (ADR-0135): the aggregation's stacked-bar chart or its table,
 * drawn from the page model the desktop's view reads (`useIncomeReport`). A tap on a bar selects it and the
 * selection line under the chart says it; a second tap on the same bar, or the line's link, opens the
 * payments behind it as a sheet of payment cards. The chart is withheld, in the desktop's words, where a
 * currency rule withholds it.
 */
export function InvestmentIncomePhone({ spec, onSpecChange, report }: KindPhoneProps) {
    const m = useIncomeReport();
    // The selected segment belongs to the question that drew it, as an open drill does.
    const [picked, setPicked] = useState<{ request: string; key: string; target: DrillTarget } | null>(null);
    const selected = m.chart && picked !== null && picked.request === m.requestKey ? picked : null;
    const showChart = m.chart && m.result !== undefined && m.crossCurrency === null && !m.chartWithheld && m.currency !== null;

    return (
        <ReportFramePhone
            kind="investment-income"
            spec={spec ?? m.spec}
            report={report}
            onSpecChange={onSpecChange ?? m.patch}
            status={{ running: m.running, failed: m.query.isError }}
            context={{ hasRows: !m.empty, chartWithheld: m.chartWithheld || m.crossCurrency !== null }}
            exports={{ question: m.requestKey, table: m.result ? m.csv : undefined, serverCsv: m.serverCsv }}
            // The figures convert each payment into the reporting currency (ADR-0114 D7).
            conversionNote={<LedgerConversionNote ledgerId={m.ledgerId} className={CONVERSION_NOTE_CLASS} />}
        >
            <KindBody>
                <KindStates
                    running={m.running}
                    failed={m.query.isError}
                    error={m.query.error}
                    onRetry={() => void m.query.refetch()}
                    emptyText={m.result === undefined || m.empty ? m.emptyText : null}
                >
                    {m.result === undefined ? null : m.chart && m.crossCurrency !== null && m.currency !== null ? (
                        <Footnote>{crossCurrencyChartText(m.crossCurrency, m.currency)}</Footnote>
                    ) : m.chart && m.chartWithheld ? (
                        <MissingRateNote
                            className={CONVERSION_NOTE_CLASS}
                            missing={m.missing}
                            ratesLink={<ExchangeRatesLink ledgerId={m.ledgerId} />}
                        />
                    ) : showChart && m.currency !== null ? (
                        <>
                            {/* The chart and its legend are one bordered card, as Income and Expenses draws
                                them; the hint reads under it, and a selected bar's line inside it. */}
                            <div className="flex flex-col gap-2 rounded border border-border bg-surface p-3">
                                <ReportChart
                                    rows={m.chartRows}
                                    periods={m.periods}
                                    bucketed={m.spec.bucket !== 'None'}
                                    stack="stacked"
                                    currency={m.currency}
                                    groupBy={m.drawn.groupBy}
                                    systemCategoryIds={m.systemIds ?? NO_SYSTEM_IDS}
                                    periodTotals={m.result.periodTotals}
                                    total={m.result.total}
                                    onDrill={m.openDrill}
                                    drilled={m.drilled}
                                    groupDrill={incomeGroupDrill}
                                    selectedKey={selected?.key ?? null}
                                    legendRuled
                                    onSelect={(key, target) => setPicked(
                                        key === null || target === null ? null : { request: m.requestKey, key, target },
                                    )}
                                    afterPlot={selected === null ? undefined : (
                                        <ChartSelectionLine
                                            text={selectionText(selected.target)}
                                            onShowTransactions={() => m.openDrill(selected.target)}
                                        />
                                    )}
                                />
                            </div>
                            <TapHint hint={selected === null ? 'Click a bar to select it.' : DRILL_HINT} />
                        </>
                    ) : (
                        <>
                            <TapHint hint={DRILL_HINT} />
                            <ReportTable
                                touch
                                spec={m.drawn}
                                result={m.result}
                                rows={m.rows}
                                periods={m.periods}
                                scrollClassName=""
                                onDrill={m.openDrill}
                                drilled={m.drilled}
                                label={INCOME_REPORT_NAME}
                                groupHeader={GROUPING_LABELS[m.grouping]}
                                totalOnly
                                groupDrill={incomeGroupDrill}
                                openFilled
                            />
                            {m.note !== null ? <Footnote>{m.note}</Footnote> : null}
                        </>
                    )}
                </KindStates>
            </KindBody>
            {m.drilled !== null ? (
                <IncomeLinesDrillSheet
                    ledgerId={m.ledgerId}
                    spec={m.spec}
                    target={m.drilled}
                    reportName={m.title}
                    onClose={m.closeDrill}
                />
            ) : null}
        </ReportFramePhone>
    );
}
