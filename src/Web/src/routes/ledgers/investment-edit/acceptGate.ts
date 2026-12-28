// The investment editor's Accept, as a pure function (FU-030 amendment).
//
// "Accept" is one rule wherever it is offered: it is available exactly when the
// editor's Accept button would be enabled for the row as the editor opens it, and
// what it writes is what that button writes. The editor, the row menu and the
// bulk bar all read it from here, so they cannot drift apart.
//
// The editor opens a row on `investmentEditContext`'s draft and enables Accept
// when the draft validates (validation.ts), the transfer's second amount is
// present, the tag set is within its limit and the share count is within the
// security's decimals. An untouched row is never over the tag limit (it is held
// to what is stored) and its stored share count is never re-judged, so for a row
// as opened only the first two can fail.

import { roundToMinorUnits } from '@/lib/money';
import { buildAccountPathMap } from '@/lib/accountPath';
import { secondAmountRequired, signedSecondAmount, type SecondAmountSide } from '@/lib/secondAmount';
import type { AccountSummary, PatchInvestmentTransactionRequest } from '@/lib/types';

import { transferAmountSide } from './actionLayout';
import type { InvestmentEditContext } from './editContext';
import { draftToPatchRequest, shownFieldsOnly, validate, type InvestmentTxnDraft } from './validation';

/**
 * A money figure as a save sends it (ADR-0114 D15): rounded at the currency's places
 * when the user changed it, as it stood when it is the figure the editor opened with.
 */
export function atPlacesIfChanged(
    value: number | null,
    opened: number | null,
    currency: string | null,
): number | null {
    return value === null || value === opened ? value : roundToMinorUnits(value, currency);
}

/** The money figures the editor opened with, kept to tell a changed figure from a stored one. */
export interface OpenedMoney {
    amount: number | null;
    feeAmount: number | null;
    transferAmount: number | null;
}

export function openedMoneyOf(draft: InvestmentTxnDraft | undefined): OpenedMoney {
    return {
        amount: draft?.amount ?? null,
        feeAmount: draft?.feeAmount ?? null,
        transferAmount: draft?.transferAmount ?? null,
    };
}

/**
 * The draft as a save sends it, and the transfer account's own signed leg on a transfer
 * between currencies (ADR-0114 D13); the editor's Save and Accept both build their body
 * from this.
 */
export function draftAsSent(args: {
    draft: InvestmentTxnDraft;
    openedMoney: OpenedMoney;
    currency: string | null;
    transferSide: SecondAmountSide | null;
    /** The share count was worked out from the amount and price rather than typed. */
    sharesDerived: boolean;
    /** A host that hides the Tax date field sends none. */
    taxDate: boolean;
}): { sent: InvestmentTxnDraft; transferAmount: number | null } {
    const { openedMoney, currency, transferSide, taxDate } = args;
    // Only the fields the action shows are sent: a value the action hides, left in the
    // draft by an action switch, is not (validation.ts, shownFieldsOnly).
    const draft = shownFieldsOnly(args.draft);
    const sharesDerived = args.sharesDerived && draft.shares !== null;
    const sent: InvestmentTxnDraft = {
        ...draft,
        // A hidden field sends no tax date, whatever the seed carried.
        transactedAt: taxDate ? draft.transactedAt : '',
        // Tells the server the count was derived, so it is not limited to the
        // security's share decimals as a typed one is.
        sharesDerived,
        amount: atPlacesIfChanged(draft.amount, openedMoney.amount, currency),
        feeAmount: atPlacesIfChanged(draft.feeAmount, openedMoney.feeAmount, currency),
    };
    const magnitude = transferSide === null
        ? null
        : atPlacesIfChanged(draft.transferAmount ?? null, openedMoney.transferAmount, transferSide.currency);
    const transferAmount = transferSide === null || magnitude === null
        ? null
        : signedSecondAmount(magnitude, transferSide.direction);
    return { sent, transferAmount };
}

/** What Accept would do with one investment row. */
export type InvestmentAccept =
    | {
        eligible: false;
        /** Why the editor's Accept is disabled: its own sentences, one per defect. */
        reasons: readonly string[];
    }
    | {
        eligible: true;
        /**
         * The row is a feed row whose action is still only the classifier's hint, so
         * accepting it is what confirms the action, builds its legs and records the
         * security mapping: it goes through the editor's save (`body`). Every other
         * row is accepted by the plain approve, which has the same outcome without
         * writing back a reconstruction of the row.
         */
        promotesHint: boolean;
        /** The editor's Accept body for this row, sent without its `version`. */
        body: PatchInvestmentTransactionRequest;
    };

/**
 * Whether the investment editor's Accept would be enabled for the row as it opens, and the
 * body it would send. `accounts` is the ledger's account list, as the editor is given it.
 */
export function investmentAccept(
    context: InvestmentEditContext,
    accounts: readonly AccountSummary[],
): InvestmentAccept {
    const draft = context.initialDraft;
    const accountPaths = buildAccountPathMap(accounts);
    const brokerageId = draft.brokerageAccountId;
    const currency = brokerageId === null
        ? null
        : accounts.find((a) => a.id === brokerageId)?.currencyCode ?? null;
    const transferSide = transferAmountSide({
        action: draft.action,
        transferAccountId: draft.transferAccountId,
        amount: draft.amount,
        accounts,
        currency,
        accountName: (id) => accountPaths.get(id) ?? accounts.find((a) => a.id === id)?.name ?? id,
    });
    const reasons = Object.values(validate(draft)).filter((m): m is string => Boolean(m));
    // Untouched, the pair is as stored: only an absent second amount is refused.
    if (transferSide !== null && draft.transferAmount == null) {
        reasons.push(secondAmountRequired(transferSide));
    }
    if (reasons.length > 0 || draft.action === null) {
        return { eligible: false, reasons: reasons.length > 0 ? reasons : ['Pick an action.'] };
    }

    const { sent, transferAmount } = draftAsSent({
        draft,
        openedMoney: openedMoneyOf(draft),
        currency,
        transferSide,
        sharesDerived: false,
        taxDate: true,
    });
    const body = draftToPatchRequest(sent, { memo: draft.memo, tags: draft.tags }, transferAmount);
    body.approve = true;
    if (context.providerSecurityHint && sent.securityId !== null) {
        body.providerSecurityHint = context.providerSecurityHint;
    }
    return { eligible: true, promotesHint: context.fromFeed, body };
}
