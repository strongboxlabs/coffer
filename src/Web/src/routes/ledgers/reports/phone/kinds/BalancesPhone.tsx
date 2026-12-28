import { ExchangeRatesLink, MissingRateNote } from '@/components/ConversionNote';
import { LedgerConversionNote } from '@/components/LedgerConversionNote';
import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';
import { errorMessage } from '@/lib/errorMessage';

import { ListError } from '../../../structure/StructureStates';
import { BalancesTable } from '../../balances/BalancesTable';
import { useBalancesReport } from '../../useBalancesReport';
import { CONVERSION_NOTE_CLASS } from '../conversionNoteClass';
import { ReportFramePhone } from '../ReportFramePhone';

const NOTE = cn('text-text-muted', PHONE_FIELD_TEXT.note);

/**
 * The Account balances report on a phone (ADR-0135): the desktop's report over the same hook
 * (`useBalancesReport`) in the report frame. The desktop's table in a card of two columns (it fits, so it
 * draws no scroller): each group a 44px folding heading with its subtotal, each account's balance a 44px
 * link to its register at the as-of day, "Not in net worth" beside the figure of an account net worth leaves
 * out, net worth last. As of is a row of the Settings sheet. The figures are the server's, and every one is in
 * the text colour: the desktop prints a minus sign and no colour.
 */
export function BalancesPhone() {
    const {
        ledgerId, spec, patch, asOfDay, query, result, running, note, listed, missing, gone, exportQuestion, exportTable,
    } = useBalancesReport();

    return (
        <ReportFramePhone
            kind="balances"
            spec={spec}
            onSpecChange={patch}
            status={{ running, failed: query.isError }}
            exports={{ question: exportQuestion, table: exportTable }}
            // Subtotals and net worth convert each account into the reporting currency (ADR-0114 D7).
            conversionNote={<LedgerConversionNote ledgerId={ledgerId} className={CONVERSION_NOTE_CLASS} />}
        >
            <div className="flex flex-col gap-3 px-4 pb-6">
                {running ? null : query.isError ? (
                    <ListError
                        message={errorMessage(query.error, 'Could not run the report.')}
                        onRetry={() => void query.refetch()}
                    />
                ) : result === undefined || !listed ? (
                    <p className={NOTE}>{gone ?? `No account held a balance on ${asOfDay}.`}</p>
                ) : (
                    <>
                        <BalancesTable ledgerId={ledgerId} result={result} variant="report" label="Account balances" touch />
                        <p className={NOTE}>Tap a balance to open the register on {asOfDay}.</p>
                        {note !== null ? <p className={NOTE}>{note}</p> : null}
                        <MissingRateNote className={CONVERSION_NOTE_CLASS} missing={missing} ratesLink={<ExchangeRatesLink ledgerId={ledgerId} />} />
                    </>
                )}
            </div>
        </ReportFramePhone>
    );
}
