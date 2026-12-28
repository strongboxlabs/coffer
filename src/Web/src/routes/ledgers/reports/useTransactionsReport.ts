import { useMemo } from 'react';
import { keepPreviousData, useInfiniteQuery, useQuery, type InfiniteData, type UseInfiniteQueryResult } from '@tanstack/react-query';

import { fetchAccounts, fetchReportLines, fetchTags, isTransactionsSort, reportLinesQuery, specToQuery } from '@/lib/api';
import { buildAccountNameMap, buildAccountPathMap } from '@/lib/accountPath';
import { systemCategoryIds } from '@/lib/categoryChip';
import { useLedgerRole } from '@/lib/useLedgerRole';
import type { AccountSummary } from '@/lib/types';
import type { ReportLine, ReportLinesResult, ReportSortDir, ReportSpec, TransactionsSortBy } from '@/types/report';

import { AGGREGATION_REPORT_NAME, TRANSACTIONS_REPORT_NAME } from './catalog';
import { describeRange } from './RangePicker';
import { exportFileName } from './reportExport';
import { amountCurrencyOf, goneFilterMessage, ledgerHasSeveralCurrencies, type SpecNames } from './reportFilters';
import type { ReportSearch } from './reportSpec';
import { transactionsTotals, transferPairs, type TransactionsTotals } from './transactionsTotalsModel';
import { useReportSpec } from './useReportSpec';

export interface TransactionsReport {
    ledgerId: string;
    search: ReportSearch;
    spec: ReportSpec;
    title: string;
    patch: (next: Partial<ReportSpec>) => void;
    /** The report this one was opened from (a drill's "Open as Transactions report"), for "Back to". */
    back: ReportSearch['back'];
    /** That report's name, or null when there is none. */
    backName: string | null;
    linesQuery: UseInfiniteQueryResult<InfiniteData<ReportLinesResult, unknown>, Error>;
    /** The first page: it carries the totals and the count of every line in range. */
    first: ReportLinesResult | undefined;
    lines: ReportLine[];
    /** The range's totals, from the first page, as data. */
    totals: TransactionsTotals | null;
    /** Where each line sits in a transfer's pair, line for line. */
    pairs: ('first' | 'second' | null)[];
    running: boolean;
    sortBy: TransactionsSortBy;
    sortDir: ReportSortDir;
    names: SpecNames;
    /** Every account and category, closed ones included; undefined until read. */
    accounts: readonly AccountSummary[] | undefined;
    severalCurrencies: boolean;
    gone: string | null;
    paths: ReadonlyMap<string, string> | undefined;
    ownNames: ReadonlyMap<string, string> | undefined;
    systemIds: ReadonlySet<string>;
    /** The question on screen, as the Export menu follows it. */
    exportQuestion: string;
    /** The lines behind the report as the server writes them, with the count once read. */
    exportTransactions: { fileName: string; spec: ReportSpec; count: number | undefined };
}

/**
 * The Transactions report's view model (ADR-0117 D5), for the layout that draws it: every
 * transaction in a range, filtered and sorted, with the range's totals above it, ready to export.
 * Saved, pinned and shared like any report; never a chart (ADR-0104 D4).
 *
 * ONE LINE PER ACCOUNT A TRANSACTION TOUCHES. A line is a real account's, as its register shows it,
 * so a transfer between two of the ledger's accounts is two lines, drawn as a pair when they sit
 * together. THE TOTALS ARE THE SERVER'S, over every line in range and not just the page shown,
 * converted into the reporting currency (ADR-0109 D8, ADR-0114 D7); when a rate is missing they are
 * withheld and the note says which.
 */
export function useTransactionsReport(): TransactionsReport {
    const { ledgerId, search, spec, title, patch } = useReportSpec('transactions', TRANSACTIONS_REPORT_NAME);
    const back = search.back;
    const backName = back ? back.name ?? AGGREGATION_REPORT_NAME : null;

    const requestKey = specToQuery(spec);
    const linesQuery = useInfiniteQuery({
        queryKey: ['report-lines', ledgerId, requestKey],
        initialPageParam: 0,
        queryFn: ({ pageParam }) => fetchReportLines(ledgerId, spec, null, pageParam),
        getNextPageParam: (last) => (last.hasMore ? last.offset + last.limit : undefined),
        // A changed control keeps the bar where it is while the body says Running.
        placeholderData: keepPreviousData,
    });
    const first = linesQuery.data?.pages[0];
    const lines = useMemo(() => linesQuery.data?.pages.flatMap((p) => p.lines) ?? [], [linesQuery.data]);

    // What names the filters, as the aggregation view reads them.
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
    const paths = useMemo(() => (accountsQuery.data ? buildAccountPathMap(accountsQuery.data) : undefined), [accountsQuery.data]);
    const ownNames = useMemo(() => (accountsQuery.data ? buildAccountNameMap(accountsQuery.data) : undefined), [accountsQuery.data]);
    const systemIds = useMemo(() => systemCategoryIds(accountsQuery.data), [accountsQuery.data]);

    const running = linesQuery.isPending || linesQuery.isPlaceholderData;

    return {
        ledgerId,
        search,
        spec,
        title,
        patch,
        back,
        backName,
        linesQuery,
        first,
        lines,
        totals: first === undefined ? null : transactionsTotals(first),
        pairs: transferPairs(lines),
        running,
        sortBy: isTransactionsSort(spec.sortBy) ? spec.sortBy : 'Date',
        sortDir: spec.sortDir ?? 'desc',
        names,
        accounts: accountsQuery.data,
        severalCurrencies: ledgerHasSeveralCurrencies(reporting, accountsQuery.data),
        gone: goneFilterMessage(spec, names),
        paths,
        ownNames,
        systemIds,
        exportQuestion: reportLinesQuery(spec, null).toString(),
        exportTransactions: {
            fileName: exportFileName(title, describeRange(spec), 'transactions'),
            spec,
            count: running ? undefined : first?.count,
        },
    };
}
