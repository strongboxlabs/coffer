import type { ReportGrouping } from '../../types/report';
import type { AllocationResult, ReturnsResult } from '../types/portfolio';
import { request } from './_request';
import { withToday } from './_today';

/**
 * GET /reports/returns — the ledger's returns over `[from, today]`, ending at the end
 * of the user's today as the register counts it, the instant the overview values
 * investments at. `from` is a local calendar date at 00:00Z, or absent for
 * since-inception.
 */
export function fetchReturns(ledgerId: string, from?: string): Promise<ReturnsResult> {
    const params = new URLSearchParams();
    if (from) params.set('from', from);
    withToday(params);
    return request<ReturnsResult>(
        `/api/ledgers/${encodeURIComponent(ledgerId)}/reports/returns?${params.toString()}`,
    );
}

/**
 * GET /reports/allocation — the portfolio by `grouping` (the report's own name for
 * it: AssetClass, Region, Vehicle, Security or Account), valued at the same instant as
 * {@link fetchReturns}: no as-of is sent, so the server values today (ADR-0118).
 */
export function fetchAllocation(
    ledgerId: string,
    grouping: Extract<ReportGrouping, 'AssetClass' | 'Region' | 'Vehicle' | 'Security' | 'Account'>,
): Promise<AllocationResult> {
    const params = withToday(new URLSearchParams({ grouping }));
    return request<AllocationResult>(
        `/api/ledgers/${encodeURIComponent(ledgerId)}/reports/allocation?${params.toString()}`,
    );
}
