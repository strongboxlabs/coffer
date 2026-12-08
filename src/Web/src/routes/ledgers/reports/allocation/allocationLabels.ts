import type { AllocationDimension } from '@/lib/types/portfolio';
import type { ReportGrouping } from '@/types/report';

import { ALLOCATION_REPORT_NAME } from '../catalog';
import { GROUPING_LABELS } from '../describeSpec';

/** The groupings Asset allocation offers: the server's `grouping` names (ADR-0118 D7). */
export type AllocationGrouping = 'AssetClass' | 'Region' | 'Vehicle' | 'Security' | 'Account';

/**
 * The home Investments widget's stored setting (its layout's `allocation` value) as
 * the report's grouping. The widget keeps its stored values; the request names the
 * grouping as the report does.
 */
export const GROUPING_OF_DIMENSION: Readonly<Record<AllocationDimension, AllocationGrouping>> = {
    asset_class: 'AssetClass',
    region: 'Region',
    vehicle: 'Vehicle',
    security: 'Security',
    account: 'Account',
};

/** A grouping the report does not offer reads as its default, asset class. */
export function allocationGrouping(grouping: ReportGrouping | undefined): AllocationGrouping {
    return grouping === 'Region' || grouping === 'Vehicle' || grouping === 'Security' || grouping === 'Account'
        ? grouping : 'AssetClass';
}

/** Whether the grouping's buckets are codes (a class, a region, a vehicle) rather than names. */
const CODED: ReadonlySet<AllocationGrouping> = new Set(['AssetClass', 'Region', 'Vehicle']);

/** `multi_asset` → `Multi asset`: a class, region or vehicle code as people read it. */
function humanize(code: string): string {
    const s = code.replace(/_/g, ' ');
    return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * A bucket as a row or bar names it: a class, region or vehicle code humanized
 * ("fixed_income" → "Fixed income"; "Unclassified" stays), a security or an account
 * by its own name, as it was given.
 */
export function bucketLabel(grouping: AllocationGrouping, bucket: string): string {
    return CODED.has(grouping) ? humanize(bucket) : bucket;
}

/** The noun a bucket is under each grouping ("in no class"). */
const BUCKET_NOUN: Readonly<Record<AllocationGrouping, string>> = {
    AssetClass: 'class',
    Region: 'region',
    Vehicle: 'vehicle',
    Security: 'security',
    Account: 'account',
};

export function bucketNoun(grouping: AllocationGrouping): string {
    return BUCKET_NOUN[grouping];
}

/**
 * The note on brokerage cash, which is no security and so in no bucket of a class,
 * region or vehicle; under Security and Account it is simply not in the figures
 * (ADR-0118 D7). `amount` is the figure as printed.
 */
export function cashNote(grouping: AllocationGrouping, amount: string): string {
    return `Brokerage cash of ${amount}${cashNoteTail(grouping)}`;
}

/** What follows the amount in {@link cashNote}, for a note whose amount is not text ("no rate"). */
export function cashNoteTail(grouping: AllocationGrouping): string {
    const lead = ' is not a security, so it is';
    return CODED.has(grouping) ? `${lead} in no ${bucketNoun(grouping)}.` : `${lead} not in these figures.`;
}

/** The bars' name: "Asset allocation by asset class". */
export function chartLabel(grouping: AllocationGrouping): string {
    return `${ALLOCATION_REPORT_NAME} by ${GROUPING_LABELS[grouping].toLowerCase()}`;
}
