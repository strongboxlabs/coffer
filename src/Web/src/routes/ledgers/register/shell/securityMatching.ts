import type { OfxPreviewSecurity, OfxSecurityMapping, SecuritySummary } from '@/lib/types';

// The rules of the OFX import dialog's "Match securities" step (FU-023), apart from its
// rendering so they can be read, and tested, on their own.

/** A security the step can suggest, and what made the suggestion. */
export interface SecuritySuggestion {
    id: string;
    by: 'cusip' | 'ticker';
}

/** What the user has changed: a security id, or null for "skip". Absent = untouched. */
export type SecurityChoices = Readonly<Record<string, string | null>>;

const norm = (v: string | null | undefined) => (v ?? '').trim().toLowerCase();

/**
 * The ledger security to PRE-SELECT for one file security, or null.
 *
 * Exact and case-insensitive on CUSIP or the file's listed ticker, nothing fuzzy: a
 * wrong suggestion is accepted by pressing Import, so a near-miss is worse than none.
 * CUSIP is the stronger identity and wins over a ticker that names another security.
 * More than one exact match on the same key is ambiguous, so nothing is suggested and
 * the user chooses.
 */
export function suggestSecurity(
    security: OfxPreviewSecurity,
    ledgerSecurities: readonly SecuritySummary[],
): SecuritySuggestion | null {
    const cusip = norm(security.cusip);
    if (cusip !== '') {
        const hits = ledgerSecurities.filter((s) => norm(s.cusip) === cusip);
        if (hits.length === 1) return { id: hits[0]!.id, by: 'cusip' };
        if (hits.length > 1) return null;
    }
    const ticker = norm(security.ticker);
    if (ticker !== '') {
        const hits = ledgerSecurities.filter((s) => norm(s.ticker) === ticker);
        if (hits.length === 1) return { id: hits[0]!.id, by: 'ticker' };
    }
    return null;
}

/** The id a row currently shows: the user's choice if they made one, else the suggestion. */
export function valueFor(
    security: OfxPreviewSecurity,
    choices: SecurityChoices,
    ledgerSecurities: readonly SecuritySummary[],
): { id: string | null; suggestion: SecuritySuggestion | null } {
    const suggestion = suggestSecurity(security, ledgerSecurities);
    const chosen = choices[security.providerSecurityId];
    if (chosen !== undefined) return { id: chosen, suggestion };
    return { id: suggestion?.id ?? null, suggestion };
}

/**
 * The mappings to send with the import: every unmapped security that ends up with a
 * security, suggestion or choice. One already mapped is left alone.
 */
export function mappingsToSend(
    securities: readonly OfxPreviewSecurity[],
    choices: SecurityChoices,
    ledgerSecurities: readonly SecuritySummary[],
): OfxSecurityMapping[] {
    const out: OfxSecurityMapping[] = [];
    for (const s of securities) {
        if (s.mappedSecurityId !== null) continue;
        const { id } = valueFor(s, choices, ledgerSecurities);
        if (id !== null) out.push({ providerSecurityId: s.providerSecurityId, securityId: id });
    }
    return out;
}

/** Whether the step has anything to ask: a security with no mapping yet. */
export function needsSecurityMatching(securities: readonly OfxPreviewSecurity[] | undefined): boolean {
    return (securities ?? []).some((s) => s.mappedSecurityId === null);
}
