import type { ReportSpec } from '../../../types/report';

/**
 * The canned reports (FU-008, ADR-0104 D1) — each one a preset `ReportSpec`
 * rendered by the same view, never its own query code.
 *
 * ONE AGGREGATION REPORT, AND SAYING SO IS THE POINT.
 *
 * This listed six, then four: Expenses, Income, Cash flow, by payee, by
 * account, Tag summary. Every one of them was the same aggregation with one
 * control set differently — measure, or group-by. Six cards for one report
 * made the catalog look richer than the feature is, and the second card taught
 * nothing the first had not. The intermediate position (one card per
 * DIMENSION, on the grounds that group-by is less discoverable than measure)
 * did not survive either: the dimension is a dropdown in the report, visible
 * on arrival, so the cards were still advertising the control's own options.
 *
 * So: one aggregation report, named for what it covers. Discovery happens in the controls,
 * which is where the options actually live.
 *
 * THE AGGREGATION FAMILY IS ONE ENTRY; a different report is its own entry. The
 * Transactions report is one: a list of lines, not a figure per group, read from
 * its own endpoint (`/reports/lines`) and drawn by its own view. So is each
 * question with a repository, a shape and an endpoint of its own (ADR-0118): Net
 * worth, Account balances, Portfolio, Asset allocation, Capital gains, Investment
 * income, Returns, Holdings performance and the Loan schedule (ADR-0118, ADR-0127) — one entry per question, not a dropdown
 * value. Each spec carries its `kind` (the entry's key), which the one
 * `/reports/view` route sends to that report's view. A spec with no `kind` is the
 * aggregation, which is what every saved row from before a second report existed is.
 *
 * Cash flow is not a preset either: it is this report grouped by category KIND
 * ("Income vs expense"), reached from the Group by control and from the home
 * screen's Cash flow widget. Net grouped by CATEGORY is net per category, not
 * money in against money out, so no preset carries the name.
 *
 * Four more from the Moneydance parity list are deliberately absent for good:
 * Missing Checks, Transfers, Reconciliation (the register's status views answer
 * it) and Budget (its own surface, ADR-0099). See docs/maintainer/closed-work.md,
 * "Benchmarks and currency conversion".
 */
export interface CatalogReport {
    readonly key: string;
    readonly name: string;
    readonly blurb: string;
    readonly spec: ReportSpec;
}

/** The default range: twelve whole months, sliding (ADR-0104 D5). */
const LAST_12_MONTHS = {
    dateMode: 'Sliding',
    windowCount: 12,
    windowUnit: 'Month',
    windowAlign: true,
} as const;

/**
 * What the view calls itself when no saved report is loaded. The report keeps
 * this name however its controls are set — it is the report's identity, not a
 * description of the current question, which the subtitle carries instead.
 */
export const AGGREGATION_REPORT_NAME = 'Income and Expenses';

/** What the Returns view calls itself when no saved report is loaded. */
export const RETURNS_REPORT_NAME = 'Returns';

/** What the Transactions view calls itself when no saved report is loaded. */
export const TRANSACTIONS_REPORT_NAME = 'Transactions';

// What each of the balance, investment and loan reports calls itself when no saved
// report is loaded (ADR-0118).
export const NET_WORTH_REPORT_NAME = 'Net worth';
export const BALANCES_REPORT_NAME = 'Account balances';
export const PORTFOLIO_REPORT_NAME = 'Portfolio';
export const ALLOCATION_REPORT_NAME = 'Asset allocation';
export const GAINS_REPORT_NAME = 'Capital gains';
export const INCOME_REPORT_NAME = 'Investment income';
export const HOLDINGS_PERFORMANCE_REPORT_NAME = 'Holdings performance';
export const LOAN_REPORT_NAME = 'Loan schedule';

/**
 * The type's required keys, inert on a report with no use for them (each kind's
 * spec reads only its own keys: kindSpecs.ts).
 */
const PLACEHOLDERS = {
    measure: 'Spending',
    groupBy: 'Category',
    bucket: 'Month',
    dateMode: 'Sliding',
} as const;

/** Year to date: this year so far, sliding. */
const YEAR_TO_DATE = {
    dateMode: 'Sliding',
    windowCount: 1,
    windowUnit: 'Year',
    windowAlign: true,
} as const;

export const CATALOG: readonly CatalogReport[] = [
    {
        key: 'income-and-expenses',
        name: AGGREGATION_REPORT_NAME,
        blurb: 'by category, payee, account or tag — over any range',
        spec: {
            measure: 'Spending',
            groupBy: 'Category',
            bucket: 'Month',
            rollup: true,
            ...LAST_12_MONTHS,
        },
    },
    {
        key: 'transactions',
        name: TRANSACTIONS_REPORT_NAME,
        blurb: 'Every transaction in a range, filtered and sorted, ready to export.',
        // A list, not a figure: its own view by `kind`, with no measure, grouping or
        // period (the type's required fields mean nothing here), and never a chart
        // (ADR-0104 D4). Three whole months, newest first, every kind.
        spec: {
            kind: 'transactions',
            measure: 'Spending',
            groupBy: 'Category',
            bucket: 'Month',
            dateMode: 'Sliding',
            windowCount: 3,
            windowUnit: 'Month',
            windowAlign: true,
        },
    },
    {
        key: 'net-worth',
        name: NET_WORTH_REPORT_NAME,
        blurb: 'Assets, liabilities and net worth at each point over time.',
        spec: { kind: 'net-worth', ...PLACEHOLDERS, bucket: 'Month', ...YEAR_TO_DATE },
    },
    {
        key: 'balances',
        name: BALANCES_REPORT_NAME,
        blurb: 'Every account\'s balance on a date, by type.',
        spec: { kind: 'balances', ...PLACEHOLDERS, grouping: 'Type' },
    },
    {
        key: 'portfolio',
        name: PORTFOLIO_REPORT_NAME,
        blurb: 'What you held on a date: shares, value, cost basis and unrealized gain.',
        spec: { kind: 'portfolio', ...PLACEHOLDERS, grouping: 'Security' },
    },
    {
        key: 'allocation',
        name: ALLOCATION_REPORT_NAME,
        blurb: 'How your investments split by asset class, region, vehicle, security or account on a date.',
        spec: { kind: 'allocation', ...PLACEHOLDERS, grouping: 'AssetClass' },
    },
    {
        key: 'gains',
        name: GAINS_REPORT_NAME,
        blurb: 'Gains and losses on sales, short- and long-term, by tax treatment.',
        spec: { kind: 'gains', ...PLACEHOLDERS, grouping: 'TaxTreatment', bucket: 'None', ...YEAR_TO_DATE },
    },
    {
        key: 'investment-income',
        name: INCOME_REPORT_NAME,
        blurb: 'Dividends, interest and distributions, by security, account or category.',
        spec: { kind: 'investment-income', ...PLACEHOLDERS, grouping: 'Category', bucket: 'Quarter', ...YEAR_TO_DATE },
    },
    {
        key: 'returns',
        name: RETURNS_REPORT_NAME,
        blurb: 'How investments performed over time, for all or some of your accounts.',
        // `measure` and `groupBy` are the type's required fields and mean nothing
        // here; `kind` is what routes the spec to its own view. No dates and
        // static: since inception, the whole history. Every brokerage's own line
        // beside the ledger's, as Returns always opened.
        spec: {
            kind: 'returns',
            measure: 'Net',
            groupBy: 'Account',
            bucket: 'Month',
            dateMode: 'Static',
            returnsShow: 'index',
            showEachAccount: true,
            view: 'chart',
        },
    },
    {
        key: 'holdings-performance',
        name: HOLDINGS_PERFORMANCE_REPORT_NAME,
        blurb: 'How each holding performed on its own, whatever you bought and sold, optionally against a benchmark.',
        // Since inception, monthly, every holding of every brokerage: no dates and
        // static, as Returns opens. Nothing is plotted but the combined line until a
        // holding is ticked in the report.
        spec: { kind: 'holdings-performance', ...PLACEHOLDERS, bucket: 'Month', dateMode: 'Static' },
    },
    {
        key: 'loan-schedule',
        name: LOAN_REPORT_NAME,
        blurb: 'Each payment still to come on a loan, split into interest and principal, and when it is paid off.',
        // No loan named: the ledger's first loan by name.
        spec: { kind: 'loan-schedule', ...PLACEHOLDERS },
    },
];

export function findCatalogReport(key: string): CatalogReport | undefined {
    return CATALOG.find((r) => r.key === key);
}
