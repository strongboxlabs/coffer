import { Link } from '@tanstack/react-router';
import { ArrowLeft } from 'lucide-react';

import { ExchangeRatesLink } from '@/components/ConversionNote';
import { Button } from '@/components/ui/Button';
import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';
import { errorMessage } from '@/lib/errorMessage';
import { formatCurrency, formatSignedChange } from '@/lib/money';

import { StatGrid, type StatGridCell } from '../../../phone/StatGrid';
import { ListError } from '../../../structure/StructureStates';
import { activeFilterCount } from '../../reportFilters';
import type { TransactionsTotals } from '../../transactionsTotalsModel';
import { useTransactionsReport } from '../../useTransactionsReport';
import { ReportFramePhone } from '../ReportFramePhone';
import { ReportLineCard } from '../ReportLineCard';

const NOTE = cn('text-text-muted', PHONE_FIELD_TEXT.note);

const COUNT = new Intl.NumberFormat();

/**
 * The range's totals over every line, not one page (the desktop's strip, `transactionsTotals`): money in, money
 * out and the net in the reporting currency as the server sent them, the scope line under them. Withheld, with
 * the sentence that says which rate is missing, when any of them needs one.
 */
function Totals({ totals, ledgerId }: { totals: TransactionsTotals; ledgerId: string }) {
    if (totals.withheld) {
        return (
            <p data-totals="withheld" className={cn('rounded border border-border bg-surface px-4 py-3', NOTE)}>
                <span>{totals.text}</span>
                {' '}
                <ExchangeRatesLink ledgerId={ledgerId} />
            </p>
        );
    }
    const cells: StatGridCell[] = [
        { label: 'Money in', value: formatCurrency(totals.moneyIn, totals.currency) },
        // Sent as the negative it is; said as an amount, as its label says which way it went.
        { label: 'Money out', value: formatCurrency(totals.moneyOut, totals.currency) },
        { label: 'Net', value: formatSignedChange(totals.net, totals.currency) },
    ];
    return (
        <div data-totals className="rounded border border-border bg-surface px-4 py-2">
            <StatGrid cells={cells} label="Totals" />
            <p className={cn('pb-1', NOTE)}>{totals.scope}</p>
        </div>
    );
}

/**
 * The Transactions report on a phone (ADR-0135): the desktop's report over the same hook
 * (`useTransactionsReport`) in the report frame. The range's totals as a stat grid (withheld, with the missing
 * rate named, when a rate is missing), then one card per line (`ReportLineCard`): the status badge, the payee a
 * 44px register link with the row focused, the signed amount, the category chip with its path and tags, the
 * memo, the account and the date with the tax date. The two sides of a transfer sit as one card cut by a
 * dashed rule when the sort puts them side by side. A hundred lines at a time; "Back to <report>" is a 44px
 * link when a figure opened this report.
 */
export function TransactionsPhone() {
    const {
        ledgerId, spec, title, patch, back, backName, linesQuery, first, lines, totals, pairs, running, gone, paths,
        ownNames, systemIds, exportQuestion, exportTransactions,
    } = useTransactionsReport();

    return (
        <ReportFramePhone
            kind="transactions"
            spec={spec}
            onSpecChange={patch}
            title={title}
            back={back !== undefined && backName !== null ? { name: backName, search: back } : undefined}
            status={{ running, failed: linesQuery.isError }}
            exports={{ question: exportQuestion, transactions: exportTransactions }}
        >
            <div className="flex flex-col gap-3 px-4 pb-6">
                {back !== undefined && backName !== null ? (
                    <Link
                        to="/ledgers/$ledgerId/reports/view"
                        params={{ ledgerId }}
                        search={back}
                        className={cn(
                            'inline-flex min-h-control-44px w-max items-center gap-1 rounded-sm text-base text-accent',
                            'hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                        )}
                    >
                        <ArrowLeft aria-hidden className="size-icon-sm" />
                        Back to {backName}
                    </Link>
                ) : null}
                {running ? null : linesQuery.isError ? (
                    <ListError
                        message={errorMessage(linesQuery.error, 'Could not run the report.')}
                        onRetry={() => void linesQuery.refetch()}
                    />
                ) : first === undefined ? null : first.count === 0 ? (
                    <p className={NOTE}>
                        {gone ?? (activeFilterCount(spec) > 0 || spec.kinds !== undefined
                            ? 'Nothing in this range matches the filters. Widen the range, or change the filters.'
                            : 'Nothing in this range. Widen the range.')}
                    </p>
                ) : (
                    <>
                        {totals !== null ? <Totals totals={totals} ledgerId={ledgerId} /> : null}
                        <ul aria-label="Transactions" className="flex flex-col gap-2">
                            {lines.map((line, i) => (
                                <ReportLineCard
                                    key={line.legId}
                                    ledgerId={ledgerId}
                                    line={line}
                                    countedIn={first.currencyCode}
                                    taxDates={spec.dateBasis === 'Tax'}
                                    paths={paths}
                                    names={ownNames}
                                    systemIds={systemIds}
                                    pair={pairs[i] ?? null}
                                />
                            ))}
                        </ul>
                        <div className="flex items-center justify-between gap-3">
                            <span role="status" className={NOTE}>
                                {linesQuery.hasNextPage
                                    ? `Showing ${COUNT.format(lines.length)} of ${COUNT.format(first.count)}`
                                    : `Showing all ${COUNT.format(lines.length)}`}
                            </span>
                            {linesQuery.hasNextPage ? (
                                <Button
                                    size="lg"
                                    variant="secondary"
                                    pending={linesQuery.isFetchingNextPage}
                                    pendingLabel="Loading…"
                                    onClick={() => void linesQuery.fetchNextPage()}
                                >
                                    Load more
                                </Button>
                            ) : null}
                        </div>
                    </>
                )}
            </div>
        </ReportFramePhone>
    );
}
