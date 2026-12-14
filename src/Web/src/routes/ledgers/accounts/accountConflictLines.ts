import { asRecord, day, pushDiff, sameNumber, text, type ConflictLine } from '@/components/conflict/conflictLines';
import { amountText } from '@/lib/money';
import type { AccountDetail, UpdateAccountRequest } from '@/lib/types';

// The fields of an account save that differ from the account as it is now (FU-100,
// ADR-0126): the save sends the whole editor, so a field the reader never touched still
// differs when the account moved on, and Keep mine would write it back. Labelled as the
// editor labels them. A field the save does not send (routing off a bank, tax treatment on
// a category) is not compared.

const TAX: Record<string, string> = {
    taxable: 'Taxable',
    tax_deferred: 'Tax-deferred (401k, IRA)',
    tax_free: 'Tax-free (Roth)',
    other: 'Other (529, HSA)',
};

export interface AccountLineLabels {
    /** 'Account number' or 'Card number', as the editor shows it. */
    numberLabel: string;
    /** A category's name for its id, as the editor's pickers show it. */
    categoryName: (id: string) => string;
}

const yesNo = (v: boolean): string => (v ? 'Yes' : 'No');

export function accountConflictLines(
    sent: Omit<UpdateAccountRequest, 'version'>,
    currentDto: unknown,
    labels: AccountLineLabels,
): ConflictLine[] {
    const cur = asRecord(currentDto) as Partial<AccountDetail>;
    const out: ConflictLine[] = [];

    if (sent.name !== undefined) pushDiff(out, 'Name', text(sent.name), text(cur.name));
    if (sent.currencyCode !== undefined) pushDiff(out, 'Currency', text(sent.currencyCode), text(cur.currencyCode));
    if (sent.institutionName !== undefined) {
        pushDiff(out, 'Institution', text(sent.institutionName), text(cur.institutionName));
    }
    if (sent.accountNumber !== undefined) {
        pushDiff(out, labels.numberLabel, text(sent.accountNumber), text(cur.accountNumber));
    }
    if (sent.routingNumber !== undefined) {
        pushDiff(out, 'Routing number', text(sent.routingNumber), text(cur.routingNumber));
    }
    if (sent.taxStatus !== undefined) {
        const show = (v: string | null | undefined) => (v ? TAX[v] ?? v : '');
        pushDiff(out, 'Tax treatment', show(sent.taxStatus), show(cur.taxStatus));
    }
    if (sent.countsInNetWorth !== undefined && cur.countsInNetWorth !== undefined) {
        pushDiff(out, 'Count in net worth', yesNo(sent.countsInNetWorth), yesNo(cur.countsInNetWorth));
    }
    if (sent.defaults !== undefined && sent.defaults !== null) {
        const name = (id: string | null | undefined) => (id ? labels.categoryName(id) : '');
        pushDiff(out, 'Dividend category',
            name(sent.defaults.dividendCategoryId), name(cur.defaults?.dividendCategoryId));
        pushDiff(out, 'Fee category', name(sent.defaults.feeCategoryId), name(cur.defaults?.feeCategoryId));
    }
    if (sent.openingBalance !== undefined && !sameNumber(sent.openingBalance, cur.openingBalance ?? 0)) {
        pushDiff(out, 'Opening balance',
            amountText(sent.openingBalance, sent.currencyCode ?? cur.currencyCode ?? 'USD'),
            amountText(cur.openingBalance ?? 0, cur.currencyCode ?? 'USD'));
    }
    pushDiff(out, 'Opened on', day(sent.openedOn), day(cur.openedOn));
    if (sent.accountUrl !== undefined) pushDiff(out, 'Website', text(sent.accountUrl), text(cur.accountUrl));
    if (sent.notes !== undefined) pushDiff(out, 'Notes', text(sent.notes), text(cur.notes));

    const lt = sent.loanTerms;
    if (lt !== undefined && lt !== null) {
        const now = cur.loanTerms ?? null;
        const money = (n: number | null | undefined) =>
            n === null || n === undefined ? '' : amountText(n, cur.currencyCode ?? sent.currencyCode ?? 'USD');
        const num = (n: number | null | undefined) => (n === null || n === undefined ? '' : String(n));
        if (!sameNumber(lt.originalPrincipal, now?.originalPrincipal)) {
            pushDiff(out, 'Original principal', money(lt.originalPrincipal), money(now?.originalPrincipal));
        }
        if (!sameNumber(lt.annualInterestRate, now?.annualInterestRate)) {
            pushDiff(out, 'Annual rate %', num(lt.annualInterestRate), num(now?.annualInterestRate));
        }
        if (lt.paymentCount !== now?.paymentCount) {
            pushDiff(out, 'Term (payments)', num(lt.paymentCount), num(now?.paymentCount));
        }
        if (lt.paymentsPerYear !== now?.paymentsPerYear) {
            pushDiff(out, 'Payments / year', num(lt.paymentsPerYear), num(now?.paymentsPerYear));
        }
        pushDiff(out, 'First payment', day(lt.firstPaymentDate), day(now?.firstPaymentDate));
        if (!sameNumber(lt.escrowAmount, now?.escrowAmount)) {
            pushDiff(out, 'Escrow amount', money(lt.escrowAmount), money(now?.escrowAmount));
        }
        const name = (id: string | null | undefined) => (id ? labels.categoryName(id) : '');
        pushDiff(out, 'Interest category', name(lt.interestAccountId), name(now?.interestAccountId));
        pushDiff(out, 'Escrow account', name(lt.escrowAccountId), name(now?.escrowAccountId));
        const mode = (computed: boolean | undefined) => (computed === undefined ? '' : computed ? 'Computed (amortized)' : 'Fixed amount');
        pushDiff(out, 'Payment', mode(lt.paymentIsComputed), mode(now?.paymentIsComputed));
        if (!lt.paymentIsComputed && !sameNumber(lt.fixedPayment, now?.fixedPayment)) {
            pushDiff(out, 'Fixed payment', money(lt.fixedPayment), money(now?.fixedPayment));
        }
    }
    return out;
}
