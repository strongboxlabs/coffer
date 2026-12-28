import { useRef } from 'react';
import { Link } from '@tanstack/react-router';

import { ExchangeRatesLink, MissingRateNote } from '@/components/ConversionNote';
import { LedgerConversionNote } from '@/components/LedgerConversionNote';
import { Breadcrumb } from '@/components/ui/Breadcrumb';
import { MainArea, MainPane, TopBar } from '@/components/ui/SidebarLayout';
import { cn } from '@/lib/cn';
import { errorMessage } from '@/lib/errorMessage';
import type { ReportGrouping } from '@/types/report';

import { ListError } from '../../structure/StructureStates';
import { AsOfPicker } from '../AsOfPicker';
import { PORTFOLIO_REPORT_NAME } from '../catalog';
import { describeSpec, GROUPING_LABELS } from '../describeSpec';
import { ExportMenu } from '../ExportMenu';
import { FiltersPrintLine } from '../FiltersPrintLine';
import { GROUPINGS_BY_KIND } from '../kindSpecs';
import { ReportFilterChips } from '../ReportFilterChips';
import { ReportFilterControls } from '../ReportFilterControls';
import { ReportHeader } from '../ReportHeader';
import { Select } from '../ReportSelect';
import { RunStatus } from '../RunStatus';
import { PortfolioLotsPanel } from './PortfolioLotsPanel';
import { PortfolioTable } from './PortfolioTable';
import { usePortfolioReport } from './usePortfolioReport';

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
 *
 * The page's reads, patch and drill are usePortfolioReport's, which the phone's page
 * reads too; this is the desktop's drawing of them.
 */
export function PortfolioReportView() {
    const filterRef = useRef<HTMLButtonElement>(null);
    const {
        ledgerId, search, spec, title, today, patch, requestKey, accountsQuery, names, query, result, running, asOfDay,
        drilled, openDrill, closeDrill, empty, emptyText, missing, csv,
    } = usePortfolioReport();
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
                                table={result ? csv : undefined}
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
                    ) : result === undefined || empty ? (
                        <p className="text-xs text-text-muted">{emptyText}</p>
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
                                missing={missing}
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
                            onClose={closeDrill}
                        />
                    ) : null}
                </div>
            </MainPane>
        </MainArea>
    );
}
