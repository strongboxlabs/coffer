// Reports (FU-008, ADR-0104). Mirrors the API's ReportSpec / ReportResult and
// the saved_reports row.
//
// Every summary figure that combines accounts is in the ledger's reporting currency
// (the result's `currencyCode`), each posting converted at its own date's rate
// (ADR-0114 D7): the total, the period totals, the rest, and every row and group total
// but an account's. A row or group total grouped by account is that account's own
// figure, in its own currency, unconverted; every row and group total names its
// currency in its own `currencyCode`. A converted figure that needs a missing rate is
// null, and the row or total that carries it names each missing pair and day in
// `rateUnavailable`, which is absent when nothing is missing (ADR-0114 D9).

import type { RateUnavailable } from '@/lib/types/conversion';
import type { NetWorthExcludedAccount } from '@/lib/types/overview';
import type { ReturnsResult } from '@/lib/types/portfolio';

/** Spending, Income, or Net (income − spending). */
export type ReportMeasure = 'Spending' | 'Income' | 'Net';

/** `None` collapses the time axis to a single total per group. */
export type ReportTimeBucket = 'None' | 'Day' | 'Month' | 'Quarter' | 'Year';

export type ReportGroupBy = 'Category' | 'Account' | 'Payee' | 'Tag' | 'CategoryKind';

/**
 * `Sliding` resolves against the moment the report RUNS, server-side.
 * "Last 12 months" means the last twelve from today; a fixed range that was
 * once correct returns a progressively staler answer while looking like it
 * worked (ADR-0104 D5).
 */
export type ReportDateMode = 'Static' | 'Sliding';

export type ReportWindowUnit = 'Day' | 'Month' | 'Quarter' | 'Year';

/**
 * Which date places a posting in the range and in a period, and whose day's rate
 * converts it. `Tax` is the implied tax date: the one entered on the transaction,
 * else its posted day (ADR-0116).
 */
export type ReportDateBasis = 'Posted' | 'Tax';

/**
 * The window an aggregation is compared with. Absent is off. `PreviousPeriod` is a
 * window of the same length straight before (for a to-date window, the same span of
 * the previous period); `PreviousYear` is the same bounds one calendar year back.
 */
export type ReportCompare = 'PreviousPeriod' | 'PreviousYear';

/**
 * The paying account's leg status. Reconciling and pending count as not cleared; a
 * posting between two categories has no status, so either value leaves it out.
 */
export type ReportCleared = 'Cleared' | 'NotCleared';

/** The aggregation table's sortable columns. Client-only: never sent to the summary. */
export type ReportSortBy = 'Group' | 'Total' | 'Average' | 'Percent' | 'Change';

/** The Transactions report's sort, which the lines endpoint applies. */
export type TransactionsSortBy = 'Date' | 'Amount' | 'Payee';

export type ReportSortDir = 'asc' | 'desc';

/**
 * A Transactions report line's kind, as its Kinds filter names it: the category on
 * the other side is an expense or an income one, or the other side is a real
 * account (a transfer).
 */
export type ReportTransactionKind = 'Expense' | 'Income' | 'Transfer';

/**
 * Everything that defines a report. Sent to the API as a query string and
 * stored verbatim on a saved report, so the two can never disagree about what
 * a report is.
 *
 * An absent key reads as the ONE default set every reader shares (the SPA's
 * `specFromSearch`, the server's spec readers, MCP): see `specFromSearch`.
 */
export interface ReportSpec {
    measure: ReportMeasure;
    groupBy: ReportGroupBy;
    bucket: ReportTimeBucket;
    dateMode: ReportDateMode;
    /** Required when `dateMode` is `Sliding`. */
    windowCount?: number;
    windowUnit?: ReportWindowUnit;
    /**
     * Snap a sliding window's start to a period boundary. On, "12 months" is
     * twelve WHOLE months; off, it is exactly twelve months back from this
     * instant, which draws thirteen columns with two partial ones.
     */
    windowAlign?: boolean;
    /**
     * Sliding and aligned only: the window ends where the CURRENT period starts, so
     * it holds whole past periods ("Last month", "Last quarter", "Last year").
     */
    windowComplete?: boolean;
    /** Only when `dateMode` is `Static`. ISO-8601. */
    from?: string;
    to?: string;
    /** Posted by default. Drives the range, the period key and the conversion day. */
    dateBasis?: ReportDateBasis;
    /** The aggregation only. Absent is off. */
    compare?: ReportCompare;
    // FILTERS (ADR-0104). Within one filter any value matches; across filters every
    // one must hold. Absent, or empty, is no filter.
    /** The real account the money moved in. Closed accounts are allowed (ADR-0085). */
    accountIds?: string[];
    /** Categories, each with its whole subtree (the server expands it). */
    categoryIds?: string[];
    /** Exact payee names, case-sensitive, as grouping by payee keys them. */
    payees?: string[];
    /** Also match a transaction with no payee; with `payees`, either matches. */
    noPayee?: boolean;
    /** Tags in play, from the paying account's perspective (ADR-0108 D2). */
    tagIds?: string[];
    /** Also match a posting with no tag in play; with `tagIds`, either matches. */
    untagged?: boolean;
    /** The size (absolute value) of the counted amount, in the posting's own currency. */
    minAmount?: number;
    maxAmount?: number;
    /** Case-insensitive substring over payee, memo, check number, category and tag names. */
    text?: string;
    cleared?: ReportCleared;
    rollup?: boolean;
    topN?: number;
    /**
     * The sort. On the aggregation it is CLIENT-ONLY (the table sorts the server's
     * figures, and `specToQuery` never sends it) and saved with the report; on the
     * Transactions report the lines endpoint applies it (Date, newest first, absent).
     */
    sortBy?: ReportSortBy | TransactionsSortBy;
    sortDir?: ReportSortDir;
    /** Transactions report only: which kinds of line. Absent is all three, and Adjustment lines. */
    kinds?: ReportTransactionKind[];
    /**
     * Table or Chart (ADR-0104 D4): "the toggle state is part of what a save
     * records", so it lives on the SPEC and not in component state.
     *
     * CLIENT-ONLY. `specToQuery` does not send it, because the server computes
     * the same numbers either way and a view preference is not a query
     * parameter. It survives a save because a saved report stores the spec as
     * jsonb, so no migration and no server change — an older saved row simply
     * has no `view` and reads as the table it was written as.
     */
    view?: ReportViewMode;
    /**
     * Stacked or grouped, on the time-series shape only (ADR-0104 D4/D6).
     *
     * The one place a real choice exists, so the one place with a control.
     * Stacked answers "what did this period cost, and of what"; grouped
     * answers "how did this series move across periods". Saved with the spec
     * like {@link view}, and client-only for the same reason — the server
     * computes the same numbers either way.
     */
    chartStack?: ReportChartStack;
    /**
     * Which report this spec belongs to. ABSENT means the transaction
     * aggregation, so every row saved before a second report existed keeps
     * reading as it was written; only a different report carries a marker.
     * On a `returns` or `holdings-performance` spec `measure` and `groupBy` are inert placeholders (the
     * type needs them), and `bucket` is the interval: Month, Quarter or Year.
     * On a `transactions` spec `measure`, `groupBy`, `bucket`, `rollup`, `topN`
     * and `compare` are inert.
     */
    kind?: ReportKind;
    /** Returns only: the chart's measure, the index or the gain. Client-only, like {@link view}. */
    returnsShow?: ReturnsShow;
    /**
     * Returns only: draw one line per account beside the combined one (the ledger's, or
     * the chosen accounts' together). Absent is off. Replaces the one-account
     * `accountId` and `includeAccounts`, which a stored spec or an old link may still
     * carry and every reader maps (ADR-0118).
     */
    showEachAccount?: boolean;
    /**
     * Account balances, Portfolio and Asset allocation: the day the report values. A
     * preset (`Today`, `EndOfLastMonth`, …) is resolved when the report runs, so a saved
     * report moves with the calendar; a `yyyy-MM-dd` day is fixed (ADR-0104 D5). Absent
     * is `Today`. Never after today.
     */
    asOf?: ReportAsOf;
    /**
     * The new reports' own axis, a key of its own beside the aggregation's `groupBy`:
     * each kind offers its own values (kindSpecs.ts `GROUPINGS_BY_KIND`).
     */
    grouping?: ReportGrouping;
    /** Portfolio, Capital gains, Investment income and Holdings performance: any of these securities. Absent is all. */
    securityIds?: string[];
    /** Capital gains: sales in accounts of any of these tax treatments. Absent is all. */
    taxTreatments?: ReportTaxTreatment[];
    /** Loan schedule: the loan account. Absent is the ledger's first loan by name. */
    loanAccountId?: string;
    /**
     * Returns and Holdings performance: the benchmark symbol to draw beside the series
     * (ADR-0114 D1, ADR-0127 D4; Holdings performance sends and saves it the same way), one
     * of the ledger's benchmarks when picked. Absent or null draws none. Sent as the
     * `benchmark` query parameter and stored with a save; the server checks only its
     * shape (a symbol such as VT), so a saved spec keeps a symbol later removed from
     * the ledger, and the result then says `benchmark_not_in_ledger`. Kept while the
     * Gain view hides the control.
     */
    benchmark?: string | null;
    /**
     * Holdings performance only: `false` removes every security whose Active flag is off
     * before anything is computed, so rows, lines, the summary and the CSV all agree
     * (ADR-0127). Absent is shown; the browser writes `false` only when Show inactive
     * securities is unticked and omits the key otherwise. Saved with the report.
     */
    showInactive?: boolean;
}

/** The report a spec describes. The aggregation is the absence of a marker. */
export type ReportKind = 'returns' | 'transactions' | 'net-worth' | 'balances' | 'portfolio'
    | 'allocation' | 'gains' | 'investment-income' | 'holdings-performance' | 'loan-schedule';

/** An as-of preset: a day that moves with the calendar (ADR-0104 D5). */
export type ReportAsOfPreset = 'Today' | 'EndOfLastMonth' | 'EndOfLastQuarter' | 'EndOfLastYear';

/** A preset (moves with the calendar) or a `yyyy-MM-dd` day (fixed). */
export type ReportAsOf = ReportAsOfPreset | string;

/** The new reports' grouping axis; each kind offers some of these. */
export type ReportGrouping = 'Type' | 'Folder' | 'Security' | 'Account' | 'AssetClass' | 'Region'
    | 'Vehicle' | 'TaxTreatment' | 'Category';

/**
 * An account's tax treatment as Capital gains groups and filters by it (ADR-0066).
 * `NotSet` is an account with none recorded: never assumed taxable.
 */
export type ReportTaxTreatment = 'Taxable' | 'TaxDeferred' | 'TaxFree' | 'Other' | 'NotSet';

/** The Returns chart's measure: time-weighted index on base 100, or cumulative gain in money. */
export type ReturnsShow = 'index' | 'gain';

/** How a report is drawn. The default is the table, which is checkable. */
export type ReportViewMode = 'table' | 'chart';

/** Bars side by side, or accumulated. Only meaningful over a time axis. */
export type ReportChartStack = 'stacked' | 'grouped';

/**
 * One cell. `period` is null when the spec asked for no time axis; otherwise
 * `2026-05`, `2026-Q2` or `2026`. `groupId` is null for the payee dimension and
 * for the untagged bucket.
 */
export interface ReportRow {
    period: string | null;
    groupId: string | null;
    /** The group's own name: for a category, only the last of `groupPath`. */
    groupName: string;
    /**
     * The group's full name: a category's names from its top-level category down
     * to its own (`['Salary', 'Base']`), the one name for any other dimension. The
     * view decides how much of it to show (groupNameParts).
     */
    groupPath: string[];
    parentId: string | null;
    /** In `currencyCode`. Null when a posting needs a missing rate; never for an account's row. */
    amount: number | null;
    /** The account's own currency for a row grouped by account; else the reporting currency. */
    currencyCode: string;
    /**
     * Whether a chart draws this row as a series. Set only when the request
     * carried `topN`: the leaves of the kept rows, and each direct row below.
     * A rolled-up kept parent is not drawn, because its children and its
     * direct row already are.
     */
    drawn?: boolean | null;
    /**
     * A rolled-up kept parent's own postings, apart from its children: one
     * extra row per period, carrying the parent's group and only its direct
     * amount, so the browser never subtracts children from a parent. Drawn as
     * a series of its own.
     */
    isDirect?: boolean | null;
    rateUnavailable?: RateUnavailable[];
    /**
     * True on the "(no payee)" group: transactions with no payee. A payee whose name
     * is literally "(no payee)" is a different group and does not carry it.
     */
    noPayee?: boolean;
    /** The category kind, on a group by category kind (whose `groupId` is null). */
    kind?: ReportCategoryKind;
}

/** A category kind, as the summary names a CategoryKind group. */
export type ReportCategoryKind = 'Expense' | 'Income' | 'Adjustment';

/**
 * What top-N did not keep, as one figure: the groups past the cut, counted,
 * and their amounts per period. Per period, the drawn rows plus `byPeriod`
 * equal `periodTotals`, so a chart's Other segment is the server's figure and
 * never a sum the browser made.
 *
 * Its figures are converted as every row is; `total` is null when it needs a
 * missing rate, named in `rateUnavailable`.
 */
export interface ReportRest {
    count: number;
    total: number | null;
    byPeriod: ReportPeriodTotal[] | null;
    /**
     * The one group folded, when `count` is 1, so the fold can be named rather
     * than counted. A rolled-up parent's own postings fold as `isDirect`.
     */
    only?: ReportRestGroup | null;
    rateUnavailable?: RateUnavailable[];
    /** As a group total's: per period, share of the total, and with compare on, the
     *  previous window's figure and the change. The server sends each, null where it
     *  does not apply; a reader takes an absent one as null. */
    average?: number | null;
    percent?: number | null;
    previous?: number | null;
    change?: number | null;
    changePercent?: number | null;
    /** As a group total's: the missing rates `previous` needed. */
    previousRateUnavailable?: RateUnavailable[];
    /** As a group total's: compare on, and `previous` is nothing at the reporting currency's places. */
    isNew?: boolean;
}

export interface ReportRestGroup {
    groupId: string;
    groupName: string;
    /** As `ReportRow.groupPath`. */
    groupPath: string[];
    isDirect: boolean;
}

/**
 * `total` is the server's total, NOT the sum of `rows`. Under rollup a parent
 * row already contains its children, and under top-N rows were cut, so adding
 * the rows up double-counts or falls short. For every dimension but Tag it is
 * the sum of the underlying postings; a Tag result counts a posting once per tag
 * it carries, so its total is the sum of the tag rows.
 */
export interface ReportResult {
    rows: ReportRow[];
    /** Null when a posting needs a missing rate; `rateUnavailable` names every one. */
    total: number | null;
    /**
     * The RESOLVED window the server reported over — a sliding range worked
     * out against the user's today. Null when open-ended. The table draws
     * its columns from this, not from the rows: a period with no postings
     * produces no row, so taking the axis from the rows dropped empty months
     * silently and made adjacent columns look like adjacent months.
     */
    fromUtc: string | null;
    toUtc: string | null;
    /**
     * One total per period, on the same footing as `total`: every period of the
     * window, zero where nothing posted, when the window has both bounds. Empty
     * with no time bucket. A column's height comes from here, never from rows.
     */
    periodTotals: ReportPeriodTotal[];
    /** One total per group across the window, whether or not top-N kept its rows. */
    groupTotals: ReportGroupTotal[];
    /** The ledger's reporting currency: the total, the period totals and the rest are in
     *  it, and so is every row but an account's, which names its own. */
    currencyCode: string;
    /** Present only when the request carried `topN`. */
    rest?: ReportRest | null;
    rateUnavailable?: RateUnavailable[];
    /**
     * The periods the range holds, a partial first or last one counted. Null with no
     * time bucket, or when the range lacks a bound. Averages divide by it.
     */
    periodCount: number | null;
    /** `total` / `periodCount`, rounded at the reporting currency's places; null when either is. */
    averageTotal: number | null;
    /** The compared window's figures; null when compare is off. */
    previous: ReportPrevious | null;
}

/** The window an aggregation is compared with, and its total on the same footing as `total`. */
export interface ReportPrevious {
    fromUtc: string;
    toUtc: string;
    /** Null when a posting needs a missing rate; `rateUnavailable` names each. */
    total: number | null;
    /** `total` − `previous.total`; null when either is null. */
    change: number | null;
    /** `change` / |`previous.total`| × 100, one decimal; null when the previous total is new or null. */
    changePercent: number | null;
    rateUnavailable?: RateUnavailable[];
    /**
     * `total` is nothing at the reporting currency's places, a converted residue that
     * shows as zero included: nothing to take a percentage of, as a group total's
     * `isNew`. Absent when false; never set on a `total` that needs a missing rate.
     */
    isNew?: boolean;
}

export interface ReportPeriodTotal {
    period: string;
    /** Null when a posting in the period needs a missing rate. */
    amount: number | null;
    rateUnavailable?: RateUnavailable[];
}

export interface ReportGroupTotal {
    groupId: string | null;
    groupName: string;
    /** As `ReportRow.groupPath`. */
    groupPath: string[];
    /** In `currencyCode`. Null when a posting of the group needs a missing rate. */
    amount: number | null;
    /** As the group's rows: the account's own for a group by account, else the reporting currency. */
    currencyCode: string;
    rateUnavailable?: RateUnavailable[];
    /** As `ReportRow.noPayee`; absent when false. */
    noPayee?: boolean;
    /** As `ReportRow.kind`; set on a CategoryKind group. */
    kind?: ReportCategoryKind;
    // Every figure below is the server's (ADR-0109 D8), rounded once at the
    // destination currency's places (ADR-0114 D7); none adds two currencies.
    /** `amount` / the result's `periodCount`, in the group's currency; null when `periodCount` is. */
    average: number | null;
    /**
     * The share of the result's `total`, %, one decimal, from converted figures (an
     * account group in another currency included). Null under Net, when the total is
     * nothing at the reporting currency's places (a converted residue that shows as zero
     * included) or null, or when a needed rate is missing. A Tag group can exceed 100.
     */
    percent: number | null;
    /** Compare on: the group's figure in the previous window, 0 when it had nothing there. */
    previous: number | null;
    /** `amount` − `previous`. */
    change: number | null;
    /** `change` / |`previous`| × 100, one decimal; null when the group is new or `previous` is null. */
    changePercent: number | null;
    /**
     * Compare on, and `previous` is nothing at the group currency's places: the group had
     * nothing in the previous window, or a converted residue there that shows as zero.
     */
    isNew?: boolean;
    /**
     * Compare on: each missing pair and day the group's PREVIOUS figure needed, so a null
     * `previous` names its own gap; `rateUnavailable` is this window's. Absent when
     * nothing is missing there.
     */
    previousRateUnavailable?: RateUnavailable[];
    /**
     * Compare on, and the group had money only in the previous window: no posting in this
     * one, so no rows, and an `amount` of zero. Absent when false. A top-N cut ranks such a
     * group after every group with money in this window; one the cut folded is not in
     * `groupTotals` at all (its money is the rest's `previous`).
     */
    previousOnly?: boolean;
}

/**
 * One line of a drill-down or of the Transactions report (`GET /reports/lines`). The
 * paying account's side: its memo and tags as that register shows them (the stored
 * presentation).
 */
export interface ReportLine {
    headerId: string;
    legId: string;
    /** ISO instant. */
    postedAt: string;
    /** The tax date ENTERED (`yyyy-MM-dd`), null when none was (ADR-0116). */
    transactedAt: string | null;
    /** The tax date USED (`yyyy-MM-dd`): the entered one, else the posted day. */
    taxDate: string;
    /** The real (paying) account; for a posting between two categories, the other category. */
    accountId: string;
    accountName: string;
    /**
     * The category (a drill), or the other side (the Transactions report): null, with its
     * name, where that side is the brokerage's own Holdings account, which its register
     * does not name either. The server decides; the cells draw what is sent.
     */
    counterpartyAccountId: string | null;
    counterpartyAccountName: string | null;
    payee: string | null;
    memo: string | null;
    transactionMemo: string | null;
    tags: string[];
    /** The paying account leg's status; null between two categories. */
    status: 'cleared' | 'uncleared' | 'reconciling' | null;
    isPending: boolean;
    /** The transaction has more than one posting. */
    isSplit: boolean;
    kind: ReportCategoryKind | 'Transfer';
    /**
     * In `currencyCode`, the line's own. A drill's is in the REPORT's sign (an expense
     * is positive under Expenses; under Income and Both, income is positive); the
     * Transactions report's is the register's (money in is positive).
     */
    amount: number;
    currencyCode: string;
    /** In the reporting currency at the rate of the grouping date's day; null when the rate is missing. */
    convertedAmount: number | null;
    /**
     * The tag this line is counted under, on the drill of a Tag report's Total or Other:
     * such a figure counts a posting once per counted tag, so it lists one line per
     * posting and tag, and the lines add up to the figure. Absent everywhere else.
     */
    countedTag?: ReportCountedTag | null;
}

/** A tag a drilled line is counted under (`ReportLine.countedTag`). */
export interface ReportCountedTag {
    id: string;
    name: string;
}

/**
 * The group a drilled figure belongs to, by the one lines parameter that names it
 * (ADR-0117 D2): `group` a category (its subtree when the request rolls up), an
 * account or a tag by id (`drillGroupId`); `payee` a payee's exact name
 * (`drillPayee`); `noPayee` the "(no payee)" group (`drillNoPayee`); `untagged` the
 * "(untagged)" group (`drillUntagged`); `kind` a category kind (`drillKind`); `rest`
 * Other, everything a cut did not draw (`drillRest`); `total` the Total row, every
 * posting the report counts (no group parameter).
 */
export type ReportDrillGroup =
    | { by: 'group'; groupId: string }
    | { by: 'payee'; payee: string }
    | { by: 'noPayee' }
    | { by: 'untagged' }
    | { by: 'kind'; kind: ReportCategoryKind }
    | { by: 'rest' }
    | { by: 'total' };

/** This window's figure, or the compared window's (a Previous figure): `drillWindow`. */
export type ReportDrillWindow = 'current' | 'previous';

/**
 * What a figure is made of, as `GET /reports/lines` asks for it beside the request
 * that drew the figure: a group, a period (null for the whole range) and a window.
 */
export interface ReportDrill {
    group: ReportDrillGroup;
    /** The period's label (`2026-05`, `2026-Q2`, `2026`, `2026-05-14`), or null for the whole range. */
    period: string | null;
    window: ReportDrillWindow;
}

/** A page of lines: a drill-down's, or the Transactions report's. */
export interface ReportLinesResult {
    lines: ReportLine[];
    /** Every matching line, not only this page's. */
    count: number;
    /**
     * A drill's figure: the clicked cell's, computed by the same code. Null on the
     * Transactions report.
     */
    total: number | null;
    /** The currency of `total`. */
    currencyCode: string;
    /** The Transactions report's converted totals (money out negative); null on a drill. */
    moneyIn: number | null;
    moneyOut: number | null;
    net: number | null;
    rateUnavailable?: RateUnavailable[];
    /** The resolved window the lines cover. */
    fromUtc: string | null;
    toUtc: string | null;
    offset: number;
    limit: number;
    hasMore: boolean;
}

/** Why a returns figure is null. The strings the API sends. */
export type ReturnsReason =
    | 'before_first_funding'
    | 'no_invested_base'
    | 'negative_cumulative_growth'
    /** A figure needs an exchange rate the ledger does not hold (ADR-0114 D9). */
    | 'rate_unavailable'
    /** The benchmark asked for is not one of the ledger's benchmarks (ADR-0114 D1). */
    | 'benchmark_not_in_ledger'
    /** The benchmark has no stored growth for a day the point needs (ADR-0114 D3). */
    | 'benchmark_unavailable'
    | 'prior_index_zero'
    | 'under_a_year_covered'
    | 'too_few_flows'
    | 'single_signed_flows'
    | 'zero_length_window'
    | 'indeterminate'
    | 'no_root_in_range';

/**
 * One period end. `index` is on a base of 100 (112.4 is +12.4%, not annualised);
 * `periodReturn` and `mwrTrailingYear` are decimal fractions (one hundredth is 1%). A null
 * figure carries its reason, and is never a zero nor the last value carried on.
 *
 * `mwrTrailingYear` is the money-weighted return of the 12 months ending at the point,
 * read from history before the range where the year reaches back past it.
 *
 * A point that needs a missing exchange rate is null in every figure, each reason
 * `rate_unavailable`, and `rateUnavailable` names each pair and day. A rate missing only
 * for the year before the range leaves `mwrTrailingYear` alone null that way, and
 * `rateUnavailable` names it. It is empty on every other point.
 *
 * `benchmark` is the requested benchmark's total return on the same base as
 * `index`: 100 at the series' first invested point, paused where the series has no
 * invested base, converted into the series' currency (ADR-0114 D3). It arrives
 * chained and rebased; no client chains or rebases it. With no benchmark asked for,
 * it and its reason are null. A null benchmark otherwise carries
 * `benchmarkUnavailableReason`: the index's own (`before_first_funding`,
 * `no_invested_base`, `rate_unavailable`), `benchmark_not_in_ledger`,
 * `benchmark_unavailable` with `benchmarkUnavailableDate`, or `rate_unavailable`
 * for the benchmark's own conversion with `benchmarkRateUnavailable`.
 */
export interface ReturnsSeriesPoint {
    periodEnd: string;
    index: number | null;
    indexUnavailableReason: ReturnsReason | null;
    periodReturn: number | null;
    periodReturnUnavailableReason: ReturnsReason | null;
    coveredDays: number;
    gain: number | null;
    gainUnavailableReason: ReturnsReason | null;
    mwrTrailingYear: number | null;
    mwrUnavailableReason: ReturnsReason | null;
    rateUnavailable: RateUnavailable[];
    benchmark: number | null;
    benchmarkUnavailableReason: ReturnsReason | null;
    /** The first day, `yyyy-MM-dd`, with no stored growth; set only with
     *  `benchmark_unavailable`. */
    benchmarkUnavailableDate: string | null;
    benchmarkRateUnavailable: RateUnavailable[];
}

/**
 * One line. The ledger line is in the ledger's reporting currency, converted and
 * unhedged (ADR-0114 D7); each account's own line stays in its own currency. A
 * group of accounts' combined line (`accounts`) is in the reporting currency too.
 */
export interface ReturnsSeries {
    scope: 'ledger' | 'account' | 'accounts';
    /** The group's accounts on an `accounts` line; null otherwise. */
    accountIds: string[] | null;
    accountId: string | null;
    accountName: string | null;
    currencyCode: string;
    points: ReturnsSeriesPoint[];
}

/**
 * The benchmark a series was asked to compare with: the symbol as asked, and, when
 * it is one of the ledger's benchmarks, the fund's name and the currency its total
 * return is quoted in. When it is not, `name` and `currencyCode` are null and
 * `unavailableReason` is `benchmark_not_in_ledger`.
 */
export interface ReturnsBenchmark {
    symbol: string;
    name: string | null;
    currencyCode: string | null;
    unavailableReason: ReturnsReason | null;
}

export interface ReturnsSeriesResult {
    from: string;
    to: string;
    interval: 'month' | 'quarter' | 'year';
    series: ReturnsSeries[];
    /** Null when the request named no benchmark. */
    benchmark: ReturnsBenchmark | null;
    computedAt: string;
    engineVersion: string;
    /**
     * The whole range for the COMBINED line (the ledger, the one account, or the group):
     * exactly what `/reports/returns` computes for the same scope and window. Null when
     * the combined line has no point: a range that opens after today (ADR-0118 D2).
     */
    summary: ReturnsResult | null;
}

// Holdings performance — GET /reports/holdings-performance
//
// One row per security, measured as one holding however it was bought and sold, one
// combined line for the holdings together and every holding's cumulative line. Returns
// are FRACTIONS (one tenth is +10%), from 0%, not a base-100 index. Every figure is the
// server's; a figure that needs a missing exchange rate is null with `rate_unavailable`
// and `rateUnavailable` naming each pair and day (ADR-0114 D9).

/** The figures a holding's row and the combined line share. */
interface HoldingsPerformanceFigures {
    /** Value at the last instant before the window opens; zero when bought inside it. */
    startValue: number | null;
    /** Money in less money out at valuation prices. */
    netBought: number | null;
    /** Income net of fees (a fee is negative income). */
    income: number | null;
    /** End value - start value - net bought + income. */
    gain: number | null;
    /** The cumulative time-weighted return over the days held; null with `reason`. */
    timeWeightedCumulative: number | null;
    /** The same, annualized; given only when at least a year was covered. */
    timeWeightedAnnualized: number | null;
    /** Why a figure is missing; `under_a_year_covered` leaves the cumulative in place. */
    reason: ReturnsReason | null;
    /** The cumulative figure less the benchmark's over the same covered days. */
    versusBenchmark: number | null;
    versusBenchmarkReason: ReturnsReason | null;
    coveredFrom: string | null;
    coveredTo: string | null;
    coveredDays: number | null;
    rateUnavailable: RateUnavailable[];
}

export interface HoldingPerformanceRow extends HoldingsPerformanceFigures {
    securityId: string;
    ticker: string | null;
    name: string;
    /** Null once sold in full. */
    endShares: number | null;
    /** Null once sold in full, or when a rate is missing. */
    endValue: number | null;
    /** `yyyy-MM-dd`; null while the holding is held. */
    soldOn: string | null;
    /** `yyyy-MM-dd`; null when it was already held as the window opened. */
    addedOn: string | null;
    /** A position at the window's start or end had no price and was carried at cost. */
    pricedAtCost: boolean;
}

export interface HoldingsPerformanceCombined extends HoldingsPerformanceFigures {
    endValue: number | null;
}

/** Income and fees that belong to no security: positive magnitudes, in the report's currency. */
export interface HoldingsPerformanceUnattributed {
    income: number | null;
    fees: number | null;
    rateUnavailable: RateUnavailable[];
}

export interface HoldingsPerformanceSeries {
    /** The period ends, given once; the last equals the result's `to`. */
    dates: string[];
    combined: { values: (number | null)[]; reasons: (ReturnsReason | null)[] };
    /** In the order of the rows, one value per date; null breaks the line. */
    holdings: { securityId: string; values: (number | null)[] }[];
    benchmark: { values: (number | null)[]; reasons: (ReturnsReason | null)[] } | null;
}

export interface HoldingsPerformanceResult {
    from: string;
    to: string;
    interval: 'month' | 'quarter' | 'year';
    scope: 'ledger' | 'account' | 'accounts';
    /** The reporting currency, or the one account's. */
    currencyCode: string;
    /** Held holdings by end value, largest first; then the sold ones, latest sale first. */
    holdings: HoldingPerformanceRow[];
    combined: HoldingsPerformanceCombined;
    unattributed: HoldingsPerformanceUnattributed;
    series: HoldingsPerformanceSeries;
    /** Null when the request named no benchmark. */
    benchmark: ReturnsBenchmark | null;
    computedAt: string;
    engineVersion: string;
    /**
     * Present only when hiding inactive securities left no holding: how many of the hidden
     * securities had share movements in the selected accounts by the window's end.
     */
    hiddenInactive?: number;
}

export type SavedReportVisibility = 'private' | 'ledger';

export interface SavedReport {
    id: string;
    name: string;
    /** The owner's words on what the report is for; null when none (up to 500 characters). */
    description: string | null;
    spec: ReportSpec;
    visibility: SavedReportVisibility;
    ownerUserId: string;
    /** The owner's display name, for a card's "Shared by …" line. */
    ownerName: string;
    createdAt: string;
    updatedAt: string;
}

/**
 * One entry in the sidebar's pinned list. Carries the name because a pin row
 * has none of its own — the rail renders labels.
 */
export interface PinnedReport {
    /** Set for a memorized report. Exactly one of this and `catalogKey`. */
    savedReportId: string | null;
    /** Set for a canned report; the client resolves name and spec from CATALOG. */
    catalogKey: string | null;
    /** Null for a catalog pin. */
    name: string | null;
    /**
     * A saved report's spec, carried so a rail link can expand the whole
     * question into the URL. With only an id the view would open its DEFAULT
     * spec under a pinned name, which is the same lie as a stale title. Null
     * for a catalog pin, whose spec comes from CATALOG.
     */
    spec: ReportSpec | null;
    sortOrder: number;
}

// --- The balance, investment and loan reports (ADR-0118) ---------------------------
//
// Every total, subtotal, percent, change and drill total below is the server's
// (ADR-0109 D8): the browser sums nothing. A figure that combines several accounts is
// in the result's `currencyCode`, the reporting currency (or the one account's when
// the report names exactly one), each part converted at its own day's rate; a row or
// group that IS one account is that account's own figure in its own currency. A
// converted figure that needs a missing rate is null and `rateUnavailable` names each
// pair and day (ADR-0114 D9), absent when nothing is missing.

// Account balances — GET /reports/balances

export interface BalancesResult {
    /** The resolved day, `yyyy-MM-dd`. */
    asOf: string;
    /** The instant valued: the end of that day. */
    asOfUtc: string;
    grouping: 'Type' | 'Folder';
    /** The reporting currency, or the one account's. */
    currencyCode: string;
    /** Type: the app's type order; Folder: by path, the no-folder group last. */
    groups: BalanceGroup[];
    /** Counted accounts only. */
    netWorth: number | null;
    /** Every listed account, counted or not ("the type totals add up to …"). */
    groupsTotal: number | null;
    /** Listed accounts net worth leaves out, with their balance in the reporting currency. */
    excludedAccounts: NetWorthExcludedAccount[];
    rateUnavailable?: RateUnavailable[];
}

export interface BalanceGroup {
    /** Type: the account_type code; Folder: the folder's id, null for no folder. */
    key: string | null;
    /** Folder: names from the top folder down; null for Type and the no-folder group. */
    folderPath: string[] | null;
    /** Every account in the group, counted or not (as the sidebar). */
    subtotal: number | null;
    /** By name, then id. */
    accounts: BalanceAccountRow[];
    rateUnavailable?: RateUnavailable[];
}

export interface BalanceAccountRow {
    accountId: string;
    name: string;
    accountType: string;
    /** The account's own. */
    currencyCode: string;
    /** In the account's own currency: cash and positions, converted into it. */
    balance: number | null;
    countsInNetWorth: boolean;
    isActive: boolean;
    /** The last transaction counted at the instant (the register's `?focus=`); null on an opening balance. */
    lastHeaderId: string | null;
    rateUnavailable?: RateUnavailable[];
}

// Portfolio — GET /reports/portfolio, /reports/portfolio/lots

export interface PortfolioFigures {
    value: number | null;
    /** Null on a cash row. */
    costBasis: number | null;
    /** Null on a cash row. */
    unrealizedGain: number | null;
    /** unrealizedGain / costBasis × 100, one decimal. */
    gainPercent: number | null;
    /** Share of the total value INCLUDING cash, one decimal. */
    percentOfPortfolio: number | null;
}

/** Where a row's price came from: a feed close, a trade, or cost (no price at all). */
export type PortfolioPricedFrom = 'close' | 'trade' | 'cost';

export interface PortfolioRow {
    kind: 'security' | 'cash';
    securityId: string | null;
    ticker: string | null;
    /** The security's name; "Cash" on a cash row. */
    name: string;
    /** Cash rows and Account grouping: the brokerage; Security grouping: null. */
    accountId: string | null;
    accountName: string | null;
    /** Split-adjusted at the instant; null on cash. */
    quantity: number | null;
    /** value / quantity at 6 places; null on cash. */
    price: number | null;
    /** A row across accounts takes the weakest (cost, then trade, then close); null on cash. */
    pricedFrom: PortfolioPricedFrom | null;
    figures: PortfolioFigures;
    currencyCode: string;
    rateUnavailable?: RateUnavailable[];
}

export interface PortfolioGroup {
    /** Account grouping: the brokerage; Security grouping: null (one group). */
    groupId: string | null;
    groupName: string | null;
    /** Securities by value, largest first, then cash rows (non-zero only) by brokerage name. */
    rows: PortfolioRow[];
    /** Account grouping only. */
    subtotal: PortfolioFigures | null;
    /** Account grouping: the brokerage's own. */
    currencyCode: string;
    rateUnavailable?: RateUnavailable[];
}

export interface PortfolioResult {
    asOf: string;
    asOfUtc: string;
    grouping: 'Security' | 'Account';
    currencyCode: string;
    groups: PortfolioGroup[];
    /** Value INCLUDES cash; cost basis, gain and gain % are securities only. */
    total: PortfolioFigures;
    rateUnavailable?: RateUnavailable[];
}

/** A lot's term on the report's date: long after more than a year held. */
export type LotTerm = 'Short' | 'Long';

export interface PortfolioLot {
    accountId: string;
    accountName: string;
    /** `yyyy-MM-dd`. */
    acquiredOn: string;
    quantity: number;
    /** In the result's currency (a foreign lot converted at its acquisition date). */
    cost: number | null;
    /** The position's value by quantity; the position's last lot takes the remainder. */
    value: number | null;
    unrealizedGain: number | null;
    term: LotTerm;
}

export interface PortfolioLotsResult {
    asOf: string;
    securityId: string;
    ticker: string | null;
    name: string;
    accountId: string | null;
    quantity: number;
    /** Oldest first, then account name. */
    lots: PortfolioLot[];
    /** EQUALS the clicked row's shares, cost basis and value. */
    total: { quantity: number; cost: number | null; value: number | null; unrealizedGain: number | null };
    currencyCode: string;
    rateUnavailable?: RateUnavailable[];
}

/** The portfolio row a lots drill opens: a security, in one brokerage or in every chosen one. */
export interface PortfolioLotsDrill {
    securityId: string;
    /** An Account grouping row's brokerage; null for every chosen account. */
    accountId: string | null;
}

// Asset allocation — GET /reports/allocation/holdings

export interface AllocationHolding {
    securityId: string;
    ticker: string | null;
    name: string;
    /** Set only under Account grouping. */
    accountId: string | null;
    accountName: string | null;
    /** The part of the position in this bucket. */
    value: number | null;
    /** The fraction of the position in this bucket: 1, or a look-through sleeve's weight. */
    share: number | null;
    /** One decimal. */
    percentOfBucket: number | null;
    currencyCode: string;
    rateUnavailable?: RateUnavailable[];
}

export interface AllocationHoldingsResult {
    bucket: string | null;
    bucketId: string | null;
    asOf: string;
    /** Value, largest first, then id. */
    holdings: AllocationHolding[];
    /** EQUALS the row's market value. */
    total: number | null;
    currencyCode: string;
    rateUnavailable?: RateUnavailable[];
}

/**
 * The allocation row a holdings drill opens: by its label (asset class, region,
 * vehicle, "Unclassified" included) or, under Security and Account, by its id.
 */
export type AllocationDrill = { by: 'bucket'; bucket: string } | { by: 'id'; bucketId: string };

// Capital gains — GET /reports/gains, /reports/gains/sales

export interface GainsFigures {
    proceeds: number | null;
    cost: number | null;
    shortTerm: number | null;
    longTerm: number | null;
    gain: number | null;
}

export interface GainsGroupTotal {
    /** Security: the security; Account: the brokerage; Tax treatment: null. */
    groupId: string | null;
    /** Tax treatment only. */
    groupKey: ReportTaxTreatment | null;
    /** The security's or brokerage's name, or "Taxable", "Tax-deferred", "Tax-free", "Other", "Not set". */
    groupName: string;
    ticker: string | null;
    figures: GainsFigures;
    /** Account grouping: the brokerage's own; else the result's. */
    currencyCode: string;
    rateUnavailable?: RateUnavailable[];
}

/** One (period, group) with sales; bucketed only. */
export interface GainsRow extends GainsGroupTotal {
    period: string;
}

export interface GainsPeriodTotal {
    period: string;
    figures: GainsFigures;
    rateUnavailable?: RateUnavailable[];
}

export interface GainsResult {
    /** Empty when the period is None. */
    rows: GainsRow[];
    /** Always. Security and Account by gain, largest first; Tax treatment in its fixed order. */
    groupTotals: GainsGroupTotal[];
    /** Bucketed only: every period of the window. */
    periodTotals: GainsPeriodTotal[];
    total: GainsFigures;
    currencyCode: string;
    /** The resolved window; `toUtc` is exclusive. */
    fromUtc: string | null;
    toUtc: string | null;
    rateUnavailable?: RateUnavailable[];
}

export interface GainSaleLot {
    acquiredOn: string;
    quantity: number;
    cost: number | null;
    term: LotTerm;
}

export interface GainSale {
    sellLegId: string;
    headerId: string;
    /** `yyyy-MM-dd`. */
    soldOn: string;
    /** The brokerage. */
    accountId: string;
    accountName: string;
    securityId: string;
    ticker: string | null;
    securityName: string;
    taxTreatment: ReportTaxTreatment;
    quantity: number;
    figures: GainsFigures;
    term: LotTerm | 'Mixed';
    currencyCode: string;
    /** Oldest first; their converted costs add to the sale's cost. */
    lots: GainSaleLot[];
    rateUnavailable?: RateUnavailable[];
}

/** One page of a gains figure's sales, paged as an income figure's lines are. */
export interface GainSalesResult {
    /** This page's, newest first. Every sale behind the figure adds up to `total` exactly:
     *  the oldest takes the rounding rest of a converted figure. */
    sales: GainSale[];
    /** EQUALS the clicked group's figures: every sale's, whatever the page. */
    total: GainsFigures;
    currencyCode: string;
    /** Every sale behind the figure. */
    count: number;
    offset: number;
    limit: number;
    /** Sales follow this page. */
    hasMore: boolean;
    rateUnavailable?: RateUnavailable[];
}

/**
 * The gains figure a sales drill opens: a group by id (Security, Account) or by tax
 * treatment, or every sale (the Total row); in one period, or the whole range (null).
 */
export interface GainsDrill {
    group: { by: 'group'; groupId: string } | { by: 'treatment'; treatment: ReportTaxTreatment } | { by: 'total' };
    period: string | null;
}

// Investment income — GET /reports/investment-income (a ReportResult),
// /reports/investment-income/lines and lines.csv

export interface InvestmentIncomeLine {
    headerId: string;
    legId: string;
    /** `yyyy-MM-dd`. */
    postedOn: string;
    /** The brokerage (the leg's counterparty). */
    accountId: string | null;
    accountName: string | null;
    categoryId: string;
    categoryPath: string[];
    securityId: string | null;
    ticker: string | null;
    securityName: string | null;
    /** dividend_cash, dividend_reinvest, divx, misc, … */
    action: string | null;
    /** A positive magnitude, in the line's own currency. */
    amount: number;
    currencyCode: string;
    /** Into the figure's currency at the leg's date. */
    convertedAmount: number | null;
}

export interface InvestmentIncomeLinesResult {
    /** Newest first. */
    lines: InvestmentIncomeLine[];
    count: number;
    /** EQUALS the clicked cell. */
    total: number | null;
    currencyCode: string;
    fromUtc: string | null;
    toUtc: string | null;
    offset: number;
    limit: number;
    hasMore: boolean;
    rateUnavailable?: RateUnavailable[];
}

/**
 * The income figure a lines drill opens: a group by id, the "(no …)" group, or the
 * Total row; in one period, or the whole range (null).
 */
export interface IncomeDrill {
    group: { by: 'group'; groupId: string } | { by: 'noGroup' } | { by: 'total' };
    period: string | null;
}

// Loan schedule — GET /reports/loan-schedule

export interface LoanScheduleRow {
    /** 1-based. */
    number: number;
    /** `yyyy-MM-dd`. */
    date: string;
    /** The payment; smaller on the last row. */
    principalAndInterest: number;
    interest: number;
    principal: number;
    /** The terms' escrow; never reduces the balance. */
    escrow: number;
    /** Owed after the row (positive). */
    balanceAfter: number;
}

/** One of the ledger's loan accounts, for the Loan control. */
export interface LoanAccountOption {
    accountId: string;
    name: string;
    hasTerms: boolean;
}

export type LoanScheduleState =
    | 'ok' | 'no_loan' | 'no_terms' | 'no_first_payment_date' | 'payments_per_year_unsupported'
    | 'paid_off' | 'never_paid_off';

export interface LoanNextPayment {
    date: string;
    principalAndInterest: number;
    escrow: number;
    total: number;
}

export interface LoanScheduleResult {
    /** Anything but `ok` comes with no rows. */
    state: LoanScheduleState;
    loanAccountId: string | null;
    loanName: string | null;
    /** The loan's own. */
    currencyCode: string | null;
    /** Owed at the register's now. */
    balanceToday: number | null;
    nextPayment: LoanNextPayment | null;
    paymentsLeft: number;
    /** The last row's date. */
    paidOffOn: string | null;
    interestToPay: number | null;
    annualInterestRate: number | null;
    paymentsPerYear: number | null;
    paymentIsComputed: boolean | null;
    dateSource: 'reminder' | 'terms' | null;
    /** Every payment still to come. */
    rows: LoanScheduleRow[];
    /** The Loan control's options: every loan account, inactive included, by name. */
    loans: LoanAccountOption[];
}
