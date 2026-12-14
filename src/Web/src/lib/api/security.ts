// Securities catalog endpoints (slice A3).

import type {
    SecuritySummary,
    SecurityDetail,
    SecurityHoldings,
    CreateSecurityRequest,
    PatchSecurityRequest,
    SecurityTransactionsPage,
    SecurityPricesPage,
    CreateSecurityPriceRequest,
    PatchSecurityPriceRequest,
    SecurityComponent,
    SecurityVersionAnswer,
} from '../types/security';
import { request } from './_request';
import { todayQuery, withToday } from './_today';
import { ENTITY_VERSION_MEMBER, ifMatchHeaders } from './entityVersion';

/**
 * GET /api/ledgers/{ledgerId}/securities — full catalog row list,
 * optionally filtered by case-insensitive substring search on
 * ticker / cusip / name. Quantities and prices are current on the
 * user's local date, sent as the register sends it.
 *
 * 422 codes: `ledger-not-visible`.
 */
export function fetchSecurities(
    ledgerId: string,
    search?: string,
): Promise<SecuritySummary[]> {
    const params = new URLSearchParams();
    if (search && search.trim().length > 0) params.set('q', search.trim());
    return request<SecuritySummary[]>(
        `/api/ledgers/${encodeURIComponent(ledgerId)}/securities?${withToday(params).toString()}`,
    );
}

/**
 * GET /api/ledgers/{ledgerId}/securities/{securityId} — hero data +
 * most-recent 10 price points. The hero's figures are current on the
 * user's local date, sent as the register sends it.
 *
 * 422 codes: `ledger-not-visible`, `security-not-in-ledger`.
 */
export function fetchSecurity(
    ledgerId: string,
    securityId: string,
): Promise<SecurityDetail> {
    return request<SecurityDetail>(
        `/api/ledgers/${encodeURIComponent(ledgerId)}/securities/${encodeURIComponent(securityId)}${todayQuery()}`,
    );
}

/**
 * GET /api/ledgers/{ledgerId}/securities/{securityId}/holdings — where the security is
 * held today: each brokerage's position with its open lots, in its own currency, and the
 * total in the reporting currency. Current on the user's local date.
 *
 * 422 codes: `ledger-not-visible`, `security-not-in-ledger`.
 */
export function fetchSecurityHoldings(
    ledgerId: string,
    securityId: string,
): Promise<SecurityHoldings> {
    return request<SecurityHoldings>(
        `/api/ledgers/${encodeURIComponent(ledgerId)}/securities/${encodeURIComponent(securityId)}/holdings${todayQuery()}`,
    );
}

/**
 * POST /api/ledgers/{ledgerId}/securities — create a new security.
 * Returns `{ securityId }`.
 *
 * 422 codes: `ledger-not-visible`, `security-name-required`,
 * `security-asset-class-invalid`, `security-duplicate-ticker`,
 * `security-duplicate-cusip`.
 */
export function createSecurity(
    ledgerId: string,
    body: CreateSecurityRequest,
): Promise<{ securityId: string }> {
    return request<{ securityId: string }>(
        `/api/ledgers/${encodeURIComponent(ledgerId)}/securities`,
        { method: 'POST', body },
    );
}

/**
 * PATCH /api/ledgers/{ledgerId}/securities/{securityId} — partial
 * update. Omitted fields are left alone; empty-string clears.
 *
 * 422 codes: same as POST plus `security-not-in-ledger`.
 */
export function patchSecurity(
    ledgerId: string,
    securityId: string,
    body: PatchSecurityRequest,
): Promise<SecurityVersionAnswer> {
    // The API answers 204 and puts the new version in the ETag header: one more than the
    // version sent (a write bumps once). request() does not surface headers, so the answer
    // is that rule. Kept here, with replaceSecurityComponents, as the only place it lives.
    return request<void>(
        `/api/ledgers/${encodeURIComponent(ledgerId)}/securities/${encodeURIComponent(securityId)}`,
        { method: 'PATCH', body },
    ).then(() => ({ version: body.version + 1 }));
}

/**
 * GET /api/ledgers/{ledgerId}/securities/{securityId}/transactions —
 * cursor-paginated list of investment legs that reference this
 * security. The Detail page uses this for the "Recent transactions"
 * panel with a "Load more" affordance.
 */
export function fetchSecurityTransactions(
    ledgerId: string,
    securityId: string,
    options?: { cursor?: string | null; limit?: number },
): Promise<SecurityTransactionsPage> {
    const params = new URLSearchParams();
    if (options?.cursor) params.set('cursor', options.cursor);
    if (options?.limit !== undefined) params.set('limit', String(options.limit));
    const qs = params.toString().length > 0 ? `?${params.toString()}` : '';
    return request<SecurityTransactionsPage>(
        `/api/ledgers/${encodeURIComponent(ledgerId)}/securities/${encodeURIComponent(securityId)}/transactions${qs}`,
    );
}

/**
 * GET .../securities/{sid}/prices — cursor-paginated price list.
 * Backs the Detail page's collapsible Prices section.
 */
export function fetchSecurityPrices(
    ledgerId: string,
    securityId: string,
    options?: { cursor?: string | null; limit?: number },
): Promise<SecurityPricesPage> {
    const params = new URLSearchParams();
    if (options?.cursor) params.set('cursor', options.cursor);
    if (options?.limit !== undefined) params.set('limit', String(options.limit));
    const qs = params.toString().length > 0 ? `?${params.toString()}` : '';
    return request<SecurityPricesPage>(
        `/api/ledgers/${encodeURIComponent(ledgerId)}/securities/${encodeURIComponent(securityId)}/prices${qs}`,
    );
}

/** POST .../securities/{sid}/prices — append a new price.
 *  422 codes: `security-price-required`, `security-price-date-required`,
 *  `security-price-date-conflict` (PATCH the existing row instead),
 *  `security-price-high-low-invalid`, `security-price-currency-required` (no
 *  currency given and the security has no default to take), and
 *  `security-price-currency-invalid` (not three characters once trimmed). */
export function addSecurityPrice(
    ledgerId: string,
    securityId: string,
    body: CreateSecurityPriceRequest,
): Promise<{ priceId: string }> {
    return request<{ priceId: string }>(
        `/api/ledgers/${encodeURIComponent(ledgerId)}/securities/${encodeURIComponent(securityId)}/prices`,
        { method: 'POST', body },
    );
}

/** PATCH .../securities/{sid}/prices/{priceId}. 422
 *  `security-price-currency-invalid` for a currency that is not three characters once trimmed. */
export function patchSecurityPrice(
    ledgerId: string,
    securityId: string,
    priceId: string,
    body: PatchSecurityPriceRequest,
): Promise<void> {
    return request<void>(
        `/api/ledgers/${encodeURIComponent(ledgerId)}/securities/${encodeURIComponent(securityId)}/prices/${encodeURIComponent(priceId)}`,
        { method: 'PATCH', body },
    );
}

/** GET .../securities/{sid}/components — multi-asset look-through sleeves. */
export function fetchSecurityComponents(
    ledgerId: string,
    securityId: string,
): Promise<SecurityComponent[]> {
    return request<SecurityComponent[]>(
        `/api/ledgers/${encodeURIComponent(ledgerId)}/securities/${encodeURIComponent(securityId)}/components`,
    );
}

/** PUT .../securities/{sid}/components — replace the whole look-through set.
 *  422 codes: `security-not-in-ledger`, `security-components-invalid`. */
export function replaceSecurityComponents(
    ledgerId: string,
    securityId: string,
    components: SecurityComponent[],
    version: number,
): Promise<SecurityVersionAnswer> {
    return request<void>(
        `/api/ledgers/${encodeURIComponent(ledgerId)}/securities/${encodeURIComponent(securityId)}/components`,
        { method: 'PUT', body: { components, [ENTITY_VERSION_MEMBER]: version } },
    ).then(() => ({ version: version + 1 }));
}

/** DELETE .../securities/{sid}/prices/{priceId}. The security's version rides in If-Match. */
export function deleteSecurityPrice(
    ledgerId: string,
    securityId: string,
    priceId: string,
    version: number,
): Promise<void> {
    return request<void>(
        `/api/ledgers/${encodeURIComponent(ledgerId)}/securities/${encodeURIComponent(securityId)}/prices/${encodeURIComponent(priceId)}`,
        { method: 'DELETE', headers: ifMatchHeaders(version) },
    );
}
