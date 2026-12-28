import { productAtMinorUnits, quotientAtPlaces } from '@/lib/money';
import type { LedgerInvestmentAction } from '@/lib/types';
import { isLinkedAction, SHARES_SIGN_RULE } from './actionLayout';
import type { InvestmentTxnDraft } from './validation';

/**
 * Shares, Price and Amount are linked on the buy / sell / buyx / sellx / dividend-reinvest
 * family (ADR-0073 D2, with its 2026-12-23 amendment). AMOUNT is authoritative when typed or
 * stored (the real money paid or received, at the brokerage currency's places, ADR-0114
 * D15); PRICE is derived metadata (amount ÷ shares); SHARES is the signed quantity (a
 * sale's is negative). Each edit holds the figure edited and works out another, so that
 * amount = shares × price stays true and the server, which derives the unit price from the
 * amount and shares it is sent, stores exactly what is shown:
 *
 *   - edit Amount → Price  = |amount| ÷ |shares|
 *   - edit Shares → Amount = |shares| × |price|, rounded once at the currency's places
 *       (none while the currency is not known)
 *   - edit Price  → Shares = |amount| ÷ |price|, with the held count's sign, or the action's
 *       sign (SHARES_SIGN_RULE) when none is held, while the Amount is a typed or stored
 *       one; otherwise Amount = |shares| × |price|, so a price typed one key at a time
 *       never rewrites the shares typed before it
 *
 * Every product and quotient is exact (lib/decimal) and rounded once, half away from zero,
 * on MAGNITUDES: sells store shares negative while Amount and Price are not. A derived
 * Price or share count is rounded at six places, the editor's own choice (the server stores
 * both at twelve). A figure that cannot be derived (an input past the largest number) is
 * left as it is.
 *
 * Pure: one function for every layout, so two screens cannot disagree about the link.
 */

/** The two facts the link keeps beside the draft. */
export interface LinkedFlags {
    /** The share count now held was worked out from the amount and price, not typed. */
    sharesDerived: boolean;
    /**
     * The Amount now held was worked out from shares × price, not typed and not stored.
     * Such an Amount is not authoritative: a Price edit works it out again instead of
     * back-solving the share count from it.
     */
    amountDerived: boolean;
}

/** What a draft opens with: nothing derived. */
export const NOTHING_DERIVED: LinkedFlags = { sharesDerived: false, amountDerived: false };

export type LinkedFigure = 'shares' | 'price' | 'amount';

export interface LinkedEdit {
    /** The figure the person edited. */
    figure: LinkedFigure;
    /** Its new value; null when cleared. */
    value: number | null;
    action: LedgerInvestmentAction;
    /** The brokerage's currency; null while the accounts load. */
    currency: string | null;
}

/** Whether a figure holds a value that can stand as a divisor or a factor: set and not zero. */
const held = (n: number | null): n is number => n !== null && n !== 0;

/**
 * The sign a share count derived from an Amount and a Price takes. A count already held
 * keeps its sign; with none held (empty, or zero, which has no sign) it is the sign the
 * action requires, so a sale worked out from an Amount and a Price is negative, as
 * validation demands, and a purchase positive.
 */
function derivedSharesSign(action: LedgerInvestmentAction, shares: number | null): 1 | -1 {
    if (held(shares)) return shares < 0 ? -1 : 1;
    return SHARES_SIGN_RULE[action] === 'negative' ? -1 : 1;
}

/** Applies one edit of Shares, Price or Amount to the draft and works out what it implies. */
export function applyLinkedEdit(
    draft: InvestmentTxnDraft,
    edit: LinkedEdit,
    flags: LinkedFlags,
): { draft: InvestmentTxnDraft; flags: LinkedFlags } {
    const { figure, value: next, action, currency } = edit;
    const linked = isLinkedAction(action);

    switch (figure) {
        case 'amount': {
            let out: InvestmentTxnDraft = { ...draft, amount: next };
            if (linked && next !== null && held(draft.shares)) {
                const price = quotientAtPlaces(Math.abs(next), Math.abs(draft.shares), 6);
                if (price !== null) out = { ...out, price };
            }
            return { draft: out, flags: { ...flags, amountDerived: false } };
        }
        case 'shares': {
            let out: InvestmentTxnDraft = { ...draft, shares: next };
            let amountDerived = flags.amountDerived;
            if (linked && held(next) && draft.price !== null) {
                const amount = productAtMinorUnits(Math.abs(next), Math.abs(draft.price), currency);
                if (amount !== null) {
                    out = { ...out, amount };
                    amountDerived = true;
                }
            }
            return { draft: out, flags: { sharesDerived: false, amountDerived } };
        }
        case 'price': {
            const out: InvestmentTxnDraft = { ...draft, price: next };
            if (!linked || !held(next)) return { draft: out, flags };
            if (held(draft.amount) && !flags.amountDerived) {
                // A typed or stored Amount is authoritative: hold it fixed and back-solve
                // the share count, signed as the held count is, or as the action requires
                // while none is held.
                const shares = quotientAtPlaces(Math.abs(draft.amount), Math.abs(next), 6);
                if (shares !== null) {
                    return {
                        draft: { ...out, shares: derivedSharesSign(action, draft.shares) * shares },
                        flags: { ...flags, sharesDerived: true },
                    };
                }
            } else if (held(draft.shares)) {
                // No Amount yet, or one the editor derived: work it out from shares × price,
                // so manual entry works, one keystroke at a time too.
                const amount = productAtMinorUnits(Math.abs(draft.shares), Math.abs(next), currency);
                if (amount !== null) {
                    return { draft: { ...out, amount }, flags: { ...flags, amountDerived: true } };
                }
            }
            return { draft: out, flags };
        }
    }
}
