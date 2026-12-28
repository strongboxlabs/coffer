import { describe, expect, it } from 'vitest';

import type { RegisterEntryOf } from '@/lib/splitCollapse';
import type { AccountSummary, BankRow } from '@/lib/types';

import { bankAccept } from './acceptGate';

/**
 * The bank editor's Accept as a pure function: available exactly when the editor's
 * Accept button would be enabled for the row as it opens, that is when
 * `validatePostings` and `notesIssues` name nothing over the seeded postings.
 */

const ACCOUNT = '00000000-0000-0000-0000-000000000100';
const FOREIGN = '00000000-0000-0000-0000-000000000101';
const CATEGORY_A = '00000000-0000-0000-0000-000000000300';
const CATEGORY_B = '00000000-0000-0000-0000-000000000301';
const HEADER = '00000000-0000-0000-0000-000000000aaa';

function account(over: Partial<AccountSummary> & { id: string }): AccountSummary {
    return {
        ledgerId: 'ledger-1', parentId: null, name: 'Account', accountType: 'bank',
        categoryKind: null, currencyCode: 'USD', isActive: true, isSystem: false,
        feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null,
        isTradeCommission: false, institutionName: null, version: 1,
        ...over,
    };
}

const ACCOUNTS: AccountSummary[] = [
    account({ id: ACCOUNT, name: 'Checking' }),
    account({ id: FOREIGN, name: 'Euro account', currencyCode: 'EUR' }),
    account({ id: CATEGORY_A, name: 'Category A', accountType: 'category', categoryKind: 'expense' }),
    account({ id: CATEGORY_B, name: 'Category B', accountType: 'category', categoryKind: 'expense' }),
];

function row(over: Partial<BankRow>): BankRow {
    return {
        kind: 'bank', version: 1,
        id: 'leg-1', accountId: ACCOUNT, payee: 'Payee One', amount: -1858.33,
        postedAt: '2026-01-02T00:00:00.000Z', transactedAt: null,
        status: 'uncleared', isHidden: false, balanceAfter: 100, origin: 'simplefin',
        currencyCode: 'USD', balanceCurrencyCode: 'USD',
        isPending: false, externalId: null, checkNumber: null, counterpartyId: 'cp-1',
        txnGroupId: null, legIndex: 0, counterpartyAccountId: CATEGORY_A,
        counterpartyAccountName: 'Category A', counterpartyAccountType: 'category',
        headerId: HEADER, clearedAt: null, clearedByUserId: null,
        createdAt: '2026-01-02T00:00:00.000Z', onlineMatchFitid: null, onlineMatchFiId: null,
        needsReview: true, providerRawPayload: null, headerAccountNetAmount: null,
        providerKey: null, isMergeWinner: false, importSource: null, derivedAction: null,
        accountPostingsOnHeader: 1, headerTotalPostings: 2,
        memo: null, tags: [], memoInherited: false, tagsInherited: false,
        inheritedMemo: null, inheritedTags: [], inheritFromAccountId: null,
        headerMemo: null, headerTags: null, notesKind: 'onePosting', isReadOnly: false,
        ...over,
    };
}

const txnEntry = (txn: BankRow): RegisterEntryOf<BankRow> => ({ kind: 'txn', txn, groupId: null, legs: null });
const groupEntry = (legs: BankRow[]): RegisterEntryOf<BankRow> => ({ kind: 'group', txn: null, groupId: 'g-1', legs });

describe('bankAccept', () => {
    it('is available on a plain row with its counterparty', () => {
        expect(bankAccept(txnEntry(row({})), ACCOUNTS, 'USD')).toEqual({ eligible: true });
    });

    it('is not available on a row with no counterparty: the editor asks for one', () => {
        const got = bankAccept(
            txnEntry(row({ counterpartyAccountId: null, counterpartyAccountName: null, counterpartyAccountType: null })),
            ACCOUNTS, 'USD');

        expect(got).toEqual({ eligible: false, reasons: ['Posting 1: pick a counterparty.'] });
    });

    it('is not available on a split while any of its lines has no counterparty', () => {
        const lines = [
            row({ id: 'leg-1', amount: -1000, counterpartyAccountId: CATEGORY_A }),
            row({
                id: 'leg-2', amount: -858.33, legIndex: 1,
                counterpartyAccountId: null, counterpartyAccountName: null, counterpartyAccountType: null,
            }),
        ];

        expect(bankAccept(groupEntry(lines), ACCOUNTS, 'USD'))
            .toEqual({ eligible: false, reasons: ['Posting 2: pick a counterparty.'] });
        expect(bankAccept(
            groupEntry([lines[0]!, { ...lines[1]!, counterpartyAccountId: CATEGORY_B }]), ACCOUNTS, 'USD'))
            .toEqual({ eligible: true });
    });

    it('is not available on a transfer between currencies that stores no second amount', () => {
        const got = bankAccept(
            txnEntry(row({
                counterpartyAccountId: FOREIGN, counterpartyAccountName: 'Euro account',
                counterpartyAccountType: 'bank', counterpartyAmount: null,
            })),
            ACCOUNTS, 'USD');

        expect(got.eligible).toBe(false);
    });
});
