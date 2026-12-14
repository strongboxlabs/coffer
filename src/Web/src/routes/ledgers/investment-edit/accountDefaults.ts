import type { AccountSummary } from '@/lib/types';

/**
 * The categories an investment account's defaults start a new transaction on (FU-055,
 * ADR-0123). The defaults only prefill the editor: the server still refuses a dividend
 * with no category, and a value the person picked is never overwritten.
 */
export interface DraftDefaults {
    /** The category a new dividend starts on; null = none. */
    dividendCategoryId: string | null;
    /** The category a typed fee starts on; null = none. */
    feeCategoryId: string | null;
}

/** The actions whose Category is a dividend's income category. A `misc` row also needs
 *  a category, but it is not a dividend, so it takes no default. */
const DIVIDEND_ACTIONS: ReadonlySet<string> = new Set([
    'dividend_cash',
    'dividend_reinvest',
    'divx',
]);

export function isDividendAction(action: string | null | undefined): boolean {
    return action != null && DIVIDEND_ACTIONS.has(action);
}

/**
 * The default the editor may prefill, or null: the stored id only when it names a live
 * category the ledger still lists. A deactivated or deleted category is never proposed
 * on a new transaction.
 */
export function usableDefaultCategory(
    accounts: readonly AccountSummary[],
    id: string | null | undefined,
): string | null {
    if (!id) return null;
    const category = accounts.find((a) => a.id === id);
    return category !== undefined && category.accountType === 'category' && category.isActive
        ? category.id
        : null;
}

/** An account's usable defaults, or null when it has none to offer. */
export function draftDefaultsFor(
    accounts: readonly AccountSummary[],
    brokerageAccountId: string,
): DraftDefaults | null {
    const stored = accounts.find((a) => a.id === brokerageAccountId)?.defaults;
    if (!stored) return null;
    const dividendCategoryId = usableDefaultCategory(accounts, stored.dividendCategoryId);
    const feeCategoryId = usableDefaultCategory(accounts, stored.feeCategoryId);
    return dividendCategoryId === null && feeCategoryId === null
        ? null
        : { dividendCategoryId, feeCategoryId };
}
