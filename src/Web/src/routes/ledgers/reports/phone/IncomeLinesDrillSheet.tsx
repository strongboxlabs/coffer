import { useMemo } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';

import { cn } from '@/lib/cn';
import { fetchInvestmentIncomeLines, fetchInvestmentIncomeLinesCsv, incomeDrillQuery } from '@/lib/api';
import { formatCurrency } from '@/lib/money';
import type { ReportSpec } from '@/types/report';

import { NoRate } from '../../home/Money';
import { fullGroupName } from '../groupLabel';
import { incomeDrillOf, incomeKindWord, linesCount } from '../income/incomeModel';
import { describeRange } from '../rangeModel';
import type { DrillTarget } from '../reportDrill';
import { exportFileName } from '../reportExport';
import { DRILL_DATE, DRILL_TEXT } from './drillCardText';
import { DrillLineCard } from './DrillLineCard';
import { DrillState, InvestmentDrillSheet } from './InvestmentDrillSheet';

/** A count as the reader's locale groups its thousands. */
const COUNT = new Intl.NumberFormat();

/**
 * The lines behind an Investment income figure as a phone sheet (ADR-0135): the desktop panel's own read
 * (`/reports/investment-income/lines`, computed by the code that computed the figure, so the Total is the
 * tapped figure), a card per payment, newest first (date and amount, the security under them, the brokerage
 * and kind under that, and what a line in another currency counts as in the figure's), a Total card, Load more a page of 100 at a time, and
 * the count and Export CSV in the footer. Export CSV is the server's file of every line, not one page.
 * There is no "Open as Transactions report": no Transactions filter names a security or the income posting
 * role, so that report could not list exactly these lines.
 */
export function IncomeLinesDrillSheet({ ledgerId, spec, target, reportName, onClose }: {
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
    const query = useInfiniteQuery({
        queryKey: ['investment-income-lines', ledgerId, drillKey],
        initialPageParam: 0,
        queryFn: ({ pageParam }) => fetchInvestmentIncomeLines(ledgerId, spec, drill, pageParam),
        getNextPageParam: (last) => (last.hasMore ? last.offset + last.limit : undefined),
    });
    const first = query.data?.pages[0];
    const lines = useMemo(() => query.data?.pages.flatMap((p) => p.lines) ?? [], [query.data]);

    // What was tapped: the group, then its period or the range.
    const what = fullGroupName(target.name);
    const when = target.period ?? describeRange(spec);
    const c = first?.currencyCode ?? target.currencyCode;
    const missing = first?.rateUnavailable ?? [];
    const total = first === undefined ? null
        : first.total === null ? <NoRate missing={missing} /> : formatCurrency(first.total, c);
    const fileName = exportFileName(reportName, `${what} ${when}`, 'transactions');

    return (
        <InvestmentDrillSheet
            title={`${what} · ${when}`}
            subtitle={first === undefined ? undefined : <>{linesCount(first.count)} · {total}</>}
            onClose={onClose}
            more={query.hasNextPage ? { pending: query.isFetchingNextPage, onLoad: () => void query.fetchNextPage() } : undefined}
            count={first === undefined ? undefined
                : query.hasNextPage ? `Showing ${COUNT.format(lines.length)} of ${COUNT.format(first.count)}`
                    : `Showing all ${COUNT.format(lines.length)}`}
            exportCsv={{
                fileName,
                build: () => fetchInvestmentIncomeLinesCsv(ledgerId, spec, drill, fileName),
                failure: 'Could not export these lines.',
            }}
        >
            {query.isError || first === undefined ? (
                <DrillState failed={query.isError} error={query.error} fallback="Could not load these lines." waiting="Reading the lines…" />
            ) : lines.length === 0 ? (
                <p className="text-sm text-text-muted">No payments make up this figure.</p>
            ) : (
                <>
                    {lines.map((line) => (
                        <DrillLineCard
                            key={line.legId}
                            heading={<span className={DRILL_DATE}>{line.postedOn}</span>}
                            aside={(
                                <span className={cn('font-mono text-text', DRILL_TEXT)}>
                                    {formatCurrency(line.amount, line.currencyCode)}
                                    {/* A line in another currency than the figure's: what it counts as there. */}
                                    {line.currencyCode !== c ? (
                                        <span className="block text-right text-[0.8125rem] text-text-muted">
                                            {line.convertedAmount === null ? <NoRate missing={missing} /> : formatCurrency(line.convertedAmount, c)}
                                        </span>
                                    ) : null}
                                </span>
                            )}
                            title={line.securityName ?? '(no security)'}
                            detail={`${line.accountName ?? '(no account)'} · ${incomeKindWord(line.action)}`}
                        />
                    ))}
                    <DrillLineCard total heading="Total" aside={<span className={cn('font-mono font-semibold text-text', DRILL_TEXT)}>{total}</span>} />
                </>
            )}
        </InvestmentDrillSheet>
    );
}
