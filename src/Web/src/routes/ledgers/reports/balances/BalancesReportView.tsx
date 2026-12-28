import { useRef } from 'react';
import { Link } from '@tanstack/react-router';

import { ExchangeRatesLink, MissingRateNote } from '@/components/ConversionNote';
import { LedgerConversionNote } from '@/components/LedgerConversionNote';
import { Breadcrumb } from '@/components/ui/Breadcrumb';
import { MainArea, MainPane, TopBar } from '@/components/ui/SidebarLayout';
import { errorMessage } from '@/lib/errorMessage';
import type { ReportGrouping } from '@/types/report';

import { ListError } from '../../structure/StructureStates';
import { AsOfPicker } from '../AsOfPicker';
import { describeSpec, GROUPING_LABELS } from '../describeSpec';
import { ExportMenu } from '../ExportMenu';
import { FiltersPrintLine } from '../FiltersPrintLine';
import { GROUPINGS_BY_KIND } from '../kindSpecs';
import { ReportFilterChips } from '../ReportFilterChips';
import { ReportFilterControls } from '../ReportFilterControls';
import { ReportHeader } from '../ReportHeader';
import { Select } from '../ReportSelect';
import { RunStatus } from '../RunStatus';
import { useBalancesReport } from '../useBalancesReport';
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
    const {
        ledgerId, search, spec, title, patch, today, asOfDay, query, result, running, note, listed, missing, names,
        accounts, gone, exportQuestion, exportTable,
    } = useBalancesReport();
    const filterRef = useRef<HTMLButtonElement>(null);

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
                            <ExportMenu ledgerId={ledgerId} question={exportQuestion} table={exportTable} />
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
                            accounts={accounts}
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
                                missing={missing}
                                ratesLink={<ExchangeRatesLink ledgerId={ledgerId} />}
                            />
                        </>
                    )}
                </div>
            </MainPane>
        </MainArea>
    );
}
