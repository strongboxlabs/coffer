import { ExchangeRatesLink, MissingRateNote } from '@/components/ConversionNote';
import { LedgerConversionNote } from '@/components/LedgerConversionNote';

import { GAINS_REPORT_NAME } from '../../catalog';
import { GainsTable, SALES_HINT } from '../../gains/GainsTable';
import { useGainsReport } from '../../gains/useGainsReport';
import { CONVERSION_NOTE_CLASS } from '../conversionNoteClass';
import { ReportFramePhone } from '../ReportFramePhone';
import { SalesDrillSheet } from '../SalesDrillSheet';
import { KindBody, KindStates, TapHint, type KindPhoneProps } from './kindPhoneParts';

/**
 * The Capital gains report on a phone (ADR-0135): the desktop's table drawn by the table itself under
 * `touch` (44px rows, the first column held, a sideways scroller), over the page model the desktop's view
 * reads (`useGainsReport`). A figure of a row opens the sales behind it as a sheet of sale cards. Gains
 * and losses are plain text here, as they are on the desktop.
 */
export function GainsPhone({ spec, onSpecChange, report }: KindPhoneProps) {
    const m = useGainsReport();
    return (
        <ReportFramePhone
            kind="gains"
            spec={spec ?? m.spec}
            report={report}
            onSpecChange={onSpecChange ?? m.patch}
            status={{ running: m.running, failed: m.query.isError }}
            exports={{ question: m.requestKey, table: m.result ? m.csv : undefined }}
            // The figures convert each brokerage's sales into the reporting currency (ADR-0114 D7).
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
                    {m.result === undefined ? null : (
                        <>
                            <TapHint hint={SALES_HINT} />
                            <GainsTable
                                touch
                                result={m.result}
                                grouping={m.grouping}
                                label={GAINS_REPORT_NAME}
                                drilled={m.drilled}
                                onOpen={m.openDrill}
                            />
                            <MissingRateNote
                                className={CONVERSION_NOTE_CLASS}
                                missing={m.missing}
                                ratesLink={<ExchangeRatesLink ledgerId={m.ledgerId} />}
                            />
                        </>
                    )}
                </KindStates>
            </KindBody>
            {m.drilled !== null ? (
                <SalesDrillSheet
                    ledgerId={m.ledgerId}
                    spec={m.spec}
                    target={m.drilled}
                    reportName={m.title}
                    rangeWords={m.rangeWords}
                    onClose={m.closeDrill}
                />
            ) : null}
        </ReportFramePhone>
    );
}
