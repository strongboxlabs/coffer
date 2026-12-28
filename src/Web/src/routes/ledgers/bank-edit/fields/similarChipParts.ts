import type { SimilarPayeeDto } from '@/lib/types';

/**
 * What a "Similar" chip says, as text: the recalled payee, the account it was settled to
 * when the chip will apply that too, how often it was used, and the tooltip. Shared by the
 * bank and investment editors, each of which draws the chip its own way.
 */
export interface SimilarChipParts {
    payee: string;
    /**
     * The account or category the chip applies with the payee, as its path (the name when
     * the path is unknown). Null when the caller cannot take it: a chip that shows "→ X"
     * and then does not set X reads as half-broken, so the half is left off.
     */
    counterparty: string | null;
    /** `×N` when the pair was used more than once; null for a single use. */
    countLabel: string | null;
    title: string;
}

export function similarChipParts(
    suggestion: SimilarPayeeDto,
    accountPaths: ReadonlyMap<string, string>,
    /** Whether the counterparty half is applied when the chip is used. */
    withCounterparty: boolean,
): SimilarChipParts {
    const counterpartyLabel =
        accountPaths.get(suggestion.counterpartyAccountId) ?? suggestion.counterpartyAccountName;
    return {
        payee: suggestion.payee,
        counterparty: withCounterparty ? counterpartyLabel : null,
        countLabel: suggestion.useCount > 1 ? `×${suggestion.useCount}` : null,
        title: withCounterparty
            ? `Apply payee "${suggestion.payee}" → "${counterpartyLabel}" (used ${suggestion.useCount}×)`
            : `Apply payee "${suggestion.payee}" (used ${suggestion.useCount}×)`,
    };
}
