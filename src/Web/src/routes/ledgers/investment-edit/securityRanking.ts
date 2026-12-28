import type { SecuritySummary } from '@/lib/types';
import { creationRowShown, rankItems } from '@/components/ui/typeaheadMatches';

/**
 * How the investment editor lists securities: the label, the holdings-first
 * order with its divider, and the "create" row. One rule for the desktop
 * typeahead and any other picker over the same list.
 */

/** `TICKER · Name` when the security has a ticker, just `Name` otherwise. */
export function securityLabel(s: Pick<SecuritySummary, 'ticker' | 'name'>): string {
    return s.ticker ? `${s.ticker} · ${s.name}` : s.name;
}

/**
 * The "these first" test for a security list: those the account holds today
 * (the 95% case is buying more of what is already there). Undefined, so no
 * partition and no divider, when there is no account context or no holding.
 */
export function holdingsFirst(
    holdingsSecurityIds: ReadonlySet<string> | undefined,
): ((s: SecuritySummary) => boolean) | undefined {
    return holdingsSecurityIds && holdingsSecurityIds.size > 0
        ? (s) => holdingsSecurityIds.has(s.id)
        : undefined;
}

/** The words of the row that opens Add security, for the typed text. */
export function createSecurityRowLabel(query: string): string {
    return `+ Create new security "${query}"`;
}

export interface SecurityListRules {
    /** The text a typed query is matched against. */
    getSearchableText: (s: SecuritySummary) => string;
    /** Most rows listed: the whole catalog, the list scrolls. */
    limit: number;
    /** The holdings-first test; undefined for no partition and no divider. */
    prioritize: ((s: SecuritySummary) => boolean) | undefined;
    /** The extra gate on the create row; undefined, so a typed query always
     *  offers it. */
    showCreate: ((query: string, hasMatches: boolean) => boolean) | undefined;
}

/**
 * The one definition of how a list of securities is searched, ordered and
 * capped. The desktop typeahead and every other picker over the same list take
 * these rules from here, so none can drift from the others.
 */
export function securityListRules(
    securities: readonly SecuritySummary[],
    holdingsSecurityIds?: ReadonlySet<string>,
): SecurityListRules {
    return {
        getSearchableText: securityLabel,
        limit: securities.length,
        prioritize: holdingsFirst(holdingsSecurityIds),
        showCreate: undefined,
    };
}

export interface RankedSecurities {
    /** Every security matching the query: holdings first, then the rest. */
    items: readonly SecuritySummary[];
    /** Where the divider after the holdings is drawn; -1 for none. */
    dividerIndex: number;
    /** The typed text to carry into Add security; null when there is none, so
     *  no create row. */
    createQuery: string | null;
}

/**
 * Case-insensitive substring match on the label, holdings first, the WHOLE
 * catalog (no row cap, the list scrolls), and the create row only while
 * something is typed.
 */
export function rankSecurities({
    securities,
    query,
    holdingsSecurityIds,
}: {
    securities: readonly SecuritySummary[];
    query: string;
    holdingsSecurityIds?: ReadonlySet<string>;
}): RankedSecurities {
    const rules = securityListRules(securities, holdingsSecurityIds);
    const ranked = rankItems({
        items: securities,
        query,
        getSearchableText: rules.getSearchableText,
        limit: rules.limit,
        prioritize: rules.prioritize,
    });
    return {
        items: ranked.items,
        dividerIndex: ranked.dividerIndex,
        createQuery: creationRowShown(query, ranked.items.length > 0, rules.showCreate)
            ? query.trim()
            : null,
    };
}
