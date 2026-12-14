// Investment-domain transaction endpoints (ADR-0029). The
// `/investment-transactions` surface is distinct from the bank
// `/transactions` surface so each domain owns its own validation
// vocabulary + side-effects (FIFO lot consumption, holdings
// recompute, fee handling). Universal recon-status + delete live
// in [./register.ts]; bank create/PATCH in [./bank.ts].

import type {
    DeleteTransactionResponse,
    RegisterEntry,
} from '../types/register';
import type {
    CreateInvestmentTransactionRequest,
    CreateInvestmentTransactionResponse,
    OpenLotsDto,
    InvestmentMergeCandidate,
    PatchInvestmentTransactionRequest,
} from '../types/investment';
import { request } from './_request';
import { requestSavedEntries } from './savedEntries';
import { ifMatchHeaders, mergeBody, type MergeVersions } from './transactionVersion';

/**
 * POST /api/ledgers/{ledgerId}/investment-transactions — create
 * a new investment txn per the action × field matrix in ADR-0029.
 *
 * Server validates the request against the action's required-field
 * set and returns 422 with a structured code on rejection
 * (e.g. `investment-txn-shares-required`,
 * `investment-txn-account-not-investment`). The editor surfaces
 * the code to map to a per-field error message.
 */
export function createInvestmentTransaction(
    ledgerId: string,
    body: CreateInvestmentTransactionRequest,
): Promise<CreateInvestmentTransactionResponse> {
    return request<CreateInvestmentTransactionResponse>(
        `/api/ledgers/${encodeURIComponent(ledgerId)}/investment-transactions`,
        { method: 'POST', body },
    );
}

/**
 * PATCH /api/ledgers/{ledgerId}/investment-transactions/{headerId} —
 * full postings reshape per ADR-0025. The supplied body IS the new
 * state of the world; null on a field means null in the saved state.
 *
 * When <c>accountId</c> is supplied, the response is every freshly-
 * resolved entry the saved header has on that account
 * (<c>SavedHeaderEntries</c>) — used by the SPA to swap that header's
 * rows in place (via <c>replaceHeaderEntries</c>) without losing scroll
 * position or row order. It resolves to an empty list when the header has
 * none there, and when <c>accountId</c> is omitted (the endpoint replies 204).
 *
 * Same 422 vocabulary as POST plus `transaction-not-in-ledger`
 * (header doesn't exist or wrong ledger) and
 * `investment-txn-header-not-investment` (header is a bank-shape
 * row — go to /transactions instead).
 */
export function patchInvestmentTransaction(
    ledgerId: string,
    headerId: string,
    body: PatchInvestmentTransactionRequest & { version: number },
    accountId?: string,
): Promise<RegisterEntry[]> {
    const url = accountId
        ? `/api/ledgers/${encodeURIComponent(ledgerId)}/investment-transactions/${encodeURIComponent(headerId)}?account_id=${encodeURIComponent(accountId)}`
        : `/api/ledgers/${encodeURIComponent(ledgerId)}/investment-transactions/${encodeURIComponent(headerId)}`;
    return requestSavedEntries(url, { method: 'PATCH', body });
}

/**
 * Accept an imported investment row as-is, changing no field.
 *
 * The twin of `approveTransaction`. Accepting through a wholesale PATCH would
 * mean re-sending every field, and any field the caller rebuilds imperfectly
 * gets silently written back — accepting should change nothing.
 */
export function approveInvestmentTransaction(
    ledgerId: string,
    headerId: string,
    accountId: string | undefined,
    version: number,
): Promise<RegisterEntry[]> {
    const base = `/api/ledgers/${encodeURIComponent(ledgerId)}/investment-transactions/${encodeURIComponent(headerId)}/approve`;
    const url = accountId ? `${base}?account_id=${encodeURIComponent(accountId)}` : base;
    return requestSavedEntries(url, { method: 'POST', headers: ifMatchHeaders(version) });
}

/**
 * Fold `headerId` into `fromHeaderId` — the investment twin of
 * `mergeTransaction`, same inverted direction and same response (the
 * SURVIVOR's entries).
 */
export function mergeInvestmentTransaction(
    ledgerId: string,
    headerId: string,
    fromHeaderId: string,
    accountId: string | undefined,
    versions: MergeVersions,
): Promise<RegisterEntry[]> {
    const base = `/api/ledgers/${encodeURIComponent(ledgerId)}/investment-transactions/${encodeURIComponent(headerId)}/merge`;
    const url = accountId ? `${base}?account_id=${encodeURIComponent(accountId)}` : base;
    return requestSavedEntries(url, { method: 'POST', body: mergeBody(fromHeaderId, versions) });
}

/**
 * DELETE /api/ledgers/{ledgerId}/investment-transactions/{headerId} —
 * hard-delete manual rows / soft-hide imported rows (mirrors the
 * bank-side policy; load-bearing for the queued SimpleFIN
 * brokerage feed per ADR-0029).
 *
 * Response carries `{ kind: 'hard-deleted' | 'soft-hidden' }` so
 * the editor can show the right confirmation toast.
 */
export function deleteInvestmentTransaction(
    ledgerId: string,
    headerId: string,
    version: number,
): Promise<DeleteTransactionResponse> {
    return request<DeleteTransactionResponse>(
        `/api/ledgers/${encodeURIComponent(ledgerId)}/investment-transactions/${encodeURIComponent(headerId)}`,
        { method: 'DELETE', headers: ifMatchHeaders(version) },
    );
}

/**
 * GET /api/ledgers/{ledgerId}/investment-transactions/{headerId}/merge-candidates —
 * settled investment rows the edited (fresh, needs-review) row could fold
 * into: same brokerage + security, matching principal (or quantity), within
 * ±7 effective days. Drives the editor's "Merge candidates" strip; picking
 * one folds the edited row into it on save, through
 * {@link mergeInvestmentTransaction}. Empty array when the row isn't
 * merge-eligible (mirrors the bank client).
 */
export function fetchInvestmentMergeCandidates(
    ledgerId: string,
    headerId: string,
): Promise<InvestmentMergeCandidate[]> {
    return request<InvestmentMergeCandidate[]>(
        `/api/ledgers/${encodeURIComponent(ledgerId)}/investment-transactions/${encodeURIComponent(headerId)}/merge-candidates`,
    );
}

/**
 * GET /api/ledgers/{ledgerId}/accounts/{accountId}/securities/{securityId}/lots —
 * open lots on a (brokerage, security) ordered ASC by `acquired_at`
 * (FIFO consumption order). Drives the editor's Sell / SellX / transfer
 * preview popover (A4.c.4).
 *
 * With `asOf`, the position at that instant, from the FIFO walk; with
 * `excludeHeaderId` too, without that transaction (FU-097). That is what a
 * sale being edited actually met: today's lots know only today, so editing
 * an old sale on a since-closed account against them would show "no open lots".
 *
 * With `transfer`, the draft is a transfer of shares: the lots are the ones its
 * save plans, held where it stands among transfers at its instant. Without it,
 * the draft is a sale: the lots held where it stands among the sales at its
 * instant, before every transfer there. `mayDiffer` says when a new one's place
 * there is not yet known (ADR-0119).
 */
export function fetchOpenLots(
    ledgerId: string,
    accountId: string,
    securityId: string,
    options: { asOf?: string; excludeHeaderId?: string | null; transfer?: boolean } = {},
): Promise<OpenLotsDto> {
    // `detail` opts in to the `{ lots, mayDiffer }` reply; without it the server
    // answers the plain array an app from before `mayDiffer` reads (ADR-0119 D14).
    const query = new URLSearchParams({ detail: 'true' });
    if (options.asOf) query.set('as_of', options.asOf);
    if (options.excludeHeaderId) query.set('exclude_header_id', options.excludeHeaderId);
    if (options.transfer) query.set('transfer', 'true');
    return request<OpenLotsDto>(
        `/api/ledgers/${encodeURIComponent(ledgerId)}/accounts/${encodeURIComponent(accountId)}/securities/${encodeURIComponent(securityId)}/lots?${query.toString()}`,
    );
}
