import { useRef, useState } from 'react';
import { Link } from '@tanstack/react-router';

import { ExchangeRatesLink, MissingRateNote } from '@/components/ConversionNote';
import { LedgerConversionNote } from '@/components/LedgerConversionNote';
import { Breadcrumb } from '@/components/ui/Breadcrumb';
import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import { MainArea, MainPane, TopBar } from '@/components/ui/SidebarLayout';
import { errorMessage } from '@/lib/errorMessage';
import { formatCurrency } from '@/lib/money';
import type { ReportSpec } from '@/types/report';

import { ListError } from '../../structure/StructureStates';
import { NoRate } from '../../home/Money';
import { BenchmarkPicker } from '../BenchmarkPicker';
import { describeSpec } from '../describeSpec';
import { ExportMenu } from '../ExportMenu';
import { FiltersPrintLine } from '../FiltersPrintLine';
import { PERFORMANCE_INTERVALS } from '../investmentControlOptions';
import { RangePicker } from '../RangePicker';
import { ReportFilterChips } from '../ReportFilterChips';
import { ReportFilterControls } from '../ReportFilterControls';
import { ReportHeader } from '../ReportHeader';
import { Select } from '../ReportSelect';
import { RunStatus } from '../RunStatus';
import { HoldingsPerformanceChart } from './HoldingsPerformanceChart';
import { COMPOUND_FOOTNOTE, HOLDINGS_ONLY_FOOTNOTE } from './holdingsPerformanceModel';
import { HoldingsPerformanceSummary } from './HoldingsPerformanceSummary';
import { HoldingsPerformanceTable } from './HoldingsPerformanceTable';
import { useHoldingsPerformanceReport } from './useHoldingsPerformanceReport';

// Full width, so the notes under the table take as few lines as they can.
const NOTE = 'text-[0.6875rem] leading-[1.4] text-text-muted';

/**
 * The Holdings performance report: how each holding performed on its own, abstracted
 * from how it was bought and sold, with one combined line for the holdings together
 * charted against one optional benchmark.
 *
 * The same shell as the Returns report, and deliberately so: the spec lives in the URL
 * and Save, Save as, Share and pinning are the one mechanism every report uses. The
 * spec is the range, the interval, the accounts and securities it is filtered to and the
 * benchmark. WHICH HOLDINGS THE CHART DRAWS IS NOT IN IT: the server returns every
 * holding's line on every request, and the row checkboxes only choose among them here,
 * in the browser (nothing ticked by default; not saved, not in the URL, not sent).
 *
 * Every figure comes from the server. The browser draws, formats and labels them; it
 * sums, chains and annualises nothing.
 *
 * The page's reads, patch and ticks are useHoldingsPerformanceReport's, which the
 * phone's page reads too (without the ticks); this is the desktop's drawing of them.
 */
export function HoldingsPerformanceReportView() {
    const filterRef = useRef<HTMLButtonElement>(null);
    const {
        ledgerId, search, spec, title, patch, requestKey, accountsQuery, names, showInactive, canEdit, query, result,
        running, seriesCurrency, ticked, plottable, plotted, toggle, toggleAll, clearTicks, anyLine, missing,
        unattributed: un, unattributedShown, benchNote, noDates, noHoldings, noHoldingsText, csv,
    } = useHoldingsPerformanceReport();
    // The line lit by the pointer, a focused key entry or a table row.
    const [lit, setLit] = useState<string | null>(null);
    // The chip holding Clear unmounts with the last tick, so focus moves to the Filter button
    // beside it, as removing a filter chip does (ReportFilterChips' fallback).
    const clear = () => {
        clearTicks();
        filterRef.current?.focus();
    };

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
                            // Its table as CSV, built from the answer to the question on screen
                            // (the read in flight while a changed one runs), never the previous
                            // answer still drawn. The ticks are no part of it.
                            <ExportMenu
                                ledgerId={ledgerId}
                                question={requestKey}
                                table={result ? csv : undefined}
                            />
                        )}
                    >
                        <p className="text-sm text-text-muted">{describeSpec(spec, names)}</p>
                        <FiltersPrintLine spec={spec} names={names} />
                        {/* Each position converts into the reporting currency at its day's rate (ADR-0114 D7). */}
                        <LedgerConversionNote ledgerId={ledgerId} scope="brokerages" />
                    </ReportHeader>

                    {/* Row one: what the report asks (Period, Range, Benchmark). */}
                    <div className="mb-3 flex flex-wrap items-end gap-1.5" data-print="hide">
                        <Select label="Period" value={spec.bucket} options={PERFORMANCE_INTERVALS}
                            onChange={(v) => patch({ bucket: v as ReportSpec['bucket'] })} />
                        <RangePicker spec={spec} onChange={patch} inception />
                        <BenchmarkPicker
                            ledgerId={ledgerId}
                            value={spec.benchmark ?? undefined}
                            onChange={(symbol) => patch({ benchmark: symbol })}
                            canEdit={canEdit}
                            seriesCurrency={seriesCurrency}
                        />
                    </div>

                    {/* Row two: the Filter's accounts (the brokerages) and securities, and their
                        chips; what is plotted, on the right. */}
                    <div className="mb-3 flex flex-wrap items-center gap-1.5 text-[0.6875rem]" data-print="hide">
                        <ReportFilterControls
                            ledgerId={ledgerId}
                            spec={spec}
                            onChange={patch}
                            accounts={accountsQuery.data}
                            amountCurrency={null}
                            severalCurrencies={false}
                            toggleRef={filterRef}
                            fields={['accounts', 'securities']}
                            accountScope="brokerages"
                        />
                        {/* A saved filter, answered by the server: unticked writes showInactive=false,
                            ticked removes the key (shown is the default, never stored). */}
                        <Checkbox
                            label="Show inactive securities"
                            wrapperClassName="whitespace-nowrap text-sm"
                            checked={showInactive}
                            onChange={(e) => patch({ showInactive: e.target.checked ? undefined : false })}
                        />
                        <ReportFilterChips spec={spec} names={names} onChange={patch} fallbackFocusRef={filterRef} />
                        {plotted.length > 0 ? (
                            <div className="ml-auto flex shrink-0 items-center gap-1.5 text-text-muted" data-testid="plotted-chip">
                                <span>Plotted: {plotted.length} of {plottable.length}</span>
                                <span aria-hidden>·</span>
                                <Button variant="link" size="xs" onClick={clear}>Clear</Button>
                            </div>
                        ) : null}
                    </div>

                    {/* Running, and then ready, in one polite region (RunStatus). */}
                    <RunStatus running={running} failed={query.isError} />
                    {running ? null : query.isError ? (
                        <ListError
                            message={errorMessage(query.error, 'Could not run the report.')}
                            onRetry={() => void query.refetch()}
                        />
                    ) : result === undefined || noDates ? (
                        // As Net worth and Returns say a range with no point.
                        <p className="text-xs text-text-muted">Nothing in this range. Widen the range.</p>
                    ) : noHoldings ? (
                        <div className="px-4 py-10 text-center text-text-muted">
                            <h2 className="mb-1.5 text-sm font-semibold text-text">No holdings in this window</h2>
                            <p className="text-xs">{noHoldingsText}</p>
                        </div>
                    ) : (
                        // The summary and the chart keep their place and the table takes the rest and
                        // scrolls inside itself (as Returns' does), its header held. The body scrolls
                        // only when the floors below (the chart's plot, the table's 160px) do not fit.
                        <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto pb-2">
                            <div className="shrink-0"><HoldingsPerformanceSummary result={result} /></div>
                            {anyLine ? (
                                <div className="flex min-h-fixed-176px flex-[3_1_0%] flex-col">
                                    <HoldingsPerformanceChart
                                        result={result}
                                        ticked={plotted}
                                        lit={lit}
                                        onLit={setLit}
                                        fit
                                    />
                                </div>
                            ) : null}
                            <HoldingsPerformanceTable
                                result={result}
                                ticked={ticked}
                                onToggle={toggle}
                                onToggleAll={toggleAll}
                                onLit={setLit}
                                scrollClassName="min-h-fixed-160px flex-[2_1_0%] overflow-auto"
                            />
                            {/* A point that needs a missing rate is a break in its line and a "no rate" in its cell; this says which rate. */}
                            <MissingRateNote className="shrink-0" missing={missing} ratesLink={<ExchangeRatesLink ledgerId={ledgerId} />} />
                            <div className="flex shrink-0 flex-col gap-1">
                                {unattributedShown ? (
                                    <p className={NOTE} data-unattributed>
                                        Not attributed to a holding, and so in no row or line: income{' '}
                                        {un!.income === null ? <NoRate missing={un!.rateUnavailable} /> : formatCurrency(un!.income, result.currencyCode)}
                                        {', '}fees{' '}
                                        {un!.fees === null ? <NoRate missing={un!.rateUnavailable} /> : formatCurrency(un!.fees, result.currencyCode)}.
                                    </p>
                                ) : null}
                                <p className={NOTE}>{HOLDINGS_ONLY_FOOTNOTE}</p>
                                <p className={NOTE}>{COMPOUND_FOOTNOTE}</p>
                                {benchNote !== null ? <p className={NOTE}>{benchNote}</p> : null}
                            </div>
                        </div>
                    )}
                </div>
            </MainPane>
        </MainArea>
    );
}
