import { useState, type ReactNode } from 'react';

import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';
import type { LoanScheduleResult } from '@/types/report';

import { AccountEditorSheet } from '../../../accounts/phone/AccountEditorSheet';
import { PhoneChoiceSheet } from '../../../home/phone/PhoneChoiceSheet';
import { PhoneFieldScope } from '../../../phone/PhoneFieldScope';
import { StatGrid, type StatGridCell } from '../../../phone/StatGrid';
import { PickerRow } from '../../../register/investment/phone/editor/PickerRow';
import { loanFigureCells } from '../../loan/loanFigures';
import { LOAN_FOOTNOTE, termsLead } from '../../loan/loanModel';
import { LoanScheduleTable } from '../../loan/LoanScheduleTable';
import { stateSentence } from '../../loan/loanStates';
import { useLoanScheduleReport } from '../../loan/useLoanScheduleReport';
import { ReportFramePhone } from '../ReportFramePhone';
import { Footnote, KindBody, KindStates, type KindPhoneProps } from './kindPhoneParts';

/**
 * The loan's figure cells with the next payment's date held whole: it moves to the next line as one
 * piece when it does not fit beside the amount, instead of breaking at its hyphens.
 */
function figureCells(result: LoanScheduleResult): StatGridCell[] {
    return loanFigureCells(result).map((cell) => (cell.suffix === undefined
        ? cell
        : { ...cell, suffix: <span className="whitespace-nowrap">{cell.suffix}</span> }));
}

const LINK = 'inline-flex min-h-control-44px items-center rounded text-accent underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent';

/**
 * The Loan schedule report on a phone (ADR-0135): the loan picker as a row that opens a choice sheet, the
 * loan at a glance as a stat grid, the line that names its terms with a 44px link to them, and the
 * schedule (the first six payments and the last three, the rest behind "Show N more payments") in a
 * sideways scroller with the payment number held. The loan terms open in the account editor sheet for an
 * owner or editor, as the desktop's open its dialog; a loan the schedule cannot list says why in the
 * desktop's words, with the same link.
 */
export function LoanSchedulePhone({ spec, onSpecChange, report }: KindPhoneProps) {
    const m = useLoanScheduleReport();
    const [choosing, setChoosing] = useState(false);
    const patch = onSpecChange ?? m.patch;
    const termsLink = (text: string): ReactNode => (m.canEdit
        ? <button type="button" className={LINK} onClick={m.openTerms}>{text}</button>
        : <span>{text}</span>);
    const note = cn('text-text-muted', PHONE_FIELD_TEXT.note);
    const result = m.result;
    const loan = m.loanId ?? m.options[0];

    return (
        <ReportFramePhone
            kind="loan-schedule"
            spec={spec ?? m.spec}
            report={report}
            onSpecChange={patch}
            status={{ running: m.running, failed: m.query.isError }}
            context={{ loans: { options: m.options, labels: m.labels } }}
            withSettings={false}
            exports={{ question: m.requestKey, table: m.csv }}
        >
            <KindBody>
                {/* One setting: the loan (ADR-0118 D11), so the frame draws no Settings button. No Filter. */}
                {m.options.length > 0 && loan !== undefined ? (
                    <PhoneFieldScope>
                        <PickerRow
                            label="Loan"
                            value={m.labels[loan] ?? loan}
                            placeholder=""
                            pending={false}
                            onOpen={() => setChoosing(true)}
                        />
                    </PhoneFieldScope>
                ) : null}
                <KindStates
                    running={m.running}
                    failed={m.query.isError}
                    error={m.query.error}
                    onRetry={() => void m.query.refetch()}
                    emptyText={null}
                >
                    {result === undefined ? null : result.state === 'ok' ? (
                        <>
                            <StatGrid framed label="The loan at a glance" cells={figureCells(result)} />
                            <p className={note}>{termsLead(result)} {termsLink('loan terms')}.</p>
                            <LoanScheduleTable touch rows={result.rows} currencyCode={result.currencyCode ?? ''} />
                            <Footnote>{LOAN_FOOTNOTE}</Footnote>
                        </>
                    ) : (
                        <p className="text-sm text-text-muted">{stateSentence(result, termsLink)}</p>
                    )}
                </KindStates>
            </KindBody>
            {choosing ? (
                <PhoneChoiceSheet
                    title="Loan"
                    options={m.options.map((id) => ({ value: id, label: m.labels[id] ?? id }))}
                    value={loan ?? ''}
                    onPick={(id) => { setChoosing(false); patch({ loanAccountId: id }); }}
                    onClose={() => setChoosing(false)}
                />
            ) : null}
            {m.editing && m.loanAccount !== undefined ? (
                <AccountEditorSheet
                    ledgerId={m.ledgerId}
                    account={m.loanAccount}
                    onClose={m.closeTerms}
                    // The terms may have changed: the schedule is read again.
                    onSaved={m.termsSaved}
                />
            ) : null}
        </ReportFramePhone>
    );
}
