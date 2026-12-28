import { displayAccountPath } from '@/lib/accountPath';
import { formatShares, formatSignedAmount } from '@/lib/money';
import type { InvestmentMergeCandidate } from '@/lib/types';
import { mergeChipTitle } from '../bank-edit/fields/mergeChipTitle';
import { formatInvestmentAction } from '../register/strategies/investmentRowFacts';

/**
 * What a merge candidate's chip says, each part as text. The chip reads like the
 * candidate's register row, in the register's order (date, action, payee, ticker, shares,
 * amount), with the register's action word, sign and number format, and a cash transfer's
 * other account after the payee as the bank chips show it. Without the payee and the row's
 * own values a chip could not be matched to the row it stands for. A part the candidate
 * has none of is null.
 */
export interface MergeCandidateParts {
    /** The candidate's posted day, `yyyy-MM-dd`. */
    dateLabel: string;
    /** The register's action word, a derived action (`Xfr`) included. */
    actionLabel: string | null;
    /** The payee, or `(no payee)` beside a counterparty; null with neither. */
    payeeLabel: string | null;
    /** The other account of a cash transfer, as its path. */
    counterparty: string | null;
    ticker: string | null;
    /** The share count unsigned (the action carries the direction), `<n> sh`. */
    sharesLabel: string | null;
    /** The amount, signed, in the brokerage's currency. */
    amountLabel: string;
    /** Which row survives a merge, in words: the chip's tooltip. */
    title: string;
}

export function mergeCandidateParts(
    candidate: InvestmentMergeCandidate,
    accountPaths: ReadonlyMap<string, string>,
    /** The brokerage's currency, the one its register formats amounts in. */
    currency: string,
    /** How the chip is pressed, for the tooltip's last sentence: the desktop's `click` (the default)
     *  or the phone cards' `tap`. */
    input: 'click' | 'tap' = 'click',
): MergeCandidateParts {
    // postedAt is UTC-anchored (the server treats it as a calendar date): the date
    // portion is sliced directly.
    const dateLabel = candidate.postedAt.slice(0, 10);
    const action = candidate.derivedAction ?? candidate.action;
    const counterparty = (candidate.counterpartyAccountId || candidate.counterpartyAccountName
        ? displayAccountPath(accountPaths, candidate.counterpartyAccountId, candidate.counterpartyAccountName)
        : null) || null;
    return {
        dateLabel,
        actionLabel: action ? formatInvestmentAction(action) : null,
        payeeLabel: candidate.payee ?? (counterparty ? '(no payee)' : null),
        counterparty,
        ticker: candidate.securityTicker || null,
        sharesLabel: candidate.shares !== null && candidate.shares !== undefined
            ? `${formatShares(Math.abs(candidate.shares))} sh`
            : null,
        amountLabel: formatSignedAmount(candidate.amount, currency),
        title: mergeChipTitle(dateLabel, candidate.origin, input),
    };
}
