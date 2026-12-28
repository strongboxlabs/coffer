import type {
    ReportDateBasis, ReportGroupBy, ReportMeasure, ReportTimeBucket,
} from '@/types/report';

/**
 * The choices the aggregation report's and the Transactions report's controls offer,
 * in one place for every layout that draws them (the desktop's selects, the phone's
 * choice sheets). Their words are in `reportControlLabels.ts`; which of them a given
 * range or spec leaves unavailable is `reportSpec.ts`'s.
 */

export const MEASURES: readonly ReportMeasure[] = ['Spending', 'Income', 'Net'];

/** Top-N choices. `undefined` means no cap. */
export const TOP_N: readonly { value: string; label: string; n?: number }[] = [
    { value: 'all', label: 'All' },
    { value: '10', label: 'Top 10', n: 10 },
    { value: '20', label: 'Top 20', n: 20 },
    { value: '50', label: 'Top 50', n: 50 },
];

export const GROUPS: readonly ReportGroupBy[] = ['Category', 'Account', 'Payee', 'Tag', 'CategoryKind'];

// Day is offered for every grouping; a range too long for day columns turns it off.
export const BUCKETS: readonly ReportTimeBucket[] = ['None', 'Day', 'Month', 'Quarter', 'Year'];

/** Compare's choices; "Off" is the absence of a comparison in the spec. */
export const COMPARES: readonly string[] = ['Off', 'PreviousPeriod', 'PreviousYear'];

export const DATE_BASES: readonly ReportDateBasis[] = ['Posted', 'Tax'];

/** The Transactions report's sorts, each `<column>:<direction>` as the Sort control writes them. */
export const TRANSACTION_SORTS: readonly string[] = [
    'Date:desc', 'Date:asc', 'Amount:desc', 'Amount:asc', 'Payee:asc', 'Payee:desc',
];
