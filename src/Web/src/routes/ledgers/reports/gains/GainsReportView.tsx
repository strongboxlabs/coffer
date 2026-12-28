import { useRef } from 'react';
import { Link } from '@tanstack/react-router';

import { ExchangeRatesLink, MissingRateNote } from '@/components/ConversionNote';
import { LedgerConversionNote } from '@/components/LedgerConversionNote';
import { Breadcrumb } from '@/components/ui/Breadcrumb';
import { MainArea, MainPane, TopBar } from '@/components/ui/SidebarLayout';
import { cn } from '@/lib/cn';
import { errorMessage } from '@/lib/errorMessage';
import type { ReportGrouping, ReportTimeBucket } from '@/types/report';

import { ListError } from '../../structure/StructureStates';
import { GAINS_REPORT_NAME } from '../catalog';
import { describeSpec, GROUPING_LABELS } from '../describeSpec';
import { ExportMenu } from '../ExportMenu';
import { FiltersPrintLine } from '../FiltersPrintLine';
import { BUCKETS_BY_KIND, GROUPINGS_BY_KIND } from '../kindSpecs';
import { RangePicker } from '../RangePicker';
import { ReportFilterChips } from '../ReportFilterChips';
import { ReportFilterControls } from '../ReportFilterControls';
import { ReportHeader } from '../ReportHeader';
import { Select } from '../ReportSelect';
import { rangePatch } from '../reportSpec';
import { RunStatus } from '../RunStatus';
import { GainSalesPanel } from './GainSalesPanel';
import { GainsTable } from './GainsTable';
import { useGainsReport } from './useGainsReport';

/**
 * The Capital gains report (ADR-0118 D8): gains and losses realized by
 * the sales in the range, from every brokerage, each sale under its brokerage's tax
 * treatment (Taxable, Tax-deferred, Tax-free, Other or Not set, never assumed
 * taxable), split short- and long-term as the cost-basis records store it (a sale
 * whose lots straddle the year is in both). By security, account or tax treatment;
 * with a period, a block per period. A table only (ADR-0118, call 11).
 *
 * Every figure is the server's (ADR-0109 D8). Any figure of a row opens the sales
 * behind it, each with the lots it sold from, read by the code that computed the
 * figure (ADR-0118 D4).
 *
 * The page's reads, patch and drill are useGainsReport's, which the phone's page reads
 * too; this is the desktop's drawing of them.
 */
export function GainsReportView() {
    const filterRef = useRef<HTMLButtonElement>(null);
    const {
        ledgerId, search, spec, title, today, patch, requestKey, accountsQuery, names, grouping, query, result, running,
        drilled, openDrill, closeDrill, rangeWords, empty, emptyText, missing, csv,
    } = useGainsReport();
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
                {/* Relative, for the sales panel over its right side; the region a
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
                        {/* The figures convert each brokerage's sales into the reporting currency (ADR-0114 D7). */}
                        <LedgerConversionNote ledgerId={ledgerId} />
                    </ReportHeader>

                    {/* Row one: what the report asks. */}
                    <div className="mb-3 flex flex-wrap items-end gap-1.5" data-print="hide">
                        <RangePicker spec={spec} onChange={(range) => patch(rangePatch(spec, range))} />
                        <Select
                            label="Group by"
                            value={grouping}
                            options={GROUPINGS_BY_KIND.gains}
                            labels={GROUPING_LABELS}
                            onChange={(v) => patch({ grouping: v as ReportGrouping })}
                        />
                        <Select
                            label="Period"
                            value={spec.bucket}
                            options={BUCKETS_BY_KIND.gains}
                            onChange={(v) => patch({ bucket: v as ReportTimeBucket })}
                        />
                    </div>

                    {/* Row two: Filter and its chips. A table only, so no view switch. */}
                    <div className="mb-3 flex items-center gap-1.5 text-[0.6875rem]" data-print="hide">
                        <ReportFilterControls
                            ledgerId={ledgerId}
                            spec={spec}
                            onChange={patch}
                            accounts={accountsQuery.data}
                            amountCurrency={null}
                            severalCurrencies={false}
                            toggleRef={filterRef}
                            fields={['accounts', 'securities', 'taxTreatments']}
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
                            <GainsTable
                                result={result}
                                grouping={grouping}
                                label={GAINS_REPORT_NAME}
                                drilled={drilled}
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
                        <GainSalesPanel
                            ledgerId={ledgerId}
                            spec={spec}
                            target={drilled}
                            reportName={title}
                            rangeWords={rangeWords}
                            onClose={closeDrill}
                        />
                    ) : null}
                </div>
            </MainPane>
        </MainArea>
    );
}
