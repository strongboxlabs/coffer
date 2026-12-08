import { useMemo, useRef } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router';

import { fetchAccounts, fetchReturnsSeries, specToQuery } from '@/lib/api';
import { errorMessage } from '@/lib/errorMessage';
import { useLedgerRole } from '@/lib/useLedgerRole';
import { ExchangeRatesLink, MissingRateNote } from '@/components/ConversionNote';
import { LedgerConversionNote } from '@/components/LedgerConversionNote';
import { Checkbox } from '@/components/ui/Checkbox';
import { SegmentedControl, type SegmentedOption } from '@/components/ui/SegmentedControl';
import { MainArea, MainPane, TopBar } from '@/components/ui/SidebarLayout';
import { Breadcrumb } from '@/components/ui/Breadcrumb';
import type { ReportSpec, ReportViewMode, ReturnsSeriesResult, ReturnsShow } from '@/types/report';

import { ListError } from '../structure/StructureStates';
import { BenchmarkPicker } from './BenchmarkPicker';
import { RETURNS_REPORT_NAME } from './catalog';
import { ExportMenu } from './ExportMenu';
import { RangePicker, describeRange } from './RangePicker';
import { exportFileName, returnsTableCsv } from './reportExport';
import { describeSpec } from './describeSpec';
import { FiltersPrintLine } from './FiltersPrintLine';
import { ReportFilterChips } from './ReportFilterChips';
import { ReportFilterControls } from './ReportFilterControls';
import type { SpecNames } from './reportFilters';
import { ReportHeader } from './ReportHeader';
import { Select } from './ReportSelect';
import type { ReportSearch } from './reportSpec';
import { ReturnsChart } from './ReturnsChart';
import { ReturnsSummary } from './ReturnsSummary';
import { ReturnsTable } from './ReturnsTable';
import {
    benchmarkAnchor, benchmarkHistoryNote, drawableBenchmark, gainFootnote, hasValues, indexFootnote,
    isSinceInception, missingRates, nameGroupLines, returnsSpecFromSearch, SUMMARY_FOOTNOTE, tableFootnote,
} from './returnsModel';
import { RunStatus } from './RunStatus';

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
 */

const VIEW_OPTIONS: readonly SegmentedOption<ReportViewMode>[] = [
    { value: 'chart', label: 'Chart' },
    { value: 'table', label: 'Table' },
];
const SHOW_OPTIONS: readonly SegmentedOption<ReturnsShow>[] = [
    { value: 'index', label: 'Index' },
    { value: 'gain', label: 'Gain' },
];
/** No day: a returns point is a month, quarter or year end. */
const INTERVALS = ['Month', 'Quarter', 'Year'] as const;

export function ReturnsReportView() {
    const { ledgerId } = useParams({ strict: false }) as { ledgerId: string };
    const search = useSearch({ strict: false }) as ReportSearch;
    const navigate = useNavigate();
    const filterRef = useRef<HTMLButtonElement>(null);

    const spec = useMemo(() => returnsSpecFromSearch(search), [search]);
    const title = search.name ?? RETURNS_REPORT_NAME;

    const patch = (next: Partial<ReportSpec>) => {
        void navigate({
            to: '/ledgers/$ledgerId/reports/view',
            params: { ledgerId },
            search: { ...search, kind: 'returns', ...next },
            replace: true,
        });
    };

    const queryClient = useQueryClient();
    const seriesQuery = {
        queryKey: ['returns-series', ledgerId, specToQuery(spec)],
        queryFn: () => fetchReturnsSeries(ledgerId, spec),
    };
    const query = useQuery({
        ...seriesQuery,
        // Changing a control keeps the bar in place while the body says Running.
        placeholderData: keepPreviousData,
    });
    // What the Filter and the combined line name: every account, closed ones included,
    // so a closed brokerage a saved report names is still named.
    const accountsQuery = useQuery({
        queryKey: ['accounts', ledgerId, { includeInactive: true }],
        queryFn: () => fetchAccounts(ledgerId, { includeInactive: true }),
    });
    const names: SpecNames = { accounts: accountsQuery.data };
    const brokerages = (accountsQuery.data ?? []).filter((a) => a.accountType === 'investment');
    const { ledger, canEdit } = useLedgerRole(ledgerId);

    const result: ReturnsSeriesResult | undefined = query.data;
    const running = query.isPending || query.isPlaceholderData;
    // A group's combined line is named by its accounts, as the subtitle names them.
    const series = useMemo(() => nameGroupLines(result?.series ?? [], accountsQuery.data), [result, accountsQuery.data]);
    const summary = result?.summary ?? null;
    const sinceInception = isSinceInception(spec);
    const interval = result?.interval ?? (spec.bucket === 'Year' ? 'year' : spec.bucket === 'Quarter' ? 'quarter' : 'month');
    const anyValues = series.some((s) => hasValues(s, 'index'));
    // No period end at all: a range that opens after today, which values nothing (ADR-0118 D2).
    const noPoints = series.length > 0 && series.every((s) => s.points.length === 0);
    const show = spec.returnsShow ?? 'index';
    const chart = spec.view !== 'table';
    const gainChart = chart && show === 'gain';
    const benchmark = result?.benchmark ?? null;
    // The benchmark shows on the Index chart and in the table, never on Gain.
    const benchmarkShown = !gainChart && drawableBenchmark(benchmark);
    // The chart names the rates a line it draws is missing; the table, every rate a cell
    // needs, the money-weighted one's from the year before the range included.
    const missing = missingRates(series, benchmarkShown, chart ? 'drawn' : 'all');
    const seriesMissing = missingRates(series, false, 'drawn');
    // The line the chart draws the benchmark against.
    const anchor = benchmarkAnchor(series);
    // Its currency, for the picker: the drawn line's, else, before this spec's series
    // answers, the account's the report names or the reporting currency. The previous
    // spec's series, kept on screen while this one runs, is not the line to be drawn.
    const seriesCurrency = (query.isPlaceholderData ? undefined : anchor?.currencyCode)
        ?? (spec.accountIds?.length === 1 ? brokerages.find((a) => a.id === spec.accountIds![0])?.currencyCode : ledger?.currencyCode);
    const historyNote = show === 'index' && benchmarkShown ? benchmarkHistoryNote(anchor, benchmark.symbol) : null;
    const ratesLink = <ExchangeRatesLink ledgerId={ledgerId} />;

    // As its saved card says it (describeSpec, ADR-0118): its accounts, interval, range and benchmark.
    const subtitle = describeSpec(spec, names);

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
                                question={specToQuery(spec)}
                                table={result ? {
                                    fileName: exportFileName(title, describeRange(spec)),
                                    build: async () => {
                                        const current = await queryClient.ensureQueryData(seriesQuery);
                                        return returnsTableCsv(nameGroupLines(current.series, accountsQuery.data), current.benchmark, sinceInception);
                                    },
                                } : undefined}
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
                        <Select label="Period" value={spec.bucket} options={INTERVALS}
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
                                options={VIEW_OPTIONS}
                                value={chart ? 'chart' : 'table'}
                                onChange={(v) => patch({ view: v })}
                            />
                            {chart && anyValues ? (
                                <SegmentedControl
                                    label="Show"
                                    options={SHOW_OPTIONS}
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
