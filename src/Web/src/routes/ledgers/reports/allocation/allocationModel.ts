import type { AllocationResult, AllocationRow } from '@/lib/types/portfolio';
import type { AllocationDrill, AllocationHoldingsResult } from '@/types/report';

import { GROUPING_LABELS } from '../describeSpec';
import { csvOf, csvText, moneyCell, NO_RATE_CELL, percentCell } from '../reportExport';
import { bucketLabel, type AllocationGrouping } from './allocationLabels';

/**
 * The buckets as the chart ranks them and the table lists them: the server's order, by
 * what each is worth in the reporting currency, largest first, then those whose value
 * needs a missing rate (ADR-0114 D9). Never re-sorted here: under Account each bucket's
 * value is its brokerage's own, in its own currency (ADR-0118 D3), so the values cannot be
 * compared with one another.
 */
export function rankedBuckets(result: AllocationResult): AllocationRow[] {
    return [...result.buckets];
}

/** The largest share among the buckets, which a bar's length is measured against; null
 *  when none has one. */
export function largestPercent(rows: readonly AllocationRow[]): number | null {
    let top: number | null = null;
    for (const row of rows) if (row.percent !== null && (top === null || row.percent > top)) top = row.percent;
    return top;
}

/** A bucket's own key on screen: its id where it has one, else its label. */
export function bucketKey(row: AllocationRow): string {
    return row.bucketId ?? `bucket:${row.bucket}`;
}

/**
 * What a bucket's holdings are asked by (ADR-0118 D4): a security or an account by
 * its id, a class, region or vehicle (Unclassified included) by its text.
 */
export function drillOf(row: AllocationRow): AllocationDrill {
    return row.bucketId !== null ? { by: 'id', bucketId: row.bucketId } : { by: 'bucket', bucket: row.bucket };
}

/** Whether any holding is only partly in its bucket: a fund look-through split. */
export function hasPartialHoldings(result: AllocationHoldingsResult): boolean {
    return result.holdings.some((h) => h.share !== null && h.share !== 1);
}

const percentOrNoRate = (p: number | null): string => (p === null ? NO_RATE_CELL : percentCell(p));

/**
 * The allocation's table as CSV: a row per bucket in the table's order with its value
 * and percent, then the total of the securities (brokerage cash is in no bucket, ADR-0118 D7).
 * Each value carries its currency: an account bucket is in its brokerage's own.
 */
export function allocationTableCsv(result: AllocationResult, grouping: AllocationGrouping): string {
    const lines: string[][] = [[csvText(GROUPING_LABELS[grouping]), 'Value', '%', 'Currency']];
    for (const row of rankedBuckets(result)) {
        lines.push([
            csvText(bucketLabel(grouping, row.bucket)),
            moneyCell(row.marketValue, row.currencyCode),
            percentOrNoRate(row.percent),
            row.currencyCode,
        ]);
    }
    lines.push(['Total', moneyCell(result.totalMarketValue, result.currencyCode), percentCell(100), result.currencyCode]);
    return csvOf(lines);
}

/**
 * A bucket's holdings as CSV: each security (and its brokerage, under Account
 * grouping), the part of the position in the bucket, its value and its share of the
 * bucket, then the bucket's total, the server's.
 */
export function allocationHoldingsCsv(result: AllocationHoldingsResult): string {
    const lines: string[][] = [['Security', 'Ticker', 'Account', 'Of position', 'Value', '%', 'Currency']];
    for (const h of result.holdings) {
        lines.push([
            csvText(h.name),
            csvText(h.ticker ?? ''),
            csvText(h.accountName ?? ''),
            h.share === null ? '' : percentCell(h.share * 100),
            moneyCell(h.value, h.currencyCode),
            percentOrNoRate(h.percentOfBucket),
            h.currencyCode,
        ]);
    }
    lines.push(['Total', '', '', '', moneyCell(result.total, result.currencyCode), percentCell(100), result.currencyCode]);
    return csvOf(lines);
}
