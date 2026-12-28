import { formatLedgerDate } from '@/lib/dates';
import { splitParentNotes } from '@/lib/annotations/splitHeader';
import {
    buildDisplayRows,
    groupAmount,
    groupBalanceAfter,
    groupBalanceRateUnavailable,
    rowHasHeader,
    type DisplayRow,
    type RegisterEntryOf,
} from '@/lib/splitCollapse';
import type {
    AccountSummary,
    BankRow,
    RegisterEntry,
    SelectionRequest,
} from '@/lib/types';

import {
    filterResultCount,
    orderedHeaderIds,
    selectedCountOf,
    selectedSumOf,
    visibleRowsForSelection,
    type RegisterSelectionRules,
} from '../investment/registerModel';
import { BANK_BULK_REFUSALS, bankBulkDeleteTitle } from '../shell/bulkRefusals';
import { passesStatusFilter, type StatusFilter } from '../shell/registerStatus';
import { isInvestmentOwnedRow, isStatusStatic } from '../strategies/bankRowFacts';

// The bank register's row model, decided apart from the page that draws it: which entries
// are rows, which of them the status view shows, how a row is identified, which selections
// a bulk action refuses, and the figures the list and footer read off them. The desktop
// page and any other surface that lists the same register read from here, so the pipeline
// cannot differ between them. Pure module (no React, no hooks).
//
// What the bank register shares with the investment register is the investment model's
// (the header-id order, the selectable set, the count and the Σ, the status rule): it is
// not decided twice. What differs is here: the row identity, the group rows (this register
// expands them), the read-only rule and Move's refusal.

export {
    filterResultCount,
    isStatusStatic,
    orderedHeaderIds,
    selectedCountOf,
    selectedSumOf,
    visibleRowsForSelection,
};

/** Entries per window page the register asks the server for. */
export const PAGE_SIZE = 100;

/**
 * A register entry whose rows are all `BankRow`: the homogeneous shape of a bank-domain
 * account's window (ADR-0030 §2). The `RegisterEntry` union with the row type pinned.
 */
export type BankEntry = RegisterEntryOf<BankRow>;

/**
 * Narrow the account-scoped window to `BankEntry[]` on the `kind` discriminant. The bank
 * register only ever loads a bank-domain account (RegisterRouter dispatches investment
 * accounts elsewhere), so every row is `kind: 'bank'`; a non-bank row would be a routing
 * defect and is dropped rather than coerced into the wrong shape.
 */
export function narrowToBankEntries(entries: readonly RegisterEntry[]): BankEntry[] {
    const out: BankEntry[] = [];
    for (const entry of entries) {
        if (entry.kind === 'txn') {
            if (entry.txn.kind !== 'bank') continue;
            out.push({ kind: 'txn', txn: entry.txn, groupId: null, legs: null });
            continue;
        }
        const legs = entry.legs.filter((l): l is BankRow => l.kind === 'bank');
        if (legs.length === 0) continue;
        out.push({ kind: 'group', txn: null, groupId: entry.groupId, legs });
    }
    return out;
}

/**
 * Status is derived from the entry's canonical row: for a group, the leg_index=0 leg
 * (the server sorts ASC, so `legs[0]`). Every leg of a group shares posted_at and
 * (typically) feed_status, so the canonical leg is representative.
 */
export function entryStatusRow(entry: BankEntry): BankRow {
    return entry.kind === 'txn' ? entry.txn : entry.legs[0]!;
}

/**
 * The displayed list: the entries that pass the active status view. This is what the user
 * sees, navigates and selects; everything downstream (display rows, keyboard navigation,
 * the select-all set) reads it, so the filter, the counts and a bulk select-all stay
 * consistent.
 */
export function visibleBankEntries(
    allEntries: readonly BankEntry[],
    statusFilter: StatusFilter,
    today: Date,
): BankEntry[] {
    return allEntries.filter((entry) =>
        passesStatusFilter(entryStatusRow(entry), statusFilter, today));
}

/**
 * The visible entry stream as a flat DisplayRow list. A group entry is a split-parent row
 * and, while its group is expanded, its legs follow it.
 */
export function bankDisplayRows(
    visibleEntries: readonly BankEntry[],
    expandedGroups: ReadonlySet<string>,
): DisplayRow<BankRow>[] {
    return buildDisplayRows<BankRow>(visibleEntries, expandedGroups);
}

/**
 * Whether the register has nothing to list. It counts the entries BEFORE the status view
 * narrows them, not the display rows: a status view that hides every loaded row leaves
 * the list blank rather than showing the empty message.
 */
export function registerIsEmpty(allEntries: readonly BankEntry[]): boolean {
    return allEntries.length === 0;
}

/** The oldest loaded entry's posted date as the register's end sentinel labels it; null
 *  while nothing is loaded. Reads the window's own entries, the last of which is oldest. */
export function oldestPostedAtLabelOf(entries: readonly RegisterEntry[]): string | null {
    const oldest = entries.at(-1);
    if (oldest === undefined) return null;
    const row = oldest.kind === 'txn' ? oldest.txn : oldest.legs[0]!;
    return formatLedgerDate(row.postedAt);
}

/**
 * Stable focus identity of a display row, to address the focused row across renders: a
 * transaction row uses its leg id, a split parent its group id, a split line its own leg
 * id.
 */
export function displayRowId(row: DisplayRow<BankRow>): string {
    if (row.kind === 'txn') return row.txn.id;
    if (row.kind === 'split-parent') return `g:${row.groupId}`;
    return row.leg.id;
}

/** The focus identity of the first row of a saved header's entries: where the cursor goes
 *  when a save reshapes the row (a single becoming a split changes `leg id` to `g:<id>`). */
export function savedRowFocusId(entry: BankEntry | RegisterEntry): string {
    return entry.kind === 'txn' ? entry.txn.id : `g:${entry.groupId}`;
}

/** When a display row was posted; undefined for a row that carries no leg. */
export function displayRowPostedAt(row: DisplayRow<BankRow>): string | undefined {
    return row.kind === 'txn'
        ? row.txn.postedAt
        : row.kind === 'split-parent'
            ? row.legs[0]?.postedAt
            : row.kind === 'split-leg'
                ? row.leg.postedAt
                : undefined;
}

/** The version of the header's row as the display rows show it now, the one an editor
 *  opened on it is seeded from; null when the header is not among them. */
export function openedVersionOf(
    displayRows: readonly DisplayRow<BankRow>[],
    headerId: string,
): number | null {
    const opened = displayRows.find((r) => rowHasHeader(r, headerId));
    if (opened === undefined) return null;
    return opened.kind === 'txn' ? opened.txn.version
        : opened.kind === 'split-parent' ? opened.legs[0]!.version
        : opened.leg.version;
}

/**
 * The representative parent row of a split: the canonical leg with the group's net amount
 * and balance-after-last-leg, and the transaction's memo and tags, so a surface reads the
 * parent's figures off one row (no in-surface group math, no header reads). A category's
 * split paid from accounts in different currencies has no net (ADR-0114 D7): the 0 that
 * stands in for it is never printed, the surface reads the legs and shows the mixed
 * marker.
 */
export function splitParentRow(legs: readonly BankRow[]): BankRow {
    const canonical = legs[0]!;
    return {
        ...splitParentNotes(canonical, legs),
        amount: groupAmount(legs) ?? 0,
        balanceAfter: groupBalanceAfter(legs),
        balanceRateUnavailable: groupBalanceRateUnavailable(legs),
    };
}

// ---- The category trail --------------------------------------------------------------

/**
 * A category's register is reached from the Categories tree, so its breadcrumb walks that
 * tree: Categories / Food / Groceries. The ancestors only (the leaf is the account's own
 * name), nearest last; a cycle in the parent links ends the walk.
 */
export function categoryTrailOf(
    accounts: readonly AccountSummary[],
    accountId: string,
    parentId: string | null | undefined,
): { id: string; name: string }[] {
    const byId = new Map(accounts.map((a) => [a.id, a] as const));
    const trail: { id: string; name: string }[] = [];
    const seen = new Set<string>([accountId]);
    let next = parentId ?? null;
    while (next !== null && !seen.has(next)) {
        seen.add(next);
        const parent = byId.get(next);
        if (parent === undefined) break;
        trail.unshift({ id: parent.id, name: parent.name });
        next = parent.parentId;
    }
    return trail;
}

// ---- Selection -----------------------------------------------------------------------

/**
 * Whether an explicit selection includes a read-only row (the row's `isReadOnly`): an
 * investment event's counterpart, or a split line seen from its other side; its owner is
 * another register. Bulk Delete sends the selection to `/transactions/bulk-delete`, so a
 * read-only row would either mutate a cross-domain header or 422 mid-batch.
 *
 * Only meaningful for an 'explicit' selection (false in 'all'-mode): there the server
 * restricts bulk operations to headers with a row this register can edit, by the same
 * stored read-only flag the row carries, so unloaded read-only rows are excluded
 * server-side, with nothing for the client to audit. Only plain rows are probed: a split
 * parent's own side is the one that owns the split.
 */
export function selectionIncludesReadOnlyRow(
    selection: SelectionRequest,
    displayRows: readonly DisplayRow<BankRow>[],
): boolean {
    if (selection.kind !== 'explicit') return false;
    const selectedIds = new Set(selection.headerIds);
    for (const row of displayRows) {
        if (row.kind !== 'txn') continue;
        if (!selectedIds.has(row.txn.headerId)) continue;
        if (row.txn.isReadOnly) return true;
    }
    return false;
}

/**
 * Move's refusal, which does not share Delete's gate.
 *
 * "Read-only" means this row's canonical owner is elsewhere, which is exactly right for
 * Delete: removing a split's counter-side from here would destroy a transaction another
 * account owns. A move touches only the legs sitting on THIS register's account, so a
 * split's leg can be recategorised from here without the rest of the transaction noticing,
 * and borrowing Delete's rule would block that.
 *
 * What stays blocked is an investment-owned row on a non-category register: moving the
 * brokerage's own leg would leave its holdings on the account the cash just left. On a
 * CATEGORY register the leg is the category leg, which no holding derives from (migration
 * 068: holdings come only from legs carrying a security_id), so there is nothing to
 * strand and a dividend's category can be corrected like any other.
 *
 * The sentence that says why, or null when the move is allowed. 'all'-mode is never
 * refused here: the server restricts it to rows this register can edit.
 */
export function moveRefusal(
    selection: SelectionRequest,
    displayRows: readonly DisplayRow<BankRow>[],
    isCategory: boolean,
): string | null {
    if (isCategory) return null;
    if (selection.kind !== 'explicit') return null;
    const selectedIds = new Set(selection.headerIds);
    for (const row of displayRows) {
        if (row.kind !== 'txn') continue;
        if (!selectedIds.has(row.txn.headerId)) continue;
        if (isInvestmentOwnedRow(row.txn)) return BANK_BULK_REFUSALS.move;
    }
    return null;
}

/** What the bank register says of a selection in the shared selection view: which explicit
 *  selections include a read-only row, and Delete's title. */
export const BANK_SELECTION_RULES: RegisterSelectionRules<BankRow> = {
    selectionIncludesReadOnlyRow,
    deleteTitle: bankBulkDeleteTitle,
};
