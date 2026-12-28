import { useState } from 'react';

import { ExchangeRatesLink, MissingRateNote } from '@/components/ConversionNote';
import { LedgerConversionNote } from '@/components/LedgerConversionNote';
import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';
import { NO_RATE_LABEL } from '@/lib/conversion';
import { errorMessage } from '@/lib/errorMessage';
import { formatCurrency } from '@/lib/money';

import { PhoneTextButton } from '../../../home/phone/phoneParts';
import { ListError } from '../../../structure/StructureStates';
import { fullGroupName } from '../../groupLabel';
import { ReportChart } from '../../ReportChart';
import { DRILL_HINT, type DrillTarget } from '../../reportDrill';
import { crossCurrencyChartText } from '../../reportCurrency';
import { activeFilterCount } from '../../reportFilters';
import { ReportTable } from '../../ReportTable';
import { TAG_COUNT_NOTE, rollupParentKeys } from '../../reportTableModel';
import { useAggregationReport } from '../../useAggregationReport';
import { NO_SYSTEM_IDS } from '../../useChartSystemIds';
import { ChartSelectionLine } from '../ChartSelectionLine';
import { CONVERSION_NOTE_CLASS } from '../conversionNoteClass';
import { DrillSheet } from '../DrillSheet';
import { ReportFramePhone } from '../ReportFramePhone';
import { tapHint } from '../tapHint';

const NOTE = cn('text-text-muted', PHONE_FIELD_TEXT.note);

/** What a selected bar or row says, in the desktop's bar-title form: `label · period · amount`, or `label · amount` for a ranking. */
function selectionText(target: DrillTarget): string {
    const amount = target.amount === null ? NO_RATE_LABEL : formatCurrency(target.amount, target.currencyCode);
    return [fullGroupName(target.name), target.period, amount].filter((part) => part !== null).join(' · ');
}

/**
 * Income and Expenses on a phone (ADR-0135): the desktop's report over the same hook (`useAggregationReport`),
 * drawn in the report frame. Its own states are the desktop's sentences, a failure with Try again, the
 * ledger's conversion note and the missing-rate note.
 *
 * AS A TABLE (the default) the desktop's table in a sideways scroller with its columns, its sort headers and
 * its total row (`ReportTable touch`); every figure is a 44px cell that opens the transactions behind it, and
 * the roll-up's parents fold with 44px toggles, Expand all and Collapse all above the table (the folds are
 * held here, the table draws no corner of its own).
 *
 * AS A CHART a tap SELECTS a bar (or a ranked row) and the line under the chart says it, as the desktop's
 * hover title does, with "Show transactions →"; a tap on the selected bar opens its transactions too. The
 * selection belongs to the request that drew it, so a change to the report clears it.
 */
export function IncomeExpensesPhone() {
    const {
        ledgerId, spec, title, patch, chart, request, requestKey, query, result, running, currency, periods, rows,
        missing, crossCurrency, chartWithheld, chartRows, systemIds, names, accounts, gone, drill, openDrill, closeDrill,
        here, exportQuestion, exportTable, exportTransactions,
    } = useAggregationReport();

    const [picked, setPicked] = useState<{ request: string; key: string; target: DrillTarget } | null>(null);
    const selected = picked !== null && picked.request === requestKey ? picked : null;
    const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
    const parents = rollupParentKeys(spec, rows, true);

    const select = (key: string | null, target: DrillTarget | null) => {
        setPicked(key === null || target === null ? null : { request: requestKey, key, target });
    };

    return (
        <ReportFramePhone
            spec={spec}
            onSpecChange={patch}
            status={{ running, failed: query.isError }}
            exports={{ question: exportQuestion, table: exportTable, transactions: exportTransactions }}
            context={{ hasRows: rows.length > 0, chartWithheld }}
            // The one ledger-level note on converted totals (ADR-0114 D7).
            conversionNote={<LedgerConversionNote ledgerId={ledgerId} className={CONVERSION_NOTE_CLASS} />}
        >
            <div className="flex flex-col gap-3 px-4 pb-6">
                {running ? null : query.isError ? (
                    <ListError
                        message={errorMessage(query.error, 'Could not run the report.')}
                        onRetry={() => void query.refetch()}
                    />
                ) : rows.length === 0 ? (
                    <p className={NOTE}>
                        {/* A filter on only what no longer exists matches nothing in any range, so widening it is no advice. */}
                        {gone ?? (activeFilterCount(spec) > 0
                            ? 'Nothing in this range matches the filters. Widen the range, or change the filters.'
                            : 'Nothing in this range. Widen the range, or change the measure.')}
                    </p>
                ) : chart && crossCurrency !== null && currency !== null ? (
                    <p className={NOTE}>{crossCurrencyChartText(crossCurrency, currency)}</p>
                ) : chart && chartWithheld ? (
                    <MissingRateNote className={CONVERSION_NOTE_CLASS} missing={missing} ratesLink={<ExchangeRatesLink ledgerId={ledgerId} />} />
                ) : chart && currency !== null ? (
                    <div className="flex flex-col gap-2 rounded border border-border bg-surface p-3">
                        <ReportChart
                            rows={chartRows}
                            periods={periods}
                            bucketed={spec.bucket !== 'None'}
                            stack={spec.chartStack ?? 'stacked'}
                            currency={currency}
                            groupBy={spec.groupBy}
                            rest={result!.rest ?? null}
                            systemCategoryIds={systemIds ?? NO_SYSTEM_IDS}
                            periodTotals={result!.periodTotals}
                            total={result!.total}
                            onDrill={openDrill}
                            drilled={drill}
                            selectedKey={selected?.key ?? null}
                            onSelect={select}
                            afterPlot={selected !== null ? (
                                <ChartSelectionLine
                                    text={selectionText(selected.target)}
                                    onShowTransactions={() => openDrill(selected.target)}
                                />
                            ) : undefined}
                        />
                        {selected === null ? <p className={cn('border-t border-border pt-2', NOTE)}>Tap a bar to select it.</p> : null}
                        {/* The chart's figures count a transaction once per tag as the table's do. */}
                        {spec.groupBy === 'Tag' ? <p className={NOTE}>{TAG_COUNT_NOTE}</p> : null}
                    </div>
                ) : (
                    <>
                        <div className="flex flex-wrap items-center justify-between gap-x-3">
                            <p className={NOTE}>{tapHint(DRILL_HINT)}</p>
                            {parents.size > 0 ? (
                                <span className="flex items-center">
                                    <PhoneTextButton textSize="note" onClick={() => setCollapsed(new Set())}>Expand all</PhoneTextButton>
                                    <PhoneTextButton textSize="note" onClick={() => setCollapsed(new Set(parents))}>Collapse all</PhoneTextButton>
                                </span>
                            ) : null}
                        </div>
                        <ReportTable
                            spec={spec}
                            result={result!}
                            rows={rows}
                            periods={periods}
                            scrollClassName=""
                            onDrill={openDrill}
                            drilled={drill}
                            // Client-only: the URL and a save carry it, the summary request never does (specToQuery).
                            onSort={(sort) => patch(sort)}
                            collapsible
                            touch
                            external={{ collapsed, onChange: setCollapsed }}
                        />
                    </>
                )}
            </div>
            {drill !== null && result ? (
                <DrillSheet
                    ledgerId={ledgerId}
                    request={request}
                    target={drill}
                    result={result}
                    reportName={title}
                    names={names}
                    accounts={accounts}
                    back={here}
                    onClose={closeDrill}
                />
            ) : null}
        </ReportFramePhone>
    );
}
