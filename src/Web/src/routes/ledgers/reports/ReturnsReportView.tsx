import { useRef } from 'react';
import { Link } from '@tanstack/react-router';

import { errorMessage } from '@/lib/errorMessage';
import { ExchangeRatesLink, MissingRateNote } from '@/components/ConversionNote';
import { LedgerConversionNote } from '@/components/LedgerConversionNote';
import { Checkbox } from '@/components/ui/Checkbox';
import { SegmentedControl } from '@/components/ui/SegmentedControl';
import { MainArea, MainPane, TopBar } from '@/components/ui/SidebarLayout';
import { Breadcrumb } from '@/components/ui/Breadcrumb';
import type { ReportSpec } from '@/types/report';

import { ListError } from '../structure/StructureStates';
import { BenchmarkPicker } from './BenchmarkPicker';
import { ExportMenu } from './ExportMenu';
import { PERFORMANCE_INTERVALS, RETURNS_SHOW_OPTIONS, RETURNS_VIEW_OPTIONS } from './investmentControlOptions';
import { RangePicker } from './RangePicker';
import { FiltersPrintLine } from './FiltersPrintLine';
import { ReportFilterChips } from './ReportFilterChips';
import { ReportFilterControls } from './ReportFilterControls';
import { ReportHeader } from './ReportHeader';
import { Select } from './ReportSelect';
import { ReturnsChart } from './ReturnsChart';
import { ReturnsSummary } from './ReturnsSummary';
import { ReturnsTable } from './ReturnsTable';
import { gainFootnote, indexFootnote, SUMMARY_FOOTNOTE, tableFootnote } from './returnsModel';
import { RunStatus } from './RunStatus';
import { useReturnsReport } from './useReturnsReport';

/**
 * The Returns report: the time-weighted index and the cumulative gain over time,
 * for the ledger, one brokerage or several taken together, beside each of them when
 * asked (ADR-0104 D6, ADR-0118 D10), with a summary of the whole range.
 *
 * The same shell as the aggregation view, and deliberately so. The spec lives
 * in the URL and Save, Save as, Share and pinning are the one mechanism every
 * report uses; what differs is the body, the endpoint, and which controls a
 * report like this one has. A saved or catalog spec reaches this view by its
 * `kind` marker.
 *
 * Every figure comes from the server. The browser draws, formats and labels
 * them; it sums, chains and annualises nothing.
 *
 * The page's reads and patch are useReturnsReport's, which the phone's page reads too;
 * this is the desktop's drawing of them.
 */
export function ReturnsReportView() {
    const filterRef = useRef<HTMLButtonElement>(null);
    const {
        ledgerId, search, spec, title, patch, accountsQuery, names, canEdit, query, running, series, summary,
        sinceInception, interval, anyValues, noPoints, show, chart, gainChart, benchmark, missing, seriesMissing, anchor,
        seriesCurrency, historyNote, subtitle, csv, requestKey,
    } = useReturnsReport();
    const ratesLink = <ExchangeRatesLink ledgerId={ledgerId} />;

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
                            // Its table as CSV, whichever view is on screen; a returns
                            // series has no transactions behind it to list. Built from the
                            // answer to the range on screen (the read in flight while a
                            // changed one runs), never the previous answer still drawn.
                            // A failure it says shows only while the question it was of is
                            // on screen.
                            <ExportMenu
                                ledgerId={ledgerId}
                                question={requestKey}
                                table={query.data ? csv : undefined}
                            />
                        )}
                    >
                        <p className="text-sm text-text-muted">{subtitle}</p>
                        <FiltersPrintLine spec={spec} names={names} />
                        {/* The ledger's line converts its brokerages into the reporting
                            currency (ADR-0114 D7); each account's line stays in its own. */}
                        <LedgerConversionNote ledgerId={ledgerId} scope="brokerages" />
                    </ReportHeader>

                    {/* Row one: what the report asks (Period, Range, Benchmark). */}
                    <div className="mb-3 flex flex-wrap items-end gap-1.5" data-print="hide">
                        <Select label="Period" value={spec.bucket} options={PERFORMANCE_INTERVALS}
                            onChange={(v) => patch({ bucket: v as ReportSpec['bucket'] })} />
                        <RangePicker spec={spec} onChange={patch} inception />
                        {/* Hidden on Gain, as Show hides in Table; the pick stays in the spec. */}
                        {gainChart ? null : (
                            <BenchmarkPicker
                                ledgerId={ledgerId}
                                value={spec.benchmark ?? undefined}
                                onChange={(symbol) => patch({ benchmark: symbol })}
                                canEdit={canEdit}
                                seriesCurrency={seriesCurrency}
                            />
                        )}
                    </div>

                    {/* Row two: the Filter's accounts (the brokerages) and their chips; the
                        view, the measure and Show each account on the right (ADR-0118 D10). */}
                    <div className="mb-3 flex flex-wrap items-center gap-1.5 text-[0.6875rem]" data-print="hide">
                        <ReportFilterControls
                            ledgerId={ledgerId}
                            spec={spec}
                            onChange={patch}
                            accounts={accountsQuery.data}
                            amountCurrency={null}
                            severalCurrencies={false}
                            toggleRef={filterRef}
                            fields={['accounts']}
                            accountScope="brokerages"
                        />
                        <ReportFilterChips spec={spec} names={names} onChange={patch} fallbackFocusRef={filterRef} />
                        <div className="ml-auto flex shrink-0 items-center gap-1.5">
                            <SegmentedControl
                                label="View"
                                options={RETURNS_VIEW_OPTIONS}
                                value={chart ? 'chart' : 'table'}
                                onChange={(v) => patch({ view: v })}
                            />
                            {chart && anyValues ? (
                                <SegmentedControl
                                    label="Show"
                                    options={RETURNS_SHOW_OPTIONS}
                                    value={show}
                                    onChange={(v) => patch({ returnsShow: v })}
                                />
                            ) : null}
                            <Checkbox
                                label="Show each account"
                                checked={spec.showEachAccount === true}
                                onChange={(e) => patch({ showEachAccount: e.target.checked })}
                                wrapperClassName="text-xs text-text"
                            />
                        </div>
                    </div>

                    {/* Running, and then ready, in one polite region (RunStatus). */}
                    <RunStatus running={running} failed={query.isError} />
                    {running ? null : query.isError ? (
                        // As the aggregation view says it: the failure, and Try again.
                        <ListError
                            message={errorMessage(query.error, 'Could not run the report.')}
                            onRetry={() => void query.refetch()}
                        />
                    ) : noPoints ? (
                        // As Net worth says a range with no point.
                        <p className="text-xs text-text-muted">Nothing in this range. Widen the range.</p>
                    ) : !anyValues && seriesMissing.length > 0 ? (
                        // Nothing drawn because a rate is missing, not because nothing is
                        // invested: once a rate is unknown every later point needs it too.
                        <MissingRateNote className="mt-2" missing={seriesMissing} ratesLink={ratesLink} />
                    ) : !anyValues ? (
                        <div className="px-4 py-10 text-center text-text-muted">
                            <h2 className="mb-1.5 text-sm font-semibold text-text">No invested balance in this window</h2>
                            <p className="text-xs">
                                Returns need money held in an investment account. Widen the window, or choose Since inception.
                            </p>
                        </div>
                    ) : chart ? (
                        <div className="flex min-h-0 flex-1 flex-col pb-2">
                            {summary ? (
                                <div className="mb-4">
                                    <ReturnsSummary summary={summary} sinceInception={sinceInception} />
                                </div>
                            ) : null}
                            <ReturnsChart series={series} show={show} interval={interval} benchmark={benchmark} />
                            {/* A point that needs a missing rate is a break in its line; this says which rate. */}
                            <MissingRateNote className="mt-2" missing={missing} ratesLink={ratesLink} />
                            {historyNote ? <p className="mt-2 text-xs text-text-muted">{historyNote}</p> : null}
                            <p className="mt-3 max-w-prose text-[0.6875rem] leading-[1.4] text-text-muted">
                                {show === 'index'
                                    ? indexFootnote(benchmark, anchor ? [anchor.currencyCode] : [])
                                    : gainFootnote(benchmark, spec.benchmark)}
                            </p>
                            {summary ? <p className="mt-1.5 max-w-prose text-[0.6875rem] leading-[1.4] text-text-muted">{SUMMARY_FOOTNOTE}</p> : null}
                        </div>
                    ) : (
                        <>
                            {summary ? (
                                <div className="mb-4">
                                    <ReturnsSummary summary={summary} sinceInception={sinceInception} />
                                </div>
                            ) : null}
                            <ReturnsTable
                                series={series}
                                benchmark={benchmark}
                                sinceInception={sinceInception}
                                scrollClassName="min-h-0 flex-1 overflow-auto"
                            />
                            <MissingRateNote className="mt-2" missing={missing} ratesLink={ratesLink} />
                            <p className="mt-2 text-[0.6875rem] leading-[1.4] text-text-muted">
                                {tableFootnote(benchmark, series.map((s) => s.currencyCode))}
                            </p>
                            {summary ? <p className="mt-1.5 text-[0.6875rem] leading-[1.4] text-text-muted">{SUMMARY_FOOTNOTE}</p> : null}
                        </>
                    )}
                </div>
            </MainPane>
        </MainArea>
    );
}
