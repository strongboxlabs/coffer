import { useState } from 'react';
import { keepPreviousData, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';

import { fetchAccounts, fetchNetWorthReport, specToQuery } from '@/lib/api';
import { todayInputValue } from '@/lib/dates';
import type { AccountSummary, NetWorthHistory, NetWorthHistoryPoint, RateUnavailable } from '@/lib/types';
import type { ReportSpec, ReportTimeBucket } from '@/types/report';

import { NET_WORTH_REPORT_NAME } from './catalog';
import { describeRange } from './RangePicker';
import { exportFileName } from './reportExport';
import { goneFilterMessage, type SpecNames } from './reportFilters';
import { rangeHasStart, type ReportSearch } from './reportSpec';
import { firstChangeNote, netWorthTableCsv } from './netWorth/netWorthModel';
import { useReportSpec } from './useReportSpec';

export interface NetWorthReport {
    ledgerId: string;
    search: ReportSearch;
    spec: ReportSpec;
    title: string;
    patch: (next: Partial<ReportSpec>) => void;
    /** Today, as the ledger's reader dates it: a point on the end of a range that reaches it is "today". */
    today: string;
    chart: boolean;
    /** Whether the range has a start. A history needs one: the server refuses a range open at its start. */
    hasStart: boolean;
    requestKey: string;
    query: UseQueryResult<NetWorthHistory, Error>;
    result: NetWorthHistory | undefined;
    running: boolean;
    points: NetWorthHistoryPoint[];
    bucket: ReportTimeBucket;
    /** Each missing rate once: a pair and a day. */
    missing: RateUnavailable[];
    /** The points valued at cost where a holding had no price. */
    unpriced: NetWorthHistoryPoint[];
    /** The table's note on its first change, which is against the point before the range; null on a chart. */
    changeNote: string | null;
    names: SpecNames;
    accounts: readonly AccountSummary[] | undefined;
    gone: string | null;
    /** The day whose balances are open, or null. */
    drilled: string | null;
    openDrill: (day: string) => void;
    closeDrill: () => void;
    /** The question on screen, as the Export menu follows it. */
    exportQuestion: string;
    exportTable: { fileName: string; build: () => Promise<string> } | undefined;
}

/**
 * The Net worth report's view model (ADR-0118 D5), for the layout that draws it: assets,
 * liabilities and net worth at the end of each period of the range, and today's figure when the
 * range reaches today, as a table (with each point's change) or as bars like the home tile's.
 *
 * Every figure is the server's (ADR-0109 D8), the first change against the point before the range,
 * which the server sends. A point opens the balances behind it, on that day, read by the code that
 * valued the point (ADR-0118 D4): the open point belongs to the question that drew it, so a change
 * of range, period or accounts closes it; Table or Chart keeps it.
 */
export function useNetWorthReport(): NetWorthReport {
    const { ledgerId, search, spec, title, patch } = useReportSpec('net-worth', NET_WORTH_REPORT_NAME);
    const queryClient = useQueryClient();
    const today = todayInputValue();
    const chart = spec.view === 'chart';

    // A history needs a start: the server refuses a range open at its start, so none is asked.
    const hasStart = rangeHasStart(spec);
    const requestKey = specToQuery(spec);
    const historyQuery = {
        queryKey: ['net-worth-report', ledgerId, requestKey],
        queryFn: () => fetchNetWorthReport(ledgerId, spec),
    };
    const query = useQuery({ ...historyQuery, enabled: hasStart, placeholderData: keepPreviousData });
    // What the account filter names: every account, closed ones included.
    const accountsQuery = useQuery({
        queryKey: ['accounts', ledgerId, { includeInactive: true }],
        queryFn: () => fetchAccounts(ledgerId, { includeInactive: true }),
    });
    const names: SpecNames = { accounts: accountsQuery.data };

    const [drillState, setDrillState] = useState<{ request: string; day: string } | null>(null);
    if (drillState !== null && drillState.request !== requestKey) setDrillState(null);
    const drilled = drillState !== null && drillState.request === requestKey ? drillState.day : null;

    const result = query.data;
    const points = result?.points ?? [];
    const bucket: ReportTimeBucket = spec.bucket;

    return {
        ledgerId,
        search,
        spec,
        title,
        patch,
        today,
        chart,
        hasStart,
        requestKey,
        query,
        result,
        running: hasStart && (query.isPending || query.isPlaceholderData),
        points,
        bucket,
        missing: uniqueRates(points.flatMap((p) =>
            (p.assets === null || p.liabilities === null || p.netWorth === null ? p.rateUnavailable : []))),
        unpriced: points.filter((p) => !p.noHistory && p.unpricedSecurityCount > 0),
        changeNote: result && !chart ? firstChangeNote(result, bucket) : null,
        names,
        accounts: accountsQuery.data,
        gone: goneFilterMessage(spec, names),
        drilled,
        openDrill: (day) => setDrillState({ request: requestKey, day }),
        closeDrill: () => setDrillState(null),
        exportQuestion: requestKey,
        // The table as CSV whichever view is on screen, built from the answer to the question on
        // screen (the read in flight while a changed one runs).
        exportTable: result ? {
            fileName: exportFileName(title, describeRange(spec)),
            build: async () => netWorthTableCsv(await queryClient.ensureQueryData(historyQuery)),
        } : undefined,
    };
}

/** Each missing rate once: a pair and a day. */
function uniqueRates(all: readonly RateUnavailable[]): RateUnavailable[] {
    const seen = new Set<string>();
    return all.filter((m) => {
        const key = `${m.fromCurrency}\u0000${m.toCurrency}\u0000${m.date}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}
