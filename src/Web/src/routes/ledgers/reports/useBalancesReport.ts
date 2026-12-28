import { keepPreviousData, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';

import { fetchAccounts, fetchBalances, specToQuery } from '@/lib/api';
import { todayInputValue } from '@/lib/dates';
import type { AccountSummary, RateUnavailable } from '@/lib/types';
import type { BalancesResult, ReportSpec } from '@/types/report';

import { resolveAsOf } from './asOf';
import { BALANCES_REPORT_NAME } from './catalog';
import { balancesTableCsv, excludedTotalsNote, missingRatesOf } from './balances/balancesModel';
import { exportFileName } from './reportExport';
import { goneFilterMessage, type SpecNames } from './reportFilters';
import type { ReportSearch } from './reportSpec';
import { useReportSpec } from './useReportSpec';

export interface BalancesReport {
    ledgerId: string;
    search: ReportSearch;
    spec: ReportSpec;
    title: string;
    patch: (next: Partial<ReportSpec>) => void;
    today: string;
    /** The as-of day the spec means: a preset moves with the calendar, a fixed day is itself. */
    asOfDay: string;
    query: UseQueryResult<BalancesResult, Error>;
    result: BalancesResult | undefined;
    running: boolean;
    /** The note on accounts net worth leaves out, whose group subtotals count them. */
    note: string | null;
    /** Whether any account held a balance on the day. */
    listed: boolean;
    /** Every missing rate the figures needed, once each. */
    missing: RateUnavailable[];
    names: SpecNames;
    accounts: readonly AccountSummary[] | undefined;
    gone: string | null;
    /** The question on screen, as the Export menu follows it. */
    exportQuestion: string;
    exportTable: { fileName: string; build: () => Promise<string> } | undefined;
}

/**
 * The Account balances report's view model (ADR-0118 D5), for the layout that draws it: every
 * account's balance on the as-of day, under its type (or its folder) with the group's subtotal, net
 * worth last.
 *
 * As of is a preset that moves with the calendar (Today, the end of last month, last quarter or
 * last year) or a fixed day; the server resolves a preset when the report runs. An account net
 * worth leaves out is listed and marked: its group's subtotal counts it, as the sidebar's does, so
 * the note says what the group totals add up to. Every figure is the server's.
 */
export function useBalancesReport(): BalancesReport {
    const { ledgerId, search, spec, title, patch } = useReportSpec('balances', BALANCES_REPORT_NAME);
    const queryClient = useQueryClient();
    const today = todayInputValue();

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

    const result = query.data;
    const asOfDay = resolveAsOf(spec.asOf, today);

    return {
        ledgerId,
        search,
        spec,
        title,
        patch,
        today,
        asOfDay,
        query,
        result,
        running: query.isPending || query.isPlaceholderData,
        note: result ? excludedTotalsNote(result) : null,
        listed: result?.groups.some((g) => g.accounts.length > 0) ?? false,
        missing: result ? missingRatesOf(result) : [],
        names,
        accounts: accountsQuery.data,
        gone: goneFilterMessage(spec, names),
        exportQuestion: specToQuery(spec),
        // The table as CSV, built from the answer to the question on screen (the read in flight
        // while a changed one runs).
        exportTable: result ? {
            fileName: exportFileName(title, asOfDay),
            build: async () => balancesTableCsv(await queryClient.ensureQueryData(balancesQuery)),
        } : undefined,
    };
}
