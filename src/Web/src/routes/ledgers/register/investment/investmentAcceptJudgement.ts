import type { AccountSummary, InvestmentRow } from '@/lib/types';

import { investmentAccept } from '../../investment-edit/acceptGate';
import { investmentEditContext } from '../../investment-edit/editContext';

/** The verdict of an Accept the editor would enable: what it writes, and whether that is a save. */
export type EligibleAccept = Extract<ReturnType<typeof investmentAccept>, { eligible: true }>;

/** What the editor's Accept would do for a row, read from the row's full leg set. */
export type AcceptJudgement =
    | { state: 'blocked'; reasons: readonly string[] }
    | { state: 'ready'; verdict: EligibleAccept };

/** Said when a row's legs do not open in this register's editor. */
export const ACCEPT_NOT_EDITABLE = 'This transaction cannot be edited here.';

/**
 * Whether the editor's Accept would be enabled for a row, and what it would write:
 * the one answer every Accept in the investment register gives, the row menu's and the
 * bulk bar's alike. The editor opens on the row's full leg set, so that is what is
 * judged (investment-edit/acceptGate.ts); the caller reads it, fresh, and says how it
 * waits for it. Pure.
 */
export function judgeInvestmentAccept(
    headerId: string,
    accountId: string,
    legs: readonly InvestmentRow[],
    accounts: readonly AccountSummary[],
): AcceptJudgement {
    const context = investmentEditContext(headerId, accountId, legs);
    if (context === null) return { state: 'blocked', reasons: [ACCEPT_NOT_EDITABLE] };
    const verdict = investmentAccept(context, accounts);
    return verdict.eligible
        ? { state: 'ready', verdict }
        : { state: 'blocked', reasons: verdict.reasons };
}
