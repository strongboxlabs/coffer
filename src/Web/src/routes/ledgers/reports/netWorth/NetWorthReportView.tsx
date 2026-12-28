import { Fragment, useRef } from 'react';
import { Link } from '@tanstack/react-router';

import { ExchangeRatesLink, MissingRateNote } from '@/components/ConversionNote';
import { LedgerConversionNote } from '@/components/LedgerConversionNote';
import { Breadcrumb } from '@/components/ui/Breadcrumb';
import { SegmentedControl } from '@/components/ui/SegmentedControl';
import { MainArea, MainPane, TopBar } from '@/components/ui/SidebarLayout';
import { cn } from '@/lib/cn';
import { errorMessage } from '@/lib/errorMessage';
import type { NetWorthExcludedAccount } from '@/lib/types/overview';
import type { ReportTimeBucket } from '@/types/report';

import { ListError } from '../../structure/StructureStates';
import { describeSpec } from '../describeSpec';
import { ExportMenu } from '../ExportMenu';
import { FiltersPrintLine } from '../FiltersPrintLine';
import { BUCKETS_BY_KIND } from '../kindSpecs';
import { RangePicker } from '../RangePicker';
import { VIEW_OPTIONS } from '../reportControlLabels';
import { ReportFilterChips } from '../ReportFilterChips';
import { ReportFilterControls } from '../ReportFilterControls';
import { ReportHeader } from '../ReportHeader';
import { Select } from '../ReportSelect';
import { DAY_PERIOD_HINT, dayPeriodFits, rangePatch } from '../reportSpec';
import { RunStatus } from '../RunStatus';
import { useNetWorthReport } from '../useNetWorthReport';
import { NetWorthBalancesPanel } from './NetWorthBalancesPanel';
import { NetWorthChart } from './NetWorthChart';
import { pointDay } from './netWorthModel';
import { NetWorthTable } from './NetWorthTable';

const NOTE = 'text-[0.6875rem] leading-[1.4] text-text-muted';

/**
 * "<A> is not counted in net worth." / "<A> and <B> are …", each name opening the
 * account's register.
 */
export function NotCountedNote({ ledgerId, excluded, className }: {
    ledgerId: string;
    excluded: readonly NetWorthExcludedAccount[];
    className?: string;
}) {
    if (excluded.length === 0) return null;
    return (
        <p className={cn(NOTE, className)}>
            {excluded.map((a, i) => (
                <Fragment key={a.accountId}>
                    {i === 0 ? null : i === excluded.length - 1 ? ' and ' : ', '}
                    <Link
                        to="/ledgers/$ledgerId/accounts/$accountId"
                        params={{ ledgerId, accountId: a.accountId }}
                        className="text-accent underline underline-offset-2 hover:text-accent-hover"
                    >
                        {a.name}
                    </Link>
                </Fragment>
            ))}
            {excluded.length === 1 ? ' is' : ' are'} not counted in net worth.
        </p>
    );
}

/**
 * The Net worth report (ADR-0118 D5): assets, liabilities and net worth at
 * the end of each period of the range, and today's figure when the range reaches
 * today, as a table (with each point's change) or as bars like the home tile's.
 *
 * Every figure is the server's (ADR-0109 D8), the first change against the point
 * before the range, which the server sends. A point opens the balances behind it, on
 * that day, read by the code that valued the point (ADR-0118 D4). Accounts net worth
 * leaves out (FU-113) are named under the figures.
 */
export function NetWorthReportView() {
    const {
        ledgerId, search, spec, title, patch, today, chart, hasStart, query, result, running, points, bucket,
        missing, unpriced, changeNote, names, accounts, gone, drilled, openDrill, closeDrill, exportQuestion,
        exportTable,
    } = useNetWorthReport();
    const filterRef = useRef<HTMLButtonElement>(null);

    // While the panel is open the figures leave it room on a wide window; a printout
    // puts the panel under them (index.css).
    const panelRoom = drilled !== null ? 'lg:mr-fixed-480px print:mr-0' : undefined;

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
                {/* Relative, for the balances panel over its right side; the region a
                    printout holds (index.css, data-print="report"). */}
                <div data-print="report" className="relative flex h-full min-w-0 flex-col p-5">
                    <ReportHeader
                        ledgerId={ledgerId}
                        search={search}
                        spec={spec}
                        title={title}
                        exportMenu={(
                            // The table as CSV whichever view is on screen, built from the
                            // answer to the question on screen (the read in flight while a
                            // changed one runs).
                            <ExportMenu ledgerId={ledgerId} question={exportQuestion} table={exportTable} />
                        )}
                    >
                        {/* Beside an open panel it wraps in the room left of it, never under it. */}
                        <p className={cn('text-sm text-text-muted', panelRoom)}>{describeSpec(spec, names, today)}</p>
                        <FiltersPrintLine spec={spec} names={names} />
                        {/* Each point converts every account into the reporting currency (ADR-0114 D7). */}
                        <LedgerConversionNote ledgerId={ledgerId} />
                    </ReportHeader>

                    {/* Row one: what the report asks. */}
                    <div className="mb-3 flex flex-wrap items-end gap-1.5" data-print="hide">
                        <Select
                            label="Period"
                            value={spec.bucket}
                            options={BUCKETS_BY_KIND['net-worth']}
                            unavailable={dayPeriodFits(spec) ? undefined : { Day: DAY_PERIOD_HINT }}
                            onChange={(v) => patch({ bucket: v as ReportTimeBucket })}
                        />
                        <RangePicker spec={spec} onChange={(range) => patch(rangePatch(spec, range))} />
                    </div>

                    {/* Row two: Filter and its chips; how the answer is drawn. */}
                    <div className="mb-3 flex items-center gap-1.5 text-[0.6875rem]" data-print="hide">
                        <ReportFilterControls
                            ledgerId={ledgerId}
                            spec={spec}
                            onChange={patch}
                            accounts={accounts}
                            amountCurrency={null}
                            severalCurrencies={false}
                            toggleRef={filterRef}
                            fields={['accounts']}
                            accountScope="real"
                        />
                        <ReportFilterChips spec={spec} names={names} onChange={patch} fallbackFocusRef={filterRef} />
                        <div className="ml-auto flex shrink-0 items-center gap-1.5">
                            <SegmentedControl
                                label="View"
                                options={VIEW_OPTIONS}
                                value={chart ? 'chart' : 'table'}
                                onChange={(v) => patch({ view: v })}
                            />
                        </div>
                    </div>

                    <RunStatus running={running} failed={query.isError} />
                    {!hasStart ? (
                        <p className="text-xs text-text-muted">Net worth needs a range with a start. Choose a range.</p>
                    ) : running ? null : query.isError ? (
                        <ListError
                            message={errorMessage(query.error, 'Could not run the report.')}
                            onRetry={() => void query.refetch()}
                        />
                    ) : result === undefined || points.length === 0 ? (
                        <p className="text-xs text-text-muted">{gone ?? 'Nothing in this range. Widen the range.'}</p>
                    ) : (
                        <>
                            {chart ? (
                                <div className={cn('flex min-h-0 flex-1 flex-col pb-2', panelRoom)}>
                                    <NetWorthChart
                                        points={points}
                                        currency={result.currencyCode}
                                        today={today}
                                        bucket={bucket}
                                        drilled={drilled}
                                        onOpen={openDrill}
                                    />
                                </div>
                            ) : (
                                <NetWorthTable
                                    points={points}
                                    currency={result.currencyCode}
                                    today={today}
                                    drilled={drilled}
                                    onOpen={openDrill}
                                    scrollClassName={cn('min-h-0 overflow-auto', panelRoom)}
                                />
                            )}
                            <div className={cn('shrink-0', panelRoom)}>
                                {changeNote !== null ? <p className={cn(NOTE, 'mt-2')}>{changeNote}</p> : null}
                                <NotCountedNote ledgerId={ledgerId} excluded={result.excludedAccounts ?? []} className="mt-1" />
                                {unpriced.length > 0 ? (
                                    <p className={cn(NOTE, 'mt-1')}>
                                        Valued at cost where a holding had no price: {unpriced.map((p) => `${pointDay(p)} (${p.unpricedSecurityCount})`).join(', ')}.
                                    </p>
                                ) : null}
                                <MissingRateNote className="mt-1" missing={missing} ratesLink={<ExchangeRatesLink ledgerId={ledgerId} />} />
                            </div>
                        </>
                    )}
                    {drilled !== null ? (
                        <NetWorthBalancesPanel
                            ledgerId={ledgerId}
                            day={drilled}
                            accountIds={spec.accountIds}
                            onClose={closeDrill}
                        />
                    ) : null}
                </div>
            </MainPane>
        </MainArea>
    );
}
