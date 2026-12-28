import { useRef } from 'react';
import { Link } from '@tanstack/react-router';

import { ExchangeRatesLink, MissingRateNote } from '@/components/ConversionNote';
import { LedgerConversionNote } from '@/components/LedgerConversionNote';
import { Breadcrumb } from '@/components/ui/Breadcrumb';
import { SegmentedControl } from '@/components/ui/SegmentedControl';
import { MainArea, MainPane, TopBar } from '@/components/ui/SidebarLayout';
import { cn } from '@/lib/cn';
import { errorMessage } from '@/lib/errorMessage';
import type { ReportGrouping, ReportTimeBucket } from '@/types/report';

import { ListError } from '../../structure/StructureStates';
import { INCOME_REPORT_NAME } from '../catalog';
import { describeSpec, GROUPING_LABELS } from '../describeSpec';
import { ExportMenu } from '../ExportMenu';
import { FiltersPrintLine } from '../FiltersPrintLine';
import { BUCKETS_BY_KIND, GROUPINGS_BY_KIND } from '../kindSpecs';
import { RangePicker } from '../RangePicker';
import { ReportChart } from '../ReportChart';
import { VIEW_OPTIONS } from '../reportControlLabels';
import { crossCurrencyChartText } from '../reportCurrency';
import { ReportFilterChips } from '../ReportFilterChips';
import { ReportFilterControls } from '../ReportFilterControls';
import { ReportHeader } from '../ReportHeader';
import { Select } from '../ReportSelect';
import { rangePatch } from '../reportSpec';
import { ReportTable } from '../ReportTable';
import { RunStatus } from '../RunStatus';
import { NO_SYSTEM_IDS } from '../useChartSystemIds';
import { IncomeLinesPanel } from './IncomeLinesPanel';
import { incomeGroupDrill } from './incomeModel';
import { useIncomeReport } from './useIncomeReport';

const NOTE = 'mt-2 shrink-0 text-[0.6875rem] leading-[1.4] text-text-muted';

/**
 * The Investment income report (ADR-0118 D9): dividends, capital gain
 * distributions and interest from the brokerages over a range, by the category each
 * payment was booked to (a reinvested dividend counts as a cash one does), by security
 * ("(no security)" for a payment with none) or by brokerage; by period or not.
 *
 * The server answers in the summary's own shape (ADR-0118 D9), so it is drawn by the
 * aggregation's table and stacked-bar chart (no Stacked | Grouped switch). Every
 * figure is the server's (ADR-0109 D8). A figure opens the payments behind it, read by
 * the code that computed it; they do not open as a Transactions report (ADR-0118 D4).
 *
 * The page's reads, patch and drill are useIncomeReport's, which the phone's page reads
 * too; this is the desktop's drawing of them.
 */
export function IncomeReportView() {
    const filterRef = useRef<HTMLButtonElement>(null);
    const {
        ledgerId, search, spec, title, today, patch, requestKey, accountsQuery, names, drawn, grouping, chart, query,
        systemIds, result, running, currency, periods, rows, missing, crossCurrency, chartWithheld, chartRows, note,
        drilled: drill, openDrill, closeDrill, empty, emptyText, csv, serverCsv,
    } = useIncomeReport();
    // While the panel is open the figures leave it room on a wide window; a printout
    // puts the panel under them (index.css).
    const panelRoom = drill !== null ? 'lg:mr-fixed-480px print:mr-0' : undefined;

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
                {/* Relative, for the lines panel over its right side; the region a
                    printout holds (index.css, data-print="report"). */}
                <div data-print="report" className="relative flex h-full min-w-0 flex-col p-5">
                    <ReportHeader
                        ledgerId={ledgerId}
                        search={search}
                        spec={spec}
                        title={title}
                        exportMenu={(
                            // The table as CSV, built from the answer to the question on
                            // screen; every income line of the report as the server's file
                            // (ADR-0118, call 17).
                            <ExportMenu
                                ledgerId={ledgerId}
                                question={requestKey}
                                table={result ? csv : undefined}
                                serverCsv={serverCsv}
                            />
                        )}
                    >
                        {/* Beside an open panel it wraps in the room left of it, never under it. */}
                        <p className={cn('text-sm text-text-muted', panelRoom)}>{describeSpec(spec, names, today)}</p>
                        <FiltersPrintLine spec={spec} names={names} />
                        {/* The figures convert each payment into the reporting currency (ADR-0114 D7). */}
                        <LedgerConversionNote ledgerId={ledgerId} />
                    </ReportHeader>

                    {/* Row one: what the report asks. */}
                    <div className="mb-3 flex flex-wrap items-end gap-1.5" data-print="hide">
                        <RangePicker spec={spec} onChange={(range) => patch(rangePatch(spec, range))} />
                        <Select
                            label="Group by"
                            value={grouping}
                            options={GROUPINGS_BY_KIND['investment-income']}
                            labels={GROUPING_LABELS}
                            onChange={(v) => patch({ grouping: v as ReportGrouping })}
                        />
                        <Select
                            label="Period"
                            value={spec.bucket}
                            options={BUCKETS_BY_KIND['investment-income']}
                            onChange={(v) => patch({ bucket: v as ReportTimeBucket })}
                        />
                    </div>

                    {/* Row two: Filter and its chips; Table or Chart. */}
                    <div className="mb-3 flex items-center gap-1.5 text-[0.6875rem]" data-print="hide">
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
                    {running ? null : query.isError ? (
                        <ListError
                            message={errorMessage(query.error, 'Could not run the report.')}
                            onRetry={() => void query.refetch()}
                        />
                    ) : result === undefined || empty ? (
                        <p className="text-xs text-text-muted">{emptyText}</p>
                    ) : chart && crossCurrency !== null && currency !== null ? (
                        <p className="text-xs text-text-muted">{crossCurrencyChartText(crossCurrency, currency)}</p>
                    ) : chart && chartWithheld ? (
                        <MissingRateNote missing={missing} ratesLink={<ExchangeRatesLink ledgerId={ledgerId} />} />
                    ) : chart && currency !== null ? (
                        <div className={cn('flex min-h-0 flex-1 flex-col pb-2', panelRoom)}>
                            <ReportChart
                                rows={chartRows}
                                periods={periods}
                                bucketed={spec.bucket !== 'None'}
                                stack="stacked"
                                currency={currency}
                                groupBy={drawn.groupBy}
                                systemCategoryIds={systemIds ?? NO_SYSTEM_IDS}
                                periodTotals={result.periodTotals}
                                total={result.total}
                                onDrill={openDrill}
                                drilled={drill}
                                groupDrill={incomeGroupDrill}
                            />
                        </div>
                    ) : (
                        <>
                            <ReportTable
                                spec={drawn}
                                result={result}
                                rows={rows}
                                periods={periods}
                                scrollClassName={cn('min-h-0 overflow-auto', panelRoom)}
                                onDrill={openDrill}
                                drilled={drill}
                                label={INCOME_REPORT_NAME}
                                groupHeader={GROUPING_LABELS[grouping]}
                                totalOnly
                                groupDrill={incomeGroupDrill}
                                openFilled
                            />
                            {note !== null ? <p className={cn(NOTE, panelRoom)}>{note}</p> : null}
                        </>
                    )}
                    {drill !== null ? (
                        <IncomeLinesPanel
                            ledgerId={ledgerId}
                            spec={spec}
                            target={drill}
                            reportName={title}
                            onClose={closeDrill}
                        />
                    ) : null}
                </div>
            </MainPane>
        </MainArea>
    );
}
