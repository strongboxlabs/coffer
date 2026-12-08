import { useMemo, useState } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router';

import { Breadcrumb } from '@/components/ui/Breadcrumb';
import { MainArea, MainPane, TopBar } from '@/components/ui/SidebarLayout';
import { fetchAccounts, fetchLoanSchedule, specToQuery } from '@/lib/api';
import { todayInputValue } from '@/lib/dates';
import { errorMessage } from '@/lib/errorMessage';
import { formatCurrency } from '@/lib/money';
import type { AccountSummary } from '@/lib/types';
import type { LoanScheduleResult, ReportSpec } from '@/types/report';

import { AccountEditorDialog } from '../../accounts/AccountEditorDialog';
import { ListError } from '../../structure/StructureStates';
import { LOAN_REPORT_NAME } from '../catalog';
import { describeSpec } from '../describeSpec';
import { ExportMenu } from '../ExportMenu';
import { kindSpecFromSearch } from '../kindSpecs';
import { exportFileName } from '../reportExport';
import type { SpecNames } from '../reportFilters';
import { ReportHeader } from '../ReportHeader';
import { Select } from '../ReportSelect';
import type { ReportSearch } from '../reportSpec';
import { RunStatus } from '../RunStatus';
import { SummaryStrip, type SummaryCell } from '../SummaryStrip';
import { LOAN_FOOTNOTE, loanScheduleCsv, termsLead } from './loanModel';
import { LoanScheduleTable } from './LoanScheduleTable';
import { stateSentence } from './loanStates';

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
 */
export function LoanScheduleReportView() {
    const { ledgerId } = useParams({ strict: false }) as { ledgerId: string };
    const search = useSearch({ strict: false }) as ReportSearch;
    const navigate = useNavigate();
    const queryClient = useQueryClient();
    const [editing, setEditing] = useState(false);

    const spec = useMemo(() => kindSpecFromSearch(search), [search]);
    const title = search.name ?? LOAN_REPORT_NAME;
    const today = todayInputValue();

    // Replaces the history entry, as every report's controls do: Back leaves the report.
    const patch = (next: Partial<ReportSpec>) => {
        void navigate({
            to: '/ledgers/$ledgerId/reports/view',
            params: { ledgerId },
            search: { ...search, kind: 'loan-schedule', ...next },
            replace: true,
        });
    };

    const scheduleQuery = {
        queryKey: ['loan-schedule', ledgerId, specToQuery(spec)],
        queryFn: () => fetchLoanSchedule(ledgerId, spec),
    };
    const query = useQuery({ ...scheduleQuery, placeholderData: keepPreviousData });
    // What the describer and the editor name: every account, closed loans included.
    const accountsQuery = useQuery({
        queryKey: ['accounts', ledgerId, { includeInactive: true }],
        queryFn: () => fetchAccounts(ledgerId, { includeInactive: true }),
    });
    const names: SpecNames = { accounts: accountsQuery.data };

    const result = query.data;
    const running = query.isPending || query.isPlaceholderData;
    // The loan on screen: the one the spec names, else the first one the server chose.
    const loanId = spec.loanAccountId ?? result?.loanAccountId ?? undefined;
    const loanAccount: AccountSummary | undefined = accountsQuery.data?.find((a) => a.id === loanId);
    // The subtitle names the loan shown, the server's choice too ("Loan schedule · Home Mortgage").
    const subtitle = describeSpec({ ...spec, loanAccountId: loanId }, names, today);

    // The Loan control: the server's list of loans; until a schedule answers (or when
    // the one asked for is refused), the ledger's loan accounts. A loan the spec names
    // and neither lists is still the value, as a saved report's gone account is.
    const loans = result?.loans ?? (accountsQuery.data ?? [])
        .filter((a) => a.accountType === 'loan')
        .map((a) => ({ accountId: a.id, name: a.name, hasTerms: true }));
    const options = loans.map((l) => l.accountId);
    const labels: Record<string, string> = Object.fromEntries(loans.map((l) => [l.accountId, l.name]));
    if (loanId !== undefined && !options.includes(loanId)) {
        options.push(loanId);
        labels[loanId] = 'A loan that no longer exists';
    }

    const openTerms = () => {
        if (loanAccount !== undefined) setEditing(true);
    };
    const termsLink = (text: string) => (
        <button type="button" className={LINK} onClick={openTerms}>{text}</button>
    );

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
                                question={specToQuery(spec)}
                                table={result?.state === 'ok' ? {
                                    fileName: exportFileName(title, result.loanName ?? ''),
                                    build: async () => loanScheduleCsv(await queryClient.ensureQueryData(scheduleQuery)),
                                } : undefined}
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
                            <LoanFigures result={result} />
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
                            onClose={() => setEditing(false)}
                            // The terms may have changed: the schedule is read again.
                            onSaved={() => void queryClient.invalidateQueries({ queryKey: ['loan-schedule', ledgerId] })}
                        />
                    ) : null}
                </div>
            </MainPane>
        </MainArea>
    );
}

/** The loan's five figures (ADR-0118 D11): the balance today, the next payment, payments left, the payoff date and the interest still to pay. */
function LoanFigures({ result }: { result: LoanScheduleResult }) {
    const ccy = result.currencyCode ?? '';
    const money = (n: number | null) => (n === null ? '—' : formatCurrency(n, ccy));
    const next = result.nextPayment;
    const cells: SummaryCell[] = [
        { label: 'Balance today', value: money(result.balanceToday) },
        {
            label: 'Next payment',
            value: next === null ? '—' : money(next.total),
            suffix: next === null ? undefined : `on ${next.date}`,
            note: next === null ? undefined : (
                <>
                    principal and interest <span className="font-mono tabular-nums">{money(next.principalAndInterest)}</span>
                    {next.escrow === 0 ? null : (
                        <> + escrow <span className="font-mono tabular-nums">{money(next.escrow)}</span></>
                    )}
                </>
            ),
            weight: 1.7,
        },
        { label: 'Payments left', value: String(result.paymentsLeft), weight: 0.8 },
        { label: 'Paid off', value: result.paidOffOn ?? '—' },
        { label: 'Interest still to pay', value: money(result.interestToPay) },
    ];
    return <SummaryStrip label="The loan at a glance" cells={cells} />;
}
