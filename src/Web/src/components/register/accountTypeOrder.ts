// Display order + label for account-type groups, shared by the account/category
// picker and the report filters' account list so both group a ledger's accounts alike.
export const ACCOUNT_TYPE_ORDER: ReadonlyArray<[type: string, label: string]> = [
    ['bank', 'Bank'],
    ['cash', 'Cash'],
    ['credit_card', 'Credit card'],
    ['investment', 'Investment'],
    ['asset', 'Asset'],
    ['liability', 'Liability'],
    ['loan', 'Loan'],
];

export function accountTypeLabel(type: string): string {
    return ACCOUNT_TYPE_ORDER.find(([t]) => t === type)?.[1]
        ?? type.replace('_', ' ');
}
