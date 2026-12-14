import { roundToMinorUnits } from '@/lib/money';
import type { AccountDetail } from '@/lib/types';
import type { LoanScheduleResult, LoanScheduleRow } from '@/types/report';

// The Loan schedule report's synthetic figures: Home Mortgage, monthly, its principal
// and interest computed from its terms, plus an escrow amount. Rows 1–6 and 271–273
// and the header figures are given.
//
// Rows 7–270 (the fold) are DERIVED: each continues from the row before at 5.25% / 12,
// rounded to the cent. The given tail rows are illustrative and do not follow on from
// row 270 exactly; nothing asserts a folded row's figures, only their count, dates and
// that they are listed. Every name and figure is invented.

export const HOME_MORTGAGE = 'loan-home';
/** A second loan, with no terms, for the Loan control and the no-terms state. */
export const CAR_LOAN = 'loan-car';

const P = 1325.33;
const ESCROW = 412;
const cents = (n: number) => roundToMinorUnits(n, 'USD');

/** `yyyy-MM-01`, `k` months after 2026-12-01. */
function monthDate(k: number): string {
    const y = 2026 + Math.floor((11 + k) / 12);
    const m = ((11 + k) % 12) + 1;
    return `${y}-${String(m).padStart(2, '0')}-01`;
}

const row = (number: number, principalAndInterest: number, interest: number, principal: number, balanceAfter: number): LoanScheduleRow => ({
    number, date: monthDate(number - 1), principalAndInterest, interest, principal, escrow: ESCROW, balanceAfter,
});

const FIRST: LoanScheduleRow[] = [
    row(1, P, 929.38, 395.95, 212034.60),
    row(2, P, 927.65, 397.68, 211636.92),
    row(3, P, 925.91, 399.42, 211237.50),
    row(4, P, 924.16, 401.17, 210836.33),
    row(5, P, 922.41, 402.92, 210433.41),
    row(6, P, 920.65, 404.68, 210028.73),
];
const LAST: LoanScheduleRow[] = [
    row(271, P, 16.35, 1308.98, 2428.11),
    row(272, P, 10.62, 1314.71, 1113.40),
    row(273, 1118.27, 4.87, 1113.40, 0),
];

function folded(): LoanScheduleRow[] {
    const out: LoanScheduleRow[] = [];
    let owed = FIRST[5]!.balanceAfter;
    for (let n = 7; n <= 270; n++) {
        const interest = cents(owed * 0.0525 / 12);
        const principal = cents(P - interest);
        owed = cents(owed - principal);
        out.push(row(n, P, interest, principal, owed));
    }
    return out;
}

/** Every row of the Home Mortgage's schedule, 1 to 273. */
export const MORTGAGE_ROWS: LoanScheduleRow[] = [...FIRST, ...folded(), ...LAST];

const LOANS = [
    { accountId: CAR_LOAN, name: 'Car Loan', hasTerms: false },
    { accountId: HOME_MORTGAGE, name: 'Home Mortgage', hasTerms: true },
];

/** The Home Mortgage's schedule as the server sends it. */
export function mortgageSchedule(over: Partial<LoanScheduleResult> = {}): LoanScheduleResult {
    return {
        state: 'ok',
        loanAccountId: HOME_MORTGAGE,
        loanName: 'Home Mortgage',
        currencyCode: 'USD',
        balanceToday: 212430.55,
        nextPayment: { date: '2026-12-01', principalAndInterest: P, escrow: ESCROW, total: 1737.33 },
        paymentsLeft: 273,
        paidOffOn: '2049-08-01',
        interestToPay: 149177.48,
        annualInterestRate: 5.25,
        paymentsPerYear: 12,
        paymentIsComputed: true,
        dateSource: 'reminder',
        rows: MORTGAGE_ROWS,
        loans: LOANS,
        ...over,
    };
}

/** A schedule in a state other than ok: no rows, no figures but the loan's own. */
export function scheduleIn(state: LoanScheduleResult['state'], over: Partial<LoanScheduleResult> = {}): LoanScheduleResult {
    return mortgageSchedule({
        state, balanceToday: null, nextPayment: null, paymentsLeft: 0, paidOffOn: null, interestToPay: null, rows: [], ...over,
    });
}

/** The Home Mortgage's detail, as the account editor reads it. */
export const MORTGAGE_DETAIL: AccountDetail = {
    id: HOME_MORTGAGE, ledgerId: 'ledger-1', parentId: null, name: 'Home Mortgage', accountType: 'loan',
    categoryKind: null, currencyCode: 'USD', isActive: true, isSystem: false, version: 1, institutionName: null,
    accountNumber: null, routingNumber: null, accountUrl: null, notes: null, openingBalance: -240000,
    openedOn: '2022-08-01', taxStatus: null, countsInNetWorth: true,
    loanTerms: {
        originalPrincipal: 240000, annualInterestRate: 5.25, points: 0, paymentCount: 360,
        paymentsPerYear: 12, firstPaymentDate: '2022-09-01', escrowAmount: ESCROW,
        interestAccountId: null, escrowAccountId: null, paymentIsComputed: true, fixedPayment: null,
    },
    managedReminder: null,
};
