import { useState } from 'react';

import { ExchangeRatesLink, MissingRateNote } from '@/components/ConversionNote';
import { LedgerConversionNote } from '@/components/LedgerConversionNote';

import { StatGrid } from '../../../phone/StatGrid';
import { RETURNS_REPORT_NAME } from '../../catalog';
import { ReturnsChart } from '../../ReturnsChart';
import { returnsSummaryCells } from '../../returnsSummaryCells';
import { ReturnsTable } from '../../ReturnsTable';
import { gainFootnote, indexFootnote, SUMMARY_FOOTNOTE, tableFootnote } from '../../returnsModel';
import { useReturnsReport } from '../../useReturnsReport';
import { CONVERSION_NOTE_CLASS } from '../conversionNoteClass';
import { ReportFramePhone } from '../ReportFramePhone';
import { Footnote, KindBody, KindStates, type KindPhoneProps } from './kindPhoneParts';
import { returnsSelectionParts } from './returnsSelection';
import { SelectionBox } from './SelectionBox';

/**
 * The Returns report on a phone (ADR-0135): the summary of the range as a stat grid, then the index or gain
 * chart or the table, from the page model the desktop's view reads (`useReturnsReport`), so every figure is
 * the server's. A tap on the plot selects the period end nearest it and the line under the chart says the
 * period end's date and every line's value there, as bold figures (there is no hover to draw the tooltip); a tap
 * on the selected one clears it. The chart, that line and the key are one bordered card (`ReturnsChart`). The Table view is the table in a sideways scroller with the period column held.
 */
export function ReturnsPhone({ spec, onSpecChange, report }: KindPhoneProps) {
    const m = useReturnsReport();
    // The selected period end belongs to the question that drew it, as an open drill does.
    const [picked, setPicked] = useState<{ request: string; periodEnd: string } | null>(null);
    const periodEnd = m.chart && picked !== null && picked.request === m.requestKey ? picked.periodEnd : null;
    const ratesLink = <ExchangeRatesLink ledgerId={m.ledgerId} />;
    const note = CONVERSION_NOTE_CLASS;
    const noPoints = !m.running && !m.query.isError && m.noPoints;

    return (
        <ReportFramePhone
            kind="returns"
            spec={spec ?? m.spec}
            report={report}
            onSpecChange={onSpecChange ?? m.patch}
            status={{ running: m.running, failed: m.query.isError }}
            context={{ anyValues: m.anyValues, seriesCurrency: m.seriesCurrency }}
            exports={{ question: m.requestKey, table: m.query.data ? m.csv : undefined }}
            // The ledger's line converts its brokerages into the reporting currency (ADR-0114 D7);
            // each account's line stays in its own.
            conversionNote={<LedgerConversionNote ledgerId={m.ledgerId} scope="brokerages" className={CONVERSION_NOTE_CLASS} />}
        >
            <KindBody>
                <KindStates
                    running={m.running}
                    failed={m.query.isError}
                    error={m.query.error}
                    onRetry={() => void m.query.refetch()}
                    emptyText={noPoints ? 'Nothing in this range. Widen the range.' : null}
                >
                    {!m.anyValues && m.seriesMissing.length > 0 ? (
                        // Nothing drawn because a rate is missing, not because nothing is invested.
                        <MissingRateNote className={note} missing={m.seriesMissing} ratesLink={ratesLink} />
                    ) : !m.anyValues ? (
                        <div className="py-8 text-center text-text-muted">
                            <h2 className="mb-1.5 text-base font-semibold text-text">No invested balance in this window</h2>
                            <p className="text-sm">
                                Returns need money held in an investment account. Widen the window, or choose Since inception.
                            </p>
                        </div>
                    ) : (
                        <>
                            {m.summary ? (
                                <StatGrid framed label="Summary of the range" cells={returnsSummaryCells(m.summary, m.sinceInception)} />
                            ) : null}
                            {m.chart ? (
                                <>
                                    <ReturnsChart
                                        series={m.series}
                                        show={m.show}
                                        interval={m.interval}
                                        benchmark={m.benchmark}
                                        selectedKey={periodEnd}
                                        onSelect={(key) => setPicked(key === null ? null : { request: m.requestKey, periodEnd: key })}
                                        afterPlot={periodEnd === null ? undefined : (
                                            <SelectionBox
                                                parts={returnsSelectionParts({
                                                    series: m.series, show: m.show, benchmark: m.benchmark, periodEnd,
                                                })}
                                            />
                                        )}
                                    />
                                    {/* A point that needs a missing rate is a break in its line; this says which rate. */}
                                    <MissingRateNote className={note} missing={m.missing} ratesLink={ratesLink} />
                                    {m.historyNote ? <Footnote>{m.historyNote}</Footnote> : null}
                                    <Footnote>
                                        {m.show === 'index'
                                            ? indexFootnote(m.benchmark, m.anchor ? [m.anchor.currencyCode] : [])
                                            : gainFootnote(m.benchmark, (spec ?? m.spec).benchmark)}
                                    </Footnote>
                                </>
                            ) : (
                                <>
                                    <ReturnsTable
                                        touch
                                        label={RETURNS_REPORT_NAME}
                                        series={m.series}
                                        benchmark={m.benchmark}
                                        sinceInception={m.sinceInception}
                                        scrollClassName=""
                                    />
                                    <MissingRateNote className={note} missing={m.missing} ratesLink={ratesLink} />
                                    <Footnote>{tableFootnote(m.benchmark, m.series.map((s) => s.currencyCode))}</Footnote>
                                </>
                            )}
                            {m.summary ? <Footnote>{SUMMARY_FOOTNOTE}</Footnote> : null}
                        </>
                    )}
                </KindStates>
            </KindBody>
        </ReportFramePhone>
    );
}
