import { useMemo, useRef, useState } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router';

import { LedgerConversionNote } from '@/components/LedgerConversionNote';
import { Breadcrumb } from '@/components/ui/Breadcrumb';
import { SegmentedControl, type SegmentedOption } from '@/components/ui/SegmentedControl';
import { MainArea, MainPane, TopBar } from '@/components/ui/SidebarLayout';
import { fetchAccounts, fetchAllocationReport, specToQuery } from '@/lib/api';
import { cn } from '@/lib/cn';
import { todayInputValue } from '@/lib/dates';
import { errorMessage } from '@/lib/errorMessage';
import type { AllocationRow } from '@/lib/types';
import type { ReportGrouping, ReportSpec, ReportViewMode } from '@/types/report';

import { ListError } from '../../structure/StructureStates';
import { resolveAsOf } from '../asOf';
import { AsOfPicker } from '../AsOfPicker';
import { ALLOCATION_REPORT_NAME } from '../catalog';
import { describeSpec, GROUPING_LABELS } from '../describeSpec';
import { ExportMenu } from '../ExportMenu';
import { FiltersPrintLine } from '../FiltersPrintLine';
import { GROUPINGS_BY_KIND, kindSpecFromSearch } from '../kindSpecs';
import { exportFileName } from '../reportExport';
import { ReportFilterChips } from '../ReportFilterChips';
import { ReportFilterControls } from '../ReportFilterControls';
import { goneFilterMessage, type SpecNames } from '../reportFilters';
import { ReportHeader } from '../ReportHeader';
import { Select } from '../ReportSelect';
import type { ReportSearch } from '../reportSpec';
import { RunStatus } from '../RunStatus';
import { AllocationChart } from './AllocationChart';
import { AllocationHoldingsPanel } from './AllocationHoldingsPanel';
import { allocationGrouping, chartLabel } from './allocationLabels';
import { allocationTableCsv, bucketKey, rankedBuckets } from './allocationModel';
import { AllocationNotes } from './AllocationNotes';
import { AllocationTable } from './AllocationTable';

const VIEW_OPTIONS: readonly SegmentedOption<ReportViewMode>[] = [
    { value: 'table', label: 'Table' },
    { value: 'chart', label: 'Chart' },
];

/**
 * The Asset allocation report (ADR-0118 D7): how the investments split on the
 * as-of day by asset class, region, vehicle, security or account. The chart is the
 * home Investments tile's ranked bars at report size with the table under it; the
 * Table view is the table alone. Brokerage cash is no security, so it is in no bucket
 * and the note says how much it is.
 *
 * Every figure is the server's (ADR-0109 D8). A bar or a bucket's value opens its
 * holdings, read by the code that computed the bucket (ADR-0118 D4).
 */
export function AllocationReportView() {
    const { ledgerId } = useParams({ strict: false }) as { ledgerId: string };
    const search = useSearch({ strict: false }) as ReportSearch;
    const navigate = useNavigate();
    const queryClient = useQueryClient();
    const filterRef = useRef<HTMLButtonElement>(null);

    const spec = useMemo(() => kindSpecFromSearch(search), [search]);
    const title = search.name ?? ALLOCATION_REPORT_NAME;
    const today = todayInputValue();
    const grouping = allocationGrouping(spec.grouping);
    const chart = spec.view === 'chart';

    // Replaces the history entry, as every report's controls do: Back leaves the report.
    const patch = (next: Partial<ReportSpec>) => {
        void navigate({
            to: '/ledgers/$ledgerId/reports/view',
            params: { ledgerId },
            search: { ...search, kind: 'allocation', ...next },
            replace: true,
        });
    };

    const requestKey = specToQuery(spec);
    const allocationQuery = {
        queryKey: ['allocation-report', ledgerId, requestKey],
        queryFn: () => fetchAllocationReport(ledgerId, spec),
    };
    const query = useQuery({ ...allocationQuery, placeholderData: keepPreviousData });
    // What the account filter names: every account, closed ones included.
    const accountsQuery = useQuery({
        queryKey: ['accounts', ledgerId, { includeInactive: true }],
        queryFn: () => fetchAccounts(ledgerId, { includeInactive: true }),
    });
    const names: SpecNames = { accounts: accountsQuery.data };
    const gone = goneFilterMessage(spec, names);

    // The bucket whose holdings are open. It belongs to the question that drew it: a
    // change of date, grouping or accounts closes it; Table or Chart keeps it.
    const [drillState, setDrillState] = useState<{ request: string; row: AllocationRow } | null>(null);
    if (drillState !== null && drillState.request !== requestKey) setDrillState(null);
    const drilled = drillState !== null && drillState.request === requestKey ? drillState.row : null;
    const openDrill = (row: AllocationRow) => setDrillState({ request: requestKey, row });

    const result = query.data;
    const running = query.isPending || query.isPlaceholderData;
    const asOfDay = resolveAsOf(spec.asOf, today);
    const rows = result ? rankedBuckets(result) : [];
    const drilledKey = drilled === null ? null : bucketKey(drilled);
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
                {/* Relative, for the holdings panel over its right side; the region a
                    printout holds (index.css, data-print="report"). */}
                <div data-print="report" className="relative flex h-full min-w-0 flex-col p-5">
                    <ReportHeader
                        ledgerId={ledgerId}
                        search={search}
                        spec={spec}
                        title={title}
                        exportMenu={(
                            // The table as CSV whichever view is on screen, built from the
                            // answer to the question on screen.
                            <ExportMenu
                                ledgerId={ledgerId}
                                question={requestKey}
                                table={result ? {
                                    fileName: exportFileName(title, asOfDay),
                                    build: async () => allocationTableCsv(await queryClient.ensureQueryData(allocationQuery), grouping),
                                } : undefined}
                            />
                        )}
                    >
                        {/* Beside an open panel it wraps in the room left of it, never under it. */}
                        <p className={cn('text-sm text-text-muted', panelRoom)}>{describeSpec(spec, names, today)}</p>
                        <FiltersPrintLine spec={spec} names={names} />
                        {/* The buckets convert each holding into the reporting currency (ADR-0114 D7). */}
                        <LedgerConversionNote ledgerId={ledgerId} />
                    </ReportHeader>

                    {/* Row one: what the report asks. */}
                    <div className="mb-3 flex flex-wrap items-end gap-1.5" data-print="hide">
                        <AsOfPicker spec={spec} today={today} onChange={patch} />
                        <Select
                            label="Group by"
                            value={grouping}
                            options={GROUPINGS_BY_KIND.allocation}
                            labels={GROUPING_LABELS}
                            onChange={(v) => patch({ grouping: v as ReportGrouping })}
                        />
                    </div>

                    {/* Row two: Filter and its chips; how the answer is drawn. */}
                    <div className="mb-3 flex items-center gap-1.5 text-[0.6875rem]" data-print="hide">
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
                        </div>
                    </div>

                    <RunStatus running={running} failed={query.isError} />
                    {running ? null : query.isError ? (
                        <ListError
                            message={errorMessage(query.error, 'Could not run the report.')}
                            onRetry={() => void query.refetch()}
                        />
                    ) : result === undefined || rows.length === 0 ? (
                        <p className="text-xs text-text-muted">{gone ?? `Nothing was held on ${asOfDay}.`}</p>
                    ) : (
                        <div className={cn('min-h-0 flex-1 overflow-auto pb-2', panelRoom)}>
                            {chart ? (
                                <div className="mt-6 mb-6">
                                    <AllocationChart
                                        rows={rows}
                                        grouping={grouping}
                                        missing={result.rateUnavailable}
                                        label={chartLabel(grouping)}
                                        drilled={drilledKey}
                                        onOpen={openDrill}
                                    />
                                </div>
                            ) : null}
                            <AllocationTable
                                result={result}
                                rows={rows}
                                grouping={grouping}
                                label={ALLOCATION_REPORT_NAME}
                                drilled={drilledKey}
                                onOpen={openDrill}
                                scrollClassName="max-w-md"
                            />
                            <AllocationNotes ledgerId={ledgerId} result={result} grouping={grouping} className="mt-2" />
                        </div>
                    )}
                    {drilled !== null ? (
                        <AllocationHoldingsPanel
                            ledgerId={ledgerId}
                            spec={spec}
                            grouping={grouping}
                            row={drilled}
                            asOf={result?.asOf.slice(0, 10) ?? asOfDay}
                            onClose={() => setDrillState(null)}
                        />
                    ) : null}
                </div>
            </MainPane>
        </MainArea>
    );
}
