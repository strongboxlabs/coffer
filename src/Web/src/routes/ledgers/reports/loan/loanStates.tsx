import type { ReactNode } from 'react';

import type { LoanScheduleResult } from '@/types/report';

/**
 * What a loan the schedule cannot list says instead of a table (ADR-0118, calls 14 and 15),
 * with the link that fixes it: the report passes a link that opens the account editor,
 * the home tile, which opens nothing, the words alone.
 */
export function stateSentence(result: LoanScheduleResult, termsLink: (text: string) => ReactNode): ReactNode {
    switch (result.state) {
        case 'no_loan':
            return 'This ledger has no loan account.';
        case 'no_terms':
            return <>This loan has no terms yet. {termsLink('Add its loan terms')}.</>;
        case 'no_first_payment_date':
            return (
                <>
                    Its terms have no first payment date and it has no scheduled payment, so the dates of its payments
                    are not known. Add a first payment date in the account’s {termsLink('loan terms')}.
                </>
            );
        case 'payments_per_year_unsupported':
            return (
                <>
                    Its terms have {result.paymentsPerYear} payments a year. The schedule lists 1, 2, 3, 4, 6, 12, 26 or
                    52 a year. Change it in the account’s {termsLink('loan terms')}.
                </>
            );
        case 'paid_off':
            return `${result.loanName ?? 'This loan'} is paid off: nothing is owed on it.`;
        case 'never_paid_off':
            // The server answers this for both a payment short of the first row's interest and a
            // loan not paid off within LoanSchedule.MaxRows payments, and does not say which, so
            // the sentence is true of either.
            return (
                <>
                    Not paid off at this payment. Either the payment does not cover the interest, so what is owed
                    never goes down, or paying it off would take more than 3,000 payments. Change the payment in the
                    account’s {termsLink('loan terms')}.
                </>
            );
        default:
            return null;
    }
}
