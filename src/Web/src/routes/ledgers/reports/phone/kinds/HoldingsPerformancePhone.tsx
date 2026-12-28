import { useState } from 'react';

import { ExchangeRatesLink, MissingRateNote } from '@/components/ConversionNote';
import { LedgerConversionNote } from '@/components/LedgerConversionNote';
import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';
import { formatCurrency } from '@/lib/money';
import type { HoldingsPerformanceResult } from '@/types/report';

import { NoRate } from '../../../home/Money';
import { StatGrid } from '../../../phone/StatGrid';
import { HoldingsPerformanceChart } from '../../holdings-performance/HoldingsPerformanceChart';
import { holdingsPerformanceSummaryCells } from '../../holdings-performance/holdingsPerformanceSummaryCells';
import {
    COMPOUND_FOOTNOTE, drawnLines, HOLDINGS_ONLY_FOOTNOTE,
} from '../../holdings-performance/holdingsPerformanceModel';
import { HoldingsPerformanceTable } from '../../holdings-performance/HoldingsPerformanceTable';
import {
    AT_COST_WORDS, benchmarkColumnWords, COLUMN_WORDS,
} from '../../holdings-performance/holdingsPerformanceWords';
import { useHoldingsPerformanceReport } from '../../holdings-performance/useHoldingsPerformanceReport';
import { drawableBenchmark, formatFraction } from '../../returnsModel';
import { CONVERSION_NOTE_CLASS } from '../conversionNoteClass';
import { ReportFramePhone } from '../ReportFramePhone';
import { Footnote, KindBody, KindStates, type KindPhoneProps } from './kindPhoneParts';
import type { SelectionPart } from './returnsSelection';
import { SelectionBox } from './SelectionBox';

/** No holding is ticked onto the chart on a phone: the combined line and the benchmark are the default set. */
const NO_PLOTTED: readonly string[] = [];

/** What a selected period end says: the date, then each drawn line's name and value there, the figures set apart. */
function selectionParts(result: HoldingsPerformanceResult, periodEnd: string): SelectionPart[] {
    const i = result.series.dates.indexOf(periodEnd);
    const parts: SelectionPart[] = [{ text: periodEnd.slice(0, 10), figure: true }];
    for (const line of drawnLines(result, NO_PLOTTED)) {
        const value = i < 0 ? null : line.values[i] ?? null;
        if (value === null) continue;
        parts.push(
            { text: ` · ${line.kind === 'benchmark' ? 'Benchmark: ' : ''}${line.name} `, figure: false },
            { text: formatFraction(value), figure: true },
        );
    }
    return parts;
}

/**
 * The Holdings performance report on a phone (ADR-0135): the summary of the range as a stat grid, the
 * combined line and benchmark chart, and the holdings table, from the page model the desktop's view reads
 * (`useHoldingsPerformanceReport`). Choosing holdings to plot is the desktop's alone (ADR-0135 D6): the
 * phone draws the default set, the table has no tick column, and a note says where the choice is. A tap on
 * the plot selects the period end nearest it and a box between the plot and its key says each line's value there.
 * The chart, that box and the key are one bordered card (`HoldingsPerformanceChart`). The columns a hover would
 * explain are explained in words under the table.
 */
export function HoldingsPerformancePhone({ spec, onSpecChange, report }: KindPhoneProps) {
    const m = useHoldingsPerformanceReport();
    // The selected period end belongs to the question that drew it, as an open drill does.
    const [picked, setPicked] = useState<{ request: string; periodEnd: string } | null>(null);
    const periodEnd = picked !== null && picked.request === m.requestKey ? picked.periodEnd : null;
    const ratesLink = <ExchangeRatesLink ledgerId={m.ledgerId} />;
    const result = m.result;
    const bench = result !== undefined && drawableBenchmark(result.benchmark) ? result.benchmark : null;
    const empty = !m.running && !m.query.isError && (result === undefined || m.noDates);
    const un = m.unattributed;

    return (
        <ReportFramePhone
            kind="holdings-performance"
            spec={spec ?? m.spec}
            report={report}
            onSpecChange={onSpecChange ?? m.patch}
            status={{ running: m.running, failed: m.query.isError }}
            context={{ seriesCurrency: m.seriesCurrency }}
            exports={{ question: m.requestKey, table: result ? m.csv : undefined }}
            // Each position converts into the reporting currency at its day's rate (ADR-0114 D7).
            conversionNote={<LedgerConversionNote ledgerId={m.ledgerId} scope="brokerages" className={CONVERSION_NOTE_CLASS} />}
        >
            <KindBody>
                <KindStates
                    running={m.running}
                    failed={m.query.isError}
                    error={m.query.error}
                    onRetry={() => void m.query.refetch()}
                    emptyText={empty ? 'Nothing in this range. Widen the range.' : null}
                >
                    {result === undefined ? null : m.noHoldings ? (
                        <div className="py-8 text-center text-text-muted">
                            <h2 className="mb-1.5 text-base font-semibold text-text">No holdings in this window</h2>
                            <p className="text-sm">{m.noHoldingsText}</p>
                        </div>
                    ) : (
                        <>
                            <StatGrid framed label="Summary of the range" cells={holdingsPerformanceSummaryCells(result)} />
                            {m.anyLine ? (
                                <>
                                    <HoldingsPerformanceChart
                                        result={result}
                                        ticked={NO_PLOTTED}
                                        lit={null}
                                        onLit={() => undefined}
                                        selectedKey={periodEnd}
                                        onSelect={(key) => setPicked(key === null ? null : { request: m.requestKey, periodEnd: key })}
                                        afterPlot={periodEnd === null ? undefined : <SelectionBox parts={selectionParts(result, periodEnd)} />}
                                    />
                                    {/* After the chart and its legend: it is about the lines just drawn. */}
                                    <Footnote>Choose holdings to plot on the desktop layout.</Footnote>
                                </>
                            ) : null}
                            <HoldingsPerformanceTable touch result={result} />
                            {/* A point that needs a missing rate is a break in its line and a "no rate" in its cell; this says which rate. */}
                            <MissingRateNote className={CONVERSION_NOTE_CLASS} missing={m.missing} ratesLink={ratesLink} />
                            {m.unattributedShown && un !== undefined ? (
                                <Footnote>
                                    Not attributed to a holding, and so in no row or line: income{' '}
                                    {un.income === null ? <NoRate missing={un.rateUnavailable} /> : formatCurrency(un.income, result.currencyCode)}
                                    {', '}fees{' '}
                                    {un.fees === null ? <NoRate missing={un.rateUnavailable} /> : formatCurrency(un.fees, result.currencyCode)}.
                                </Footnote>
                            ) : null}
                            <Footnote>{HOLDINGS_ONLY_FOOTNOTE}</Footnote>
                            <Footnote>{COMPOUND_FOOTNOTE}</Footnote>
                            {m.benchNote !== null ? <Footnote>{m.benchNote}</Footnote> : null}
                            {/* The columns a hover would explain, under the footnotes: a phone has no hover. */}
                            <h3 className="pt-1 text-[0.8125rem] font-semibold uppercase tracking-wider text-text-muted">Columns</h3>
                            <dl className="flex flex-col gap-1">
                                {[
                                    ['Income', COLUMN_WORDS.income],
                                    ['Total return', COLUMN_WORDS.totalReturn],
                                    ['A year', COLUMN_WORDS.aYear],
                                    ...(bench ? [[`vs ${bench.symbol}`, benchmarkColumnWords(bench.symbol)]] : []),
                                    ['at cost', AT_COST_WORDS],
                                ].map(([term, words]) => (
                                    <div key={term} className={cn('text-text-muted', PHONE_FIELD_TEXT.note)}>
                                        <dt className="inline font-medium text-text">{term}: </dt>
                                        <dd className="inline">{words}</dd>
                                    </div>
                                ))}
                            </dl>
                        </>
                    )}
                </KindStates>
            </KindBody>
        </ReportFramePhone>
    );
}
