import { DEFAULT_GROUPING } from '@/lib/api';
import type {
    ReportGrouping, ReportKind, ReportSpec, ReportTimeBucket, ReportViewMode,
} from '@/types/report';

import { readAsOf } from './asOf';
import { holdingsPerformanceSpecFromSearch } from './holdings-performance/holdingsPerformanceModel';
import { specFromSearch, type ReportSearch } from './reportSpec';
import { returnsSpecFromSearch } from './returnsModel';

/**
 * The balance, investment and loan reports' specs (ADR-0118): ONE default set per
 * kind, which the server's per-kind reader (`ReportKindSpecReader`), MCP's
 * `run_saved_report` and Edited/Revert (`normalizeSpec`) read alike, so one saved
 * report never runs as two questions.
 *
 * Each kind's spec holds ONLY the keys its endpoint reads, plus the type's required
 * `measure`, `groupBy`, `bucket` and `dateMode` as fixed placeholders where the kind
 * has no use for them (as Returns carries them). Every other key is inert: never
 * sent, never saved as a difference. A range is the kind's own when it has one: a
 * sliding window's keys, or a fixed range's dates, never both.
 */

/** The groupings each grouped kind offers, its default first. */
export const GROUPINGS_BY_KIND = {
    balances: ['Type', 'Folder'],
    portfolio: ['Security', 'Account'],
    allocation: ['AssetClass', 'Region', 'Vehicle', 'Security', 'Account'],
    gains: ['Security', 'Account', 'TaxTreatment'],
    'investment-income': ['Category', 'Security', 'Account'],
} as const satisfies Partial<Record<ReportKind, readonly ReportGrouping[]>>;

/** The periods each kind with one offers. Net worth's Day is offered only on a short range (dayPeriodFits). */
export const BUCKETS_BY_KIND = {
    'net-worth': ['Day', 'Month', 'Quarter', 'Year'],
    gains: ['None', 'Month', 'Quarter', 'Year'],
    'investment-income': ['None', 'Month', 'Quarter', 'Year'],
    returns: ['Month', 'Quarter', 'Year'],
    'holdings-performance': ['Month', 'Quarter', 'Year'],
} as const satisfies Partial<Record<ReportKind, readonly ReportTimeBucket[]>>;

/** A kind with a spec of its own (every kind but the aggregation and the Transactions report). */
export type KindWithOwnSpec = Exclude<ReportKind, 'transactions'>;

const OWN_SPEC_KINDS: readonly KindWithOwnSpec[] = [
    'returns', 'net-worth', 'balances', 'portfolio', 'allocation', 'gains', 'investment-income', 'holdings-performance',
    'loan-schedule',
];

/** Whether a kind reads its spec here rather than as the aggregation does (specFromSearch). */
export function hasOwnSpec(kind: ReportKind | undefined): kind is KindWithOwnSpec {
    return kind !== undefined && (OWN_SPEC_KINDS as readonly string[]).includes(kind);
}

/** The type's required keys, fixed where the kind has no use for them. */
const PLACEHOLDERS = { measure: 'Spending', groupBy: 'Category', bucket: 'Month', dateMode: 'Sliding' } as const;

function nonEmpty<T>(list: readonly T[] | undefined): T[] | undefined {
    return list !== undefined && list.length > 0 ? [...list] : undefined;
}

/** One of `allowed`, or the kind's default. */
function oneOf<T extends string>(value: string | undefined, allowed: readonly T[], fallback: T): T {
    return value !== undefined && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

/** The table unless a chart was chosen: the table is what makes the numbers checkable (ADR-0104 D4). */
const viewOf = (search: ReportSearch): ReportViewMode => search.view ?? 'table';

/**
 * A ranged kind's range, with the one default set's window (the last 12 whole months,
 * sliding): a sliding window's keys, complete periods only on an aligned one; or a
 * fixed range's dates.
 */
function rangeOf(search: ReportSearch): Pick<ReportSpec,
    'dateMode' | 'windowCount' | 'windowUnit' | 'windowAlign' | 'windowComplete' | 'from' | 'to'> {
    if (search.dateMode === 'Static') return { dateMode: 'Static', from: search.from, to: search.to };
    const windowAlign = search.windowAlign ?? true;
    return {
        dateMode: 'Sliding',
        windowCount: search.windowCount ?? 12,
        windowUnit: search.windowUnit ?? 'Month',
        windowAlign,
        windowComplete: windowAlign && search.windowComplete === true,
    };
}

/**
 * A spec with every gap filled from its kind's ONE default set (ADR-0118 D1):
 *
 * - Net worth: monthly (Day, Month, Quarter, Year), the default range, every account, the table.
 * - Account balances: as of Today, by type (or folder), every account.
 * - Portfolio: as of Today, by security (or account), every brokerage and security.
 * - Asset allocation: as of Today, by asset class (region, vehicle, security, account), the table.
 * - Capital gains: by security (account, tax treatment), no period, the default range, no filter.
 * - Investment income: by category (security, account), no period, the default range, the table.
 * - Returns: since inception, monthly, the ledger alone, as the index chart (returnsSpecFromSearch).
 * - Holdings performance: since inception, monthly, every brokerage and holding, no benchmark
 *   (holdingsPerformanceSpecFromSearch); which holdings a chart draws is no part of the spec.
 * - Loan schedule: the loan named, or none (the server takes the first loan).
 *
 * A value a kind does not offer reads as its default. The aggregation and the
 * Transactions report are read as they always were (specFromSearch).
 */
export function kindSpecFromSearch(search: ReportSearch): ReportSpec {
    switch (search.kind) {
        case 'returns':
            return returnsSpecFromSearch(search);
        case 'net-worth':
            return {
                kind: 'net-worth',
                ...PLACEHOLDERS,
                bucket: oneOf(search.bucket, BUCKETS_BY_KIND['net-worth'], 'Month'),
                ...rangeOf(search),
                accountIds: nonEmpty(search.accountIds),
                view: viewOf(search),
            };
        case 'balances':
            return {
                kind: 'balances',
                ...PLACEHOLDERS,
                asOf: readAsOf(search.asOf) ?? 'Today',
                grouping: oneOf(search.grouping, GROUPINGS_BY_KIND.balances, DEFAULT_GROUPING.balances),
                accountIds: nonEmpty(search.accountIds),
            };
        case 'portfolio':
            return {
                kind: 'portfolio',
                ...PLACEHOLDERS,
                asOf: readAsOf(search.asOf) ?? 'Today',
                grouping: oneOf(search.grouping, GROUPINGS_BY_KIND.portfolio, DEFAULT_GROUPING.portfolio),
                accountIds: nonEmpty(search.accountIds),
                securityIds: nonEmpty(search.securityIds),
            };
        case 'allocation':
            return {
                kind: 'allocation',
                ...PLACEHOLDERS,
                asOf: readAsOf(search.asOf) ?? 'Today',
                grouping: oneOf(search.grouping, GROUPINGS_BY_KIND.allocation, DEFAULT_GROUPING.allocation),
                accountIds: nonEmpty(search.accountIds),
                view: viewOf(search),
            };
        case 'gains':
            return {
                kind: 'gains',
                ...PLACEHOLDERS,
                // An absent period is None here, not the aggregation's Month.
                bucket: oneOf(search.bucket, BUCKETS_BY_KIND.gains, 'None'),
                ...rangeOf(search),
                grouping: oneOf(search.grouping, GROUPINGS_BY_KIND.gains, DEFAULT_GROUPING.gains),
                accountIds: nonEmpty(search.accountIds),
                securityIds: nonEmpty(search.securityIds),
                taxTreatments: nonEmpty(search.taxTreatments),
            };
        case 'investment-income':
            return {
                kind: 'investment-income',
                ...PLACEHOLDERS,
                bucket: oneOf(search.bucket, BUCKETS_BY_KIND['investment-income'], 'None'),
                ...rangeOf(search),
                grouping: oneOf(search.grouping, GROUPINGS_BY_KIND['investment-income'], DEFAULT_GROUPING['investment-income']),
                accountIds: nonEmpty(search.accountIds),
                securityIds: nonEmpty(search.securityIds),
                view: viewOf(search),
            };
        case 'holdings-performance':
            return holdingsPerformanceSpecFromSearch(search);
        case 'loan-schedule':
            return {
                kind: 'loan-schedule',
                ...PLACEHOLDERS,
                loanAccountId: search.loanAccountId === '' ? undefined : search.loanAccountId,
            };
        default:
            return specFromSearch(search);
    }
}
