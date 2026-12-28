import { isRegisterFilterActive, type RegisterFilterArgs } from '@/lib/api/register';
import { formatLedgerDate } from '@/lib/dates';
import {
    buildDisplayRows,
    type DisplayRow,
    type RegisterEntryOf,
} from '@/lib/splitCollapse';
import type {
    InvestmentRow,
    LedgerInvestmentAction,
    RegisterEntry,
    RegisterRow,
    SelectionRequest,
    SelectionSummary,
} from '@/lib/types';
import type { IndexBucketDto } from '@/lib/types/register';

import { ACTION_LAYOUTS } from '../../investment-edit/actionLayout';
import { passesStatusFilter, type StatusFilter } from '../shell/registerStatus';

// The investment register's row model, decided apart from the page that draws it: which
// entries are rows, which of them the status view shows, how a row is identified, which
// selections a bulk action refuses, and the figures the list and footer read off them.
// The desktop page and any other surface that lists the same register read from here, so
// the pipeline cannot differ between them. Pure module (no React, no hooks).

/** Entries per window page the register asks the server for. */
export const PAGE_SIZE = 100;

/** This register never expands anything: it has no group rows. */
export const NO_EXPANDED_GROUPS: ReadonlySet<string> = new Set();

/**
 * Narrow a row's header action (`investmentAction`, typed `string |
 * null` on the wire) to a `LedgerInvestmentAction`. Keyed off
 * `ACTION_LAYOUTS` so the recognized set stays in lockstep with the
 * editor's action matrix (no hand-maintained list, no coercion). Used
 * by the Duplicate path to decide whether a row is an investment-shape
 * event that `legsToDraft` can invert.
 */
export function isLedgerInvestmentAction(
    value: string | null,
): value is LedgerInvestmentAction {
    return value !== null && value in ACTION_LAYOUTS;
}

/**
 * Per-display-row focus identity for the investment register. Mirrors bank's
 * `displayRowId`, with one nuance the investment register keeps: an editable
 * row uses `headerId`, so focus survives an investment PATCH (a reshape keeps
 * the headerId, but a leg the new shape has no room for is replaced); a
 * read-only row uses its leg
 * `id`, because the lines of one split seen from here share a headerId and
 * each is its own row.
 */
export function displayRowId(row: DisplayRow<InvestmentRow>): string {
    if (row.kind === 'txn') {
        return row.txn.isReadOnly ? row.txn.id : row.txn.headerId;
    }
    if (row.kind === 'split-parent') return `g:${row.groupId}`;
    return row.leg.id;
}

/** When a display row was posted; undefined for a row that carries no leg. */
export function displayRowPostedAt(row: DisplayRow<InvestmentRow>): string | undefined {
    return row.kind === 'txn'
        ? row.txn.postedAt
        : row.kind === 'split-parent'
            ? row.legs[0]?.postedAt
            : row.kind === 'split-leg'
                ? row.leg.postedAt
                : undefined;
}

/**
 * Narrow the account-scoped window to investment entries on the `kind`
 * discriminant (ADR-0030 §2), mirroring the bank register's
 * `narrowToBankEntries`. RegisterRouter only dispatches an investment account
 * here, so every row is `kind: 'investment'`; a non-investment row would be a
 * routing defect and is dropped rather than coerced.
 *
 * The server collapses each entry into one event row (ADR-0080), so this
 * register never receives a group. Were one to arrive, its rows are shown one
 * per row, as a split's lines are on their other side — never folded back
 * into a cluster, and never dropped.
 */
export function narrowToInvestmentEntries(
    entries: readonly RegisterEntry[],
): RegisterEntryOf<InvestmentRow>[] {
    const out: RegisterEntryOf<InvestmentRow>[] = [];
    for (const entry of entries) {
        const rows = entry.kind === 'txn' ? [entry.txn] : entry.legs;
        for (const row of rows) {
            if (row.kind !== 'investment') continue;
            out.push({ kind: 'txn', txn: row, groupId: null, legs: null });
        }
    }
    return out;
}

/**
 * Status is derived from an entry's canonical row (mirrors bank's
 * `entryStatusRow`). Every entry here is a flat row
 * (`narrowToInvestmentEntries`), so that is `entry.txn`; the `legs[0]`
 * branch only satisfies the shared entry type.
 */
export function entryStatusRow(entry: RegisterEntryOf<InvestmentRow>): InvestmentRow {
    return entry.kind === 'txn' ? entry.txn : entry.legs[0]!;
}

/**
 * The displayed list: the aggregated entries that pass the active status view.
 * This is what the user sees + navigates + selects, mirroring bank's
 * `visibleEntries`. Every entry is a flat row, filtered by its own status.
 * Everything downstream (display rows, keyboard nav, select-all set) reads this so
 * the filter, counts, and bulk select-all stay consistent.
 */
export function visibleInvestmentEntries(
    allEntries: readonly RegisterEntryOf<InvestmentRow>[],
    statusFilter: StatusFilter,
    today: Date,
): RegisterEntryOf<InvestmentRow>[] {
    return allEntries.filter((entry) =>
        passesStatusFilter(entryStatusRow(entry), statusFilter, today));
}

/**
 * Translate the visible entry stream into a flat DisplayRow list: every entry is a
 * flat row, so each passes through as one `txn` row.
 */
export function investmentDisplayRows(
    visibleEntries: readonly RegisterEntryOf<InvestmentRow>[],
): DisplayRow<InvestmentRow>[] {
    return buildDisplayRows<InvestmentRow>(visibleEntries, NO_EXPANDED_GROUPS);
}

/**
 * Whether the register has nothing to list. It counts the entries BEFORE the status
 * view narrows them (`allEntries`), not the display rows: a status view that hides
 * every loaded row leaves the list blank rather than showing the empty message.
 */
export function registerIsEmpty(allEntries: readonly RegisterEntryOf<InvestmentRow>[]): boolean {
    return allEntries.length === 0;
}

/**
 * When any user filter is active the index buckets already reflect the same filtered
 * set, so their total IS the match count (null hides the count). Mirrors bank.
 */
export function filterResultCount(
    filter: RegisterFilterArgs,
    indexBuckets: readonly Pick<IndexBucketDto, 'count'>[],
): number | null {
    return isRegisterFilterActive(filter)
        ? indexBuckets.reduce((sum, b) => sum + b.count, 0)
        : null;
}

/** The oldest loaded entry's posted date as the register's end sentinel labels it. */
export function oldestPostedAtLabelOf(
    allEntries: readonly RegisterEntryOf<InvestmentRow>[],
): string | null {
    const oldest = allEntries.at(-1) ?? null;
    return oldest ? formatLedgerDate(entryStatusRow(oldest).postedAt) : null;
}

/**
 * Whether a row's status glyph is not tappable: a scheduled row, a pending one and
 * every row for a viewer (who changes no status). One rule for every register row, so
 * it is decided once, in the bank row facts, and read from here as well.
 */
export { isStatusStatic } from '../strategies/bankRowFacts';

// ---- Selection ---------------------------------------------------------------------

/**
 * Header ids of the selectable rows in display order — powers shift-click range
 * selection (useSelection.extendSelectionTo). Split-leg rows share their parent's
 * header, so they contribute no new ids.
 */
export function orderedHeaderIds<R extends RegisterRow>(displayRows: readonly DisplayRow<R>[]): string[] {
    const ids: string[] = [];
    let last: string | null = null;
    for (const row of displayRows) {
        const id = row.kind === 'txn'
            ? row.txn.headerId
            : row.kind === 'split-parent'
                ? (row.legs[0]?.headerId ?? null)
                : null;
        if (id !== null && id !== last) { ids.push(id); last = id; }
    }
    return ids;
}

/**
 * Header select-all + per-row selection predicates run over the VISIBLE display rows
 * (the user-facing collapsed list). Each carries its `createdAt` so the 'all'-mode
 * predicate stays honest (rows newer than the select-all click aren't part of the
 * selection — ADR-0024 #3). Dedup by headerId: split-leg rows share a header with
 * their parent (collected via the parent), and selection is header-level, so a header
 * contributes once.
 */
export function visibleRowsForSelection<R extends RegisterRow>(
    displayRows: readonly DisplayRow<R>[],
): { headerId: string; createdAt: string }[] {
    const seen = new Set<string>();
    const out: { headerId: string; createdAt: string }[] = [];
    for (const row of displayRows) {
        let headerId: string;
        let createdAt: string;
        if (row.kind === 'txn') {
            headerId = row.txn.headerId;
            createdAt = row.txn.createdAt;
        } else if (row.kind === 'split-parent') {
            headerId = row.legs[0]!.headerId;
            createdAt = row.legs[0]!.createdAt;
        } else {
            // split-leg rows share their group's header — already
            // collected via the parent above.
            continue;
        }
        if (seen.has(headerId)) continue;
        seen.add(headerId);
        out.push({ headerId, createdAt });
    }
    return out;
}

/**
 * The rows a bulk change acts on, for the delete and move confirmations — defer to
 * the server summary when present; fall back to the explicit ids count while the
 * debounced summary query is still in flight. Same fallback as bank.
 */
export function selectedCountOf(
    selection: SelectionRequest,
    summary: SelectionSummary | null,
): number {
    return summary?.count
        ?? (selection.kind === 'explicit' ? selection.headerIds.length : 0);
}

/**
 * The selection's Σ and its currency. A real account's Σ is native, in the currency
 * the summary names (ADR-0114 D7); null currency while the account's is not known.
 */
export function selectedSumOf(
    summary: SelectionSummary | null,
    accountCurrency: string | null,
): { sum: number | null; currency: string | null } {
    return {
        sum: summary === null ? 0 : summary.sumOnAccount,
        currency: accountCurrency === null ? null : summary?.currencyCode ?? accountCurrency,
    };
}

/**
 * Whether an explicit selection includes a read-only row (the row's `isReadOnly`): a
 * split line seen from its other side, or an investment event's counterpart; its owner
 * is another register. Bulk Delete sends the selection to `/transactions/bulk-delete`,
 * so including a read-only row would either mutate a cross-domain header or 422
 * mid-batch.
 *
 * Only meaningful for 'explicit' selections (false in 'all'-mode): in 'all'-mode the
 * server restricts bulk ops to headers with a row this register can edit, by the same
 * stored read-only flag the row carries, so unloaded read-only rows are excluded
 * server-side — nothing for the client to audit. Gate exactly as bank does.
 */
export function selectionIncludesReadOnlyRow<R extends RegisterRow>(
    selection: SelectionRequest,
    displayRows: readonly DisplayRow<R>[],
): boolean {
    if (selection.kind !== 'explicit') return false;
    const selectedIds = new Set(selection.headerIds);
    for (const row of displayRows) {
        // A flat `txn` row is read-only per the stored kind
        // (`probe.isReadOnly`). The `split-parent` branch only
        // satisfies the shared row type; split-leg rows share
        // their parent's header (covered by the parent).
        const probe =
            row.kind === 'txn'
                ? row.txn
                : row.kind === 'split-parent'
                    ? row.legs[0]!
                    : null;
        if (probe === null) continue;
        if (!selectedIds.has(probe.headerId)) continue;
        if (probe.isReadOnly) return true;
    }
    return false;
}

/**
 * What differs between registers in what the bulk bar says of a selection: which explicit
 * selections include a read-only row, and the title Delete carries. The rest of the
 * selection view (the order, the selectable set, the count and the Σ) is one rule for every
 * register row, so each register hands over only its own two decisions.
 */
export interface RegisterSelectionRules<R extends RegisterRow> {
    selectionIncludesReadOnlyRow: (
        selection: SelectionRequest,
        displayRows: readonly DisplayRow<R>[],
    ) => boolean;
    /** Delete's title: the refusal when the selection includes a read-only row, else the plain one. */
    deleteTitle: (selectionHasReadOnly: boolean) => string;
}
