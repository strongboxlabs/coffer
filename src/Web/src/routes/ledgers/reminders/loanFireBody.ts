import type { CreateTransactionRequest } from '@/lib/types';
import { buildNotes } from '@/routes/ledgers/bank-edit/notesBody';
import { prefillToDraft } from '@/routes/ledgers/bank-edit/postingDraft';

import type { reminderBankPrefill } from './reminderOccurrenceDraft';

/** A managed loan payment's template as the post dialog holds it. */
export type LoanPrefill = NonNullable<ReturnType<typeof reminderBankPrefill>>;

/** The counterpart account each leg of a loan payment names, never one that is not set. */
export function loanFireLegs(bank: LoanPrefill) {
    return (bank.prefill.postings ?? []).filter((p) => p.counterpartyAccountId !== null);
}

/**
 * The body of posting a managed loan payment: the template's own legs, because the
 * principal / interest / escrow split is computed from the loan terms and the loan's balance
 * on the payment's date, so the occurrence is shown read-only. Amounts are placeholders here:
 * the server recomputes the managed split on fire; the body only carries the counterparties.
 * Shared by the desktop dialog and the phone sheet, so they send the same body.
 */
export function loanFireBody(bank: LoanPrefill, currency: string, occurrenceDate: string): CreateTransactionRequest {
    const postings = loanFireLegs(bank);
    return {
        postedAt: occurrenceDate,
        sourceAccountId: bank.sourceAccountId,
        postings: postings.map((p) => ({
            counterpartyAccountId: p.counterpartyAccountId!,
            amount: p.amount,
        })),
        payee: bank.prefill.payee,
        checkNumber: bank.prefill.checkNumber,
        // The template's values, as a create of the occurrence sends them.
        notes: buildNotes({
            side: bank.sourceAccountId,
            isNew: true,
            memo: bank.prefill.memo ?? '',
            tags: bank.prefill.tags ?? [],
            postings: postings.map((p) => prefillToDraft(p, currency)),
            baseline: { memo: '', tags: [] },
        }),
    };
}
