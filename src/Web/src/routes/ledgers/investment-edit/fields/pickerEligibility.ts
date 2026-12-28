import type { AccountSummary } from '@/lib/types';

/**
 * Which accounts each of the editor's account pickers offers. One rule per picker, written
 * once for the desktop's list and the phone's sheet.
 */

/**
 * Account types eligible as a transfer source or destination: every type except the current
 * brokerage itself. Categories ARE included (ADR-0002: categories are accounts); a SellXfr
 * whose proceeds book to a fee category is routine, and the server accepts any in-ledger
 * active account as the transfer target.
 */
const TRANSFER_ELIGIBLE_TYPES = new Set([
    'bank',
    'credit_card',
    'cash',
    'asset',
    'liability',
    'investment',
    'loan',
    'category',
]);

/** The words each account picker's field shows while empty: the phone's sheets search under the same ones. */
export const CATEGORY_PLACEHOLDER = 'Pick a category…';
export const FEE_CATEGORY_PLACEHOLDER = 'Fee category…';
export function transferPlaceholder(restrictToInvestment: boolean): string {
    return restrictToInvestment ? 'Investment account…' : 'Account or category…';
}

/**
 * Category and Fee category: an active category. Kind is DISCLOSED, not filtered (ADR-0017):
 * the row says what kind each is, and a category of any kind may be picked.
 */
export function isCategoryEligible(a: AccountSummary): boolean {
    return a.isActive && a.accountType === 'category';
}

/**
 * Transfer to / from: an active account of a transferable type, other than the brokerage the
 * transaction is on (a self-transfer by accident). A transfer of shares (ADR-0065) moves
 * holdings to holdings, so its destination must be another investment account.
 */
export function isTransferEligible(
    a: AccountSummary,
    { brokerageAccountId, restrictToInvestment }: {
        brokerageAccountId: string | null;
        restrictToInvestment: boolean;
    },
): boolean {
    return a.isActive
        && (restrictToInvestment
            ? a.accountType === 'investment'
            : TRANSFER_ELIGIBLE_TYPES.has(a.accountType))
        && a.id !== brokerageAccountId;
}
