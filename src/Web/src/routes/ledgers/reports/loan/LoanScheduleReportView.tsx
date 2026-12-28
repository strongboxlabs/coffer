import { Link } from '@tanstack/react-router';

import { Breadcrumb } from '@/components/ui/Breadcrumb';
import { MainArea, MainPane, TopBar } from '@/components/ui/SidebarLayout';
import { errorMessage } from '@/lib/errorMessage';

import { AccountEditorDialog } from '../../accounts/AccountEditorDialog';
import { ListError } from '../../structure/StructureStates';
import { ExportMenu } from '../ExportMenu';
import { ReportHeader } from '../ReportHeader';
import { Select } from '../ReportSelect';
import { RunStatus } from '../RunStatus';
import { SummaryStrip } from '../SummaryStrip';
import { loanFigureCells } from './loanFigures';
import { LOAN_FOOTNOTE, termsLead } from './loanModel';
import { LoanScheduleTable } from './LoanScheduleTable';
import { stateSentence } from './loanStates';
import { useLoanScheduleReport } from './useLoanScheduleReport';

const NOTE = 'text-[0.6875rem] leading-[1.4] text-text-muted';
const LINK = 'rounded text-accent underline underline-offset-2 hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent';

/**
 * The Loan schedule report (ADR-0118 D11, FU-112): each payment still to come
 * on a loan, split into interest and principal, its escrow, what is owed after it, and
 * when the loan is paid off.
 *
 * One setting, the loan (the ledger's first loan by name when none is named); there is
 * no Filter. Above the table, five figures: the balance today, the next payment and
 * what it is made of, the payments left, the payoff date and the interest still to
 * pay. The terms come from the loan account's loan terms, which the link opens in the
 * account editor in place; a save there runs the schedule again. A loan the schedule
 * cannot list (no terms, no dates, a payment that never covers the interest, paid off)
 * says why instead of a table. Every figure is the server's; nothing opens from one.
 *
 * The page's reads, the loan list and the terms editor's state are
 * useLoanScheduleReport's, which the phone's page reads too; this is the desktop's
 * drawing of them.
 */
export function LoanScheduleReportView() {
    const {
        ledgerId, search, spec, title, patch, requestKey, query, result, running, loanId, loanAccount, subtitle, options,
        labels, editing, canEdit, openTerms, closeTerms, termsSaved, csv,
    } = useLoanScheduleReport();
    const termsLink = (text: string) => (canEdit
        ? <button type="button" className={LINK} onClick={openTerms}>{text}</button>
        : <span>{text}</span>);

    return (
        <MainArea>
            <TopBar>
                <Breadcrumb
                    items={[
                        {
                            label: 'Reports',
                            node: (
                                <Link to="/ledgers/$ledgerId/reports" params={{ ledgerId }} className="hover:underline">
                                    Reports
                                </Link>
                            ),
                        },
                        { label: title },
                    ]}
                />
            </TopBar>
            <MainPane>
                {/* The region a printout holds (index.css, data-print="report"). */}
                <div data-print="report" className="flex h-full min-w-0 flex-col p-5">
                    <ReportHeader
                        ledgerId={ledgerId}
                        search={search}
                        spec={spec}
                        title={title}
                        exportMenu={(
                            // Every payment as CSV, the folded ones too (ADR-0118, call 17),
                            // built from the answer to the question on screen.
                            <ExportMenu
                                ledgerId={ledgerId}
                                question={requestKey}
                                table={csv}
                            />
                        )}
                    >
                        <p className="text-sm text-text-muted">{subtitle}</p>
                    </ReportHeader>

                    {/* One row, one setting: the loan (ADR-0118 D11). No Filter. */}
                    {options.length > 0 ? (
                        <div className="mb-3 flex flex-wrap items-end gap-1.5" data-print="hide">
                            <Select
                                label="Loan"
                                value={loanId ?? options[0]!}
                                options={options}
                                labels={labels}
                                onChange={(v) => patch({ loanAccountId: v })}
                            />
                        </div>
                    ) : null}

                    <RunStatus running={running} failed={query.isError} />
                    {running ? null : query.isError ? (
                        <ListError
                            message={errorMessage(query.error, 'Could not run the report.')}
                            onRetry={() => void query.refetch()}
                        />
                    ) : result === undefined ? null : result.state === 'ok' ? (
                        <>
                            <SummaryStrip label="The loan at a glance" cells={loanFigureCells(result)} />
                            <p className={`mb-4 mt-2 ${NOTE}`}>
                                {termsLead(result)} {termsLink('loan terms')}.
                            </p>
                            <div className="min-h-0 overflow-auto">
                                <LoanScheduleTable rows={result.rows} currencyCode={result.currencyCode ?? ''} />
                            </div>
                            <p className={`mt-2 max-w-prose ${NOTE}`}>{LOAN_FOOTNOTE}</p>
                        </>
                    ) : (
                        <p className="text-xs text-text-muted">{stateSentence(result, termsLink)}</p>
                    )}

                    {editing && loanAccount !== undefined ? (
                        <AccountEditorDialog
                            ledgerId={ledgerId}
                            account={loanAccount}
                            onClose={closeTerms}
                            // The terms may have changed: the schedule is read again.
                            onSaved={termsSaved}
                        />
                    ) : null}
                </div>
            </MainPane>
        </MainArea>
    );
}
