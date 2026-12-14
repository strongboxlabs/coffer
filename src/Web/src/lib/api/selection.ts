// Bulk selection endpoints (ADR-0024).

import type {
    BulkApproveResponse,
    BulkDeleteResponse,
    BulkEditResponse,
    BulkEditValue,
    BulkMoveAccountResponse,
    BulkReconStatusResponse,
    BulkUnhideResponse,
    SelectionRequest,
    VersionedSelectionRequest,
    SelectionSummary,
} from '../types/selection';
import type { ReconStatus } from '../types/register';
import { request } from './_request';

/**
 * POST /api/ledgers/{ledgerId}/transactions/selection-summary — count
 * and account-scoped sum for a selection. Drives the bulk-action
 * footer's "N selected · Σ $X.XX" readout. Single source of truth so
 * the SPA stays correct even when selected rows are evicted from the
 * windowed register.
 *
 * Surfaces the API's 422 codes verbatim via `ApiError`:
 *   * `selection-kind-invalid`           — kind ∉ { explicit, all }.
 *   * `account-not-in-ledger`            — no accountId.
 *   * `selection-empty`                  — explicit mode with no ids.
 *   * `selection-status-filter-invalid`  — statusFilter ∉ valid set.
 *   * `selection-exclude-too-large`      — excludeIds/headerIds > 10000.
 *   * `ledger-not-visible`               — caller has no grant.
 */
export function fetchSelectionSummary(
    ledgerId: string,
    selection: SelectionRequest,
    signal?: AbortSignal,
): Promise<SelectionSummary> {
    return request<SelectionSummary>(
        `/api/ledgers/${encodeURIComponent(ledgerId)}/transactions/selection-summary`,
        { method: 'POST', body: selection, signal },
    );
}

/**
 * POST /api/ledgers/{ledgerId}/transactions/bulk-recon-status — apply
 * a single status to the selection's legs on `accountId` in one atomic
 * upsert. Reconciliation is per-account (ADR-0082), so the register passes
 * the account it's showing. Returns the number of rows affected.
 */
export function bulkSetReconStatus(
    ledgerId: string,
    selection: SelectionRequest,
    accountId: string,
    status: ReconStatus,
): Promise<BulkReconStatusResponse> {
    return request<BulkReconStatusResponse>(
        `/api/ledgers/${encodeURIComponent(ledgerId)}/transactions/bulk-recon-status`,
        { method: 'POST', body: { selection, status, accountId } },
    );
}

/**
 * POST /api/ledgers/{ledgerId}/transactions/bulk-delete — apply the
 * per-row hard-delete vs soft-hide policy across every header in
 * the selection inside one transaction. Caller surfaces a typed-
 * confirmation dialog for large counts (ADR-0024 threshold).
 * `selection-includes-read-only`: an explicit selection names a row this
 * register shows read-only; nothing is deleted (also bulk-unhide and
 * bulk-move-account).
 */
export function bulkDeleteTransactions(
    ledgerId: string,
    selection: VersionedSelectionRequest,
): Promise<BulkDeleteResponse> {
    return request<BulkDeleteResponse>(
        `/api/ledgers/${encodeURIComponent(ledgerId)}/transactions/bulk-delete`,
        { method: 'POST', body: { selection } },
    );
}

/**
 * POST /api/ledgers/{ledgerId}/transactions/bulk-unhide (ADR-0072 D2) —
 * un-hide every (hidden) header in the selection in one transaction,
 * recomputing balances + holdings. The selection carries
 * `statusFilter: 'hidden'` (the Hidden view).
 */
export function bulkUnhideTransactions(
    ledgerId: string,
    selection: VersionedSelectionRequest,
): Promise<BulkUnhideResponse> {
    return request<BulkUnhideResponse>(
        `/api/ledgers/${encodeURIComponent(ledgerId)}/transactions/bulk-unhide`,
        { method: 'POST', body: { selection } },
    );
}

/**
 * POST /api/ledgers/{ledgerId}/transactions/bulk-approve (FU-030) — approve
 * every selected row that still needs review, whole or not at all. The
 * response is the count; the register reloads its window. A selection that
 * names a read-only row or one an in-kind transfer holds is refused whole
 * (`selection-includes-read-only`, `in-kind-row-locked`).
 */
export function bulkApproveTransactions(
    ledgerId: string,
    selection: VersionedSelectionRequest,
): Promise<BulkApproveResponse> {
    return request<BulkApproveResponse>(
        `/api/ledgers/${encodeURIComponent(ledgerId)}/transactions/bulk-approve`,
        { method: 'POST', body: { selection } },
    );
}

/**
 * POST /api/ledgers/{ledgerId}/transactions/bulk-set-{payee,memo,date,tags,category}
 * (FU-027) — set one field on the whole selection, all-or-nothing. An explicit selection
 * that names a row that cannot take the edit is refused whole (`bulk-edit-refused`, its
 * detail naming the rows and why); a select-all leaves such rows out and the answer counts
 * them by reason. Also `selection-includes-read-only`, `in-kind-row-locked`,
 * `transaction-date-null`, `transaction-patch-empty`, `account-not-in-ledger` and
 * `account-inactive` (category), verbatim via `ApiError`.
 */
export function bulkEditTransactions(
    ledgerId: string,
    selection: VersionedSelectionRequest,
    value: BulkEditValue,
): Promise<BulkEditResponse> {
    const base = `/api/ledgers/${encodeURIComponent(ledgerId)}/transactions`;
    switch (value.field) {
        case 'payee':
            return request<BulkEditResponse>(`${base}/bulk-set-payee`, {
                method: 'POST', body: { selection, payee: value.payee },
            });
        case 'memo':
            return request<BulkEditResponse>(`${base}/bulk-set-memo`, {
                method: 'POST', body: { selection, memo: value.memo },
            });
        case 'date':
            return request<BulkEditResponse>(`${base}/bulk-set-date`, {
                method: 'POST', body: { selection, date: value.date },
            });
        case 'tags':
            return request<BulkEditResponse>(`${base}/bulk-set-tags`, {
                method: 'POST', body: { selection, tags: value.tags },
            });
        case 'category':
            return request<BulkEditResponse>(`${base}/bulk-set-category`, {
                method: 'POST', body: { selection, categoryId: value.categoryId },
            });
    }
}

/**
 * POST /api/ledgers/{ledgerId}/transactions/bulk-move-account
 * (ADR-0072 D3) — move the whole (account-scoped) selection to another
 * account, all-or-nothing. Surfaces the 422 guard codes verbatim:
 *   * `transaction-header-is-investment`         — a selected investment txn's money leg
 *                                                  (only a cash-only transfer may leave a
 *                                                  brokerage for a bank).
 *   * `transaction-move-target-invalid`          — target is not in this ledger.
 *   * `transaction-move-domain-crossed`          — a category ↔ account move.
 *   * `account-inactive`                         — the target is deactivated.
 *   * `transaction-move-source-required`         — the selection's account is not in this ledger.
 *   * `transaction-move-target-same-as-source`   — target === source.
 *   * `transaction-move-split-to-investment`     — a split headed to an investment account.
 *   * `transaction-move-split-from-investment`   — a split leaving one for a bank.
 *   * `transaction-move-collision`               — target already on a selected row.
 *   * `selection-includes-read-only`             — an explicit selection names a row
 *                                                  this register shows read-only.
 *   * `relabel-pair-not-representable`, `relabel-places-exceed-currency` — see below.
 *
 * A move relabels (ADR-0114 D13): the figures are kept and read in the target's
 * currency. The answer says how many mirrored pairs now carry two amounts. Its
 * `relabel-places-exceed-currency` refusal carries `count` (how many transactions have
 * a leg that does not fit, a category's mirror not counted again and a transaction
 * merged into another left out, ADR-0114 D15), `accountFigures` (empty on a move, which
 * moves no account's own figures), `currencyCode` and `places`. A move of one
 * transaction is an explicit selection of one.
 */
export function bulkMoveToAccount(
    ledgerId: string,
    selection: VersionedSelectionRequest,
    targetAccountId: string,
): Promise<BulkMoveAccountResponse> {
    return request<BulkMoveAccountResponse>(
        `/api/ledgers/${encodeURIComponent(ledgerId)}/transactions/bulk-move-account`,
        { method: 'POST', body: { selection, targetAccountId } },
    );
}
