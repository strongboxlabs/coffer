import { useMemo, useRef } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router';

import { ExchangeRatesLink, MissingRateNote } from '@/components/ConversionNote';
import { LedgerConversionNote } from '@/components/LedgerConversionNote';
import { Breadcrumb } from '@/components/ui/Breadcrumb';
import { MainArea, MainPane, TopBar } from '@/components/ui/SidebarLayout';
import { fetchAccounts, fetchBalances, specToQuery } from '@/lib/api';
import { todayInputValue } from '@/lib/dates';
import { errorMessage } from '@/lib/errorMessage';
import type { ReportGrouping, ReportSpec } from '@/types/report';

import { ListError } from '../../structure/StructureStates';
import { resolveAsOf } from '../asOf';
import { AsOfPicker } from '../AsOfPicker';
import { BALANCES_REPORT_NAME } from '../catalog';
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
import { balancesTableCsv, excludedTotalsNote, missingRatesOf } from './balancesModel';
import { BalancesTable } from './BalancesTable';

const NOTE = 'mt-2 text-[0.6875rem] leading-[1.4] text-text-muted';

/**
 * The Account balances report (ADR-0118 D5): every account's balance on the
 * as-of day, under its type (or its folder) with the group's subtotal, net worth last.
 *
 * As of is a preset that moves with the calendar (Today, the end of last month, last
 * quarter or last year) or a fixed day; the server resolves a preset when the report
 * runs. An account net worth leaves out is listed and marked: its group's subtotal
 * counts it, as the sidebar's does, so the note says what the group totals add up to.
 * Each balance opens the account's register at the date. Every figure is the server's.
 */
export function BalancesReportView() {
    const { ledgerId } = useParams({ strict: false }) as { ledgerId: string };
    const search = useSearch({ strict: false }) as ReportSearch;
    const navigate = useNavigate();
    const queryClient = useQueryClient();
    const filterRef = useRef<HTMLButtonElement>(null);

    const spec = useMemo(() => kindSpecFromSearch(search), [search]);
    const title = search.name ?? BALANCES_REPORT_NAME;
    const today = todayInputValue();

    // Replaces the history entry, as every report's controls do: Back leaves the report.
    const patch = (next: Partial<ReportSpec>) => {
        void navigate({
            to: '/ledgers/$ledgerId/reports/view',
            params: { ledgerId },
            search: { ...search, kind: 'balances', ...next },
            replace: true,
        });
    };

    const balancesQuery = {
        queryKey: ['balances-report', ledgerId, specToQuery(spec)],
        queryFn: () => fetchBalances(ledgerId, spec),
    };
    const query = useQuery({ ...balancesQuery, placeholderData: keepPreviousData });
    // What the account filter names: every account, closed ones included.
    const accountsQuery = useQuery({
        queryKey: ['accounts', ledgerId, { includeInactive: true }],
        queryFn: () => fetchAccounts(ledgerId, { includeInactive: true }),
    });
    const names: SpecNames = { accounts: accountsQuery.data };
    const gone = goneFilterMessage(spec, names);

    const result = query.data;
    const running = query.isPending || query.isPlaceholderData;
    const asOfDay = resolveAsOf(spec.asOf, today);
    const note = result ? excludedTotalsNote(result) : null;
    const listed = result?.groups.some((g) => g.accounts.length > 0) ?? false;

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
                            // The table as CSV, built from the answer to the question on
                            // screen (the read in flight while a changed one runs).
                            <ExportMenu
                                ledgerId={ledgerId}
                                question={specToQuery(spec)}
                                table={result ? {
                                    fileName: exportFileName(title, asOfDay),
                                    build: async () => balancesTableCsv(await queryClient.ensureQueryData(balancesQuery)),
                                } : undefined}
                            />
                        )}
                    >
                        <p className="text-sm text-text-muted">{describeSpec(spec, names, today)}</p>
                        <FiltersPrintLine spec={spec} names={names} />
                        {/* Subtotals and net worth convert each account into the reporting currency (ADR-0114 D7). */}
                        <LedgerConversionNote ledgerId={ledgerId} />
                    </ReportHeader>

                    {/* Row one: what the report asks. */}
                    <div className="mb-3 flex flex-wrap items-end gap-1.5" data-print="hide">
                        <AsOfPicker spec={spec} today={today} onChange={patch} />
                        <Select
                            label="Group by"
                            value={spec.grouping ?? 'Type'}
                            options={GROUPINGS_BY_KIND.balances}
                            labels={GROUPING_LABELS}
                            onChange={(v) => patch({ grouping: v as ReportGrouping })}
                        />
                    </div>

                    {/* Row two: Filter and its chips. */}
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
                            accountScope="real"
                        />
                        <ReportFilterChips spec={spec} names={names} onChange={patch} fallbackFocusRef={filterRef} />
                    </div>

                    <RunStatus running={running} failed={query.isError} />
                    {running ? null : query.isError ? (
                        <ListError
                            message={errorMessage(query.error, 'Could not run the report.')}
                            onRetry={() => void query.refetch()}
                        />
                    ) : result === undefined || !listed ? (
                        <p className="text-xs text-text-muted">
                            {gone ?? `No account held a balance on ${asOfDay}.`}
                        </p>
                    ) : (
                        <>
                            <BalancesTable
                                ledgerId={ledgerId}
                                result={result}
                                variant="report"
                                label="Account balances"
                                scrollClassName="min-h-0 max-w-2xl overflow-auto"
                            />
                            {note !== null ? <p className={NOTE}>{note}</p> : null}
                            <MissingRateNote
                                className="mt-2"
                                missing={missingRatesOf(result)}
                                ratesLink={<ExchangeRatesLink ledgerId={ledgerId} />}
                            />
                        </>
                    )}
                </div>
            </MainPane>
        </MainArea>
    );
}
