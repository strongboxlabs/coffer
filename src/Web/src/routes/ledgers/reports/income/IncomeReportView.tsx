import { useMemo, useRef, useState } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router';

import { ExchangeRatesLink, MissingRateNote } from '@/components/ConversionNote';
import { LedgerConversionNote } from '@/components/LedgerConversionNote';
import { Breadcrumb } from '@/components/ui/Breadcrumb';
import { SegmentedControl, type SegmentedOption } from '@/components/ui/SegmentedControl';
import { MainArea, MainPane, TopBar } from '@/components/ui/SidebarLayout';
import { fetchAccounts, fetchInvestmentIncome, fetchInvestmentIncomeLinesCsv, fetchSecurities, specToQuery } from '@/lib/api';
import { cn } from '@/lib/cn';
import { todayInputValue } from '@/lib/dates';
import { errorMessage } from '@/lib/errorMessage';
import type { ReportGrouping, ReportSpec, ReportTimeBucket, ReportViewMode } from '@/types/report';

import { ListError } from '../../structure/StructureStates';
import { INCOME_REPORT_NAME } from '../catalog';
import { describeSpec, GROUPING_LABELS } from '../describeSpec';
import { ExportMenu } from '../ExportMenu';
import { FiltersPrintLine } from '../FiltersPrintLine';
import { BUCKETS_BY_KIND, GROUPINGS_BY_KIND, kindSpecFromSearch } from '../kindSpecs';
import { RangePicker, describeRange } from '../RangePicker';
import { ReportChart } from '../ReportChart';
import { crossCurrencyChartText, currencyRules } from '../reportCurrency';
import type { DrillTarget } from '../reportDrill';
import { exportFileName } from '../reportExport';
import { ReportFilterChips } from '../ReportFilterChips';
import { ReportFilterControls } from '../ReportFilterControls';
import { activeFilterCount, goneFilterMessage, type SpecNames } from '../reportFilters';
import { ReportHeader } from '../ReportHeader';
import { periodsOf } from '../reportPeriods';
import { chartRowsOf, pivot } from '../reportPivot';
import { Select } from '../ReportSelect';
import { rangePatch, type ReportSearch } from '../reportSpec';
import { ReportTable } from '../ReportTable';
import { RunStatus } from '../RunStatus';
import { NO_SYSTEM_IDS, useChartSystemIds } from '../useChartSystemIds';
import { IncomeLinesPanel } from './IncomeLinesPanel';
import { drawnSpec, incomeGroupDrill, incomeTableCsv, periodsNote } from './incomeModel';

const VIEW_OPTIONS: readonly SegmentedOption<ReportViewMode>[] = [
    { value: 'table', label: 'Table' },
    { value: 'chart', label: 'Chart' },
];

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
 */
export function IncomeReportView() {
    const { ledgerId } = useParams({ strict: false }) as { ledgerId: string };
    const search = useSearch({ strict: false }) as ReportSearch;
    const navigate = useNavigate();
    const queryClient = useQueryClient();
    const filterRef = useRef<HTMLButtonElement>(null);

    const spec = useMemo(() => kindSpecFromSearch(search), [search]);
    const drawn = useMemo(() => drawnSpec(spec), [spec]);
    const title = search.name ?? INCOME_REPORT_NAME;
    const today = todayInputValue();
    const grouping: ReportGrouping = spec.grouping ?? 'Category';
    const chart = spec.view === 'chart';

    // Replaces the history entry, as every report's controls do: Back leaves the report.
    const patch = (next: Partial<ReportSpec>) => {
        void navigate({
            to: '/ledgers/$ledgerId/reports/view',
            params: { ledgerId },
            search: { ...search, kind: 'investment-income', ...next },
            replace: true,
        });
    };

    const requestKey = specToQuery(spec);
    const incomeQuery = {
        queryKey: ['investment-income-report', ledgerId, requestKey],
        queryFn: () => fetchInvestmentIncome(ledgerId, spec),
    };
    const query = useQuery({ ...incomeQuery, placeholderData: keepPreviousData });
    // A category chart waits for the ledger's Uncategorized, and never recolours a
    // series once drawn (useChartSystemIds), as the aggregation's does.
    const categoryChart = chart && grouping === 'Category';
    const systemIds = useChartSystemIds(ledgerId, categoryChart);
    // What the filters name: every account, closed ones included, and the securities
    // (the key the filter's own picker reads).
    const accountsQuery = useQuery({
        queryKey: ['accounts', ledgerId, { includeInactive: true }],
        queryFn: () => fetchAccounts(ledgerId, { includeInactive: true }),
    });
    const securitiesQuery = useQuery({
        queryKey: ['securities', ledgerId],
        queryFn: () => fetchSecurities(ledgerId),
        enabled: (spec.securityIds?.length ?? 0) > 0,
    });
    const names: SpecNames = { accounts: accountsQuery.data, securities: securitiesQuery.data };
    const gone = goneFilterMessage(spec, names);

    // The figure whose lines are open. It belongs to the question that drew it: any
    // change to the report closes it; Table or Chart keeps it.
    const [drillState, setDrillState] = useState<{ request: string; target: DrillTarget } | null>(null);
    if (drillState !== null && drillState.request !== requestKey) setDrillState(null);
    const drill = drillState !== null && drillState.request === requestKey ? drillState.target : null;
    const openDrill = (target: DrillTarget) => setDrillState({ request: requestKey, target });

    const result = query.data;
    const running = query.isPending || query.isPlaceholderData
        || (categoryChart && systemIds === null && !query.isError);
    const currency = result?.currencyCode ?? null;
    const periods = result ? periodsOf(result.rows, spec.bucket, result.fromUtc, result.toUtc) : [];
    const rows = result ? pivot(result.rows, result) : [];
    // Brokerages in their own currencies, or a figure with a missing rate: no chart
    // (ADR-0114 D7, D9), as the aggregation's.
    const { missing, crossCurrency, chartWithheld } = currencyRules(result, drawn);
    const chartRows = (result && chart && !chartWithheld ? chartRowsOf(rows) : null) ?? [];
    const note = result ? periodsNote(spec, result) : null;
    const linesFile = exportFileName(title, describeRange(spec), 'transactions');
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
                                table={result ? {
                                    fileName: exportFileName(title, describeRange(spec)),
                                    build: async () => {
                                        const answer = await queryClient.ensureQueryData(incomeQuery);
                                        return incomeTableCsv(answer, grouping, periodsOf(answer.rows, spec.bucket, answer.fromUtc, answer.toUtc));
                                    },
                                } : undefined}
                                serverCsv={{
                                    label: 'Transactions as CSV',
                                    fileName: linesFile,
                                    fetch: () => fetchInvestmentIncomeLinesCsv(ledgerId, spec, null, linesFile),
                                }}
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
                    ) : result === undefined || rows.length === 0 ? (
                        <p className="text-xs text-text-muted">
                            {gone ?? (activeFilterCount(spec) > 0
                                ? 'No investment income in this range matches the filters. Widen the range, or change the filters.'
                                : 'No investment income in this range. Widen the range.')}
                        </p>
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
                            onClose={() => setDrillState(null)}
                        />
                    ) : null}
                </div>
            </MainPane>
        </MainArea>
    );
}
