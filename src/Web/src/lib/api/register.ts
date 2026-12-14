// Register read endpoint + universal mutations (recon-status,
// delete). The read surface is universal across account-type
// domains; recon-status and delete also apply to any row
// regardless of domain. Bank-specific create/PATCH live in
// [./bank.ts]; investment-specific in [./investment.ts] (lands
// with A4.c.3). See ADR-0030.

import type {
    DeleteTransactionResponse,
    HeaderBalanceDto,
    IndexBucketDto,
    InvestmentRow,
    LedgerEntriesPage,
    RegisterPage,
    SetReconStatusRequest,
} from '../types/register';
import { request } from './_request';
import { ifMatchHeaders } from './transactionVersion';

/** Direction values for the cursor (mirror of `RegisterRepository.DirectionBefore/After`). */
export type RegisterDirection = 'before' | 'after';

/** Server-side status values (mig 164). The UI's `all` = omit; `hidden` = the
 *  separate `hidden` flag, not this. */
export type RegisterServerStatus =
    'cleared' | 'uncleared' | 'reconciling' | 'scheduled' | 'needs_review';

/**
 * Server-side register filter (mig 164). Mirror of the API's `RegisterFilter`
 * query params. Every field optional; omitted ⇒ no-op. Applied by the server's
 * register filter (`RegisterQuery.Filtered`) so the windowed keyset cursor
 * walks only matching entries — the reason filtering can't be client-side (it
 * only sees the loaded window). Dates are `YYYY-MM-DD`.
 */
export interface RegisterFilterArgs {
    search?: string;
    dateFrom?: string;
    dateTo?: string;
    amountMin?: number;
    amountMax?: number;
    /** Securities, any of which matches (ADR-0076). An empty list is read as
     *  absent everywhere: {@link isRegisterFilterActive}, {@link sameRegisterFilter}
     *  and the query string. */
    securityIds?: string[];
    /** Tag NAMES (the API matches by name), any of which matches. */
    tags?: string[];
    /** Counterparty account ids, any of which matches. */
    categoryIds?: string[];
    status?: RegisterServerStatus;
    /** Caller's LOCAL calendar date (YYYY-MM-DD) so "scheduled" matches the
     *  user's date, not the server's UTC one. */
    today?: string;
    /**
     * Widen a CATEGORY register to its descendants (mig 226).
     *
     * A parent category holds no postings of its own — they are all on its
     * children — so without this its register is empty while every other screen
     * reports money against it. Meaningless for a real account, which has no
     * tree, and omitted from the query string when false so ordinary registers
     * keep their existing URLs and cache keys.
     */
    includeSubcategories?: boolean;
}

/** True when any *user* filter dimension is set. Excludes `status` (owned by
 *  the status tabs) and `today` (set by the controller), so toggling a status
 *  tab never lights up the filter chrome. One definition — the popover's
 *  active styling and both register pages' match-count share it (no drift). */
export function isRegisterFilterActive(f: RegisterFilterArgs): boolean {
    return !!(
        f.search
        || f.dateFrom
        || f.dateTo
        || f.amountMin !== undefined
        || f.amountMax !== undefined
        || (f.categoryIds?.length ?? 0) > 0
        || (f.tags?.length ?? 0) > 0
        || (f.securityIds?.length ?? 0) > 0
        // `includeSubcategories` is deliberately NOT here. It is a SCOPE —
        // which register you are looking at — not a filter narrowing it, and
        // treating it as one put it in the chip row next to "food" and
        // "Category: Groceries", where removing it reads as clearing a search
        // rather than leaving the subtree. It has its own persistent toggle in
        // the controls bar, which shows its state without pretending to be a
        // filter. The bucket/page query keys hash the whole filter object, so
        // the rail still re-derives when it changes.
    );
}

/** The dimensions that hold a list of values. */
const LIST_KEYS = ['securityIds', 'tags', 'categoryIds'] as const satisfies readonly (keyof RegisterFilterArgs)[];

/** True when two lists hold the same values, whatever their order: a filter's
 *  list is a set (any of its values matches), and an empty one is no list. */
function sameValues(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
    const x = new Set(a ?? []);
    const y = new Set(b ?? []);
    if (x.size !== y.size) return false;
    for (const v of x) if (!y.has(v)) return false;
    return true;
}

/** True when two filters ask for the same rows: every dimension equal, and a
 *  dimension left out the same as one set to undefined. A list dimension (security,
 *  tag, category) is the same when it holds the same VALUES in any order, and an
 *  empty list is the same as none. The register's readers
 *  key on the filter object (a new one re-reads the window and resets the
 *  selection, ADR-0024), so a control whose edit leaves every dimension as it
 *  was hands up no new object; this is the test it makes. */
export function sameRegisterFilter(a: RegisterFilterArgs, b: RegisterFilterArgs): boolean {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof RegisterFilterArgs>;
    for (const key of keys) {
        if ((LIST_KEYS as readonly string[]).includes(key)) {
            if (!sameValues(a[key as (typeof LIST_KEYS)[number]], b[key as (typeof LIST_KEYS)[number]])) return false;
        } else if (a[key] !== b[key]) return false;
    }
    return true;
}

/** Per-status entry counts (mig 165) for the status dropdown's badges. Mirror
 *  of the API's `RegisterStatusCounts`. Every count respects the active
 *  NON-status filter; `needsReview` overlaps the recon buckets (separate
 *  dimension), so the buckets don't sum to `all`. */
export interface RegisterStatusCounts {
    all: number;
    cleared: number;
    uncleared: number;
    reconciling: number;
    scheduled: number;
    needsReview: number;
    hidden: number;
}

/** Serialize a {@link RegisterFilterArgs} onto a query string (shared by the
 *  register page + the scroll-track buckets so both filter identically). */
function appendFilterParams(params: URLSearchParams, filter?: RegisterFilterArgs): void {
    if (!filter) return;
    if (filter.search) params.set('search', filter.search);
    if (filter.dateFrom) params.set('date_from', filter.dateFrom);
    if (filter.dateTo) params.set('date_to', filter.dateTo);
    if (filter.amountMin !== undefined) params.set('amount_min', String(filter.amountMin));
    if (filter.amountMax !== undefined) params.set('amount_max', String(filter.amountMax));
    // A list dimension repeats its parameter, one per value (ADR-0076 amendment).
    for (const id of filter.securityIds ?? []) params.append('security_id', id);
    for (const name of filter.tags ?? []) params.append('tag', name);
    for (const id of filter.categoryIds ?? []) params.append('category_id', id);
    if (filter.status) params.set('status', filter.status);
    if (filter.today) params.set('today', filter.today);
    // Omitted when false, so an ordinary account register keeps the URL and
    // cache key it has always had.
    if (filter.includeSubcategories) params.set('include_subcategories', 'true');
}

export interface FetchRegisterArgs {
    ledgerId: string;
    /** The register's account (a category id works too). Required: what a row
     *  shows depends on whose register it is in, so this read has no ledger-wide
     *  form (the server refuses one with a 422). The ledger-wide list is its own
     *  read, {@link fetchTransactionEntries}, which draws each entry as its own
     *  account's register does. */
    accountId: string;
    /** Opaque continuation token from a prior page's
     *  `cursorForOlder` (when direction='before') or
     *  `cursorForNewer` (when direction='after'). Omitted on the
     *  canonical first page. */
    cursor?: string;
    /** Direction the cursor walks the timeline. Defaults to
     *  `'before'` server-side. */
    direction?: RegisterDirection;
    /** Header id to anchor on. When supplied, ignores `cursor`
     *  and returns a page with this header as the first entry
     *  (entry[0]) followed by strictly-older entries. Used by the
     *  "Show other side" navigation arrival path. */
    startingAtHeaderId?: string;
    /** Page size. Server clamps to [1, 500]; default 100 when omitted. */
    limit?: number;
    /** When true, returns soft-hidden rows instead of the visible
     *  register (ADR-0072 D1 — the Hidden view). Defaults to false. */
    hidden?: boolean;
    /** Server-side filter (mig 164). */
    filter?: RegisterFilterArgs;
    /** Column sort (mig 166). Omitted ⇒ the server default (date, desc).
     *  Changing it resets the windowed register — a new order needs a fresh
     *  keyset walk. Display-order only; never changes which entries match. */
    sort?: { column: string; dir: 'asc' | 'desc' };
}

/**
 * GET /api/ledgers/{ledgerId}/transactions — one page of the
 * register. Three call shapes (sliding-window pagination, migration 031):
 *
 * - **Initial / most-recent page**: omit cursor + direction +
 *   startingAtHeaderId. Returns the most-recent `limit` entries.
 * - **Continuation in either direction**: pass `cursor` + `direction`.
 *   `'before'` walks toward older entries; `'after'` walks toward newer.
 *   Result is always time-DESC ordered regardless of direction.
 * - **Focus arrival**: pass `startingAtHeaderId`. Returns a page
 *   anchored at that header (entry[0]) followed by older entries.
 *
 * Surfaces the API's 422 codes verbatim via `ApiError`:
 *   * `ledger-not-visible`         — caller has no grant on this ledger.
 *   * `account-not-in-ledger`      — accountId missing, or in another ledger.
 *   * `register-limit-invalid`     — supplied limit outside [1, 500].
 *   * `register-direction-invalid` — direction is neither 'before' nor 'after'.
 */
export function fetchRegister(args: FetchRegisterArgs): Promise<RegisterPage> {
    const params = new URLSearchParams();
    params.set('account_id', args.accountId);
    if (args.cursor !== undefined) params.set('cursor', args.cursor);
    if (args.direction !== undefined) params.set('direction', args.direction);
    if (args.startingAtHeaderId !== undefined)
        params.set('starting_at', args.startingAtHeaderId);
    if (args.limit !== undefined) params.set('limit', String(args.limit));
    if (args.hidden) params.set('hidden', 'true');
    appendFilterParams(params, args.filter);
    if (args.sort) {
        params.set('sort', args.sort.column);
        params.set('dir', args.sort.dir);
    }
    const query = params.toString();
    const suffix = query.length > 0 ? `?${query}` : '';
    return request<RegisterPage>(
        `/api/ledgers/${encodeURIComponent(args.ledgerId)}/transactions${suffix}`,
    );
}

/**
 * The cash-flow direction `GET /transactions/entries` filters by: the sign of the
 * amount each entry's row shows on its account (zero is neither). Not
 * {@link RegisterDirection}, the register's cursor direction.
 */
export type EntriesDirection = 'all' | 'inflow' | 'outflow';

export interface FetchTransactionEntriesArgs {
    /** `true`: only the entries awaiting review, the register's Needs review view.
     *  Omitted: every entry. */
    needsReview?: boolean;
    /** Omitted: the server's default, `all`. */
    direction?: EntriesDirection;
    /** The caller's local date (`YYYY-MM-DD`). When sent, entries dated after it
     *  (the register's Scheduled) are left out. */
    today?: string;
    /** Page size, 1 to 50; the server refuses anything else with 422
     *  `register-limit-invalid`, as the register page does. */
    limit: number;
}

/**
 * GET /api/ledgers/{ledgerId}/transactions/entries — the newest register entries
 * across the ledger, each drawn exactly as its own account's register draws it, with
 * that account's id and currency. One first page; it pages no further.
 *
 * 422 codes: `ledger-not-visible`, `register-limit-invalid`,
 * `transaction-entries-direction-invalid`.
 */
export function fetchTransactionEntries(
    ledgerId: string,
    args: FetchTransactionEntriesArgs,
): Promise<LedgerEntriesPage> {
    const params = new URLSearchParams();
    if (args.needsReview) params.set('needs_review', 'true');
    if (args.direction !== undefined) params.set('direction', args.direction);
    if (args.today !== undefined) params.set('today', args.today);
    params.set('limit', String(args.limit));
    return request<LedgerEntriesPage>(
        `/api/ledgers/${encodeURIComponent(ledgerId)}/transactions/entries?${params.toString()}`,
    );
}

/**
 * PUT /api/ledgers/{ledgerId}/transactions/{headerId}/recon-status —
 * set the reconciliation state on one header. Universal across
 * domains. The server manages the paired audit columns
 * (cleared_at / cleared_by_user_id) to keep the DB CHECK satisfied;
 * clients just declare the desired new state.
 *
 * 422 codes:
 *   * `transaction-recon-status-invalid` — status not one of
 *     uncleared / reconciling / cleared.
 *   * `transaction-not-in-ledger`        — supplied headerId is in
 *     another ledger.
 */
export function setReconStatus(
    ledgerId: string,
    headerId: string,
    body: SetReconStatusRequest,
): Promise<void> {
    return request<void>(
        `/api/ledgers/${encodeURIComponent(ledgerId)}/transactions/${encodeURIComponent(headerId)}/recon-status`,
        { method: 'PUT', body },
    );
}

/**
 * DELETE /api/ledgers/{ledgerId}/transactions/{headerId} — remove a
 * row from the user-visible register. Universal across domains. The
 * server picks hard-delete (manual entries, `external_id IS NULL`)
 * vs soft-hide (any feed / import-keyed row) and returns which
 * branch ran in the response.
 *
 * 422 codes:
 *   * `transaction-not-in-ledger` — supplied headerId is in another ledger.
 */
export function deleteTransaction(
    ledgerId: string,
    headerId: string,
    version: number,
): Promise<DeleteTransactionResponse> {
    return request<DeleteTransactionResponse>(
        `/api/ledgers/${encodeURIComponent(ledgerId)}/transactions/${encodeURIComponent(headerId)}`,
        { method: 'DELETE', headers: ifMatchHeaders(version) },
    );
}

/**
 * GET /api/ledgers/{ledgerId}/transactions/index-buckets?account_id=...
 * — one bucket per month-with-activity for the account's register,
 * ordered most-recent first. Drives the SPA's date-aware scroll-track
 * (the custom replacement for the native browser scrollbar — Google
 * Photos pattern).
 *
 * The result is small (≤ months-in-account-lifetime, typically a few
 * hundred at most) and stable across saves, so callers should cache it
 * via TanStack Query keyed on `(ledgerId, accountId, filterFingerprint)`
 * and invalidate when register mutations land.
 */
export function fetchIndexBuckets(
    ledgerId: string,
    accountId: string,
    opts?: { hidden?: boolean; filter?: RegisterFilterArgs },
): Promise<IndexBucketDto[]> {
    const params = new URLSearchParams({ account_id: accountId });
    if (opts?.hidden) params.set('hidden', 'true');
    appendFilterParams(params, opts?.filter);
    return request<IndexBucketDto[]>(
        `/api/ledgers/${encodeURIComponent(ledgerId)}/transactions/index-buckets?${params.toString()}`,
    );
}

/**
 * GET /api/ledgers/{ledgerId}/transactions/status-counts?account_id=...
 * — per-status entry counts for the status dropdown's badges. The endpoint
 * buckets across every status itself, so `status` is never sent (stripped
 * here defensively); the other filter dimensions narrow every count. Cache
 * keyed on `(ledgerId, accountId, non-status filter)`.
 */
export function fetchStatusCounts(
    ledgerId: string,
    accountId: string,
    opts?: { filter?: RegisterFilterArgs },
): Promise<RegisterStatusCounts> {
    const params = new URLSearchParams({ account_id: accountId });
    appendFilterParams(
        params,
        opts?.filter ? { ...opts.filter, status: undefined } : undefined,
    );
    return request<RegisterStatusCounts>(
        `/api/ledgers/${encodeURIComponent(ledgerId)}/transactions/status-counts?${params.toString()}`,
    );
}

/**
 * POST /api/ledgers/{ledgerId}/transactions/balances?account_id=...
 * — bulk fetch of (balance_after, net_amount) for the given header
 * ids on a specific account. Used by the SPA's after-save in-place
 * refresh path: fetch fresh balances for every header currently in
 * the register window, patch them via `register.mutateEntries`,
 * leave the rendered rows in place (no virtuoso data swap, no
 * scroll jump).
 *
 * Empty headerIds returns []. Missing headers (deleted or not on
 * this account) are silently absent from the response.
 */
export function fetchBalancesForHeaders(
    ledgerId: string,
    accountId: string,
    headerIds: readonly string[],
): Promise<HeaderBalanceDto[]> {
    return request<HeaderBalanceDto[]>(
        `/api/ledgers/${encodeURIComponent(ledgerId)}/transactions/balances?account_id=${encodeURIComponent(accountId)}`,
        { method: 'POST', body: { headerIds } },
    );
}

/**
 * GET /api/ledgers/{ledgerId}/transactions/{headerId}/legs —
 * full leg set for a single header across ALL accounts. Used by
 * the investment editor on re-open so legsToDraft can read the
 * off-account legs (income category, transfer destination, fee
 * category) — the register page only loads the legs scoped to the
 * account it's displaying.
 *
 * Returns all-`InvestmentRow` (ADR-0030 §2): the API projects every
 * leg of this header — including the off-account bank-domain category /
 * transfer / fee legs — with the full investment shape, because its
 * only caller is the investment editor's `legsToDraft`, which reads
 * `postingRole` / `securityId` / `quantity` off every leg regardless
 * of the owning account's domain.
 */
export function fetchHeaderLegs(
    ledgerId: string,
    headerId: string,
): Promise<InvestmentRow[]> {
    return request<InvestmentRow[]>(
        `/api/ledgers/${encodeURIComponent(ledgerId)}/transactions/${encodeURIComponent(headerId)}/legs`,
    );
}
