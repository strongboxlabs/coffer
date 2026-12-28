import type { AllocationResult } from '../types/portfolio';
import type { NetWorthHistory } from '../types/overview';
import type {
    AllocationDrill,
    AllocationHoldingsResult,
    BalancesResult,
    GainSalesResult,
    GainsDrill,
    GainsResult,
    HoldingsPerformanceResult,
    IncomeDrill,
    InvestmentIncomeLinesResult,
    LoanScheduleResult,
    PinnedReport,
    PortfolioLotsDrill,
    PortfolioLotsResult,
    PortfolioResult,
    ReportDrill,
    ReportGrouping,
    ReportKind,
    ReportLinesResult,
    ReportResult,
    ReportSpec,
    ReturnsSeriesResult,
    SavedReport,
    SavedReportVisibility,
    TransactionsSortBy,
} from '../../types/report';
import { ApiError, request, requestBlob } from './_request';
import { withToday } from './_today';

/**
 * Serialize a spec into the query string its endpoint reads: the summary for the
 * aggregation, the lines for the Transactions report, the returns series for Returns,
 * and each balance, investment and loan report's own endpoint for its kind.
 *
 * EVERY KEY THE QUERY DEPENDS ON IS SENT, defaults included (`bucket=None`,
 * `dateMode=Static`, `windowAlign=false`, `dateBasis=Posted`), so what a request
 * asks never rests on a default the server fills: the server and the SPA once
 * filled an absent key differently, and the same saved report then ran as two
 * different questions. The spec is filled with the one default set before it gets
 * here (`specFromSearch`); a key still absent is sent as the default.
 *
 * A filter with several values repeats its key (`accountIds=a&accountIds=b`). A
 * filter that is off is not sent: an absent filter is no filter, not a default.
 *
 * NEVER SENT: what only the browser reads. `view` and `chartStack` draw the same
 * numbers two ways; on the aggregation `sortBy` and `sortDir` order rows the server
 * already computed. The Transactions report's sort is the server's, so it goes.
 */
export function specToQuery(spec: ReportSpec): string {
    const p = new URLSearchParams();
    if (spec.kind === 'returns') {
        // The returns endpoint's own parameters: an interval (never a day), the
        // accounts (none is the ledger), and whether each is drawn beside the
        // combined line.
        p.set('interval', returnsInterval(spec.bucket));
        appendList(p, 'accountIds', spec.accountIds);
        p.set('showEachAccount', String(spec.showEachAccount === true));
        // The benchmark rides with the spec whatever the view: the Gain view hides the
        // control and keeps the pick (ADR-0114 D1).
        if (spec.benchmark) p.set('benchmark', spec.benchmark);
        appendRange(p, spec);
        return p.toString();
    }

    // The balance, investment and loan reports (ADR-0118): each sends the keys its
    // endpoint reads and nothing else. Every other key of the type is inert there.
    switch (spec.kind) {
        case 'holdings-performance':
            // The Returns window and interval, the accounts and securities it is
            // filtered to, and the benchmark. NEVER which holdings a chart draws: that
            // is the reader's choice in the browser, and every holding's line is returned.
            p.set('interval', returnsInterval(spec.bucket));
            appendList(p, 'accountIds', spec.accountIds);
            appendList(p, 'securityIds', spec.securityIds);
            if (spec.benchmark) p.set('benchmark', spec.benchmark);
            // Shown is the absence of the key; only an unticked box is sent.
            if (spec.showInactive === false) p.set('showInactive', 'false');
            appendRange(p, spec);
            return p.toString();
        case 'net-worth':
            appendRange(p, spec);
            p.set('bucket', spec.bucket);
            appendList(p, 'accountIds', spec.accountIds);
            return p.toString();
        case 'balances':
        case 'allocation':
            p.set('asOf', spec.asOf ?? 'Today');
            p.set('grouping', spec.grouping ?? DEFAULT_GROUPING[spec.kind]);
            appendList(p, 'accountIds', spec.accountIds);
            return p.toString();
        case 'portfolio':
            p.set('asOf', spec.asOf ?? 'Today');
            p.set('grouping', spec.grouping ?? DEFAULT_GROUPING[spec.kind]);
            appendList(p, 'accountIds', spec.accountIds);
            appendList(p, 'securityIds', spec.securityIds);
            return p.toString();
        case 'gains':
            appendRange(p, spec);
            p.set('bucket', spec.bucket);
            p.set('grouping', spec.grouping ?? DEFAULT_GROUPING[spec.kind]);
            appendList(p, 'accountIds', spec.accountIds);
            appendList(p, 'securityIds', spec.securityIds);
            appendList(p, 'taxTreatments', spec.taxTreatments);
            return p.toString();
        case 'investment-income':
            appendRange(p, spec);
            p.set('bucket', spec.bucket);
            p.set('grouping', spec.grouping ?? DEFAULT_GROUPING[spec.kind]);
            appendList(p, 'accountIds', spec.accountIds);
            appendList(p, 'securityIds', spec.securityIds);
            return p.toString();
        case 'loan-schedule':
            // Absent is the ledger's first loan, which the server picks.
            if (spec.loanAccountId) p.set('loanAccountId', spec.loanAccountId);
            return p.toString();
        default:
            break;
    }

    if (spec.kind === 'transactions') {
        // A transaction list has no measure, grouping, period, cut or comparison.
        p.set('kind', 'transactions');
    } else {
        p.set('measure', spec.measure);
        p.set('groupBy', spec.groupBy);
        p.set('bucket', spec.bucket);
    }
    appendRange(p, spec);
    p.set('dateBasis', spec.dateBasis ?? 'Posted');
    appendFilters(p, spec);

    if (spec.kind === 'transactions') {
        // Absent is every kind AND the adjustment lines no kind names, so an
        // absent list is not sent as the three it is not.
        for (const k of spec.kinds ?? []) p.append('kinds', k);
        // `sortBy` holds the aggregation's columns too (a link edited by hand); one
        // the list has no column for is the list's default, never a 400.
        p.set('sortBy', isTransactionsSort(spec.sortBy) ? spec.sortBy : 'Date');
        p.set('sortDir', spec.sortDir ?? 'desc');
        return p.toString();
    }

    p.set('rollup', String(spec.rollup ?? false));
    // No cap is the absence of one: the server has no word for "all".
    if (spec.topN !== undefined) p.set('topN', String(spec.topN));
    // Off is the absence of a comparison, which has no value of its own either.
    if (spec.compare) p.set('compare', spec.compare);
    return p.toString();
}

/**
 * Each grouped report's grouping when its spec names none: the ONE default set
 * (ADR-0118), which the SPA's reader (kindSpecs.ts), the server's and MCP share.
 */
export const DEFAULT_GROUPING = {
    balances: 'Type',
    portfolio: 'Security',
    allocation: 'AssetClass',
    gains: 'Security',
    'investment-income': 'Category',
} as const satisfies Partial<Record<ReportKind, ReportGrouping>>;

/** The kinds whose endpoint reads the Returns window: since inception unless the keys name one. */
function isReturnsWindow(spec: Pick<ReportSpec, 'kind'>): boolean {
    return spec.kind === 'returns' || spec.kind === 'holdings-performance';
}

/** A list key, one value each, in the order picked; an empty list is not sent. */
function appendList(p: URLSearchParams, key: string, values: readonly string[] | undefined): void {
    for (const v of values ?? []) p.append(key, v);
}

/** Whether a sort is one of the Transactions report's columns. */
export function isTransactionsSort(sortBy: ReportSpec['sortBy']): sortBy is TransactionsSortBy {
    return sortBy === 'Date' || sortBy === 'Amount' || sortBy === 'Payee';
}

/**
 * The range. Sliding sends its whole window; static sends the bounds it has, an
 * absent one being open (All time has neither).
 */
function appendRange(p: URLSearchParams, spec: ReportSpec): void {
    if (spec.dateMode === 'Sliding') {
        p.set('dateMode', 'Sliding');
        p.set('windowCount', String(spec.windowCount ?? 12));
        p.set('windowUnit', spec.windowUnit ?? 'Month');
        const aligned = spec.windowAlign ?? true;
        p.set('windowAlign', String(aligned));
        // Returns and Holdings performance have no complete-period window; their
        // endpoints never read one.
        if (!isReturnsWindow(spec)) {
            // Complete periods end where the current one starts, which only an
            // aligned window has: a rolling one is never sent as complete.
            p.set('windowComplete', String(aligned && spec.windowComplete === true));
        }
        return;
    }
    // Returns (and Holdings performance, which reads the same window) reads an absent
    // mode as since inception and sends none, as it always has.
    if (!isReturnsWindow(spec)) p.set('dateMode', 'Static');
    if (spec.from) p.set('from', spec.from);
    if (spec.to) p.set('to', spec.to);
}

/** The filters that are on, each value of a list under its own repeated key. */
function appendFilters(p: URLSearchParams, spec: ReportSpec): void {
    for (const id of spec.accountIds ?? []) p.append('accountIds', id);
    for (const id of spec.categoryIds ?? []) p.append('categoryIds', id);
    for (const name of spec.payees ?? []) p.append('payees', name);
    if (spec.noPayee) p.set('noPayee', 'true');
    for (const id of spec.tagIds ?? []) p.append('tagIds', id);
    if (spec.untagged) p.set('untagged', 'true');
    if (spec.minAmount !== undefined) p.set('minAmount', String(spec.minAmount));
    if (spec.maxAmount !== undefined) p.set('maxAmount', String(spec.maxAmount));
    if (spec.text) p.set('text', spec.text);
    if (spec.cleared) p.set('cleared', spec.cleared);
}

/**
 * Run a report. A GET, so the result is linkable and reloadable. The user's local
 * date rides along, never in the spec a save persists: a sliding window then ends
 * where the register's Scheduled rows begin.
 */
export function fetchReportSummary(
    ledgerId: string,
    spec: ReportSpec,
): Promise<ReportResult> {
    const query = withToday(new URLSearchParams(specToQuery(spec)));
    return request<ReportResult>(
        `/api/ledgers/${encodeURIComponent(ledgerId)}/reports/summary?${query.toString()}`,
    );
}

/** A page of lines holds at most this many (ADR-0117 D1); "Load more" reads the next. */
export const REPORT_LINES_PAGE = 100;

/**
 * The lines' question: the spec as the summary or the Transactions report reads it,
 * and, for a drill-down, which figure. The figure is named by the group's one
 * parameter, its period and its window; the server builds every exclusion from
 * them (what Other holds, a rolled-up parent's subtree), never the browser. No
 * group parameter is the Total row: every posting the report counts. The current
 * window and a whole range are the absence of `drillWindow` and `drillPeriod`.
 */
export function reportLinesQuery(spec: ReportSpec, drill: ReportDrill | null): URLSearchParams {
    const p = new URLSearchParams(specToQuery(spec));
    if (drill === null) return p;
    const g = drill.group;
    switch (g.by) {
        case 'group': p.set('drillGroupId', g.groupId); break;
        case 'payee': p.set('drillPayee', g.payee); break;
        case 'noPayee': p.set('drillNoPayee', 'true'); break;
        case 'untagged': p.set('drillUntagged', 'true'); break;
        case 'kind': p.set('drillKind', g.kind); break;
        case 'rest': p.set('drillRest', 'true'); break;
        case 'total': break;
    }
    if (drill.period !== null) p.set('drillPeriod', drill.period);
    if (drill.window === 'previous') p.set('drillWindow', 'previous');
    return p;
}

/**
 * One page of lines: a drill-down's (`drill` set, the spec the request that drew
 * the figure) or the Transactions report's (`drill` null, a `transactions` spec).
 * The user's today rides along, as with the summary, so a sliding window ends
 * where the register's Scheduled rows begin.
 */
export function fetchReportLines(
    ledgerId: string,
    spec: ReportSpec,
    drill: ReportDrill | null,
    offset: number,
    limit: number = REPORT_LINES_PAGE,
): Promise<ReportLinesResult> {
    const query = withToday(reportLinesQuery(spec, drill));
    query.set('offset', String(offset));
    query.set('limit', String(limit));
    return request<ReportLinesResult>(
        `/api/ledgers/${encodeURIComponent(ledgerId)}/reports/lines?${query.toString()}`,
    );
}

/**
 * Every line of the same question as a CSV file the server builds, not one page:
 * memo and tags as the register shows them, which only the server reads. Fetched
 * through the app's request path, so a refusal is an error the page can say;
 * the caller saves the blob (lib/download). `filename` names it in the server's
 * Content-Disposition too.
 */
export function fetchReportLinesCsv(
    ledgerId: string,
    spec: ReportSpec,
    drill: ReportDrill | null,
    filename: string,
): Promise<Blob> {
    const query = withToday(reportLinesQuery(spec, drill));
    query.set('filename', filename);
    return requestBlob(
        `/api/ledgers/${encodeURIComponent(ledgerId)}/reports/lines.csv?${query.toString()}`,
    );
}

/** A returns interval from the spec's bucket. The report has no day and no "none": anything else is a month. */
function returnsInterval(bucket: ReportSpec['bucket']): 'month' | 'quarter' | 'year' {
    return bucket === 'Quarter' ? 'quarter' : bucket === 'Year' ? 'year' : 'month';
}

/**
 * Run the Returns report: a GET like the summary, with the user's today beside it.
 * A `benchmark` that is not a symbol's shape is 400; a well-formed symbol the ledger
 * no longer holds is answered, with `benchmark_not_in_ledger` (ADR-0114 D1).
 */
export function fetchReturnsSeries(
    ledgerId: string,
    spec: ReportSpec,
): Promise<ReturnsSeriesResult> {
    const query = withToday(new URLSearchParams(specToQuery(spec)));
    return request<ReturnsSeriesResult>(
        `/api/ledgers/${encodeURIComponent(ledgerId)}/reports/returns-series?${query.toString()}`,
    );
}

/**
 * Run the Holdings performance report: a GET like the Returns series, with the user's
 * today beside it. The answer holds every holding's line; which are drawn is the
 * browser's. A `benchmark` that is not a symbol's shape is 400; a well-formed symbol the
 * ledger no longer holds is answered, with `benchmark_not_in_ledger` (ADR-0114 D1).
 */
export function fetchHoldingsPerformance(
    ledgerId: string,
    spec: ReportSpec,
): Promise<HoldingsPerformanceResult> {
    const query = withToday(new URLSearchParams(specToQuery(spec)));
    return request<HoldingsPerformanceResult>(
        `/api/ledgers/${encodeURIComponent(ledgerId)}/reports/holdings-performance?${query.toString()}`,
    );
}

// --- The balance, investment and loan reports (ADR-0118) ---------------------------
// Each a GET of its kind's spec (specToQuery) with the user's today beside it, so a
// range ends where the register's Scheduled rows begin and an as-of preset resolves
// on the user's calendar. A drill's question is the report's, plus the figure's own
// parameters; its total is the server's, computed by the code that drew the figure.

const reportsBase = (ledgerId: string) => `/api/ledgers/${encodeURIComponent(ledgerId)}/reports`;

/** The spec's query with the user's today. */
function kindQuery(spec: ReportSpec): URLSearchParams {
    return withToday(new URLSearchParams(specToQuery(spec)));
}

/** Net worth over a range: assets, liabilities, net worth and change at each period end. */
export function fetchNetWorthReport(ledgerId: string, spec: ReportSpec): Promise<NetWorthHistory> {
    return request<NetWorthHistory>(`${reportsBase(ledgerId)}/net-worth-history?${kindQuery(spec).toString()}`);
}

/** Every account's balance on the as-of day, grouped. A `balances` spec. */
export function fetchBalances(ledgerId: string, spec: ReportSpec): Promise<BalancesResult> {
    return request<BalancesResult>(`${reportsBase(ledgerId)}/balances?${kindQuery(spec).toString()}`);
}

/** What was held on the as-of day. A `portfolio` spec. */
export function fetchPortfolio(ledgerId: string, spec: ReportSpec): Promise<PortfolioResult> {
    return request<PortfolioResult>(`${reportsBase(ledgerId)}/portfolio?${kindQuery(spec).toString()}`);
}

/** A portfolio row's lots: the security, in one brokerage or every chosen one. */
export function fetchPortfolioLots(
    ledgerId: string,
    spec: ReportSpec,
    drill: PortfolioLotsDrill,
): Promise<PortfolioLotsResult> {
    const q = kindQuery(spec);
    q.set('securityId', drill.securityId);
    if (drill.accountId !== null) q.set('accountId', drill.accountId);
    return request<PortfolioLotsResult>(`${reportsBase(ledgerId)}/portfolio/lots?${q.toString()}`);
}

/** The allocation on the as-of day. An `allocation` spec. */
export function fetchAllocationReport(ledgerId: string, spec: ReportSpec): Promise<AllocationResult> {
    return request<AllocationResult>(`${reportsBase(ledgerId)}/allocation?${kindQuery(spec).toString()}`);
}

/** An allocation row's holdings, the row named by its label or its id. */
export function fetchAllocationHoldings(
    ledgerId: string,
    spec: ReportSpec,
    drill: AllocationDrill,
): Promise<AllocationHoldingsResult> {
    const q = kindQuery(spec);
    if (drill.by === 'bucket') q.set('bucket', drill.bucket);
    else q.set('bucketId', drill.bucketId);
    return request<AllocationHoldingsResult>(`${reportsBase(ledgerId)}/allocation/holdings?${q.toString()}`);
}

/** Realized gains over a range, grouped. A `gains` spec. */
export function fetchGains(ledgerId: string, spec: ReportSpec): Promise<GainsResult> {
    return request<GainsResult>(`${reportsBase(ledgerId)}/gains?${kindQuery(spec).toString()}`);
}

/** The drill's own parameters on a gains question: a group, a treatment or none (Total), and a period. */
export function gainsDrillQuery(spec: ReportSpec, drill: GainsDrill): URLSearchParams {
    const q = kindQuery(spec);
    const g = drill.group;
    if (g.by === 'group') q.set('drillGroupId', g.groupId);
    else if (g.by === 'treatment') q.set('drillGroupKey', g.treatment);
    if (drill.period !== null) q.set('drillPeriod', drill.period);
    return q;
}

/** One page of a gains figure's sales, each with its lots and term, newest first. */
export function fetchGainSales(
    ledgerId: string,
    spec: ReportSpec,
    drill: GainsDrill,
    offset = 0,
    limit: number = REPORT_LINES_PAGE,
): Promise<GainSalesResult> {
    const q = gainsDrillQuery(spec, drill);
    q.set('offset', String(offset));
    q.set('limit', String(limit));
    return request<GainSalesResult>(`${reportsBase(ledgerId)}/gains/sales?${q.toString()}`);
}

/** Every sale of a gains figure, page after page, as one result: what its file lists. */
export async function fetchAllGainSales(ledgerId: string, spec: ReportSpec, drill: GainsDrill): Promise<GainSalesResult> {
    let page = await fetchGainSales(ledgerId, spec, drill, 0);
    const sales = [...page.sales];
    while (page.hasMore && page.sales.length > 0) {
        page = await fetchGainSales(ledgerId, spec, drill, page.offset + page.sales.length);
        sales.push(...page.sales);
    }
    return { ...page, sales, offset: 0, limit: sales.length, hasMore: false };
}

/** Investment income over a range, in the summary's own shape. An `investment-income` spec. */
export function fetchInvestmentIncome(ledgerId: string, spec: ReportSpec): Promise<ReportResult> {
    return request<ReportResult>(`${reportsBase(ledgerId)}/investment-income?${kindQuery(spec).toString()}`);
}

/** The drill's own parameters on an income question; null asks for every income line. */
export function incomeDrillQuery(spec: ReportSpec, drill: IncomeDrill | null): URLSearchParams {
    const q = kindQuery(spec);
    if (drill === null) return q;
    const g = drill.group;
    if (g.by === 'group') q.set('drillGroupId', g.groupId);
    else if (g.by === 'noGroup') q.set('drillNoGroup', 'true');
    if (drill.period !== null) q.set('drillPeriod', drill.period);
    return q;
}

/** One page of an income figure's lines (or every income line, `drill` null), newest first. */
export function fetchInvestmentIncomeLines(
    ledgerId: string,
    spec: ReportSpec,
    drill: IncomeDrill | null,
    offset: number,
    limit: number = REPORT_LINES_PAGE,
): Promise<InvestmentIncomeLinesResult> {
    const q = incomeDrillQuery(spec, drill);
    q.set('offset', String(offset));
    q.set('limit', String(limit));
    return request<InvestmentIncomeLinesResult>(`${reportsBase(ledgerId)}/investment-income/lines?${q.toString()}`);
}

/**
 * Every line of an income figure (or of the report, `drill` null: its "Transactions as
 * CSV") as the file the server builds. `filename` names it in Content-Disposition too.
 */
export function fetchInvestmentIncomeLinesCsv(
    ledgerId: string,
    spec: ReportSpec,
    drill: IncomeDrill | null,
    filename: string,
): Promise<Blob> {
    const q = incomeDrillQuery(spec, drill);
    q.set('filename', filename);
    return requestBlob(`${reportsBase(ledgerId)}/investment-income/lines.csv?${q.toString()}`);
}

/** A loan's payments still to come. A `loan-schedule` spec; a state other than ok has no rows. */
export function fetchLoanSchedule(ledgerId: string, spec: ReportSpec): Promise<LoanScheduleResult> {
    return request<LoanScheduleResult>(`${reportsBase(ledgerId)}/loan-schedule?${kindQuery(spec).toString()}`);
}

const savedBase = (ledgerId: string) =>
    `/api/ledgers/${encodeURIComponent(ledgerId)}/reports/saved`;

/** Every memorized report the acting user can see — their own, plus shared. */
export function fetchSavedReports(ledgerId: string): Promise<SavedReport[]> {
    return request<SavedReport[]>(savedBase(ledgerId));
}

/** The business-rule code of a save refused for a name its owner already uses (ADR-0104 D3). */
export const SAVED_REPORT_NAME_TAKEN = 'saved-report-name-taken';

/**
 * A save refused because its owner already has a report of that name (422
 * `saved-report-name-taken`). Names are unique per owner, so another member's
 * report of the same name is no clash. The dialog says it under the Name field,
 * where the thing to change is, in the server's words; `takenName` is the name
 * that was refused, so a form can tell whether the field still holds it.
 */
export class ReportNameTakenError extends ApiError {
    readonly takenName: string;

    constructor(takenName: string, detail: string) {
        super(422, detail, SAVED_REPORT_NAME_TAKEN);
        this.name = 'ReportNameTakenError';
        this.takenName = takenName;
    }
}

/**
 * A create or patch, with the one refusal a name can earn read as its own error,
 * by its code: another refusal with the same status is no clash of names.
 */
async function nameTakenAs(name: string | undefined, write: Promise<SavedReport>): Promise<SavedReport> {
    try {
        return await write;
    } catch (e) {
        if (e instanceof ApiError && e.code === SAVED_REPORT_NAME_TAKEN && name !== undefined) {
            throw new ReportNameTakenError(name, e.detail);
        }
        throw e;
    }
}

/**
 * Save a new report. `description` is the owner's words on what it is for, up to
 * 500 characters; absent or null is none.
 */
export function createSavedReport(
    ledgerId: string,
    name: string,
    spec: ReportSpec,
    visibility: SavedReportVisibility = 'private',
    description: string | null = null,
): Promise<SavedReport> {
    return nameTakenAs(name, request<SavedReport>(savedBase(ledgerId), {
        method: 'POST',
        body: { name, spec, visibility, description },
    }));
}

/**
 * Patch a saved report. Omitted fields are left alone server-side, which is
 * what lets a rename and a re-share be separate acts without either resending
 * the spec. A `description` of null clears it.
 *
 * A spec whose `benchmark` is neither absent, null nor a symbol's shape is refused
 * with 400 on create and patch alike; it is not checked against the ledger's list.
 * A name the owner already uses is refused with ReportNameTakenError.
 */
export function patchSavedReport(
    ledgerId: string,
    reportId: string,
    patch: { name?: string; spec?: ReportSpec; visibility?: SavedReportVisibility; description?: string | null },
): Promise<SavedReport> {
    return nameTakenAs(patch.name, request<SavedReport>(`${savedBase(ledgerId)}/${encodeURIComponent(reportId)}`, {
        method: 'PATCH',
        body: patch,
    }));
}

export function deleteSavedReport(ledgerId: string, reportId: string): Promise<void> {
    return request<void>(`${savedBase(ledgerId)}/${encodeURIComponent(reportId)}`, {
        method: 'DELETE',
    });
}

const pinsBase = (ledgerId: string) =>
    `/api/ledgers/${encodeURIComponent(ledgerId)}/reports/pins`;

/** The acting user's own rail for this ledger. Pins are never shared. */
export function fetchReportPins(ledgerId: string): Promise<PinnedReport[]> {
    return request<PinnedReport[]>(pinsBase(ledgerId));
}

// All four are idempotent, like the toggles that call them. Saved and catalog
// pins take separate routes because a catalog key is a slug and a saved report
// is a GUID — one path would have to guess which it had.

export function pinSavedReport(ledgerId: string, reportId: string): Promise<void> {
    return request<void>(`${pinsBase(ledgerId)}/saved/${encodeURIComponent(reportId)}`, {
        method: 'PUT',
    });
}

export function unpinSavedReport(ledgerId: string, reportId: string): Promise<void> {
    return request<void>(`${pinsBase(ledgerId)}/saved/${encodeURIComponent(reportId)}`, {
        method: 'DELETE',
    });
}

export function pinCatalogReport(ledgerId: string, catalogKey: string): Promise<void> {
    return request<void>(`${pinsBase(ledgerId)}/catalog/${encodeURIComponent(catalogKey)}`, {
        method: 'PUT',
    });
}

export function unpinCatalogReport(ledgerId: string, catalogKey: string): Promise<void> {
    return request<void>(`${pinsBase(ledgerId)}/catalog/${encodeURIComponent(catalogKey)}`, {
        method: 'DELETE',
    });
}

/**
 * Put the acting user's pins in a new order. The body is the WHOLE list, every pin
 * the user has on this ledger in the order wanted, each named by the one id it has;
 * a list that is not exactly their pins (one pinned or unpinned elsewhere since it
 * was read) is refused with 422 `report-pins-order-stale`, whose detail says so, and
 * nothing moves.
 */
export function reorderPins(ledgerId: string, pins: readonly PinnedReport[]): Promise<void> {
    return request<void>(`${pinsBase(ledgerId)}/order`, {
        method: 'PUT',
        body: {
            pins: pins.map((p) => (p.savedReportId !== null
                ? { savedReportId: p.savedReportId }
                : { catalogKey: p.catalogKey })),
        },
    });
}
