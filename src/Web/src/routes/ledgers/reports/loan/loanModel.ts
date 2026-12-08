import type { LoanScheduleResult, LoanScheduleRow } from '@/types/report';

import { csvOf, csvText, moneyCell } from '../reportExport';

/**
 * The Loan schedule report's words and file (ADR-0118 D11, FU-112). Every
 * figure is the server's: this module formats and labels them, and adds nothing.
 */

/** Rows shown before the fold and after it: the first six and the last three (ADR-0118, call 15). */
export const HEAD_ROWS = 6;
export const TAIL_ROWS = 3;

/**
 * The table's rows split for the screen: the first six, the payments folded between,
 * and the last three. A schedule of nine or fewer has nothing to fold.
 */
export function foldRows(rows: readonly LoanScheduleRow[]): {
    head: LoanScheduleRow[]; folded: LoanScheduleRow[]; tail: LoanScheduleRow[];
} {
    if (rows.length <= HEAD_ROWS + TAIL_ROWS) return { head: [...rows], folded: [], tail: [] };
    return {
        head: rows.slice(0, HEAD_ROWS),
        folded: rows.slice(HEAD_ROWS, rows.length - TAIL_ROWS),
        tail: rows.slice(rows.length - TAIL_ROWS),
    };
}

/** How often a loan is paid, as the terms line says it ("monthly"). */
export function paymentsPerYearWord(perYear: number): string {
    switch (perYear) {
        case 1: return 'yearly';
        case 2: return 'twice a year';
        case 4: return 'quarterly';
        case 6: return 'every two months';
        case 12: return 'monthly';
        case 26: return 'every two weeks';
        case 52: return 'weekly';
        default: return `${perYear} times a year`;
    }
}

/** An annual rate as the terms store it, a percent ("5.25%"), with no trailing zeros. */
export function ratePercent(rate: number): string {
    return `${Number(rate.toFixed(4))}%`;
}

/** The terms line's lead-in, before its "loan terms" link: "Terms: 5.25% a year, monthly, from the account's". */
export function termsLead(result: Pick<LoanScheduleResult, 'annualInterestRate' | 'paymentsPerYear'>): string {
    const parts = [
        result.annualInterestRate === null ? null : `${ratePercent(result.annualInterestRate)} a year`,
        result.paymentsPerYear === null ? null : paymentsPerYearWord(result.paymentsPerYear),
    ].filter((p): p is string => p !== null);
    return parts.length === 0 ? 'Terms: from the account’s' : `Terms: ${parts.join(', ')}, from the account’s`;
}

/** The footnote under the table. */
export const LOAN_FOOTNOTE = 'Rows after the first assume each payment is made on time, with no extra principal. '
    + 'The last payment is smaller because it pays exactly what is left.';

/**
 * The schedule as CSV: every payment still to come, the folded ones included (call
 * 17), in the loan's own currency, at its places. A Currency column says which.
 */
export function loanScheduleCsv(result: LoanScheduleResult): string {
    const ccy = result.currencyCode ?? '';
    const header = ['#', 'Date', 'Principal and interest', 'Interest', 'Principal', 'Escrow', 'Balance after', 'Currency'];
    return csvOf([
        header.map(csvText),
        ...result.rows.map((r) => [
            String(r.number),
            r.date,
            moneyCell(r.principalAndInterest, ccy),
            moneyCell(r.interest, ccy),
            moneyCell(r.principal, ccy),
            moneyCell(r.escrow, ccy),
            moneyCell(r.balanceAfter, ccy),
            csvText(ccy),
        ]),
    ]);
}
