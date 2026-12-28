import { ExchangeRatesLink, MissingRateNote } from '@/components/ConversionNote';
import { LedgerConversionNote } from '@/components/LedgerConversionNote';

import { PORTFOLIO_REPORT_NAME } from '../../catalog';
import { LOTS_HINT, PortfolioTable } from '../../portfolio/PortfolioTable';
import { usePortfolioReport } from '../../portfolio/usePortfolioReport';
import { CONVERSION_NOTE_CLASS } from '../conversionNoteClass';
import { LotsDrillSheet } from '../LotsDrillSheet';
import { ReportFramePhone } from '../ReportFramePhone';
import { KindBody, KindStates, TapHint, type KindPhoneProps } from './kindPhoneParts';

/**
 * The Portfolio report on a phone (ADR-0135): the desktop's table, drawn by the table itself under `touch`
 * (44px rows, the Security column held, a sideways scroller), over the page model the desktop's view reads
 * (`usePortfolioReport`), so a figure is the server's and formatted once. A holding's Value opens its lots
 * as a sheet of lot cards. The frame owns the title bar, settings line, Settings and Filter, and the ⋯.
 */
export function PortfolioPhone({ spec, onSpecChange, report }: KindPhoneProps) {
    const m = usePortfolioReport();
    return (
        <ReportFramePhone
            kind="portfolio"
            spec={spec ?? m.spec}
            report={report}
            onSpecChange={onSpecChange ?? m.patch}
            status={{ running: m.running, failed: m.query.isError }}
            exports={{ question: m.requestKey, table: m.result ? m.csv : undefined }}
            // The total and the shares convert each brokerage into the reporting currency (ADR-0114 D7).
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
                            <TapHint hint={LOTS_HINT} />
                            <PortfolioTable
                                touch
                                result={m.result}
                                label={PORTFOLIO_REPORT_NAME}
                                drilled={m.drilled?.key ?? null}
                                onOpen={m.openDrill}
                            />
                            <MissingRateNote className={CONVERSION_NOTE_CLASS} missing={m.missing} ratesLink={<ExchangeRatesLink ledgerId={m.ledgerId} />} />
                        </>
                    )}
                </KindStates>
            </KindBody>
            {m.drilled !== null ? (
                <LotsDrillSheet
                    ledgerId={m.ledgerId}
                    spec={m.spec}
                    drill={m.drilled.drill}
                    name={m.drilled.name}
                    asOf={m.asOfDay}
                    onClose={m.closeDrill}
                />
            ) : null}
        </ReportFramePhone>
    );
}
