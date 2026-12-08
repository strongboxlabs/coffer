import { useMemo } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';

import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/cn';
import { errorMessage } from '@/lib/errorMessage';
import { fetchInvestmentIncomeLines, fetchInvestmentIncomeLinesCsv, incomeDrillQuery } from '@/lib/api';
import { formatCurrency } from '@/lib/money';
import type { ReportSpec } from '@/types/report';

import { NoRate } from '../../home/Money';
import { ListError } from '../../structure/StructureStates';
import { fullGroupName } from '../groupLabel';
import { describeRange } from '../RangePicker';
import type { DrillTarget } from '../reportDrill';
import { exportFileName } from '../reportExport';
import { ReportSidePanel } from '../ReportSidePanel';
import { incomeDrillOf, incomeKindWord, linesCount } from './incomeModel';

/** A count as the reader's locale groups its thousands. */
const COUNT = new Intl.NumberFormat();

const HEAD = 'sticky top-0 z-10 border-b border-border bg-surface-muted px-1.5 py-1.5 text-left text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted';
const CELL = 'border-b border-border px-1.5 py-2 align-top';

/**
 * The lines behind an Investment income figure (ADR-0118 D4): each payment booked to an
 * income category from a brokerage, newest first, with its brokerage, security, kind
 * (a reinvested dividend is income as a cash one is) and amount. Its own read,
 * `/reports/investment-income/lines`, computed by the code that computed the figure,
 * so its Total is the clicked figure. Export CSV is the server's file
 * of every line, not one page.
 *
 * No "Open as Transactions report" (ADR-0118 D4): no Transactions
 * filter names a security or the income posting role, so that report could not list
 * exactly these lines (ADR-0117 D6).
 */
export function IncomeLinesPanel({ ledgerId, spec, target, reportName, onClose }: {
    ledgerId: string;
    /** The report's spec: the drill's question is the report's. */
    spec: ReportSpec;
    target: DrillTarget;
    /** The report's name, for the file's. */
    reportName: string;
    onClose: () => void;
}) {
    const drill = incomeDrillOf(target);
    const drillKey = incomeDrillQuery(spec, drill).toString();
    const linesQuery = useInfiniteQuery({
        queryKey: ['investment-income-lines', ledgerId, drillKey],
        initialPageParam: 0,
        queryFn: ({ pageParam }) => fetchInvestmentIncomeLines(ledgerId, spec, drill, pageParam),
        getNextPageParam: (last) => (last.hasMore ? last.offset + last.limit : undefined),
    });
    const first = linesQuery.data?.pages[0];
    const lines = useMemo(() => linesQuery.data?.pages.flatMap((p) => p.lines) ?? [], [linesQuery.data]);

    // What was clicked: the group, then its period or the range (as PR 1's panel says it).
    const what = fullGroupName(target.name);
    const when = target.period ?? describeRange(spec);
    const title = `${what} · ${when}`;
    const c = first?.currencyCode ?? target.currencyCode;
    const missing = first?.rateUnavailable ?? [];
    const total = first === undefined ? null
        : first.total === null ? <NoRate missing={missing} /> : formatCurrency(first.total, c);
    const fileName = exportFileName(reportName, `${what} ${when}`, 'transactions');

    return (
        <ReportSidePanel
            title={title}
            openKey={drillKey}
            subtitle={first === undefined ? undefined : <>{linesCount(first.count)} · {total}</>}
            closeLabel="Close lines"
            onClose={onClose}
            count={first === undefined ? undefined
                : linesQuery.hasNextPage ? `Showing ${COUNT.format(lines.length)} of ${COUNT.format(first.count)}`
                    : `Showing all ${COUNT.format(lines.length)}`}
            exportCsv={{
                fileName,
                build: () => fetchInvestmentIncomeLinesCsv(ledgerId, spec, drill, fileName),
                failure: 'Could not export these lines.',
            }}
        >
            {linesQuery.isError ? (
                <div className="p-4">
                    <ListError
                        message={errorMessage(linesQuery.error, 'Could not load these lines.')}
                        onRetry={() => void linesQuery.refetch()}
                    />
                </div>
            ) : first === undefined ? (
                <p className="px-4 py-3 text-xs text-text-muted">Reading the lines…</p>
            ) : lines.length === 0 ? (
                <p className="px-4 py-3 text-xs text-text-muted">No payments make up this figure.</p>
            ) : (
                <>
                    <table aria-label="Lines" className="w-full table-fixed border-collapse text-xs">
                        {/* The amount's column holds the total in bold, so it is the wider; the
                            security takes what is left and wraps, as the design's does. */}
                        <colgroup>
                            <col className="w-fixed-96px" />
                            <col className="w-fixed-96px" />
                            <col />
                            <col className="w-fixed-80px" />
                            <col className="w-fixed-96px" />
                        </colgroup>
                        <thead>
                            <tr>
                                <th scope="col" className={cn(HEAD, 'pl-4')}>Date</th>
                                <th scope="col" className={HEAD}>Account</th>
                                <th scope="col" className={HEAD}>Security</th>
                                <th scope="col" className={HEAD}>Kind</th>
                                <th scope="col" className={cn(HEAD, 'pr-4 text-right')}>Amount</th>
                            </tr>
                        </thead>
                        <tbody>
                            {lines.map((line) => (
                                <tr key={line.legId}>
                                    <td className={cn(CELL, 'whitespace-nowrap pl-4 font-mono text-[0.6875rem] tabular-nums text-text-muted')}>{line.postedOn}</td>
                                    <td className={cn(CELL, 'truncate text-[0.6875rem] text-text')} title={line.accountName ?? undefined}>
                                        {line.accountName ?? '(no account)'}
                                    </td>
                                    <td className={cn(CELL, 'break-words text-text')}>
                                        {line.securityName ?? '(no security)'}
                                    </td>
                                    <td className={cn(CELL, 'text-[0.6875rem] text-text')}>{incomeKindWord(line.action)}</td>
                                    <td className={cn(CELL, 'whitespace-nowrap pr-4 text-right font-mono tabular-nums text-text')}>
                                        {formatCurrency(line.amount, line.currencyCode)}
                                        {/* A line in another currency than the figure's: what it counts as there. */}
                                        {line.currencyCode !== c ? (
                                            <span className="block text-[0.6875rem] text-text-muted">
                                                {line.convertedAmount === null ? <NoRate missing={missing} /> : formatCurrency(line.convertedAmount, c)}
                                            </span>
                                        ) : null}
                                    </td>
                                </tr>
                            ))}
                            <tr>
                                <th scope="row" colSpan={4} className="border-t border-border-strong py-2 pr-1.5 pl-4 text-left font-semibold text-text">Total</th>
                                <td className="whitespace-nowrap border-t border-border-strong py-2 pr-4 pl-1.5 text-right font-mono font-semibold tabular-nums text-text">{total}</td>
                            </tr>
                        </tbody>
                    </table>
                    {linesQuery.hasNextPage ? (
                        <div className="px-4 py-2" data-print="hide">
                            <Button
                                size="xs"
                                variant="secondary"
                                pending={linesQuery.isFetchingNextPage}
                                pendingLabel="Loading…"
                                onClick={() => void linesQuery.fetchNextPage()}
                            >
                                Load more
                            </Button>
                        </div>
                    ) : null}
                </>
            )}
        </ReportSidePanel>
    );
}
