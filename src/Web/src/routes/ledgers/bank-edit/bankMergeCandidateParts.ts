import { formatSignedAmount, sumAmounts } from '@/lib/money';
import type { MergeCandidateDto } from '@/lib/types';

import type { MergeCandidateSpanParts } from '../investment-edit/mergeCandidateSpans';
import { mergeChipTitle } from './fields/mergeChipTitle';

/**
 * What a bank merge candidate's card says, each part as text: the pure half of the phone's
 * merge cards (the investment editor's twin is `investment-edit/mergeCandidateParts.ts`). The
 * card reads like the candidate's register row, in the register's order and faces
 * (`mergeCandidateSpans` draws them): the date, the payee, then `→` the counterparty (or "N
 * splits"), then the signed amount.
 *
 * THE AMOUNT IS DERIVED, NOT READ. `MergeCandidateDto` carries no figure, and the API may not
 * change here. The server matches a candidate on an EQUAL source-account sum
 * (TransactionsRepository's merge-candidate query), so the candidate's amount is the edited
 * row's own stored posting sum: `mergeCandidateAmount`. It is shown on an account's register
 * only. On a category's register the source is the category leg, whose figure is in the
 * paying account's currency and may not be the one the editor prints in, so the card
 * carries none (ADR-0134 E4): `amountLabel` is null and the card draws no amount.
 */
export interface BankMergeCandidateParts extends MergeCandidateSpanParts {
    /** The figure behind `amountLabel`, signed; null where the card carries none. */
    amount: number | null;
}

/**
 * The amount every candidate of an edited row shows: the sum of the row's stored postings,
 * exactly (no double-sum drift), or null where there is none to show: a new transaction (no
 * stored row, so no candidates either) and a category's register.
 */
export function mergeCandidateAmount(
    stored: readonly { amount: number }[] | null,
    onCategoryRegister: boolean,
): number | null {
    if (stored === null || stored.length === 0 || onCategoryRegister) return null;
    return sumAmounts(stored.map((p) => p.amount));
}

export function bankMergeCandidateParts(
    candidate: MergeCandidateDto,
    accountPaths: ReadonlyMap<string, string>,
    /** The row's amount (`mergeCandidateAmount`), or null for none. */
    amount: number | null,
    /** The currency the amount is formatted in: the source posting's. */
    currency: string,
    /** How the card is pressed, for the survivor sentence's last words. */
    input: 'click' | 'tap' = 'click',
): BankMergeCandidateParts {
    // postedAt is UTC-anchored (the server treats it as a calendar date): the date
    // portion is sliced directly.
    const dateLabel = candidate.postedAt.slice(0, 10);
    const only = candidate.postings.length === 1 ? candidate.postings[0]! : null;
    const counterparty = only !== null
        ? (accountPaths.get(only.counterpartyAccountId) ?? only.counterpartyAccountName)
        : candidate.postings.length > 1 ? `${candidate.postings.length} splits` : null;
    return {
        dateLabel,
        actionLabel: null,
        payeeLabel: candidate.payee ?? '(no payee)',
        counterparty: counterparty || null,
        ticker: null,
        sharesLabel: null,
        amountLabel: amount === null ? null : formatSignedAmount(amount, currency),
        amount,
        title: mergeChipTitle(dateLabel, candidate.origin, input),
    };
}
