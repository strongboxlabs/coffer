import { useState } from 'react';

import { ExchangeRatesLink, MissingRateNote } from '@/components/ConversionNote';
import { LedgerConversionNote } from '@/components/LedgerConversionNote';
import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';
import { NO_RATE_LABEL } from '@/lib/conversion';
import { errorMessage } from '@/lib/errorMessage';
import { formatLedgerDateCompact } from '@/lib/dates';
import { formatCurrency } from '@/lib/money';

import { PhoneTextButton } from '../../../home/phone/phoneParts';
import { ListError } from '../../../structure/StructureStates';
import { NetWorthChart } from '../../netWorth/NetWorthChart';
import { pointDay } from '../../netWorth/netWorthModel';
import { NotCountedNote } from '../../netWorth/NetWorthReportView';
import { BALANCES_HINT, NetWorthTable } from '../../netWorth/NetWorthTable';
import { useNetWorthReport } from '../../useNetWorthReport';
import { BalancesDrillSheet } from '../BalancesDrillSheet';
import { CONVERSION_NOTE_CLASS } from '../conversionNoteClass';
import { ReportFramePhone } from '../ReportFramePhone';
import { tapHint } from '../tapHint';

const NOTE = cn('text-text-muted', PHONE_FIELD_TEXT.note);
const NOTE_SIZE = 'text-[0.8125rem]';
/** A figure inside a sentence: mono, full-strength, the words around it staying sans and muted. */
const FIGURE = 'font-mono tabular-nums text-text';

/**
 * The Net worth report on a phone (ADR-0135): the desktop's report over the same hook (`useNetWorthReport`) in
 * the report frame, as the table (default) or the bars like the home tile's.
 *
 * THE TABLE is the desktop's (`NetWorthTable touch`): 44px rows, the Date column held while the figures pass
 * under it, each point's net worth a 44px cell that opens the balances behind it. A negative Change is red
 * where the desktop's is, and nothing else is.
 *
 * THE CHART is 176px tall; a tap on a column SELECTS that date, and the line under the chart says it:
 * "Selected Nov 30: <net worth>", the assets and liabilities, and "Show balances →" opening the balances
 * behind the point in a sheet (`BalancesDrillSheet`). The selection belongs to the request that drew it.
 */
export function NetWorthPhone() {
    const {
        ledgerId, spec, patch, today, chart, hasStart, requestKey, query, result, running, points, bucket, missing,
        unpriced, changeNote, gone, drilled, openDrill, closeDrill, exportQuestion, exportTable,
    } = useNetWorthReport();

    const [picked, setPicked] = useState<{ request: string; day: string } | null>(null);
    const day = picked !== null && picked.request === requestKey ? picked.day : null;
    const point = day === null ? undefined : points.find((p) => pointDay(p) === day);
    const money = (n: number | null) => (n === null ? NO_RATE_LABEL : formatCurrency(n, result?.currencyCode ?? ''));

    return (
        <ReportFramePhone
            kind="net-worth"
            spec={spec}
            onSpecChange={patch}
            status={{ running, failed: query.isError }}
            exports={{ question: exportQuestion, table: exportTable }}
            // Each point converts every account into the reporting currency (ADR-0114 D7).
            conversionNote={<LedgerConversionNote ledgerId={ledgerId} className={CONVERSION_NOTE_CLASS} />}
        >
            <div className="flex flex-col gap-3 px-4 pb-6">
                {!hasStart ? (
                    <p className={NOTE}>Net worth needs a range with a start. Choose a range.</p>
                ) : running ? null : query.isError ? (
                    <ListError
                        message={errorMessage(query.error, 'Could not run the report.')}
                        onRetry={() => void query.refetch()}
                    />
                ) : result === undefined || points.length === 0 ? (
                    <p className={NOTE}>{gone ?? 'Nothing in this range. Widen the range.'}</p>
                ) : (
                    <>
                        {chart ? (
                            <div className="flex flex-col gap-2 rounded border border-border bg-surface p-3">
                                <NetWorthChart
                                    points={points}
                                    currency={result.currencyCode}
                                    today={today}
                                    bucket={bucket}
                                    drilled={day}
                                    onOpen={(d) => setPicked({ request: requestKey, day: d })}
                                    touch
                                />
                                {point !== undefined && day !== null ? (
                                    <div className="flex flex-col items-start border-t border-border py-1">
                                        <div className={cn('w-full min-w-0 leading-relaxed', NOTE_SIZE)} aria-live="polite">
                                            {/* The words are sans and muted; the figures are mono, and the net worth is the bold one. */}
                                            <p className="text-text-muted">
                                                Selected {formatLedgerDateCompact(day)}:{' '}
                                                <span className={cn('font-semibold', FIGURE)}>{money(point.netWorth)}</span>
                                            </p>
                                            <p className="text-text-muted">
                                                Assets <span className={FIGURE}>{money(point.assets)}</span>
                                                {' · '}Liabilities <span className={FIGURE}>{money(point.liabilities)}</span>
                                            </p>
                                        </div>
                                        <PhoneTextButton textSize="note" onClick={() => openDrill(day)}>Show balances →</PhoneTextButton>
                                    </div>
                                ) : (
                                    <p className={cn('border-t border-border pt-2', NOTE)}>Tap a bar to select a date.</p>
                                )}
                            </div>
                        ) : (
                            <>
                                <p className={NOTE}>{tapHint(BALANCES_HINT)}</p>
                                <NetWorthTable
                                    points={points}
                                    currency={result.currencyCode}
                                    today={today}
                                    drilled={drilled}
                                    onOpen={openDrill}
                                    touch
                                />
                            </>
                        )}
                        {changeNote !== null ? <p className={NOTE}>{changeNote}</p> : null}
                        <NotCountedNote ledgerId={ledgerId} excluded={result.excludedAccounts ?? []} className={NOTE_SIZE} />
                        {unpriced.length > 0 ? (
                            <p className={NOTE}>
                                Valued at cost where a holding had no price: {unpriced.map((p) => `${pointDay(p)} (${p.unpricedSecurityCount})`).join(', ')}.
                            </p>
                        ) : null}
                        <MissingRateNote className={CONVERSION_NOTE_CLASS} missing={missing} ratesLink={<ExchangeRatesLink ledgerId={ledgerId} />} />
                    </>
                )}
            </div>
            {drilled !== null ? (
                <BalancesDrillSheet ledgerId={ledgerId} day={drilled} accountIds={spec.accountIds} onClose={closeDrill} />
            ) : null}
        </ReportFramePhone>
    );
}
