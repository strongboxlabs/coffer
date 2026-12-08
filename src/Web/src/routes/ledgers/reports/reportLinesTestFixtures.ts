import { problem } from '@/lib/annotations/fetchStub';
import type { AccountSummary } from '@/lib/types';
import type { ReportLine, ReportLinesResult } from '@/types/report';

/**
 * Report-lines fixtures for tests: lines and pages as `GET /reports/lines` sends
 * them, and the accounts that name them. Every name, id and figure is invented.
 */

export const LEDGER = 'ledger-1';
export const READER = { id: 'user-1', username: 'reader', displayName: 'Reader', isAdmin: false };

export const ACCOUNT_A = 'acct-0000-a';
export const CARD_B = 'acct-0000-b';
export const SAVINGS_C = 'acct-0000-c';
export const DINING = 'cat-0000-d';
export const HOUSING = 'cat-0000-h';
export const RENT = 'cat-0000-r';
export const UTILITIES = 'cat-0000-u';
export const SALARY = 'cat-0000-s';
export const TAG_A = 'tag-0000-a';
export const TAG_B = 'tag-0000-b';

export const account = (id: string, name: string, over: Partial<AccountSummary> = {}): AccountSummary => ({
    id, ledgerId: LEDGER, parentId: null, name, accountType: 'bank', categoryKind: null, currencyCode: 'USD',
    isActive: true, isSystem: false, feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null,
    isTradeCommission: false, ...over,
} as AccountSummary);

export const ACCOUNTS: AccountSummary[] = [
    account(ACCOUNT_A, 'Account A'),
    account(CARD_B, 'Card B', { accountType: 'credit_card' }),
    account(SAVINGS_C, 'Savings C'),
    account(DINING, 'Dining', { accountType: 'category', categoryKind: 'expense' }),
    account(HOUSING, 'Housing', { accountType: 'category', categoryKind: 'expense' }),
    account(RENT, 'Rent', { accountType: 'category', categoryKind: 'expense', parentId: HOUSING }),
    account(UTILITIES, 'Utilities', { accountType: 'category', categoryKind: 'expense', parentId: HOUSING }),
    account(SALARY, 'Salary', { accountType: 'category', categoryKind: 'income' }),
];

let seq = 0;

/** One line: an expense of Payee A from Account A, in USD, unless told otherwise. */
export function line(over: Partial<ReportLine> = {}): ReportLine {
    seq += 1;
    return {
        headerId: `hdr-${seq}`, legId: `leg-${seq}`,
        postedAt: '2026-08-14T00:00:00Z', transactedAt: null, taxDate: '2026-08-14',
        accountId: ACCOUNT_A, accountName: 'Account A',
        counterpartyAccountId: DINING, counterpartyAccountName: 'Dining',
        payee: 'Payee A', memo: null, transactionMemo: null, tags: [],
        status: 'cleared', isPending: false, isSplit: false, kind: 'Expense',
        amount: 10, currencyCode: 'USD', convertedAmount: 10,
        ...over,
    };
}

/**
 * `GET /reports/lines.csv` refusing a file larger than the most the server holds in
 * memory while it builds one: 422 ProblemDetails with its code, sent before any of the
 * file, the detail in the server's words (decided by the owner, 2026-11-26).
 */
export const EXPORT_TOO_LARGE_DETAIL = 'This export is larger than 64 MB. Narrow the range or the filters and export again.';
export const exportTooLarge = () => problem(422, EXPORT_TOO_LARGE_DETAIL, 'report-export-too-large');

/** A page of lines: a drill's (with its total) unless the totals of a Transactions report are given. */
export function page(lines: readonly ReportLine[], over: Partial<ReportLinesResult> = {}): ReportLinesResult {
    return {
        lines: [...lines], count: lines.length, total: null, currencyCode: 'USD',
        moneyIn: null, moneyOut: null, net: null,
        fromUtc: '2026-07-01T00:00:00Z', toUtc: '2026-10-01T00:00:00Z',
        offset: 0, limit: 100, hasMore: false,
        ...over,
    };
}
