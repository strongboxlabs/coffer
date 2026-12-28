import { formatCurrency, formatPrice, formatShares } from '@/lib/money';
import { secondAmountCaption, type SecondAmountSide } from '@/lib/secondAmount';
import type { LedgerInvestmentAction } from '@/lib/types';
import { formatInvestmentAction } from '../register/strategies/investmentRowFacts';
import { ACTION_LAYOUTS } from './actionLayout';
import type { MergeCandidateParts } from './mergeCandidateParts';
import { shownFieldsOnly, type InvestmentTxnDraft } from './validation';

/**
 * The editor's footer summary: one line saying what the transaction would be, kept in view
 * beside the Save button. It reads the draft AS ITS ACTION SHOWS IT (`shownFieldsOnly`), so
 * a value no field shows, a fee typed on a Buy and then hidden by switching to a transfer,
 * is never printed. A piece the draft has not got yet is left out, so a partial draft prints
 * what there is: the shares alone until a price makes it "shares @ price".
 *
 * Pure text; the screen draws it. Shares are printed as magnitudes: the action carries the
 * direction (a sale's count is stored negative, and printed unsigned).
 *
 *   headline  the action and what it is about: action and ticker, action and transfer
 *             account, or the action alone
 *   detail    the pieces, in order, joined by " · ": the shares at their price with the
 *             account a transfer moves to or from, the category, the fee
 *   figure    the trade amount (the basis carried, on a transfer of shares)
 */
export interface InvestmentSummary {
    headline: string;
    detail: string;
    figureLabel: 'Amount' | 'Total basis carried';
    /** The figure formatted in the brokerage's currency; null while it is not known. */
    figure: string | null;
}

export interface InvestmentSummaryContext {
    /** The brokerage's currency; null while the accounts load. */
    currency: string | null;
    /** The security as the summary names it (its ticker, else its name); null if unknown. */
    securityLabel: (securityId: string) => string | null;
    /** An account or category as its path; null if unknown. */
    accountPath: (accountId: string) => string | null;
    /** The second amount's account while it shows (an Xfr between currencies). */
    transferSide: SecondAmountSide | null;
    /** What a transfer of shares carries: the lots' basis, once the lot plan is known. */
    basisCarried: number | null;
}

/** A security as the summary names it: its ticker, else its name. */
export function securityTickerOrName(security: { ticker: string | null; name: string }): string {
    return security.ticker ? security.ticker : security.name;
}

/** Where a transfer account sits in the sentence: shares come from a BuyXfr's, go to the others'. */
const TRANSFER_PHRASE: Partial<Record<LedgerInvestmentAction, 'from' | 'to'>> = {
    buyx: 'from',
    sellx: 'to',
    divx: 'to',
    transfer_shares: 'to',
};

/**
 * The summary of a draft; null while no action is picked (there is nothing to describe).
 *
 * Calls made where the design is silent: a SellXfr names no price (its proceeds are the
 * figure); a missing security reads "No security" where the category would be, for an
 * action that needs one; a Misc names its security only when one is picked.
 */
export function investmentSummary(
    held: InvestmentTxnDraft,
    ctx: InvestmentSummaryContext,
): InvestmentSummary | null {
    const draft = shownFieldsOnly(held);
    const action = draft.action;
    if (action === null) return null;
    const shown = new Set(ACTION_LAYOUTS[action]);
    const { currency } = ctx;
    const word = formatInvestmentAction(action);

    const security = draft.securityId !== null ? ctx.securityLabel(draft.securityId) : null;
    const transferPath = draft.transferAccountId !== null ? ctx.accountPath(draft.transferAccountId) : null;

    // What the action is about: the transfer account on a cash transfer, else the security.
    const headline = action === 'transfer'
        ? transferPath !== null ? `${word} · ${transferPath}` : word
        : security !== null ? `${word} · ${security}` : word;

    const parts: string[] = [];

    // The shares at their price, then where a transfer sends or takes them.
    const trade: string[] = [];
    if (shown.has('shares') && draft.shares !== null) {
        trade.push(`${formatShares(Math.abs(draft.shares))} sh`);
    }
    if (shown.has('price') && action !== 'sellx' && draft.price !== null && currency !== null) {
        trade.push(`@ ${formatPrice(draft.price, currency)}`);
    }
    const direction = TRANSFER_PHRASE[action];
    if (direction !== undefined && transferPath !== null) {
        trade.push(`${direction} ${transferPath}`);
    }
    if (trade.length > 0) parts.push(trade.join(' '));

    // What an Xfr between currencies moves in the other account's money.
    if (action === 'transfer' && ctx.transferSide !== null && draft.transferAmount != null) {
        parts.push(
            `${secondAmountCaption(ctx.transferSide.direction)} `
            + formatCurrency(Math.abs(draft.transferAmount), ctx.transferSide.currency),
        );
    }

    // The category, or what is missing where an action that needs a security has none.
    const needsSecurity = shown.has('security') && action !== 'misc';
    if (needsSecurity && draft.securityId === null) {
        parts.push('No security');
    } else if (shown.has('category') && draft.categoryAccountId !== null) {
        const category = ctx.accountPath(draft.categoryAccountId);
        if (category !== null) parts.push(category);
    }

    if (shown.has('fee') && draft.feeAmount !== null && currency !== null) {
        parts.push(`fee ${formatCurrency(draft.feeAmount, currency)}`);
    }

    const carried = action === 'transfer_shares';
    const amount = carried ? ctx.basisCarried : draft.amount;
    return {
        headline,
        detail: parts.join(' · '),
        figureLabel: carried ? 'Total basis carried' : 'Amount',
        figure: amount !== null && currency !== null ? formatCurrency(amount, currency) : null,
    };
}

/** The summary while a merge candidate is armed: the fold replaces the transaction. */
export function foldSummary(candidate: MergeCandidateParts): InvestmentSummary {
    return {
        headline: `Fold into ${candidate.dateLabel}`,
        detail: [candidate.actionLabel, candidate.payeeLabel].filter(Boolean).join(' · '),
        figureLabel: 'Amount',
        figure: candidate.amountLabel,
    };
}
