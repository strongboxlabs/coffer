import { useQuery } from '@tanstack/react-query';

import { fetchBalances, specToQuery } from '@/lib/api';
import { errorMessage } from '@/lib/errorMessage';
import { formatCurrency } from '@/lib/money';
import { NO_RATE_LABEL } from '@/lib/conversion';
import type { ReportSpec } from '@/types/report';

import { accountCount, subtotalNotes } from '../balances/balancesModel';
import { BalancesTable } from '../balances/BalancesTable';
import { kindSpecFromSearch } from '../kindSpecs';
import { exportFileName } from '../reportExport';
import { ReportSidePanel } from '../ReportSidePanel';
import { netWorthBalancesCsv } from './netWorthModel';

/**
 * The balances behind a Net worth point (ADR-0118 D4): every account on that day by
 * type, each type's subtotal, net worth last. Its own read, `/reports/balances` at the
 * point's day with the report's accounts, valued by the code that valued the point,
 * so its net worth is the point's. "Open as Account balances report"
 * opens that report on the same day.
 */
export function NetWorthBalancesPanel({ ledgerId, day, accountIds, onClose }: {
    ledgerId: string;
    /** The point's day, `yyyy-MM-dd`: a fixed as-of. */
    day: string;
    /** The report's accounts; none is every account. */
    accountIds: readonly string[] | undefined;
    onClose: () => void;
}) {
    const spec: ReportSpec = kindSpecFromSearch({
        kind: 'balances', asOf: day, grouping: 'Type', accountIds: accountIds === undefined ? undefined : [...accountIds],
    });
    const query = useQuery({
        queryKey: ['balances-report', ledgerId, specToQuery(spec)],
        queryFn: () => fetchBalances(ledgerId, spec),
    });
    const result = query.data;
    const title = `Balances on ${day}`;
    const count = result === undefined ? undefined : accountCount(result);

    return (
        <ReportSidePanel
            title={title}
            openKey={day}
            figure={{
                label: 'Net worth',
                value: result === undefined ? '…'
                    : result.netWorth === null ? NO_RATE_LABEL : formatCurrency(result.netWorth, result.currencyCode),
            }}
            closeLabel="Close balances"
            onClose={onClose}
            count={count === undefined ? undefined : `${count} ${count === 1 ? 'account' : 'accounts'}`}
            exportCsv={result === undefined ? undefined : {
                fileName: exportFileName(title, ''),
                build: () => netWorthBalancesCsv(result),
            }}
            openAs={{
                ledgerId,
                label: 'Open as Account balances report',
                search: { kind: 'balances', asOf: day, grouping: 'Type', ...(spec.accountIds ? { accountIds: spec.accountIds } : {}) },
            }}
        >
            {query.isError ? (
                <p role="alert" className="px-4 py-3 text-xs text-state-danger">
                    {errorMessage(query.error, 'Could not read the balances.')}
                </p>
            ) : result === undefined ? (
                <p className="px-4 py-3 text-xs text-text-muted">Reading the balances…</p>
            ) : (
                <>
                    <BalancesTable ledgerId={ledgerId} result={result} variant="panel" label={title} />
                    {subtotalNotes(result).map((n) => (
                        <p key={n} className="mx-4 mt-1 mb-3 text-[0.6875rem] leading-[1.4] text-text-muted">{n}</p>
                    ))}
                </>
            )}
        </ReportSidePanel>
    );
}
