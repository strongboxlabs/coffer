import type { RateUnavailable } from '@/lib/types';
import type { ReportGroupTotal, ReportRow } from '@/types/report';

import { groupKey } from './chartSeries';

/**
 * Report fixtures for tests: group totals as the summary endpoint sends them. Every
 * name and figure a test builds with these is invented.
 */

/** A group total, comparison off: every figure beside the amount null unless given. */
export function groupTotal(
    over: Partial<ReportGroupTotal> & Pick<ReportGroupTotal, 'groupId' | 'groupName' | 'amount'>,
): ReportGroupTotal {
    return {
        groupPath: [over.groupName], currencyCode: 'USD',
        average: null, percent: null, previous: null, change: null, changePercent: null,
        ...over,
    };
}

/**
 * One total per group over its cells, for a fixture whose cells are exact, so the
 * server's own total of them is their sum, and whose totals are not what the test is
 * about. A cell that needs a missing rate makes its group's total null, naming it. A
 * test of the totals themselves writes them out with `groupTotal`.
 */
export function groupTotalsOf(cells: readonly ReportRow[]): ReportGroupTotal[] {
    const out = new Map<string, ReportGroupTotal>();
    for (const c of cells) {
        if (c.isDirect === true) continue;
        const key = groupKey(c.groupId, c.groupName, c.noPayee);
        const t = out.get(key) ?? groupTotal({
            groupId: c.groupId, groupName: c.groupName, groupPath: c.groupPath, amount: 0, currencyCode: c.currencyCode,
            ...(c.noPayee ? { noPayee: true } : {}), ...(c.kind ? { kind: c.kind } : {}),
        });
        const missing: RateUnavailable[] = [...(t.rateUnavailable ?? []), ...(c.rateUnavailable ?? [])];
        out.set(key, {
            ...t,
            amount: t.amount === null || c.amount === null ? null : t.amount + c.amount,
            ...(missing.length > 0 ? { rateUnavailable: missing } : {}),
        });
    }
    return [...out.values()];
}
