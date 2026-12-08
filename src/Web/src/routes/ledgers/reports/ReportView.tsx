import { useEffect, useMemo, useRef, useState } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router';

import { fetchAccounts, fetchReportSummary, fetchTags, reportLinesQuery, specToQuery } from '@/lib/api';
import { cn } from '@/lib/cn';
import { Checkbox } from '@/components/ui/Checkbox';
import { SegmentedControl, type SegmentedOption } from '@/components/ui/SegmentedControl';
import { MainArea, MainPane, TopBar } from '@/components/ui/SidebarLayout';
import { Breadcrumb } from '@/components/ui/Breadcrumb';
import type {
    ReportChartStack, ReportCompare, ReportDateBasis, ReportGroupBy, ReportMeasure, ReportResult,
    ReportSpec, ReportTimeBucket, ReportViewMode,
} from '@/types/report';

import { ExchangeRatesLink, MissingRateNote } from '@/components/ConversionNote';
import { LedgerConversionNote } from '@/components/LedgerConversionNote';
import { errorMessage } from '@/lib/errorMessage';
import { useLedgerRole } from '@/lib/useLedgerRole';

import { ListError } from '../structure/StructureStates';
import { AllocationReportView } from './allocation/AllocationReportView';
import { BalancesReportView } from './balances/BalancesReportView';
import { GainsReportView } from './gains/GainsReportView';
import { IncomeReportView } from './income/IncomeReportView';
import { LoanScheduleReportView } from './loan/LoanScheduleReportView';
import { NetWorthReportView } from './netWorth/NetWorthReportView';
import { PortfolioReportView } from './portfolio/PortfolioReportView';
import { ReportChart } from './ReportChart';
import { chartTopN } from './chartSeries';
import { GROUP_LABELS } from './groupLabel';
import { AGGREGATION_REPORT_NAME } from './catalog';
import { MEASURE_LABELS, describeAggregationSpec } from './describeSpec';
import { DrillPanel } from './DrillPanel';
import { ExportMenu } from './ExportMenu';
import { FiltersPrintLine } from './FiltersPrintLine';
import { RangePicker, describeRange } from './RangePicker';
import { crossCurrencyChartText, currencyRules } from './reportCurrency';
import type { DrillTarget } from './reportDrill';
import { exportFileName, tableCsv } from './reportExport';
import { ReportFilterChips } from './ReportFilterChips';
import { ReportFilterControls } from './ReportFilterControls';
import {
    activeFilterCount, amountCurrencyOf, goneFilterMessage, ledgerHasSeveralCurrencies, type SpecNames,
} from './reportFilters';
import { periodsOf } from './reportPeriods';
import { chartRowsOf, pivot, type PivotRow } from './reportPivot';
import { useReportPrint } from './reportPrint';
import { Select } from './ReportSelect';
import {
    COMPARE_HINT, DAY_PERIOD_HINT, dayPeriodFits, rangeHasStart, rangePatch, specFromSearch, type ReportSearch,
} from './reportSpec';
import { ReportHeader } from './ReportHeader';
import { ReportTable } from './ReportTable';
import { TAG_COUNT_NOTE } from './reportTableModel';
import { ReturnsReportView } from './ReturnsReportView';
import { RunStatus } from './RunStatus';
import { TransactionsReportView } from './TransactionsReportView';
import { NO_SYSTEM_IDS, useChartSystemIds } from './useChartSystemIds';

/** The figure whose transactions are open (the drill-down panel reads it): see `AggregationReportView`. */
export type { DrillTarget } from './reportDrill';

/**
 * One report, as a table (FU-008, ADR-0104 D4).
 *
 * THE SPEC LIVES IN THE URL (reportSpec.ts), so a report someone is looking at
 * is a link they can send. A control's change replaces the URL rather than
 * adding a history entry: Back leaves the report, and does not step back
 * through every adjustment made to it.
 *
 * THE CONTROLS ARE A BAR, NOT A DIALOG. Moneydance puts report settings in a
 * modal; that is the piece of its model worth dropping. A report you are
 * reading is a question you are adjusting, and a dialog hides the answer you
 * are adjusting against on every adjustment.
 *
 * TWO ROWS. The first holds what the report asks: Measure, Group by, Period,
 * Range, Compare, Dates and Show. The second holds Filter and its chips on the
 * left and how the answer is drawn on the right: Table or Chart, Stacked or
 * Grouped, Roll up. One row no longer fits a 1280-pixel window.
 */

const MEASURES: readonly ReportMeasure[] = ['Spending', 'Income', 'Net'];

/** Top-N choices. `undefined` means no cap. */
const TOP_N: readonly { value: string; label: string; n?: number }[] = [
    { value: 'all', label: 'All' },
    { value: '10', label: 'Top 10', n: 10 },
    { value: '20', label: 'Top 20', n: 20 },
    { value: '50', label: 'Top 50', n: 50 },
];
const GROUPS: readonly ReportGroupBy[] = ['Category', 'Account', 'Payee', 'Tag', 'CategoryKind'];

// Day is offered for every grouping; a range too long for day columns turns it off.
const BUCKETS: readonly ReportTimeBucket[] = ['None', 'Day', 'Month', 'Quarter', 'Year'];

/** Compare's choices; "Off" is the absence of a comparison in the spec. */
const COMPARE_OFF = 'Off';
const COMPARES: readonly string[] = [COMPARE_OFF, 'PreviousPeriod', 'PreviousYear'];
const COMPARE_LABELS: Readonly<Record<string, string>> = {
    Off: 'Off',
    PreviousPeriod: 'Previous period',
    PreviousYear: 'Previous year',
};

const DATE_BASES: readonly ReportDateBasis[] = ['Posted', 'Tax'];
const DATE_BASIS_LABELS: Readonly<Record<ReportDateBasis, string>> = {
    Posted: 'Posted',
    Tax: 'Tax date',
};

const VIEW_OPTIONS: readonly SegmentedOption<ReportViewMode>[] = [
    { value: 'table', label: 'Table' },
    { value: 'chart', label: 'Chart' },
];
const STACK_OPTIONS: readonly SegmentedOption<ReportChartStack>[] = [
    { value: 'stacked', label: 'Stacked' },
    { value: 'grouped', label: 'Grouped' },
];

/**
 * Whether this report has a second view worth offering.
 *
 * ADR-0104 D4: "Reports with only one sensible view do not render the toggle." A chart
 * of nothing is not a view, so an empty result keeps the toggle away rather
 * than offering a blank frame.
 */
export function hasChartView(rows: readonly PivotRow[]): boolean {
    return rows.length > 0;
}

/**
 * The one `/reports/view` route, sending a spec to its report's view.
 *
 * A spec with no `kind` is the aggregation, so a saved row or a link written
 * before a second report existed opens exactly as it always did; only the
 * marker routes elsewhere, one view per kind (a kind the switch does not name is a
 * type error, so a new kind cannot fall through to the aggregation). Every kind
 * prints the same way (useReportPrint).
 */
export function ReportView() {
    const search = useSearch({ strict: false }) as ReportSearch;
    useReportPrint();
    switch (search.kind) {
        case 'returns': return <ReturnsReportView />;
        case 'transactions': return <TransactionsReportView />;
        case 'net-worth': return <NetWorthReportView />;
        case 'balances': return <BalancesReportView />;
        case 'portfolio': return <PortfolioReportView />;
        case 'allocation': return <AllocationReportView />;
        case 'gains': return <GainsReportView />;
        case 'investment-income': return <IncomeReportView />;
        case 'loan-schedule': return <LoanScheduleReportView />;
        case undefined: return <AggregationReportView />;
    }
}

function AggregationReportView() {
    const { ledgerId } = useParams({ strict: false }) as { ledgerId: string };
    const search = useSearch({ strict: false }) as ReportSearch;
    const navigate = useNavigate();

    const spec = useMemo(() => specFromSearch(search), [search]);
    // The report's own name, or the saved report's. NOT a preset name carried
    // in the URL: that stayed put while the controls moved, so the page went
    // on calling itself "Expenses by payee" while showing Both, by category.
    const title = search.name ?? AGGREGATION_REPORT_NAME;

    // Replaces the history entry (see the header): Back leaves the report.
    const patch = (next: Partial<ReportSpec>) => {
        void navigate({
            to: '/ledgers/$ledgerId/reports/view',
            params: { ledgerId },
            search: { ...search, ...next },
            replace: true,
        });
    };
    const filterRef = useRef<HTMLButtonElement>(null);

    // A chart always sends a cut (every group over All) so the server marks the
    // rows it draws; the table sends the spec's own cap, none over All. The
    // colour count never lowers it. Two requests for two views, never one
    // result trimmed in the browser.
    const chart = spec.view === 'chart';
    const request = useMemo(
        // Roll-up is a table's subtotals; a chart draws groups side by side and
        // would count a parent twice, so it is always flat there. A chart draws no
        // comparison, so it asks for none.
        () => (chart ? { ...spec, topN: chartTopN(spec), rollup: false, compare: undefined } : spec),
        [chart, spec],
    );
    const requestKey = specToQuery(request);
    const query = useQuery({
        queryKey: ['report-summary', ledgerId, requestKey],
        queryFn: () => fetchReportSummary(ledgerId, request),
        // Switching view can change the request. The previous result keeps the
        // controls in place, the View toggle the reader just pressed among them,
        // while the body says Running.
        placeholderData: keepPreviousData,
    });

    // The figure whose transactions are open. It belongs to the request that drew
    // it: the drill reads its lines with that request (a chart's cut is what Other
    // means, a table's roll-up is what a parent's subtree means), so any change to
    // the request closes it. A sort or a fold changes no request and keeps it.
    // Closed, not hidden: it is let go in the render that sees the new request, so
    // undoing the change does not bring back a panel nobody opened.
    const [drillState, setDrillState] = useState<{ request: string; target: DrillTarget } | null>(null);
    if (drillState !== null && drillState.request !== requestKey) setDrillState(null);
    const drill = drillState !== null && drillState.request === requestKey ? drillState.target : null;
    const openDrill = (target: DrillTarget) => setDrillState({ request: requestKey, target });

    // With the panel open the table ends at its left edge, and scrolls so the
    // figure it lists stays in view there (ADR-0117 D1).
    const reportRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (drill === null) return;
        reportRef.current?.querySelector<HTMLElement>('[data-figure][aria-current="true"]')
            ?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    }, [drill]);
    const queryClient = useQueryClient();

    // A category chart waits for the ledger's Uncategorized, and never recolours a
    // series once drawn (useChartSystemIds).
    const categoryChart = chart && spec.groupBy === 'Category';
    const systemIds = useChartSystemIds(ledgerId, categoryChart);
    // What the filters' ids are named by (the subtitle and the chips name them,
    // and say when one no longer exists): every account and category, closed
    // ones included, under the key the ledger's conversion note reads too; and
    // the ledger's tags, under the key every tag list shares, only when the spec
    // filters on one. The ledger's currency and its accounts' say how an amount
    // bound reads.
    const accountsQuery = useQuery({
        queryKey: ['accounts', ledgerId, { includeInactive: true }],
        queryFn: () => fetchAccounts(ledgerId, { includeInactive: true }),
    });
    const tagsQuery = useQuery({
        queryKey: ['tags', ledgerId],
        queryFn: () => fetchTags(ledgerId),
        enabled: (spec.tagIds?.length ?? 0) > 0,
    });
    const reporting = useLedgerRole(ledgerId).ledger?.currencyCode;
    const names: SpecNames = {
        accounts: accountsQuery.data,
        tags: tagsQuery.data,
        amountCurrency: amountCurrencyOf(reporting, accountsQuery.data),
    };
    const gone = goneFilterMessage(spec, names);

    const result: ReportResult | undefined = query.data;
    const running = query.isPending || query.isPlaceholderData
        || (categoryChart && systemIds === null && !query.isError);
    // The result's own currency. Nothing is drawn before the result arrives, so no
    // figure is ever printed in a currency the report did not name.
    const currency = result?.currencyCode ?? null;
    const periods = result
        ? periodsOf(result.rows, spec.bucket, result.fromUtc, result.toUtc)
        : [];
    // A rolled-up parent's own postings come as a row of their own under a cap;
    // the table lists groups, so it leaves them out.
    const rows = result ? pivot(result.rows.filter((r) => r.isDirect !== true), result) : [];
    // Rows in several currencies, or a figure with a missing rate (ADR-0114 D7, D9):
    // currencyRules.
    const { missing, crossCurrency, chartWithheld } = currencyRules(result, spec);
    const chartRows = (result && chart && !chartWithheld ? chartRowsOf(pivot(result.rows, result)) : null) ?? [];

    // The table as CSV, as the table shows it, always the answer to the question on
    // screen, never older than what is drawn: on a table its own read (the one in flight
    // while a changed question runs, never the previous answer still drawn), on a chart
    // the table's own question (a chart's is cut to what it draws, and flat). On a chart
    // nothing on screen holds that answer, so a cached one is used only while it is
    // fresh. One older than the client's stale time (30 seconds) is read again: a
    // register edit marks no report read out of date, so this is what catches one. So
    // is one marked out of date by a rate entered or refreshed, or a change of reporting
    // currency (invalidateConvertedReads). On a table that read updates the answer drawn
    // too, so the screen and the file agree.
    const buildTableCsv = async () => {
        const table = await queryClient.fetchQuery({
            queryKey: ['report-summary', ledgerId, specToQuery(spec)],
            queryFn: () => fetchReportSummary(ledgerId, spec),
        });
        return tableCsv(
            spec,
            table,
            pivot(table.rows.filter((r) => r.isDirect !== true), table),
            periodsOf(table.rows, spec.bucket, table.fromUtc, table.toUtc),
        );
    };
    // The report this one is, for a drill-down's "Open as Transactions report" to
    // come back to: never one it was itself opened from.
    const here: ReportSearch = { ...search, back: undefined };
    // While the panel is open the table and the chart leave it room, on a window
    // wide enough for both; on a narrower one the panel covers them. A printout
    // puts the panel under them (index.css), so it needs no room there.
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
                {/* Fills the pane and makes the TABLE the scroller, rather
                    than the page. A pivot is wide and long by nature: with the
                    page scrolling, the horizontal bar sat at the bottom of the
                    table, so reaching it meant scrolling past every row first.
                    No max-width either — capping a 12-column pivot at prose
                    width wastes the screen it needs most. */}
                {/* Relative, for the drill-down panel over its right side; the region
                    a printout holds (index.css, data-print="report"). */}
                <div ref={reportRef} data-print="report" className="relative flex h-full min-w-0 flex-col p-5">
                <ReportHeader
                    ledgerId={ledgerId}
                    search={search}
                    spec={spec}
                    title={title}
                    exportMenu={(
                        // A failure it says, of the table's file or the lines' alike (a file
                        // too large asks for a narrower range), shows only while the
                        // question it was of is on screen.
                        <ExportMenu
                            ledgerId={ledgerId}
                            question={reportLinesQuery(spec, null).toString()}
                            table={result ? { fileName: exportFileName(title, describeRange(spec)), build: buildTableCsv } : undefined}
                            transactions={{ fileName: exportFileName(title, describeRange(spec), 'transactions'), spec }}
                        />
                    )}
                >
                    <p className="text-sm text-text-muted">{describeAggregationSpec(spec, names)}</p>
                    <FiltersPrintLine spec={spec} names={names} />
                    {/* The one ledger-level note on converted totals (ADR-0114 D7). */}
                    <LedgerConversionNote ledgerId={ledgerId} />
                </ReportHeader>

                {/* Row one: what the report asks. */}
                <div className="mb-3 flex flex-wrap items-end gap-1.5" data-print="hide">
                    <Select label="Measure" value={spec.measure} options={MEASURES}
                        labels={MEASURE_LABELS}
                        onChange={(v) => patch({ measure: v as ReportMeasure })} />
                    <Select label="Group by" value={spec.groupBy} options={GROUPS}
                        labels={GROUP_LABELS}
                        onChange={(v) => patch({ groupBy: v as ReportGroupBy })} />
                    <Select label="Period" value={spec.bucket} options={BUCKETS}
                        unavailable={dayPeriodFits(spec) ? undefined : { Day: DAY_PERIOD_HINT }}
                        onChange={(v) => patch({ bucket: v as ReportTimeBucket })} />
                    <RangePicker spec={spec} onChange={(range) => patch(rangePatch(spec, range))} />
                    <Select
                        label="Compare"
                        value={spec.compare ?? COMPARE_OFF}
                        options={COMPARES}
                        labels={COMPARE_LABELS}
                        disabledHint={rangeHasStart(spec) ? undefined : COMPARE_HINT}
                        onChange={(v) => patch({ compare: v === COMPARE_OFF ? undefined : v as ReportCompare })}
                    />
                    <Select label="Dates" value={spec.dateBasis ?? 'Posted'} options={DATE_BASES}
                        labels={DATE_BASIS_LABELS}
                        // Posted is the default, so it is the absence of a choice.
                        onChange={(v) => patch({ dateBasis: v === 'Posted' ? undefined : v as ReportDateBasis })} />
                    <Select
                        label="Show"
                        value={spec.topN === undefined ? 'all' : String(spec.topN)}
                        options={TOP_N.map((t) => t.value)}
                        labels={Object.fromEntries(TOP_N.map((t) => [t.value, t.label]))}
                        onChange={(v) => patch({ topN: TOP_N.find((t) => t.value === v)?.n })}
                    />
                </div>

                {/* Row two: Filter and its chips; how the answer is drawn. */}
                <div className="mb-3 flex items-center gap-1.5 text-[0.6875rem]" data-print="hide">
                    <ReportFilterControls
                        ledgerId={ledgerId}
                        spec={spec}
                        onChange={patch}
                        accounts={accountsQuery.data}
                        amountCurrency={names.amountCurrency ?? null}
                        severalCurrencies={ledgerHasSeveralCurrencies(reporting, accountsQuery.data)}
                        toggleRef={filterRef}
                    />
                    <ReportFilterChips spec={spec} names={names} onChange={patch} fallbackFocusRef={filterRef} />
                    <div className="ml-auto flex shrink-0 items-center gap-1.5">
                        {/* On a chart with nothing to draw the toggle stays, so the
                            table is always one press away. */}
                        {hasChartView(rows) || chart ? (
                            <SegmentedControl
                                label="View"
                                options={VIEW_OPTIONS}
                                value={spec.view ?? 'table'}
                                onChange={(v) => patch({ view: v })}
                            />
                        ) : null}
                        {/* Only where a real choice exists: a ranking has no
                            second shape to offer, and a table has no bars. */}
                        {spec.view === 'chart' && spec.bucket !== 'None' && hasChartView(rows) && !chartWithheld ? (
                            <SegmentedControl
                                label="Bars"
                                options={STACK_OPTIONS}
                                value={spec.chartStack ?? 'stacked'}
                                onChange={(v) => patch({ chartStack: v })}
                            />
                        ) : null}
                        {spec.groupBy === 'Category' && !chart ? (
                            <Checkbox
                                label="Roll up"
                                checked={spec.rollup ?? false}
                                onChange={(e) => patch({ rollup: e.target.checked })}
                                wrapperClassName="text-xs text-text"
                            />
                        ) : null}
                    </div>
                </div>

                {/* Running, and then ready, in one polite region (RunStatus). */}
                <RunStatus running={running} failed={query.isError} />
                {running ? null : query.isError ? (
                    // The failure and Try again, as a list that could not be read
                    // shows them (StructureStates). A message alone left the
                    // reader nothing to do but reload the page.
                    <ListError
                        message={errorMessage(query.error, 'Could not run the report.')}
                        onRetry={() => void query.refetch()}
                    />
                ) : rows.length === 0 ? (
                    <p className="text-xs text-text-muted">
                        {/* A filter on only what no longer exists matches
                            nothing in any range, so widening it is no advice. */}
                        {gone ?? (activeFilterCount(spec) > 0
                            ? 'Nothing in this range matches the filters. Widen the range, or change the filters.'
                            : 'Nothing in this range. Widen the range, or change the measure.')}
                    </p>
                ) : spec.view === 'chart' && crossCurrency !== null && currency !== null ? (
                    <p className="text-xs text-text-muted">{crossCurrencyChartText(crossCurrency, currency)}</p>
                ) : spec.view === 'chart' && chartWithheld ? (
                    <MissingRateNote missing={missing} ratesLink={<ExchangeRatesLink ledgerId={ledgerId} />} />
                ) : spec.view === 'chart' && currency !== null ? (
                    <div className={cn('flex min-h-0 flex-1 flex-col pb-2', panelRoom)}>
                        <ReportChart
                            rows={chartRows}
                            periods={periods}
                            bucketed={spec.bucket !== 'None'}
                            stack={spec.chartStack ?? 'stacked'}
                            currency={currency}
                            groupBy={spec.groupBy}
                            rest={result!.rest ?? null}
                            systemCategoryIds={systemIds ?? NO_SYSTEM_IDS}
                            periodTotals={result!.periodTotals}
                            total={result!.total}
                            onDrill={openDrill}
                            drilled={drill}
                        />
                        {/* The chart's figures count a transaction once per tag as the table's do. */}
                        {spec.groupBy === 'Tag' ? (
                            <p className="mt-2 shrink-0 text-[0.6875rem] leading-[1.4] text-text-muted">{TAG_COUNT_NOTE}</p>
                        ) : null}
                    </div>
                ) : (
                    <ReportTable
                        spec={spec}
                        result={result!}
                        rows={rows}
                        periods={periods}
                        scrollClassName={cn('min-h-0 flex-1 overflow-auto', panelRoom)}
                        onDrill={openDrill}
                        drilled={drill}
                        // Client-only: the URL and a save carry it, the summary
                        // request never does (specToQuery).
                        onSort={(sort) => patch(sort)}
                        collapsible
                    />
                )}
                {drill !== null && result ? (
                    <DrillPanel
                        ledgerId={ledgerId}
                        request={request}
                        target={drill}
                        result={result}
                        reportName={title}
                        names={names}
                        accounts={accountsQuery.data}
                        back={here}
                        onClose={() => setDrillState(null)}
                    />
                ) : null}
                </div>
            </MainPane>
        </MainArea>
    );
}
