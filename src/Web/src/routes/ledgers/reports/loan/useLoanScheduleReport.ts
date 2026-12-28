import { useState } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';

import { fetchLoanSchedule, specToQuery } from '@/lib/api';
import { useLedgerRole } from '@/lib/useLedgerRole';
import type { AccountSummary } from '@/lib/types';

import { LOAN_REPORT_NAME } from '../catalog';
import { describeSpec } from '../describeSpec';
import { kindSpecFromSearch } from '../kindSpecs';
import { exportFileName } from '../reportExport';
import { useKindReportBase } from '../useKindReportBase';
import { loanScheduleCsv } from './loanModel';

/**
 * The Loan schedule report's page model (ADR-0118 D11, FU-112): its spec and the loan
 * patch, the answer to the question on screen, the loan on screen and the list of loans
 * the one control offers, whether the loan's terms are open in the account editor, and
 * the schedule as CSV. The desktop view and the phone's page both draw from it.
 *
 * One setting, the loan (the ledger's first loan by name when none is named); there is
 * no Filter. The terms come from the loan account's loan terms, which the link opens in
 * the account editor in place; a save there runs the schedule again.
 */
export function useLoanScheduleReport() {
    const base = useKindReportBase({
        kind: 'loan-schedule', readSpec: kindSpecFromSearch, defaultName: LOAN_REPORT_NAME,
    });
    const { ledgerId, spec, title, today, names, accountsQuery } = base;
    const queryClient = useQueryClient();
    const [editing, setEditing] = useState(false);
    // The terms are an account edit: only an owner or editor is offered the editor.
    const { canEdit } = useLedgerRole(ledgerId);

    const scheduleQuery = {
        queryKey: ['loan-schedule', ledgerId, specToQuery(spec)],
        queryFn: () => fetchLoanSchedule(ledgerId, spec),
    };
    const query = useQuery({ ...scheduleQuery, placeholderData: keepPreviousData });

    const result = query.data;
    // The loan on screen: the one the spec names, else the first one the server chose.
    const loanId = spec.loanAccountId ?? result?.loanAccountId ?? undefined;
    const loanAccount: AccountSummary | undefined = accountsQuery.data?.find((a) => a.id === loanId);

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

    return {
        ...base,
        query,
        result,
        running: query.isPending || query.isPlaceholderData,
        loanId,
        loanAccount,
        /** The subtitle names the loan shown, the server's choice too ("Loan schedule · Home Mortgage"). */
        subtitle: describeSpec({ ...spec, loanAccountId: loanId }, names, today),
        /** The loans the control offers, as account ids, and each one's name. */
        options,
        labels,
        /** The loan terms are open in the account editor. */
        editing,
        /** The reader may change the terms (owner or editor). */
        canEdit,
        openTerms: () => {
            if (canEdit && loanAccount !== undefined) setEditing(true);
        },
        closeTerms: () => setEditing(false),
        /** The terms may have changed: the schedule is read again. */
        termsSaved: () => void queryClient.invalidateQueries({ queryKey: ['loan-schedule', ledgerId] }),
        /** Every payment as CSV, the folded ones too (ADR-0118, call 17), built from the answer to the question on screen. */
        csv: result?.state === 'ok'
            ? {
                fileName: exportFileName(title, result.loanName ?? ''),
                build: async () => loanScheduleCsv(await queryClient.ensureQueryData(scheduleQuery)),
            }
            : undefined,
    };
}
