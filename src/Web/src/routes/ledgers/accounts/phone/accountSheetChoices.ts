import type { AccountSummary } from '@/lib/types';

// What the account editor sheet's pickers offer (ADR-0135, the account editor sheet): the choice each picker row opens,
// in the desktop dialog's own words and order. A pure module, so the predicates are one function
// for the life of the app: the account sheet's `useMemo` over its eligible rows is keyed on them.

/** Which choice sheet is open beside the editor; null for none. */
export type AccountPicker =
    | 'type' | 'currency' | 'tax' | 'dividend' | 'fee' | 'interest' | 'escrow' | 'paysFrom';

/** Tax treatment, as the desktop's select lists it (ADR-0066); '' is unspecified. */
export const TAX_TREATMENTS: ReadonlyArray<{ value: string; label: string }> = [
    { value: '', label: '(unspecified)' },
    { value: 'taxable', label: 'Taxable' },
    { value: 'tax_deferred', label: 'Tax-deferred (401k, IRA)' },
    { value: 'tax_free', label: 'Tax-free (Roth)' },
    { value: 'other', label: 'Other (529, HSA)' },
];

/** The interest category of a loan: any category. */
export const isInterestCategory = (a: AccountSummary): boolean => a.accountType === 'category';

/** The escrow account of a loan: any account the person can post to. */
export const isEscrowAccount = (a: AccountSummary): boolean => !a.isSystem;

const PAYING_TYPES: ReadonlySet<string> = new Set(['bank', 'credit_card', 'cash', 'asset', 'liability']);

/** The account a scheduled loan payment is paid from. */
export const isPayingAccount = (a: AccountSummary): boolean => PAYING_TYPES.has(a.accountType);

/** The sentence a failed read of the account's details says, word for word the desktop's. */
export const DETAIL_FAILED_TEXT =
    'Could not load this account’s details, so it cannot be saved until they have been.';

/** The hint under the read-only Type, which the desktop keeps in a tooltip a phone cannot show. */
export const TYPE_LOCKED_HINT = "Account type can't be changed after creation";

/** The same for a category's Kind (ADR-0017). */
export const KIND_LOCKED_HINT =
    "A category's kind can't be changed. Create one of the kind you want and merge this into it.";

/** The line a saved currency change says, as the desktop's `TwoAmountDone` words it. */
export function twoAmountLine(count: number): string {
    return count === 1
        ? "1 transfer now keeps two amounts, one in each account's currency."
        : `${count} transfers now keep two amounts, one in each account's currency.`;
}
