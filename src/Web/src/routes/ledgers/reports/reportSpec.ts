import type { ReportSpec } from '@/types/report';

// A cycle by design: kindSpecs reads the aggregation through specFromSearch, and
// normalizeSpec reads every other kind through kindSpecFromSearch. Neither module
// uses the other at load time.
import { hasOwnSpec, kindSpecFromSearch } from './kindSpecs';

/**
 * A report's spec as the URL carries it, plus which saved report it is.
 *
 * THE SPEC LIVES IN THE URL. The summary endpoint is a GET, so a report someone
 * is looking at is a link they can send. `saved` identifies which memorized
 * report Save would update; it does not supply the spec, so there is one source
 * of truth on screen and not two.
 */
export interface ReportSearch extends Partial<ReportSpec> {
    saved?: string;
    name?: string;
    /**
     * Returns' one account, before it took a list (ADR-0118). LEGACY, read and never
     * written: a spec stored before the change (and an open tab's save) can carry it,
     * and the readers map it to `accountIds` (returnsSpecFromSearch, the router).
     */
    accountId?: string;
    /** Returns' "and each account", before Show each account. LEGACY, as `accountId`. */
    includeAccounts?: boolean;
    /**
     * The report this one was opened from, for its "Back to" link: a drill-down's
     * "Open as Transactions report" carries the report the figure is on (ADR-0117 D6). Never
     * part of a spec, so never saved; one level only.
     */
    back?: Omit<ReportSearch, 'back'>;
}

/**
 * A spec with every gap filled from THE ONE DEFAULT SET (ADR-0104 D5).
 *
 * The SPA, the server's spec readers and MCP's saved-report runner read an absent
 * key as the same value: Expenses, by category, monthly, the last 12 whole months
 * sliding, posted dates, no roll-up, no cap, no comparison, no filter, the table,
 * stacked bars. Before, the server read a missing period as None and a missing mode
 * as Static where this read Month and Sliding, so one saved report ran as two
 * different questions depending on who ran it.
 *
 * A list filter keeps the order it was picked in (chips and the describer show it
 * so); an empty list is no filter, as an absent one is.
 *
 * IT READS STORED SPECS TOO (a home tile, a Reports card, the Edited check), so it
 * reads them as the server's reader and the router do: a legacy one-tag `tagId`, which
 * a tab older than the tags list can still save, is the one-tag list it meant; and
 * complete periods are kept only where they mean something, on a sliding aligned
 * window, so a flag a custom date left behind is not carried into a save.
 */
export function specFromSearch(search: ReportSearch): ReportSpec {
    const dateMode = search.dateMode ?? 'Sliding';
    const windowAlign = search.windowAlign ?? true;
    return {
        measure: search.measure ?? 'Spending',
        groupBy: search.groupBy ?? 'Category',
        bucket: search.bucket ?? 'Month',
        dateMode,
        windowCount: search.windowCount ?? (search.dateMode === 'Static' ? undefined : 12),
        windowUnit: search.windowUnit ?? 'Month',
        windowAlign,
        windowComplete: dateMode === 'Sliding' && windowAlign && search.windowComplete === true,
        from: search.from,
        to: search.to,
        dateBasis: search.dateBasis ?? 'Posted',
        compare: search.compare,
        accountIds: nonEmpty(search.accountIds),
        categoryIds: nonEmpty(search.categoryIds),
        payees: nonEmpty(search.payees),
        noPayee: search.noPayee,
        tagIds: nonEmpty(search.tagIds) ?? legacyTag(search),
        untagged: search.untagged,
        minAmount: search.minAmount,
        maxAmount: search.maxAmount,
        text: search.text === '' ? undefined : search.text,
        cleared: search.cleared,
        rollup: search.rollup ?? false,
        topN: search.topN,
        sortBy: search.sortBy,
        sortDir: search.sortDir,
        // Only the Transactions report is marked here: Returns and the balance,
        // investment and loan reports have specs of their own (kindSpecFromSearch),
        // and the aggregation is the absence of one.
        kind: search.kind === 'transactions' ? 'transactions' : undefined,
        kinds: search.kind === 'transactions' ? nonEmpty(search.kinds) : undefined,
        // Table by default. The table is what makes the numbers checkable, and
        // a report that opens as a picture asks to be believed before it can
        // be verified (ADR-0104 D4).
        view: search.view ?? 'table',
        // Stacked by default: it is what a time axis is usually asked, and it
        // carries every series where grouped runs out of width.
        chartStack: search.chartStack ?? 'stacked',
    };
}

function nonEmpty<T>(list: readonly T[] | undefined): T[] | undefined {
    return list !== undefined && list.length > 0 ? [...list] : undefined;
}

/** A stored spec's legacy one-tag filter as the one-tag list it meant; anything but an id is none. */
function legacyTag(search: ReportSearch): string[] | undefined {
    const tagId = (search as { tagId?: unknown }).tagId;
    return typeof tagId === 'string' && tagId !== '' ? [tagId] : undefined;
}

/**
 * A spec in one canonical form, for telling whether two specs ask the same thing:
 * a saved report's stored spec (sparse or full, from any writer) and the one on
 * screen. Defaults are filled on both, so a key one spells out and the other leaves
 * absent is no difference; what a spec's own settings make inert is dropped (a
 * fixed range's window, a sliding range's dates, a transaction list's grouping), so
 * a leftover is no difference either; a list filter is a set, so the order values
 * were picked in is none; and a flag that is off is the filter's absence.
 *
 * Everything a save records still counts, the view among them: Table or Chart is
 * part of what a saved report is (ADR-0104 D3).
 */
export function normalizeSpec(spec: ReportSearch): ReportSpec {
    // Returns and the balance, investment and loan reports hold only the keys their
    // endpoints read (kindSpecs.ts): everything else is inert, so is no difference.
    if (hasOwnSpec(spec.kind)) {
        const s = kindSpecFromSearch(spec);
        return withoutUndefined({
            ...s,
            accountIds: asSet(s.accountIds),
            securityIds: asSet(s.securityIds),
            taxTreatments: asSet(s.taxTreatments),
        });
    }

    const s = specFromSearch(spec);
    const sliding = s.dateMode === 'Sliding';
    const transactions = s.kind === 'transactions';
    return withoutUndefined({
        kind: s.kind,
        // A transaction list counts no measure, groups nothing, has no periods, no
        // cut, no comparison, and is never a chart (ADR-0104 D4).
        measure: transactions ? 'Spending' : s.measure,
        groupBy: transactions ? 'Category' : s.groupBy,
        bucket: transactions ? 'Month' : s.bucket,
        dateMode: s.dateMode,
        windowCount: sliding ? s.windowCount : undefined,
        windowUnit: sliding ? s.windowUnit : undefined,
        windowAlign: sliding ? s.windowAlign : undefined,
        // Complete periods are an aligned window's; a rolling one cannot be complete.
        windowComplete: sliding ? s.windowAlign === true && s.windowComplete === true : undefined,
        from: sliding ? undefined : s.from,
        to: sliding ? undefined : s.to,
        dateBasis: s.dateBasis,
        compare: transactions ? undefined : s.compare,
        accountIds: asSet(s.accountIds),
        categoryIds: asSet(s.categoryIds),
        payees: asSet(s.payees),
        noPayee: s.noPayee === true ? true : undefined,
        tagIds: asSet(s.tagIds),
        untagged: s.untagged === true ? true : undefined,
        minAmount: s.minAmount,
        maxAmount: s.maxAmount,
        text: s.text,
        cleared: s.cleared,
        rollup: transactions ? false : s.rollup,
        topN: transactions ? undefined : s.topN,
        // The Transactions report sorts newest first when nothing says otherwise.
        sortBy: transactions ? (s.sortBy ?? 'Date') : s.sortBy,
        sortDir: transactions ? (s.sortDir ?? 'desc') : s.sortBy === undefined ? undefined : (s.sortDir ?? 'desc'),
        kinds: transactions ? asSet(s.kinds) : undefined,
        view: transactions ? undefined : s.view,
        chartStack: transactions ? undefined : s.chartStack,
    });
}

/** Whether two specs ask the same question and are shown the same way (normalizeSpec). */
export function sameSpec(a: ReportSearch, b: ReportSearch): boolean {
    return JSON.stringify(normalizeSpec(a)) === JSON.stringify(normalizeSpec(b));
}

function asSet<T extends string>(list: readonly T[] | undefined): T[] | undefined {
    return list === undefined || list.length === 0 ? undefined : [...new Set(list)].sort();
}

/** The spec with its absent keys dropped, so two equal specs print alike. */
function withoutUndefined(spec: ReportSpec): ReportSpec {
    return Object.fromEntries(Object.entries(spec).filter(([, v]) => v !== undefined)) as unknown as ReportSpec;
}

/**
 * The longest a range with Period Day may be, in days. A table of hundreds of day
 * columns is unreadable, and three months is the longest any of three calendar
 * months run (July to September): every "3 months" and "quarter" preset fits.
 */
export const DAY_PERIOD_MAX_DAYS = 92;

/** The hint a disabled Day carries. */
export const DAY_PERIOD_HINT = 'Day needs a range of 3 months or less';

/**
 * The most days a range can cover, whenever it is run: a sliding window by the
 * longest its units can be, so whether Day is offered never changes with the date
 * (a saved "Year to date, daily" would otherwise be fine in January and refused in
 * April). A fixed range is its own length; a range with an open side has no bound.
 */
export function rangeMaxDays(spec: ReportSpec): number {
    if (spec.dateMode === 'Sliding') {
        const n = spec.windowCount ?? 12;
        switch (spec.windowUnit ?? 'Month') {
            case 'Day': return n;
            // The longest run of n consecutive months: 31, 62, 92, 123, …
            case 'Month': return Math.ceil(n * 30.6);
            case 'Quarter': return n * DAY_PERIOD_MAX_DAYS;
            case 'Year': return n * 366;
        }
    }
    if (!spec.from || !spec.to) return Number.POSITIVE_INFINITY;
    const days = (Date.parse(spec.to) - Date.parse(spec.from)) / 86_400_000;
    return Number.isFinite(days) ? Math.ceil(days) : Number.POSITIVE_INFINITY;
}

/** Whether Period Day is offered for this range. */
export function dayPeriodFits(spec: ReportSpec): boolean {
    return rangeMaxDays(spec) <= DAY_PERIOD_MAX_DAYS;
}

/** The hint a disabled Compare carries. */
export const COMPARE_HINT = 'Compare needs a range with a start';

/**
 * Whether the range has a start, which a comparison needs: there is no "period
 * before" All time or a range open at its start. A sliding window always has one.
 */
export function rangeHasStart(spec: ReportSpec): boolean {
    return spec.dateMode === 'Sliding' || Boolean(spec.from);
}

/**
 * A range change, with what it makes impossible put right in the same step: Day
 * on a range too long for day columns becomes Month, the default, and a
 * comparison on a range with no start is turned off, since there is no period
 * before All time. Each control then shows its new value and says why the old
 * one is unavailable, and the server is never asked for either.
 */
export function rangePatch(spec: ReportSpec, range: Partial<ReportSpec>): Partial<ReportSpec> {
    const next = { ...spec, ...range };
    return {
        ...range,
        ...(next.bucket === 'Day' && !dayPeriodFits(next) ? { bucket: 'Month' as const } : {}),
        ...(next.compare !== undefined && !rangeHasStart(next) ? { compare: undefined } : {}),
    };
}
