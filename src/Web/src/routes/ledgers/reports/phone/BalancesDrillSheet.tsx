import { useQuery } from '@tanstack/react-query';

import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { fetchBalances, specToQuery } from '@/lib/api';
import { cn } from '@/lib/cn';
import { NO_RATE_LABEL } from '@/lib/conversion';
import { errorMessage } from '@/lib/errorMessage';
import { formatCurrency } from '@/lib/money';
import type { ReportSpec } from '@/types/report';

import { PhoneSheet } from '../../register/investment/phone/PhoneSheet';
import { accountCount, subtotalNotes } from '../balances/balancesModel';
import { BalancesTable } from '../balances/BalancesTable';
import { kindSpecFromSearch } from '../kindSpecs';
import { netWorthBalancesCsv } from '../netWorth/netWorthModel';
import { exportFileName } from '../reportExport';
import { useCsvExport } from '../useCsvExport';
import { DrillSheetFooter } from './DrillSheetFooter';

/**
 * The balances behind a Net worth point, in a tall partial sheet (ADR-0135; the desktop's
 * `NetWorthBalancesPanel`, the same read and the same figures): "Balances on <day>", the net worth the point
 * was valued at with the number of accounts, the panel variant of `BalancesTable` (each type's subtotal and
 * its accounts, an account's name a register link at that day, "Not in net worth" marked, net worth last),
 * the desktop's notes on the subtotals, and the footer's Export CSV and "Open as Account balances report".
 *
 * Its figure is the point's own: the read is `/reports/balances` at the point's day with the report's accounts,
 * valued by the code that valued the point (ADR-0118 D4). An account's name leaves the sheet through its
 * history entry (`useLeaveSheets`, in the table's register link).
 */
export function BalancesDrillSheet({ ledgerId, day, accountIds, onClose }: {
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
    const figure = result === undefined ? '…'
        : result.netWorth === null ? NO_RATE_LABEL : formatCurrency(result.netWorth, result.currencyCode);
    const note = cn('text-text-muted', PHONE_FIELD_TEXT.note);

    const exporter = useCsvExport();
    const exportCsv = () => {
        if (result === undefined) return;
        void exporter.run('Could not export these rows.', () => ({
            content: netWorthBalancesCsv(result),
            fileName: exportFileName(title, ''),
        }));
    };

    return (
        <PhoneSheet
            tall
            title={title}
            onClose={onClose}
            footer={(
                <DrillSheetFooter
                    exportCsv={result === undefined ? undefined : { pending: exporter.busy, onExport: exportCsv }}
                    failure={exporter.failure}
                    openAs={{
                        ledgerId,
                        label: 'Open as Account balances report',
                        search: { kind: 'balances', asOf: day, grouping: 'Type', ...(spec.accountIds ? { accountIds: spec.accountIds } : {}) },
                    }}
                />
            )}
        >
            <div className="border-b border-border px-4 py-3">
                <div className="flex items-baseline gap-2.5">
                    <span className="text-sm text-text-muted">Net worth</span>
                    <span className="font-mono text-xl font-semibold tabular-nums text-text">{figure}</span>
                    {count === undefined ? null : (
                        <span role="status" className={cn(note, 'ml-auto')}>{count} {count === 1 ? 'account' : 'accounts'}</span>
                    )}
                </div>
            </div>
            {query.isError ? (
                <p role="alert" className={cn('px-4 py-3 text-state-danger', PHONE_FIELD_TEXT.note)}>
                    {errorMessage(query.error, 'Could not read the balances.')}
                </p>
            ) : result === undefined ? (
                <p className={cn('px-4 py-3', note)}>Reading the balances…</p>
            ) : (
                <>
                    <BalancesTable ledgerId={ledgerId} result={result} variant="panel" label={title} touch inSheet />
                    <p className={cn('px-4 pt-2', note)}>Tap an account to open its register on {day}.</p>
                    {subtotalNotes(result).map((n) => (
                        <p key={n} className={cn('px-4 pt-1', note)}>{n}</p>
                    ))}
                    <div className="pb-3" />
                </>
            )}
        </PhoneSheet>
    );
}
