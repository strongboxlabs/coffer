import type { LedgerInvestmentAction } from '@/lib/types';
import { SHARES_SIGN_RULE } from './actionLayout';

// The help text under two of the editor's fields, as data both layouts read, so the two
// screens cannot word the same rule differently. Each is shown only while its field has no
// error: an error replaces the hint.

/**
 * What the Shares field says about its sign: which way the count goes for the action. A
 * transfer of shares is typed as the count moved, positive, whichever register it is opened
 * from: the source gives them up and the destination acquires them. Null for an action
 * with no sign rule (its Shares field is hidden).
 */
export function sharesSignHint(action: LedgerInvestmentAction): string | null {
    if (action === 'transfer_shares') return 'positive (shares moved)';
    const rule = SHARES_SIGN_RULE[action];
    if (rule === 'positive') return 'positive (shares acquired)';
    if (rule === 'negative') return 'negative (shares disposed)';
    return null;
}

/**
 * What the Fee field says about where the fee goes: a brokerage that books its trade
 * commission into the lot's cost basis, or an expense that leaves the basis at the share
 * price.
 */
export function feeHint(isTradeCommission: boolean): string {
    return isTradeCommission
        ? 'Will be added to the lot’s cost basis.'
        : 'Booked as an expense; cost basis uses share price only.';
}
