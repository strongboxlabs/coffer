// Category-management API types (Slice A). Categories ARE accounts
// (`accountType === 'category'`), but the manage-categories panel (the
// Categories tab of Structure) talks to the dedicated /categories endpoints, which carry the
// hierarchy + usage shape the tree needs. Create / rename / activate
// continue to reuse the accounts endpoints (./account.ts).

import type { RateUnavailable } from './conversion';

/**
 * Mirror of API `Coffer.Api.Contracts.CategoryNode`. One category in the
 * management tree, with the hierarchy pointer plus the usage counts the
 * tree shows and uses to gate Delete: `transactionCount` (legs posting
 * to it) and `childCount` (sub-categories). The server stays
 * authoritative on Delete; these counts only drive the UI affordance.
 */
export interface CategoryNode {
    id: string;
    name: string;
    categoryKind: string;
    parentId: string | null;
    isActive: boolean;
    isSystem: boolean;
    /** The category's edit version (FU-100, ADR-0126): sent back by a rename, reparent,
     *  merge or delete so a write against a row that has moved on is refused. */
    version: number;
    transactionCount: number;
    childCount: number;
    /** Signed sum of the category's own leg amounts, each converted into the
     *  ledger's reporting currency at its transaction's date (ADR-0114 D7).
     *  Expense categories net positive, income net negative (double-entry sign);
     *  the panel normalizes the sign per kind so both read as positive
     *  magnitudes under their section headers. Null when a leg needs a missing
     *  rate, named in `rateUnavailable` (ADR-0114 D9). */
    total: number | null;
    /** Absent when nothing is missing. */
    rateUnavailable?: RateUnavailable[];
}

/**
 * Mirror of API `Coffer.Api.Contracts.CategoryListDto`, the body of
 * `GET /api/ledgers/{ledgerId}/categories`: every category, and the currency their
 * figures are in. A category has no currency of its own (ADR-0109 D9), so
 * `currencyCode` is the ledger's reporting currency, which every total is
 * converted into (ADR-0114 D7).
 */
export interface CategoryList {
    categories: CategoryNode[];
    currencyCode: string;
}

/** Body of `PATCH /api/ledgers/{ledgerId}/categories/{id}/parent`.
 *  `null` moves the category to the top level. */
export interface ReparentCategoryRequest {
    parentId: string | null;
    /** The version of the category being moved, as the tree showed it. */
    version: number;
}

/** Body of `POST /api/ledgers/{ledgerId}/categories/{id}/merge`.
 *  `dryRun` returns the counts that would move without writing. */
export interface MergeCategoryRequest {
    targetId: string;
    dryRun?: boolean;
    /** The version of the category being folded away (the source), as the tree showed it. */
    version: number;
}

/** Response of the merge endpoint — counts moved (or that would move,
 *  when `dryRun`). */
export interface MergeCategoryResponse {
    transactionsMoved: number;
    childrenReparented: number;
    dryRun: boolean;
    /** Budget targets of the source the destination kept, summed into its own where both
     *  held one for the same month. Zero on a dry run. */
    budgetTargetsMoved: number;
    /** Targets dropped because a category above them already held one for that month:
     *  anything beneath the destination (the source's sub-categories and its own) against
     *  the destination's, and what arrived against the destination's ancestors'. Zero on a
     *  dry run. */
    budgetTargetsDropped: number;
    /** Saved reports the merging user can see whose category filter now names the
     *  destination (ADR-0104 D3). Another member's private report is repointed too, and
     *  never counted here. Zero on a dry run, which does not preview them. */
    savedReportsRepointed: number;
}
