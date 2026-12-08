import { useMemo, useRef, useState } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router';

import { ExchangeRatesLink, MissingRateNote } from '@/components/ConversionNote';
import { LedgerConversionNote } from '@/components/LedgerConversionNote';
import { Breadcrumb } from '@/components/ui/Breadcrumb';
import { MainArea, MainPane, TopBar } from '@/components/ui/SidebarLayout';
import { fetchAccounts, fetchPortfolio, fetchSecurities, specToQuery } from '@/lib/api';
import { cn } from '@/lib/cn';
import { todayInputValue } from '@/lib/dates';
import { errorMessage } from '@/lib/errorMessage';
import type { RateUnavailable } from '@/lib/types';
import type { PortfolioGroup, PortfolioLotsDrill, PortfolioResult, PortfolioRow, ReportGrouping, ReportSpec } from '@/types/report';

import { ListError } from '../../structure/StructureStates';
import { resolveAsOf } from '../asOf';
import { AsOfPicker } from '../AsOfPicker';
import { PORTFOLIO_REPORT_NAME } from '../catalog';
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
import { PortfolioLotsPanel } from './PortfolioLotsPanel';
import { holdingKey, holdsAnything, portfolioTableCsv } from './portfolioModel';
import { PortfolioTable } from './PortfolioTable';

/** The holding whose lots are open: the question that drew it, the drill and its row's name. */
interface LotsDrillState {
    request: string;
    key: string;
    drill: PortfolioLotsDrill;
    name: string;
}

/**
 * The Portfolio report (ADR-0118 D7): what was held on the as-of day,
 * by security (one row per security across the chosen brokerages) or by brokerage,
 * with shares, price, value, cost basis, unrealized gain, gain % and share of the
 * portfolio; brokerage cash on rows of its own; the total last.
 *
 * As of is a preset that moves with the calendar or a fixed day; the server resolves
 * a preset when the report runs and values every holding at the end of that day.
 * Every figure is the server's (ADR-0109 D8). A holding's value opens its lots, read
 * by the code that valued the holding (ADR-0118 D4).
 */
export function PortfolioReportView() {
    const { ledgerId } = useParams({ strict: false }) as { ledgerId: string };
    const search = useSearch({ strict: false }) as ReportSearch;
    const navigate = useNavigate();
    const queryClient = useQueryClient();
    const filterRef = useRef<HTMLButtonElement>(null);

    const spec = useMemo(() => kindSpecFromSearch(search), [search]);
    const title = search.name ?? PORTFOLIO_REPORT_NAME;
    const today = todayInputValue();

    // Replaces the history entry, as every report's controls do: Back leaves the report.
    const patch = (next: Partial<ReportSpec>) => {
        void navigate({
            to: '/ledgers/$ledgerId/reports/view',
            params: { ledgerId },
            search: { ...search, kind: 'portfolio', ...next },
            replace: true,
        });
    };

    const requestKey = specToQuery(spec);
    const portfolioQuery = {
        queryKey: ['portfolio-report', ledgerId, requestKey],
        queryFn: () => fetchPortfolio(ledgerId, spec),
    };
    const query = useQuery({ ...portfolioQuery, placeholderData: keepPreviousData });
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

    // The holding whose lots are open. It belongs to the question that drew it: any
    // change to the report closes it.
    const [drillState, setDrillState] = useState<LotsDrillState | null>(null);
    if (drillState !== null && drillState.request !== requestKey) setDrillState(null);
    const drilled = drillState !== null && drillState.request === requestKey ? drillState : null;
    const openDrill = (group: PortfolioGroup, row: PortfolioRow) => {
        if (row.securityId === null) return;
        setDrillState({
            request: requestKey,
            key: holdingKey(group, row),
            // Under Account grouping the holding is the security in that brokerage.
            drill: { securityId: row.securityId, accountId: group.groupId },
            name: row.name,
        });
    };

    const result = query.data;
    const running = query.isPending || query.isPlaceholderData;
    const asOfDay = result?.asOf ?? resolveAsOf(spec.asOf, today);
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
                {/* Relative, for the lots panel over its right side; the region a
                    printout holds (index.css, data-print="report"). */}
                <div data-print="report" className="relative flex h-full min-w-0 flex-col p-5">
                    <ReportHeader
                        ledgerId={ledgerId}
                        search={search}
                        spec={spec}
                        title={title}
                        exportMenu={(
                            // The table as CSV, built from the answer to the question on screen.
                            <ExportMenu
                                ledgerId={ledgerId}
                                question={requestKey}
                                table={result ? {
                                    fileName: exportFileName(title, asOfDay),
                                    build: async () => portfolioTableCsv(await queryClient.ensureQueryData(portfolioQuery)),
                                } : undefined}
                            />
                        )}
                    >
                        {/* Beside an open panel it wraps in the room left of it, never under it. */}
                        <p className={cn('text-sm text-text-muted', panelRoom)}>{describeSpec(spec, names, today)}</p>
                        <FiltersPrintLine spec={spec} names={names} />
                        {/* The total and the shares convert each brokerage into the reporting currency (ADR-0114 D7). */}
                        <LedgerConversionNote ledgerId={ledgerId} />
                    </ReportHeader>

                    {/* Row one: what the report asks. */}
                    <div className="mb-3 flex flex-wrap items-end gap-1.5" data-print="hide">
                        <AsOfPicker spec={spec} today={today} onChange={patch} />
                        <Select
                            label="Group by"
                            value={spec.grouping ?? 'Security'}
                            options={GROUPINGS_BY_KIND.portfolio}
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
                            fields={['accounts', 'securities']}
                            accountScope="brokerages"
                        />
                        <ReportFilterChips spec={spec} names={names} onChange={patch} fallbackFocusRef={filterRef} />
                    </div>

                    <RunStatus running={running} failed={query.isError} />
                    {running ? null : query.isError ? (
                        <ListError
                            message={errorMessage(query.error, 'Could not run the report.')}
                            onRetry={() => void query.refetch()}
                        />
                    ) : result === undefined || !holdsAnything(result) ? (
                        <p className="text-xs text-text-muted">{gone ?? `Nothing was held on ${asOfDay}.`}</p>
                    ) : (
                        <>
                            <PortfolioTable
                                result={result}
                                label={PORTFOLIO_REPORT_NAME}
                                drilled={drilled?.key ?? null}
                                onOpen={openDrill}
                                scrollClassName={cn('min-h-0 overflow-auto', panelRoom)}
                            />
                            <MissingRateNote
                                className={cn('mt-2', panelRoom)}
                                missing={missingRatesOf(result)}
                                ratesLink={<ExchangeRatesLink ledgerId={ledgerId} />}
                            />
                        </>
                    )}
                    {drilled !== null ? (
                        <PortfolioLotsPanel
                            ledgerId={ledgerId}
                            spec={spec}
                            drill={drilled.drill}
                            name={drilled.name}
                            asOf={asOfDay}
                            onClose={() => setDrillState(null)}
                        />
                    ) : null}
                </div>
            </MainPane>
        </MainArea>
    );
}

/** Every rate a figure needed and the ledger lacks, each pair and day once. */
function missingRatesOf(result: PortfolioResult): RateUnavailable[] {
    const all = [
        ...(result.rateUnavailable ?? []),
        ...result.groups.flatMap((g) => [...(g.rateUnavailable ?? []), ...g.rows.flatMap((r) => r.rateUnavailable ?? [])]),
    ];
    const seen = new Set<string>();
    return all.filter((m) => {
        const key = `${m.fromCurrency}\u0000${m.toCurrency}\u0000${m.date}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}
