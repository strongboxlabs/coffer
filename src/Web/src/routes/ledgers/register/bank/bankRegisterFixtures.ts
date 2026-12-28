import { NO_NOTES } from '@/lib/annotations/rowNotesFixture';
import type { BankRow, RegisterEntry } from '@/lib/types';

// Bank register rows for the tests that run the register's row model, its facts and its
// hooks. Every name and figure is synthetic: Checking A, Category A, Payee 1.

export const CHECKING_A = 'acct-checking-a';
export const CATEGORY_A = 'acct-category-a';

/** One plain bank row on Checking A: a cleared-state-free, unscheduled, editable debit. */
export function bankRow(over: Partial<BankRow> = {}): BankRow {
    return {
        ...NO_NOTES,
        kind: 'bank', version: 1, id: 'leg-1', accountId: CHECKING_A, payee: 'Payee 1', amount: -10,
        postedAt: '2026-05-10T00:00:00Z', transactedAt: null, status: 'uncleared', isHidden: false,
        balanceAfter: 100, origin: 'manual', isPending: false, externalId: null,
        currencyCode: 'USD', balanceCurrencyCode: 'USD',
        checkNumber: null, counterpartyId: 'cp-1', txnGroupId: null, legIndex: 0,
        counterpartyAccountId: CATEGORY_A, counterpartyAccountName: 'Category A',
        counterpartyAccountType: 'category', headerId: 'hdr-1', clearedAt: null, clearedByUserId: null,
        createdAt: '2026-05-10T00:00:00Z', onlineMatchFitid: null, onlineMatchFiId: null,
        needsReview: false, providerRawPayload: null, headerAccountNetAmount: null,
        providerKey: null, isMergeWinner: false, importSource: null, derivedAction: null,
        accountPostingsOnHeader: 1, headerTotalPostings: 2,
        ...over,
    };
}

/** A window entry holding one flat row, as the server sends it. */
export const txnEntry = (txn: BankRow): RegisterEntry =>
    ({ kind: 'txn', txn, groupId: null, legs: null }) as unknown as RegisterEntry;

/** A window entry holding a split's lines, as the server sends it for the owning account. */
export const groupEntry = (groupId: string, legs: BankRow[]): RegisterEntry =>
    ({ kind: 'group', txn: null, groupId, legs }) as unknown as RegisterEntry;
