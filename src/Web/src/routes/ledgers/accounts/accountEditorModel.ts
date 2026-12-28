import type {
    AccountSummary, CreateAccountRequest, LoanPaymentPreviewRequest, LoanTermsInput, UpdateAccountRequest,
} from '@/lib/types';
import { roundToMinorUnits } from '@/lib/money';

// The account editor's pure half (ADR-0050): what the fields hold as text, what a save sends, and
// when a save is refused. The editor's state machine is `useAccountEditor`; the desktop dialog and
// the phone sheet both draw it, so the two layouts send one body and print one set of refusals.

/** The types an account is created as; a category is made on the Categories tab. */
export const ACCOUNT_TYPES: ReadonlyArray<{ value: string; label: string }> = [
    { value: 'bank', label: 'Bank' },
    { value: 'credit_card', label: 'Credit card' },
    { value: 'investment', label: 'Investment' },
    { value: 'asset', label: 'Asset' },
    { value: 'liability', label: 'Liability' },
    { value: 'loan', label: 'Loan' },
];

/** Kind values as they read to a person. Also covers an unrecognised value by
 *  falling through to the raw string, so a category created by an older or newer
 *  build never renders a blank field. */
export const CATEGORY_KIND_LABELS: Record<string, string> = {
    income: 'Income',
    expense: 'Expense',
    adjustment: 'Adjustment',
};

/** A default is a live, user-made category: the system Uncategorized one and a deactivated one
 *  are never offered, though a stored one still reads in the field. */
export const isDefaultCategoryEligible = (a: AccountSummary): boolean =>
    a.accountType === 'category' && !a.isSystem && a.isActive;

/** The refusals a save prints, word for word (the desktop's). */
export const NAME_REQUIRED = 'Name is required.';
export const LOAN_TERMS_INCOMPLETE =
    'Loan terms are incomplete: principal, rate, term, and payments per year are required.';

export const toNum = (s: string): number => {
    const n = Number.parseFloat(s);
    return Number.isFinite(n) ? n : 0;
};
export const toInt = (s: string): number => {
    const n = Number.parseInt(s, 10);
    return Number.isFinite(n) ? n : 0;
};

/** Best-effort human cadence from a loan reminder's RRULE. */
export function cadenceLabel(rrule: string | null): string {
    if (!rrule) return 'Scheduled';
    if (rrule.includes('FREQ=WEEKLY') && rrule.includes('INTERVAL=2')) return 'Every 2 weeks';
    if (rrule.includes('FREQ=WEEKLY')) return 'Weekly';
    if (rrule.includes('INTERVAL=3')) return 'Quarterly';
    const day = /BYMONTHDAY=(\d+)/.exec(rrule)?.[1];
    return day ? `Monthly (day ${day})` : 'Monthly';
}

/** The money texts the detail seeded, as seeded; a create seeds none. */
export interface SeededMoney {
    openingBalance?: string;
    principal?: string;
    escrow?: string;
    fixed?: string;
}

/** The loan-terms fields, as the person typed them. */
export interface LoanTermsDraft {
    ltPrincipal: string;
    ltRate: string;
    ltCount: string;
    ltPpy: string;
    ltEscrow: string;
    ltFirstPayment: string;
    ltInterest: string;
    ltEscrowAcct: string;
    ltComputed: boolean;
    ltFixed: string;
}

/** Every field the editor holds, as text, the way the fields hold it. */
export interface AccountDraft extends LoanTermsDraft {
    name: string;
    accountType: string;
    categoryKind: string;
    institution: string;
    currency: string;
    accountNumber: string;
    routingNumber: string;
    website: string;
    notes: string;
    openingBalance: string;
    openedOn: string;
    taxStatus: string;
    countsInNetWorth: boolean;
    dividendCategory: string;
    feeCategory: string;
}

/** A figure the person typed is sent at the Currency field's places, which may have changed after
 *  it was typed; a seeded figure left alone is sent as stored, so the server can compare it with
 *  the stored one (ADR-0114 D15). */
export function atPlaces(text: string, seededText: string | undefined, currency: string): number {
    return text === seededText ? toNum(text) : roundToMinorUnits(toNum(text), currency);
}

export function loanTermsValid(d: LoanTermsDraft): boolean {
    return toNum(d.ltPrincipal) > 0 && toNum(d.ltRate) >= 0 && toInt(d.ltCount) > 0 && toInt(d.ltPpy) > 0
        && (d.ltComputed || toNum(d.ltFixed) > 0);
}

export function buildTerms(d: LoanTermsDraft, currency: string, seeded: SeededMoney): LoanTermsInput {
    return {
        originalPrincipal: atPlaces(d.ltPrincipal, seeded.principal, currency),
        annualInterestRate: toNum(d.ltRate),
        points: 0,
        paymentCount: toInt(d.ltCount),
        paymentsPerYear: toInt(d.ltPpy),
        firstPaymentDate: d.ltFirstPayment || null,
        escrowAmount: atPlaces(d.ltEscrow, seeded.escrow, currency),
        interestAccountId: d.ltInterest || null,
        escrowAccountId: d.ltEscrowAcct || null,
        paymentIsComputed: d.ltComputed,
        fixedPayment: d.ltComputed ? null : atPlaces(d.ltFixed, seeded.fixed, currency),
    };
}

/**
 * What a create sends. A category sends no opening balance; routing only when it is a bank; the
 * loan terms only on a loan; the default categories only when one is set, so a new investment
 * account starts with none.
 */
export function createBody(d: AccountDraft, seeded: SeededMoney): CreateAccountRequest {
    const isBank = d.accountType === 'bank';
    const isCategory = d.accountType === 'category';
    const isLoan = d.accountType === 'loan';
    const isInvestment = d.accountType === 'investment';
    return {
        name: d.name.trim(),
        accountType: d.accountType,
        categoryKind: isCategory ? d.categoryKind : null,
        currencyCode: d.currency.trim() || 'USD',
        institutionName: d.institution.trim() || null,
        accountNumber: d.accountNumber.trim() || null,
        routingNumber: isBank ? (d.routingNumber.trim() || null) : null,
        accountUrl: d.website.trim() || null,
        notes: d.notes.trim() || null,
        openingBalance: isCategory ? 0 : atPlaces(d.openingBalance, seeded.openingBalance, d.currency),
        openedOn: d.openedOn || null,
        loanTerms: isLoan ? buildTerms(d, d.currency, seeded) : undefined,
        defaults: isInvestment && (d.dividendCategory || d.feeCategory)
            ? { dividendCategoryId: d.dividendCategory || null, feeCategoryId: d.feeCategory || null }
            : undefined,
    };
}

/** The save's body but for the version, which the conflict guard names. */
export function updateBody(d: AccountDraft, seeded: SeededMoney): Omit<UpdateAccountRequest, 'version'> {
    const isBank = d.accountType === 'bank';
    const isCategory = d.accountType === 'category';
    const isLoan = d.accountType === 'loan';
    const isInvestment = d.accountType === 'investment';
    return {
        // Text fields send the full value (incl. "") so the server can
        // set or clear; routing only when it's shown (bank).
        name: d.name.trim(),
        currencyCode: d.currency.trim() || 'USD',
        institutionName: d.institution,
        accountNumber: d.accountNumber,
        routingNumber: isBank ? d.routingNumber : undefined,
        accountUrl: d.website,
        notes: d.notes,
        categoryKind: isCategory ? d.categoryKind : undefined,
        openingBalance: isCategory ? 0 : atPlaces(d.openingBalance, seeded.openingBalance, d.currency),
        // The editor owns the field; a blank value clears the date.
        openedOn: d.openedOn || undefined,
        clearOpenedOn: d.openedOn ? undefined : true,
        loanTerms: isLoan ? buildTerms(d, d.currency, seeded) : undefined,
        // Tax treatment: categories never carry one; '' clears, a value sets.
        taxStatus: isCategory ? undefined : d.taxStatus,
        // Net worth's figures only; a category is never in net worth, so it sends none.
        countsInNetWorth: isCategory ? undefined : d.countsInNetWorth,
        // The editor owns both: the pair it holds replaces what is stored, a blank
        // field clears its default (FU-055).
        defaults: isInvestment
            ? { dividendCategoryId: d.dividendCategory || null, feeCategoryId: d.feeCategory || null }
            : undefined,
    };
}

/**
 * Why a save is refused, in the order the desktop checks them, each as its sentence. The
 * desktop prints the first after the press; the phone prints them from the start above its
 * disabled primary. Empty when a save may go.
 */
export function saveRefusals(d: Pick<AccountDraft, 'name' | 'accountType'> & LoanTermsDraft): string[] {
    const refusals: string[] = [];
    if (d.name.trim() === '') refusals.push(NAME_REQUIRED);
    if (d.accountType === 'loan' && !loanTermsValid(d)) refusals.push(LOAN_TERMS_INCOMPLETE);
    return refusals;
}

/**
 * The live amortization preview's request, or null while the terms cannot be previewed. The
 * server is the single source of truth for the math, so the SPA never duplicates the formula;
 * the payment rounds at the loan's currency's places, so the server needs the currency
 * (ADR-0114 D15).
 */
export function loanPreviewRequest(
    isLoan: boolean,
    currency: string,
    d: Pick<LoanTermsDraft,
        'ltPrincipal' | 'ltRate' | 'ltCount' | 'ltPpy' | 'ltEscrow' | 'ltComputed' | 'ltFixed'>,
): LoanPaymentPreviewRequest | null {
    const principal = toNum(d.ltPrincipal);
    const rate = toNum(d.ltRate);
    const count = toInt(d.ltCount);
    const ppy = toInt(d.ltPpy);
    const fixed = toNum(d.ltFixed);
    const valid = isLoan && principal > 0 && rate >= 0 && count > 0 && ppy > 0 && (d.ltComputed || fixed > 0);
    if (!valid) return null;
    return {
        currencyCode: currency,
        originalPrincipal: principal, annualInterestRate: rate,
        paymentCount: count, paymentsPerYear: ppy, escrowAmount: toNum(d.ltEscrow),
        paymentIsComputed: d.ltComputed, fixedPayment: d.ltComputed ? null : fixed,
    };
}
